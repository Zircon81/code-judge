/**
 * 校区位置、天气与考勤范围（支持多校区与多种边界形状）。
 *
 * - 位置由管理员在后台设置：可按地址解析，也可以直接在地图上选点作为起始点；
 * - 数据保存在 data/campus-location.json（不含 Key）：
 *     { version: 2, primaryId, campuses: [ {
 *       id, name, address, region, lat, lng, boundaryType, vertices,
 *       radiusM, warnM, submitM, widthM, depthM, rotation, buildingName,
 *       enabled, ... } ] }
 *   读取时兼容旧版单校区扁平对象与无边界类型的旧记录（按圆形处理）；
 * - 边界类型：
 *     · circle   圆形：以起始点为圆心，允许范围 radiusM；警告/交卷为距圆心距离；
 *     · rectangle 矩形：以起始点为中心、widthM × depthM、旋转 rotation 度；
 *     · polygon  多边形：vertices 顶点围成的区域；
 *     · building 建筑物：建筑物轮廓（vertices，或由宽/深生成的矩形），可带 buildingName；
 *   非圆形边界的 warnM / submitM 表示「超出边界距离」（0 表示不启用 / 超出即警告）；
 * - 天气按行政区划代码缓存；位置地图按校区坐标请求腾讯高清静态图（2 倍图）。
 */
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { createGate } from './gate.js';
import { geocode, mapStatus, reverseGeocode, staticMapDataUrl, weather as fetchWeather } from './tencent-map.js';
import { CAMPUS, DATA_DIR, EXAM_GEO } from './config.js';
import { regionByAdcode } from './building-index.js';

const CAMPUS_FILE = path.join(DATA_DIR, 'campus-location.json');
const MAX_CAMPUSES = CAMPUS.maxCampuses;
const MAX_RADIUS_M = 500000;
const MAX_SUBMIT_M = 2000000;
const MAX_VERTICES = CAMPUS.maxPolygonVertices;
const MAX_SHAPE_M = CAMPUS.maxShapeSizeM;
const BOUNDARY_TYPES = ['circle', 'rectangle', 'polygon', 'building'];
const BOUNDARY_LABELS = { circle: '圆形', rectangle: '矩形', polygon: '多边形', building: '建筑物' };
const METERS_PER_DEG = 111320;
const writes = createGate(1);
/** adcode -> { at, data }：多校区可能跨城市，按行政区划分别缓存。 */
const weatherCache = new Map();

function clean(value, max) {
  return String(value ?? '').trim().slice(0, max);
}

function badRequest(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function intInRange(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const v = Math.round(n);
  if (v < min || v > max) return null;
  return v;
}

/** 新建校区的 ID：短、唯一、可读。 */
function newCampusId() {
  return 'c-' + Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex');
}

/** 本地米制坐标 → 经纬度（以给定中心为原点，东为 x、北为 y）。 */
export function metersToLatLng(lat, lng, dxM, dyM) {
  const cos = Math.max(0.05, Math.cos(lat * Math.PI / 180));
  return {
    lat: lat + dyM / METERS_PER_DEG,
    lng: lng + dxM / (METERS_PER_DEG * cos),
  };
}

/**
 * 生成矩形（或建筑物）四个角点：以 (lat,lng) 为中心，宽 widthM、深 depthM，
 * 顺时针旋转 rotationDeg 度（0 度时宽沿东西、深沿南北）。
 */
export function rectangleVertices(lat, lng, widthM, depthM, rotationDeg = 0) {
  const centerLat = Number(lat);
  const centerLng = Number(lng);
  const w = Number(widthM);
  const d = Number(depthM);
  if (![centerLat, centerLng, w, d].every(Number.isFinite) || w <= 0 || d <= 0) return [];
  const angle = (Number(rotationDeg) || 0) * Math.PI / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const corners = [
    [-w / 2, -d / 2],
    [w / 2, -d / 2],
    [w / 2, d / 2],
    [-w / 2, d / 2],
  ];
  return corners.map(([x, y]) => {
    const rx = x * cos - y * sin;
    const ry = x * sin + y * cos;
    return metersToLatLng(centerLat, centerLng, rx, ry);
  });
}

/** 清洗多边形顶点：兼容 {lat,lng} 与 [lat,lng]，去掉相邻重复点，限制数量。 */
function cleanVertices(raw, max = MAX_VERTICES) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw.slice(0, max * 2)) {
    const lat = Array.isArray(item) ? Number(item[0]) : Number(item?.lat);
    const lng = Array.isArray(item) ? Number(item[1]) : Number(item?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return [];
    const prev = out[out.length - 1];
    if (prev && Math.abs(prev.lat - lat) < 1e-9 && Math.abs(prev.lng - lng) < 1e-9) continue;
    out.push({ lat, lng });
    if (out.length > max) return [];
  }
  if (out.length > 1) {
    const first = out[0];
    const last = out[out.length - 1];
    if (Math.abs(first.lat - last.lat) < 1e-9 && Math.abs(first.lng - last.lng) < 1e-9) out.pop();
  }
  return out;
}

