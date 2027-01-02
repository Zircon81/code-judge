/**
 * 校区位置、天气与考勤范围（支持多校区）。
 *
 * - 位置由管理员在后台设置，地址通过腾讯位置服务解析为坐标与行政区划；
 * - 数据保存在 data/campus-location.json（不含 Key）：
 *     { version: 2, primaryId, campuses: [ { id, name, address, region, lat, lng,
 *       radiusM, warnM, submitM, enabled, ... } ] }
 *   读取时兼容旧版单校区扁平对象，写入时自动升级为多校区结构；
 * - 每个校区可单独设置：允许范围（米）、警告距离（米）、直接交卷距离（米）与是否启用；
 * - 天气按行政区划代码缓存；位置地图按校区坐标请求腾讯高清静态图（2 倍图）。
 */
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { createGate } from './gate.js';
import { geocode, mapStatus, staticMapDataUrl, weather as fetchWeather } from './tencent-map.js';
import { CAMPUS, DATA_DIR, EXAM_GEO } from './config.js';

const CAMPUS_FILE = path.join(DATA_DIR, 'campus-location.json');
const MAX_CAMPUSES = CAMPUS.maxCampuses;
const MAX_RADIUS_M = 500000;
const MAX_SUBMIT_M = 2000000;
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

function normalizeRecord(value, fallbackId = '') {
  if (!value || typeof value !== 'object') return null;
  const lat = Number(value.lat);
  const lng = Number(value.lng);
  const address = clean(value.address, 120);
  if (!address || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const radiusM = intInRange(value.radiusM, 0, MAX_RADIUS_M) || 0;
  const warnM = intInRange(value.warnM, 0, 1000000) || 0;
  const submitM = intInRange(value.submitM, 0, MAX_SUBMIT_M) || 0;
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

/** 校区的有效允许范围（米）。旧数据未设置时沿用旧版公里配置。 */
export function effectiveRadiusM(campus) {
  const own = Number(campus?.radiusM);
  if (Number.isFinite(own) && own > 0) return Math.round(own);
  return Math.max(0, Math.round(Number(EXAM_GEO.campusRadiusKm) * 1000));
}

/** 校区的有效警告距离（米）：未设置时与允许范围一致。 */
export function effectiveWarnM(campus) {
  const own = Number(campus?.warnM);
  if (Number.isFinite(own) && own > 0) return Math.round(own);
  return effectiveRadiusM(campus);
}

/** 校区的有效直接交卷距离（米）：0 表示不自动交卷。 */
export function effectiveSubmitM(campus) {
  const own = Number(campus?.submitM);
  return Number.isFinite(own) && own > 0 ? Math.round(own) : 0;
}

function withEffective(record, primaryId = '') {
  return {
    ...record,
    radiusM: effectiveRadiusM(record),
    warnM: effectiveWarnM(record),
    submitM: effectiveSubmitM(record),
    radiusKm: Math.round(effectiveRadiusM(record) / 10) / 100,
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
    radiusM: CAMPUS.defaultRadiusM,
    warnM: CAMPUS.defaultWarnM > 0 ? CAMPUS.defaultWarnM : CAMPUS.defaultRadiusM,
    submitM: CAMPUS.defaultSubmitM,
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
    weather: status.data,
    campuses: active.map(c => ({ id: c.id, name: c.name || c.address, city: c.city, district: c.district })),
  };
}

function validateInput(input, existing) {
  const name = clean(input?.name, 60);
  const address = clean(input?.address, 120);
  const region = clean(input?.region, 20);
  if (address.length < 2) throw badRequest('请输入完整地址（至少 2 个字符）');
  const hasRadius = input?.radiusM !== undefined && input?.radiusM !== null && input?.radiusM !== '';
  const fallbackRadius = existing ? effectiveRadiusM(existing) : CAMPUS.defaultRadiusM;
  const radiusM = hasRadius ? intInRange(input.radiusM, 10, MAX_RADIUS_M) : fallbackRadius;
  if (!radiusM) throw badRequest(`允许范围应为 10–${MAX_RADIUS_M} 米之间的整数`);
  const hasWarn = input?.warnM !== undefined && input?.warnM !== null && input?.warnM !== '';
  let warnM;
  if (hasWarn) {
    const rawWarn = Number(input.warnM);
    warnM = rawWarn === 0 ? radiusM : intInRange(input.warnM, 10, 1000000);
    if (!warnM) throw badRequest('警告距离应为 0（同允许范围）或 10–1000000 米之间的整数');
  } else {
    warnM = existing ? effectiveWarnM(existing) : (CAMPUS.defaultWarnM > 0 ? CAMPUS.defaultWarnM : radiusM);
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
    submitM = existing ? effectiveSubmitM(existing) : CAMPUS.defaultSubmitM;
  }
  if (submitM > 0 && submitM < warnM) throw badRequest('直接交卷距离不能小于警告距离');
  const enabled = input?.enabled === undefined ? (existing ? existing.enabled !== false : true) : input.enabled !== false;
  return { name, address, region, radiusM, warnM, submitM, enabled };
}

/** 保存校区：新增或按 id 更新；地址变化时重新地理编码，随后原子写入。 */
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
    const needGeo = !existing || existing.address !== values.address || existing.region !== values.region
      || !Number.isFinite(Number(existing.lat)) || !Number.isFinite(Number(existing.lng));
    let geo;
    if (needGeo) {
      geo = await geocode(values.address, { region: values.region });
    } else {
      geo = {
        title: existing.title, lat: existing.lat, lng: existing.lng,
        province: existing.province, city: existing.city, district: existing.district, adcode: existing.adcode,
      };
    }
    const now = Date.now();
    const record = normalizeRecord({
      ...(existing || {}),
      id: existing?.id || newCampusId(),
      ...values,
      title: geo.title || values.name || values.address,
      lat: geo.lat,
      lng: geo.lng,
      province: geo.province,
      city: geo.city,
      district: geo.district,
      adcode: geo.adcode,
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