/** 顶点到起始点的最大距离（米），用于地图适配视野与展示。 */
export function verticesExtentM(vertices, lat, lng) {
  if (!Array.isArray(vertices) || !vertices.length) return 0;
  if (!Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) return 0;
  const cos = Math.max(0.05, Math.cos(Number(lat) * Math.PI / 180));
  let max = 0;
  for (const v of vertices) {
    const dx = (Number(v.lng) - Number(lng)) * METERS_PER_DEG * cos;
    const dy = (Number(v.lat) - Number(lat)) * METERS_PER_DEG;
    const d = Math.hypot(dx, dy);
    if (d > max) max = d;
  }
  return Math.round(max);
}

/** 多边形占地面积（平方米，投影到局部平面后按鞋带公式）。 */
export function polygonAreaM2(vertices, lat, lng) {
  if (!Array.isArray(vertices) || vertices.length < 3) return 0;
  const refLat = Number.isFinite(Number(lat)) ? Number(lat) : Number(vertices[0].lat);
  const refLng = Number.isFinite(Number(lng)) ? Number(lng) : Number(vertices[0].lng);
  const cos = Math.max(0.05, Math.cos(refLat * Math.PI / 180));
  const pts = vertices.map(v => [
    (Number(v.lng) - refLng) * METERS_PER_DEG * cos,
    (Number(v.lat) - refLat) * METERS_PER_DEG,
  ]);
  let sum = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    sum += x1 * y2 - x2 * y1;
  }
  return Math.round(Math.abs(sum) / 2);
}

function normalizeRecord(value, fallbackId = '') {
  if (!value || typeof value !== 'object') return null;
  const lat = Number(value.lat);
  const lng = Number(value.lng);
  const address = clean(value.address, 120);
  if (!address || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const radiusM = intInRange(value.radiusM, 0, MAX_RADIUS_M) || 0;
  const warnM = intInRange(value.warnM, 0, 1000000) || 0;
  const submitM = intInRange(value.submitM, 0, MAX_SUBMIT_M) || 0;
  const widthM = intInRange(value.widthM, 0, MAX_SHAPE_M) || 0;
  const depthM = intInRange(value.depthM, 0, MAX_SHAPE_M) || 0;
  const rawRotation = Number(value.rotation);
  const rotation = Number.isFinite(rawRotation) ? Math.round((((rawRotation % 360) + 540) % 360 - 180) * 10) / 10 : 0;
  let boundaryType = BOUNDARY_TYPES.includes(value.boundaryType) ? value.boundaryType : 'circle';
  let vertices = cleanVertices(value.vertices);
  if (boundaryType === 'rectangle' && (widthM <= 0 || depthM <= 0)) boundaryType = 'circle';
  if (boundaryType === 'rectangle') {
    vertices = rectangleVertices(lat, lng, widthM, depthM, rotation);
  } else if (boundaryType === 'building' && vertices.length < 3) {
    vertices = widthM > 0 && depthM > 0 ? rectangleVertices(lat, lng, widthM, depthM, rotation) : [];
  }
  if (boundaryType !== 'circle' && vertices.length < 3) {
    /* 损坏的非圆形边界回退为圆形，避免判定失效 */
    boundaryType = 'circle';
    vertices = [];
  }
  if (boundaryType === 'circle') vertices = [];
  return {
    id: clean(value.id, 40) || fallbackId || 'main',
    name: clean(value.name, 60) || clean(value.title, 120) || address,
    address,
    region: clean(value.region, 20),
    title: clean(value.title, 120),
    lat,
    lng,
    province: clean(value.province, 60),
    city: clean(value.city, 60),
    district: clean(value.district, 60),
    adcode: clean(value.adcode, 12),
    boundaryType,
    vertices,
    widthM: boundaryType === 'circle' || boundaryType === 'polygon' ? 0 : widthM,
    depthM: boundaryType === 'circle' || boundaryType === 'polygon' ? 0 : depthM,
    rotation: boundaryType === 'rectangle' || boundaryType === 'building' ? rotation : 0,
    buildingName: boundaryType === 'building' ? clean(value.buildingName, 60) : '',
    coordSource: value.coordSource === 'map' ? 'map' : 'address',
    radiusM,
    warnM,
    submitM,
    enabled: value.enabled !== false,
    createdAt: Number(value.createdAt) || Number(value.updatedAt) || 0,
    updatedAt: Number(value.updatedAt) || 0,
  };
}

/** 读取原始存储；兼容旧版单校区扁平对象与损坏文件。 */
function readStore() {
  try {
    if (!existsSync(CAMPUS_FILE)) return { primaryId: '', campuses: [] };
    const raw = JSON.parse(readFileSync(CAMPUS_FILE, 'utf8'));
    let source = [];
    let primaryId = '';
    if (Array.isArray(raw)) {
      source = raw;
    } else if (raw && Array.isArray(raw.campuses)) {
      source = raw.campuses;
      primaryId = clean(raw.primaryId, 40);
    } else if (raw && typeof raw === 'object' && raw.address) {
      /* 旧版：单校区记录 */
      source = [{ ...raw, id: clean(raw.id, 40) || 'main' }];
      primaryId = clean(raw.id, 40) || 'main';
    }
    const seen = new Set();
    const campuses = [];
    for (const item of source) {
      const record = normalizeRecord(item, `campus-${campuses.length + 1}`);
      if (!record) continue;
      if (seen.has(record.id)) record.id = newCampusId();
      seen.add(record.id);
      campuses.push(record);
    }
    if (!campuses.some(c => c.id === primaryId)) primaryId = campuses[0]?.id || '';
    return { primaryId, campuses };
  } catch {
    return { primaryId: '', campuses: [] };
  }
}

async function writeStore(store) {
  await mkdir(DATA_DIR, { recursive: true });
  const payload = {
    version: 2,
    primaryId: store.primaryId || store.campuses[0]?.id || '',
    campuses: store.campuses,
  };
  const temp = CAMPUS_FILE + '.tmp';
  await writeFile(temp, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  await rename(temp, CAMPUS_FILE);
}

export function isPolygonBoundary(campus) {
  return !!campus && campus.boundaryType && campus.boundaryType !== 'circle';
}

/** 校区的有效允许范围（米）。旧数据未设置时沿用旧版公里配置；非圆形边界不使用该字段。 */
export function effectiveRadiusM(campus) {
  if (isPolygonBoundary(campus)) {
    const own = Number(campus?.radiusM);
    return Number.isFinite(own) && own > 0 ? Math.round(own) : 0;
  }
  const own = Number(campus?.radiusM);
  if (Number.isFinite(own) && own > 0) return Math.round(own);
  return Math.max(0, Math.round(Number(EXAM_GEO.campusRadiusKm) * 1000));
}

/** 校区的有效警告距离（米）：圆形为距圆心距离；非圆形为超出边界的距离（0 表示超出即警告）。 */
export function effectiveWarnM(campus) {
  const own = Number(campus?.warnM);
  if (isPolygonBoundary(campus)) {
    return Number.isFinite(own) && own > 0 ? Math.round(own) : 0;
  }
  if (Number.isFinite(own) && own > 0) return Math.round(own);
  return effectiveRadiusM(campus);
}

/** 校区的有效直接交卷距离（米）：0 表示不自动交卷。 */
export function effectiveSubmitM(campus) {
  const own = Number(campus?.submitM);
  return Number.isFinite(own) && own > 0 ? Math.round(own) : 0;
}

export function boundaryLabelOf(type) {
  return BOUNDARY_LABELS[type] || BOUNDARY_LABELS.circle;
}

function withEffective(record, primaryId = '') {
  const boundaryType = record.boundaryType || 'circle';
  const polygon = boundaryType !== 'circle';
  const radiusM = effectiveRadiusM(record);
  const warnM = effectiveWarnM(record);
  const submitM = effectiveSubmitM(record);
  const vertices = polygon && Array.isArray(record.vertices) ? record.vertices.map(v => ({ lat: v.lat, lng: v.lng })) : [];
  const extentM = polygon
    ? Math.round(verticesExtentM(vertices, record.lat, record.lng) + Math.max(warnM, submitM, 0))
    : Math.max(radiusM, warnM, submitM, 0);
  return {
    ...record,
    boundaryType,
    vertices,
    radiusM,
    warnM,
    submitM,
    extentM,
    areaM2: polygon ? polygonAreaM2(vertices, record.lat, record.lng) : Math.round(Math.PI * radiusM * radiusM),
    boundaryLabel: boundaryLabelOf(boundaryType),
    radiusKm: Math.round(radiusM / 10) / 100,
    isPrimary: !!primaryId && record.id === primaryId,
  };
}

/** 读取全部校区（含停用，附带有效范围字段）。 */
export function readCampuses() {
  const store = readStore();
  return store.campuses.map(c => withEffective(c, store.primaryId));
}

/** 启用的校区（用于位置判定与地图标注）。 */
export function readActiveCampuses() {
  return readCampuses().filter(c => c.enabled !== false);
}

/** 主校区（兼容旧接口：readCampus().lat/lng/name...）。 */
export function readCampus() {
  const store = readStore();
  const hit = store.campuses.find(c => c.id === store.primaryId) || store.campuses[0];
  return hit ? withEffective(hit, store.primaryId) : null;
}

function loadWeather(record, { refresh = false } = {}) {
  if (!record?.adcode || !mapStatus().configured) return Promise.resolve({ data: null, error: '' });
  const now = Date.now();
  const key = record.adcode;
  const cached = weatherCache.get(key);
  if (!refresh && cached && cached.data && now - cached.at < CAMPUS.weatherTtlMs) {
    return Promise.resolve({ data: cached.data, error: '' });
  }
  return fetchWeather(key).then(data => {
    weatherCache.set(key, { at: now, data });
    if (weatherCache.size > 64) {
      const oldest = weatherCache.keys().next().value;
      if (oldest !== undefined) weatherCache.delete(oldest);
    }
    return { data, error: '' };
  }).catch(err => ({ data: null, error: err.message || '天气获取失败' }));
}

/**
 * 管理端状态：校区列表 + 选中校区的位置、天气与高清静态地图。
 * @param {{withMap?:boolean, refreshWeather?:boolean, campusId?:string}} opts
 */
export async function campusStatus({ withMap = true, refreshWeather = false, campusId = '' } = {}) {
  const store = readStore();
  const keyStatus = mapStatus();
  const defaults = {
    boundaryType: 'circle',
    radiusM: CAMPUS.defaultRadiusM,
    warnM: CAMPUS.defaultWarnM > 0 ? CAMPUS.defaultWarnM : CAMPUS.defaultRadiusM,
    submitM: CAMPUS.defaultSubmitM,
    maxVertices: MAX_VERTICES,
    maxShapeSizeM: MAX_SHAPE_M,
  };
  const base = {
    keyConfigured: keyStatus.configured,
    keySource: keyStatus.source,
    maxCampuses: MAX_CAMPUSES,
    defaults,
  };
  if (!store.campuses.length) {
    return {
      ...base,
      configured: false,
      primaryId: '',
      campuses: [],
      location: null,
      weather: null,
      weatherError: '',
      mapImage: null,
      mapError: '',
    };
  }
  const campuses = store.campuses.map(c => withEffective(c, store.primaryId));
  const wanted = clean(campusId, 40);
  const location = campuses.find(c => c.id === wanted)
    || campuses.find(c => c.id === store.primaryId)
    || campuses[0];
  const [weatherResult, mapResult] = await Promise.all([
    loadWeather(location, { refresh: refreshWeather }),
    withMap && keyStatus.configured
      ? staticMapDataUrl({
        lat: location.lat,
        lng: location.lng,
        zoom: CAMPUS.mapZoom,
        size: CAMPUS.mapSize,
        scale: CAMPUS.mapScale,
      }).then(dataUrl => ({ dataUrl, error: '' })).catch(err => ({ dataUrl: null, error: err?.message || '地图生成失败' }))
      : Promise.resolve({ dataUrl: null, error: '' }),
  ]);
  return {
    ...base,
    configured: true,
    primaryId: store.primaryId,
    campuses,
    location,
    weather: weatherResult.data,
    weatherError: weatherResult.error,
    mapImage: mapResult.dataUrl,
    mapError: mapResult.error,
  };
}

/** 学生端 / 公开只读信息：只返回主校区（无地图、无 Key 状态）。 */
export async function publicCampusInfo() {
  const store = readStore();
  const active = store.campuses.filter(c => c.enabled !== false);
  if (!active.length) return { configured: false };
  const primary = active.find(c => c.id === store.primaryId) || active[0];
  const status = await loadWeather(primary);
  const loc = withEffective(primary, store.primaryId);
  return {
    configured: true,
    name: loc.name,
    address: loc.address,
    province: loc.province,
    city: loc.city,
    district: loc.district,
    lat: loc.lat,
    lng: loc.lng,
    boundaryType: loc.boundaryType,
    weather: status.data,
    campuses: active.map(c => ({ id: c.id, name: c.name || c.address, city: c.city, district: c.district })),
  };
}

function hasValue(value) {
  return value !== undefined && value !== null && value !== '';
}

function parseRotation(value, fallback = 0) {
  if (!hasValue(value)) return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < -360 || n > 360) return null;
  return Math.round((((n % 360) + 540) % 360 - 180) * 10) / 10;
}

function validateInput(input, existing) {
  const name = clean(input?.name, 60);
  const addressInput = clean(input?.address, 120);
  const region = clean(input?.region, 20);

  const hasPoint = hasValue(input?.lat) || hasValue(input?.lng);
  let point = null;
  if (hasPoint) {
    const lat = Number(input.lat);
    const lng = Number(input.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      throw badRequest('地图选点坐标无效');
    }
    point = { lat, lng };
  }
  const address = addressInput;
  if (!point && address.length < 2) throw badRequest('请输入完整地址（至少 2 个字符）或在地图上选点');

  const rawType = input?.boundaryType ?? existing?.boundaryType ?? 'circle';
  const boundaryType = BOUNDARY_TYPES.includes(rawType) ? rawType : null;
  if (!boundaryType) throw badRequest('边界类型无效（支持圆形 / 矩形 / 多边形 / 建筑物）');

  const enabled = input?.enabled === undefined ? (existing ? existing.enabled !== false : true) : input.enabled !== false;

  if (boundaryType === 'circle') {
    const hasRadius = input?.radiusM !== undefined && input?.radiusM !== null && input?.radiusM !== '';
    const existingCircle = existing && (existing.boundaryType || 'circle') === 'circle';
    const fallbackRadius = existingCircle ? effectiveRadiusM(existing) : CAMPUS.defaultRadiusM;
    const radiusM = hasRadius ? intInRange(input.radiusM, 10, MAX_RADIUS_M) : fallbackRadius;
    if (!radiusM) throw badRequest(`允许范围应为 10–${MAX_RADIUS_M} 米之间的整数`);
    const hasWarn = input?.warnM !== undefined && input?.warnM !== null && input?.warnM !== '';
    let warnM;
    if (hasWarn) {
      const rawWarn = Number(input.warnM);
      warnM = rawWarn === 0 ? radiusM : intInRange(input.warnM, 10, 1000000);
      if (!warnM) throw badRequest('警告距离应为 0（同允许范围）或 10–1000000 米之间的整数');
    } else {
      warnM = existingCircle
        ? effectiveWarnM(existing)
        : (CAMPUS.defaultWarnM > 0 ? CAMPUS.defaultWarnM : radiusM);
      if (warnM < radiusM) warnM = radiusM;
    }
    if (warnM < radiusM) throw badRequest('警告距离不能小于允许范围');
    const hasSubmit = input?.submitM !== undefined && input?.submitM !== null && input?.submitM !== '';
    let submitM;
    if (hasSubmit) {
      const rawSubmit = Number(input.submitM);
      submitM = rawSubmit === 0 ? 0 : intInRange(input.submitM, 1, MAX_SUBMIT_M);
      if (submitM === null) throw badRequest(`直接交卷距离应为 0（不启用）或 1–${MAX_SUBMIT_M} 米之间的整数`);
    } else {
      submitM = existingCircle ? effectiveSubmitM(existing) : CAMPUS.defaultSubmitM;
    }
    if (submitM > 0 && submitM < warnM) throw badRequest('直接交卷距离不能小于警告距离');
    return {
      name, address, region, point, enabled, boundaryType,
      radiusM, warnM, submitM,
      widthM: 0, depthM: 0, rotation: 0, buildingName: '', vertices: [],
    };
  }

  /* ---- 非圆形边界：warnM / submitM 表示「超出边界」的距离 ---- */
  const hasWarn = input?.warnM !== undefined && input?.warnM !== null && input?.warnM !== '';
  let warnM;
  if (hasWarn) {
    warnM = intInRange(input.warnM, 0, 1000000);
    if (warnM === null) throw badRequest('警告距离应为 0–1000000 米之间的整数（0 表示超出边界即警告）');
  } else {
    warnM = existing && existing.boundaryType && existing.boundaryType !== 'circle'
      ? (intInRange(existing.warnM, 0, 1000000) ?? 0)
      : 0;
  }
  const hasSubmit = input?.submitM !== undefined && input?.submitM !== null && input?.submitM !== '';
  let submitM;
  if (hasSubmit) {
    const rawSubmit = Number(input.submitM);
    submitM = rawSubmit === 0 ? 0 : intInRange(input.submitM, 1, MAX_SUBMIT_M);
    if (submitM === null) throw badRequest(`直接交卷距离应为 0（不启用）或 1–${MAX_SUBMIT_M} 米之间的整数`);
  } else {
    submitM = existing && existing.boundaryType && existing.boundaryType !== 'circle' ? effectiveSubmitM(existing) : 0;
  }
  if (submitM > 0 && warnM > 0 && submitM < warnM) throw badRequest('直接交卷距离不能小于警告距离');
  if (submitM > 0 && warnM > 0 && submitM === warnM) {
    /* 同值允许：先警告后达到同距离直接交卷不产生冲突，但提示语义由交卷优先 */
  }

  const polygonOnly = boundaryType === 'polygon';
  const hasWidth = !polygonOnly && hasValue(input?.widthM) && Number(input.widthM) !== 0;
  const hasDepth = !polygonOnly && hasValue(input?.depthM) && Number(input.depthM) !== 0;
  const existingShape = existing && existing.boundaryType && existing.boundaryType !== 'circle';
  let widthM;
  let depthM;
  if (hasWidth) {
    widthM = intInRange(input.widthM, 1, MAX_SHAPE_M);
    if (widthM === null) throw badRequest(`宽度应为 1–${MAX_SHAPE_M} 米之间的整数`);
  } else {
    widthM = existingShape && !polygonOnly ? (intInRange(existing.widthM, 0, MAX_SHAPE_M) || 0) : 0;
  }
  if (hasDepth) {
    depthM = intInRange(input.depthM, 1, MAX_SHAPE_M);
    if (depthM === null) throw badRequest(`深度应为 1–${MAX_SHAPE_M} 米之间的整数`);
  } else {
    depthM = existingShape && !polygonOnly ? (intInRange(existing.depthM, 0, MAX_SHAPE_M) || 0) : 0;
  }
  const rotation = polygonOnly ? 0 : parseRotation(input?.rotation, existingShape ? (Number(existing.rotation) || 0) : 0);
  if (rotation === null) throw badRequest('旋转角度应为 -360–360 度之间的数字');
  const buildingName = clean(input?.buildingName, 60) || (existingShape ? clean(existing.buildingName, 60) : '');

  let vertices;
  if (input?.vertices !== undefined) {
    vertices = cleanVertices(input.vertices);
    if (input.vertices && Array.isArray(input.vertices) && input.vertices.length > MAX_VERTICES) {
      throw badRequest(`多边形顶点不能超过 ${MAX_VERTICES} 个`);
    }
    if (vertices.length < 3 && Array.isArray(input.vertices) && input.vertices.length >= 3) {
      throw badRequest('多边形顶点无效：请检查坐标');
    }
  } else {
    vertices = cleanVertices(existingShape ? existing.vertices : []);
  }

  if (boundaryType === 'rectangle') {
    if (widthM <= 0 || depthM <= 0) throw badRequest(`矩形边界需要填写宽度与深度（1–${MAX_SHAPE_M} 米）`);
    vertices = []; // 由中心、宽深与旋转在保存时生成
  } else if (boundaryType === 'building') {
    if (vertices.length < 3 && !(widthM > 0 && depthM > 0)) {
      throw badRequest('建筑物边界至少需要 3 个顶点，或填写宽度与深度生成矩形轮廓');
    }
  } else if (vertices.length < 3) {
    throw badRequest('多边形边界至少需要 3 个顶点');
  }

  return {
    name, address, region, point, enabled, boundaryType,
    radiusM: 0, warnM, submitM,
    widthM: boundaryType === 'polygon' ? 0 : widthM,
    depthM: boundaryType === 'polygon' ? 0 : depthM,
    rotation: boundaryType === 'polygon' ? 0 : rotation,
    buildingName: boundaryType === 'building' ? buildingName : '',
    vertices,
  };
}

/** 保存校区：新增或按 id 更新；地址变化时重新地理编码，地图选点直接采用给定坐标，随后原子写入。 */
export async function saveCampus(input) {
  return writes.run(async () => {
    const store = readStore();
    const wantedId = clean(input?.id, 40);
    const index = wantedId ? store.campuses.findIndex(c => c.id === wantedId) : -1;
    const existing = index >= 0 ? store.campuses[index] : null;
    if (!existing && store.campuses.length >= MAX_CAMPUSES) {
      throw badRequest(`校区数量已达上限（${MAX_CAMPUSES} 个），请先删除不用的校区`, 409);
    }
    const values = validateInput(input, existing);
    const point = values.point;
    let geo;
    if (point) {
      /* 地图选点：以选点坐标为准；能逆地理编码则补全行政区与地址 */
      try {
        const rev = await reverseGeocode(point.lat, point.lng);
        geo = {
          title: rev.title, address: rev.address,
          lat: point.lat, lng: point.lng,
          province: rev.province, city: rev.city, district: rev.district, adcode: rev.adcode,
        };
      } catch {
        geo = {
          title: existing?.title || values.name || values.address, address: '',
          lat: point.lat, lng: point.lng,
          province: existing?.province || '', city: existing?.city || '', district: existing?.district || '',
          adcode: existing?.adcode || '',
        };
      }
      if (!values.address) {
        values.address = geo.address || `地图选点 ${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}`;
        if (!values.name && !existing) values.name = '';
      }
      if (!geo.title) geo.title = values.name || values.address;
    } else {
      const needGeo = !existing || existing.address !== values.address || existing.region !== values.region
        || !Number.isFinite(Number(existing.lat)) || !Number.isFinite(Number(existing.lng));
      if (needGeo) {
        geo = await geocode(values.address, { region: values.region });
      } else {
        geo = {
          title: existing.title, lat: existing.lat, lng: existing.lng,
          province: existing.province, city: existing.city, district: existing.district, adcode: existing.adcode,
        };
      }
    }
    /* 行政区补全：腾讯逆地理编码偶发只返回 adcode（省市区为空）时，用离线区县对应表与前端传入的边界归属补全 */
    const hint = {
      province: clean(input?.province, 60),
      city: clean(input?.city, 60),
      district: clean(input?.district, 60),
      adcode: /^[0-9]{6}$/.test(String(input?.adcode || '').trim()) ? String(input.adcode).trim() : '',
    };
    const adcodeFinal = String(geo.adcode || hint.adcode || existing?.adcode || '').trim();
    const tableRegion = adcodeFinal ? regionByAdcode(adcodeFinal) : null;
    const hintMatches = !!(hint.adcode && (!geo.adcode || String(geo.adcode) === hint.adcode));
    geo = {
      ...geo,
      province: geo.province || (hintMatches ? hint.province : '') || tableRegion?.province || '',
      city: geo.city || (hintMatches ? hint.city : '') || tableRegion?.city || '',
      district: geo.district || (hintMatches ? hint.district : '') || tableRegion?.district || '',
      adcode: adcodeFinal || tableRegion?.adcode || '',
    };
    let vertices = values.vertices;
    if (values.boundaryType === 'rectangle') {
      vertices = rectangleVertices(geo.lat, geo.lng, values.widthM, values.depthM, values.rotation);
    } else if (values.boundaryType === 'building' && (vertices.length < 3 || (!input?.vertices && values.widthM > 0 && values.depthM > 0 && existing?.boundaryType !== 'building'))) {
      if (vertices.length < 3) vertices = rectangleVertices(geo.lat, geo.lng, values.widthM, values.depthM, values.rotation);
    }
    const now = Date.now();
    const record = normalizeRecord({
      ...(existing || {}),
      id: existing?.id || newCampusId(),
      ...values,
      vertices,
      title: geo.title || values.name || values.address,
      lat: geo.lat,
      lng: geo.lng,
      province: geo.province,
      city: geo.city,
      district: geo.district,
      adcode: geo.adcode,
      coordSource: point ? 'map' : (existing && existing.address === values.address && existing.coordSource === 'map' ? 'map' : 'address'),
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    });
    if (!record) throw badRequest('校区坐标无效');
    if (index >= 0) store.campuses[index] = record;
    else store.campuses.push(record);
    if (!store.primaryId || input?.primary === true) store.primaryId = record.id;
    /* 地址所在行政区变化时丢掉旧天气缓存 */
    if (existing?.adcode && existing.adcode !== record.adcode) weatherCache.delete(existing.adcode);
    await writeStore(store);
    return campusStatus({ withMap: true, campusId: record.id });
  });
}

/** 设为主校区。 */
export async function setPrimaryCampus(id) {
  return writes.run(async () => {
    const wanted = clean(id, 40);
    const store = readStore();
    const hit = store.campuses.find(c => c.id === wanted);
    if (!hit) throw badRequest('校区不存在', 404);
    store.primaryId = hit.id;
    await writeStore(store);
    return campusStatus({ withMap: true, campusId: hit.id });
  });
}

/** 删除指定校区；删除主校区时自动顺延到剩余第一个校区。 */
export async function removeCampus(id) {
  return writes.run(async () => {
    const wanted = clean(id, 40);
    const store = readStore();
    const index = store.campuses.findIndex(c => c.id === wanted);
    if (index < 0) throw badRequest('校区不存在', 404);
    const [gone] = store.campuses.splice(index, 1);
    if (store.primaryId === gone.id) store.primaryId = store.campuses[0]?.id || '';
    if (store.campuses.length) await writeStore(store);
    else {
      try { await unlink(CAMPUS_FILE); } catch (err) { if (err?.code !== 'ENOENT') throw err; }
    }
    if (gone?.adcode) weatherCache.delete(gone.adcode);
    return campusStatus({ withMap: true });
  });
}

/** 清除全部校区配置。 */
export async function clearCampus() {
  return writes.run(async () => {
    try { await unlink(CAMPUS_FILE); } catch (err) { if (err?.code !== 'ENOENT') throw err; }
    weatherCache.clear();
    return campusStatus({ withMap: false });
  });
}
