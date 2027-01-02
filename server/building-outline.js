/**
 * 建筑物边界自动标记：根据地图选点 / 起始点坐标与可选名称，自动匹配建筑物轮廓并转为
 * 可直接保存的校区边界顶点（WGS84 近似坐标，与校区定位一致）。
 *
 * 数据来源（按优先级自动回退）：
 *   1. 全国离线建筑库（OpenStreetMap 离线索引，GCJ-02，含区县归属，无需网络与 Key）；
 *   2. 腾讯位置服务 AOI 边界查询（需 Key 开通高级付费能力）：按 POI ID 获取官方轮廓；
 *   3. OpenStreetMap Overpass API（免费公共镜像）：查询前 GCJ-02→WGS-84、返回后 WGS-84→GCJ-02；
 *   4. 地图同名地点范围估算（明确标记估算，供管理员核对调整）；
 * 均不可用时返回 404 并提示手动绘制或填写宽深生成矩形轮廓。
 *
 * 轮廓会做闭合去重、面积校验、面积最大外环选择与顶点抽稀（默认不超过 64 个顶点）。
 */
import { CAMPUS, OUTLINE } from './config.js';
import { placeAoi, placeSearch } from './tencent-map.js';
import { gcj02ToWgs84, wgs84ToGcj02 } from './geo-coords.js';
import { findLocalBuildings, regionByAdcode } from './building-index.js';

const METERS_PER_DEG = 111320;
const BUILDING_CATEGORY_RE = /商务楼宇|住宅|教育学校|文化场馆|政府机构|公司企业|园区|楼|大厦|场馆|学校|大学|学院|图书馆|体育馆|医院|中心|基地|酒店|写字楼/;

function clean(value, max) {
  return String(value ?? '').trim().slice(0, max);
}

function fail(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function parseLatLng(body) {
  const lat = Number(body?.lat);
  const lng = Number(body?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    throw fail('坐标无效');
  }
  return { lat, lng };
}

function localXY(refLat, refLng, lat, lng) {
  const cos = Math.max(0.05, Math.cos(refLat * Math.PI / 180));
  return {
    x: (lng - refLng) * METERS_PER_DEG * cos,
    y: (lat - refLat) * METERS_PER_DEG,
  };
}

function localToLatLng(refLat, refLng, x, y) {
  const cos = Math.max(0.05, Math.cos(refLat * Math.PI / 180));
  return {
    lat: refLat + y / METERS_PER_DEG,
    lng: refLng + x / (METERS_PER_DEG * cos),
  };
}

export function distanceMeters(a, b) {
  const cos = Math.max(0.05, Math.cos((Number(a.lat) + Number(b.lat)) / 2 * Math.PI / 180));
  const dx = (Number(b.lng) - Number(a.lng)) * METERS_PER_DEG * cos;
  const dy = (Number(b.lat) - Number(a.lat)) * METERS_PER_DEG;
  return Math.hypot(dx, dy);
}

function ringAreaM2(vertices) {
  if (!Array.isArray(vertices) || vertices.length < 3) return 0;
  const ref = vertices[0];
  let sum = 0;
  for (let i = 0; i < vertices.length; i += 1) {
    const p1 = localXY(ref.lat, ref.lng, vertices[i].lat, vertices[i].lng);
    const p2 = localXY(ref.lat, ref.lng, vertices[(i + 1) % vertices.length].lat, vertices[(i + 1) % vertices.length].lng);
    sum += p1.x * p2.y - p2.x * p1.y;
  }
  return Math.abs(sum) / 2;
}

function centroidOf(vertices) {
  const n = vertices.length;
  if (!n) return null;
  if (n < 3) {
    return {
      lat: vertices.reduce((sum, v) => sum + v.lat, 0) / n,
      lng: vertices.reduce((sum, v) => sum + v.lng, 0) / n,
    };
  }
  const ref = vertices[0];
  let area = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < n; i += 1) {
    const a = localXY(ref.lat, ref.lng, vertices[i].lat, vertices[i].lng);
    const b = localXY(ref.lat, ref.lng, vertices[(i + 1) % n].lat, vertices[(i + 1) % n].lng);
    const cross = a.x * b.y - b.x * a.y;
    area += cross;
    cx += (a.x + b.x) * cross;
    cy += (a.y + b.y) * cross;
  }
  if (Math.abs(area) < 1e-6) {
    return {
      lat: vertices.reduce((sum, v) => sum + v.lat, 0) / n,
      lng: vertices.reduce((sum, v) => sum + v.lng, 0) / n,
    };
  }
  const factor = 1 / (3 * area);
  return localToLatLng(ref.lat, ref.lng, cx * factor, cy * factor);
}

function pointInRing(point, vertices) {
  const ref = vertices[0];
  const p = localXY(ref.lat, ref.lng, point.lat, point.lng);
  const ring = vertices.map(v => localXY(ref.lat, ref.lng, v.lat, v.lng));
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const a = ring[i];
    const b = ring[j];
    const intersect = ((a.y > p.y) !== (b.y > p.y))
      && (p.x < (b.x - a.x) * (p.y - a.y) / ((b.y - a.y) || 1e-12) + a.x);
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointToRingDistanceM(point, vertices) {
  const ref = vertices[0];
  const p = localXY(ref.lat, ref.lng, point.lat, point.lng);
  const ring = vertices.map(v => localXY(ref.lat, ref.lng, v.lat, v.lng));
  let best = Infinity;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    let t = len2 > 0 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
    if (d < best) best = d;
  }
  return best;
}

function perpendicularDistanceMeters(point, start, end) {
  const ref = start;
  const p = localXY(ref.lat, ref.lng, point.lat, point.lng);
  const a = localXY(ref.lat, ref.lng, start.lat, start.lng);
  const b = localXY(ref.lat, ref.lng, end.lat, end.lng);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 <= 0) return Math.hypot(p.x - a.x, p.y - a.y);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function douglasPeucker(points, epsilonM) {
  if (points.length <= 2) return points.slice();
  let maxDist = -1;
  let index = 0;
  for (let i = 1; i < points.length - 1; i += 1) {
    const dist = perpendicularDistanceMeters(points[i], points[0], points[points.length - 1]);
    if (dist > maxDist) { maxDist = dist; index = i; }
  }
  if (maxDist <= epsilonM) return [points[0], points[points.length - 1]];
  const left = douglasPeucker(points.slice(0, index + 1), epsilonM);
  const right = douglasPeucker(points.slice(index), epsilonM);
  return left.slice(0, -1).concat(right);
}

/** 闭合去重并抽稀，保证顶点数不超过上限。 */
function cleanRing(raw, maxVertices = Math.min(OUTLINE.maxVertices, CAMPUS.maxPolygonVertices)) {
  const ring = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    const lat = Number(item?.lat);
    const lng = Number(item?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
    const prev = ring[ring.length - 1];
    if (prev && Math.abs(prev.lat - lat) < 1e-9 && Math.abs(prev.lng - lng) < 1e-9) continue;
    ring.push({ lat, lng });
  }
  if (ring.length > 1) {
    const first = ring[0];
    const last = ring[ring.length - 1];
    if (Math.abs(first.lat - last.lat) < 1e-9 && Math.abs(first.lng - last.lng) < 1e-9) ring.pop();
  }
  if (ring.length < 3) return [];
  const max = Math.max(3, Math.min(200, Number(maxVertices) || 64));
  if (ring.length <= max) return ring;
  let epsilon = 0.5;
  for (let i = 0; i < 14; i += 1) {
    const closed = ring.concat([ring[0]]);
    const simplified = douglasPeucker(closed, epsilon).slice(0, -1);
    if (simplified.length >= 3 && simplified.length <= max) return simplified;
    epsilon *= 1.8;
  }
  const step = Math.ceil(ring.length / max);
  return ring.filter((_, index) => index % step === 0).slice(0, max);
}

function normalizeName(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[\s()（）[\]【】·\-_—,，.。:：]/g, '');
}

const SOURCE_LABELS = Object.freeze({
  'tencent-aoi': '腾讯位置服务 AOI',
  'local-index': '离线建筑库（OpenStreetMap）',
  osm: 'OpenStreetMap',
  estimated: '地图数据估算',
});

function ringSizeM(ring) {
  const ref = ring[0];
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const v of ring) {
    const p = localXY(ref.lat, ref.lng, v.lat, v.lng);
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  return { widthM: Math.round(maxX - minX), depthM: Math.round(maxY - minY) };
}

function outlineShape({ title, buildingName, address, source, vertices }) {
  const ring = cleanRing(vertices);
  if (ring.length < 3) throw fail('匹配到的边界顶点不足，无法生成轮廓', 404);
  const areaM2 = Math.round(ringAreaM2(ring));
  if (areaM2 < 4) throw fail('匹配到的建筑轮廓面积过小', 404);
  const center = centroidOf(ring);
  const sourceLabel = SOURCE_LABELS[source] || SOURCE_LABELS.osm;
  return {
    title: clean(title || buildingName || '建筑物', 120),
    buildingName: clean(buildingName || title || '建筑物', 60),
    address: clean(address, 160),
    source,
    sourceLabel,
    estimated: source === 'estimated',
    vertices: ring,
    center: { lat: Number(center.lat.toFixed(7)), lng: Number(center.lng.toFixed(7)) },
    areaM2,
    sizeM: ringSizeM(ring),
    vertexCount: ring.length,
  };
}

/** 离线全国建筑库命中结果 → 标准轮廓对象（附带 Offline OSM 署名与归属区县）。 */
function localOutlineShape(hit, fallbackName = '') {
  const name = hit.name || fallbackName || '建筑物';
  const result = outlineShape({
    title: name,
    buildingName: name,
    address: '',
    source: 'local-index',
    vertices: hit.vertices,
  });
  result.estimated = false;
  result.osmId = hit.osmId;
  result.sourceDetail = 'OpenStreetMap 离线索引（已转 GCJ-02）';
  result.license = '© OpenStreetMap contributors（ODbL）';
  const region = hit.region || regionByAdcode(hit.adcode);
  if (region) {
    result.district = {
      adcode: region.adcode,
      province: region.province,
      city: region.city,
      district: region.district,
      label: region.label,
    };
  }
  return result;
}

/** 在指定 POI 位置附近做一次离线库建筑吸附（用于把腾讯 POI 坐标对齐到真实建筑轮廓）。 */
function localOutlineNear(point, { radiusM = OUTLINE.matchRadiusM, fallbackName = '' } = {}) {
  const hits = findLocalBuildings(point.lat, point.lng, {
    radiusM: Math.max(OUTLINE.matchRadiusM, radiusM), keyword: '', limit: 3,
  });
  if (!hits.length) return null;
  return localOutlineShape(hits[0], fallbackName);
}

/* ---------------- 地图数据估算轮廓（无官方 / OSM 轮廓时的兜底） ---------------- */

function convexHull(points) {
  const pts = points
    .map(p => ({ x: p.x, y: p.y }))
    .sort((a, b) => (a.x - b.x) || (a.y - b.y));
  if (pts.length <= 2) return pts;
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i -= 1) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/**
 * 凸包的最小面积外接旋转矩形（局部米制坐标），并四周外扩 paddingM。
 * 相比凸包直连，估算边界始终是规整的 4 顶点矩形，避免同名地点沿街分布时出现细长菱形。
 */
function minAreaRect(hull, paddingM) {
  const n = hull.length;
  if (n < 3) return null;
  let best = null;
  for (let i = 0; i < n; i += 1) {
    const a = hull[i];
    const b = hull[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;
    const ux = dx / len;
    const uy = dy / len;
    const vx = -uy;
    const vy = ux;
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const p of hull) {
      const u = p.x * ux + p.y * uy;
      const v = p.x * vx + p.y * vy;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    const w = maxU - minU;
    const h = maxV - minV;
    const area = w * h;
    if (!best || area < best.area) best = { area, ux, uy, vx, vy, minU, maxU, minV, maxV, w, h };
  }
  if (!best) return null;
  const corners = [
    [best.minU - paddingM, best.minV - paddingM],
    [best.maxU + paddingM, best.minV - paddingM],
    [best.maxU + paddingM, best.maxV + paddingM],
    [best.minU - paddingM, best.maxV + paddingM],
  ];
  return corners.map(([u, v]) => ({
    x: u * best.ux + v * best.vx,
    y: u * best.uy + v * best.vy,
  }));
}

/** 估算轮廓只吸纳标题与名称对应（互为前缀）的地点，排除「名称+店」等无关商铺，避免边界被拉长。 */
function estimateTitleMatches(nameNorm, title) {
  if (!nameNorm) return true;
  if (!title) return false;
  if (title === nameNorm || title.startsWith(nameNorm)) return true;
  return title.length >= 3 && nameNorm.startsWith(title);
}

/** 用地图同名地点范围估算一个可编辑的封闭轮廓（明确标记 estimated，不冒充官方轮廓）。 */
function estimateOutline({ name, center, candidates }) {
  const normName = normalizeName(name);
  const seen = new Set();
  const points = [];
  const addPoint = (lat, lng) => {
    const key = `${Number(lat).toFixed(6)},${Number(lng).toFixed(6)}`;
    if (seen.has(key)) return;
    seen.add(key);
    points.push({ lat: Number(lat), lng: Number(lng) });
  };
  addPoint(center.lat, center.lng);
  for (const item of Array.isArray(candidates) ? candidates.slice(0, 30) : []) {
    if (!item || !Number.isFinite(Number(item.lat)) || !Number.isFinite(Number(item.lng))) continue;
    if (!normName) { addPoint(item.lat, item.lng); continue; }
    const title = normalizeName(item.title);
    if (estimateTitleMatches(normName, title)) addPoint(item.lat, item.lng);
  }
  const ref = center;
  const local = points.map(p => localXY(ref.lat, ref.lng, p.lat, p.lng));
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of local) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  if (!Number.isFinite(minX)) { minX = 0; maxX = 0; minY = 0; maxY = 0; }
  const pad = OUTLINE.estimatePaddingM;
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  let vertices;
  if (local.length < 3 || spanX < 8 || spanY < 8) {
    /* 单点或点位过少：按配置默认宽深生成矩形轮廓，范围至少覆盖已有点位 + 外扩 */
    const halfW = Math.max(OUTLINE.estimateWidthM / 2, spanX / 2 + pad);
    const halfD = Math.max(OUTLINE.estimateDepthM / 2, spanY / 2 + pad);
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    vertices = [
      { x: cx - halfW, y: cy - halfD },
      { x: cx + halfW, y: cy - halfD },
      { x: cx + halfW, y: cy + halfD },
      { x: cx - halfW, y: cy + halfD },
    ].map(p => localToLatLng(ref.lat, ref.lng, p.x, p.y));
  } else {
    const rect = minAreaRect(convexHull(local), pad);
    vertices = (rect || []).map(p => localToLatLng(ref.lat, ref.lng, p.x, p.y));
    if (vertices.length < 3) {
      const halfW = Math.max(OUTLINE.estimateWidthM / 2, spanX / 2 + pad);
      const halfD = Math.max(OUTLINE.estimateDepthM / 2, spanY / 2 + pad);
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      vertices = [
        { x: cx - halfW, y: cy - halfD },
        { x: cx + halfW, y: cy - halfD },
        { x: cx + halfW, y: cy + halfD },
        { x: cx - halfW, y: cy + halfD },
      ].map(p => localToLatLng(ref.lat, ref.lng, p.x, p.y));
    }
  }
  const title = clean(name || '估算范围', 60) || '估算范围';
  return outlineShape({
    title,
    buildingName: title,
    address: '',
    source: 'estimated',
    vertices,
  });
}

let aoiBlockedUntil = 0;

/** 优先尝试腾讯 AOI；未授权、无轮廓或网络失败时返回 null 并记录原因。 */
async function tryTencentAoi(poiId, title, notes) {
  if (!poiId || Date.now() < aoiBlockedUntil) return null;
  try {
    const data = await placeAoi(poiId);
    const rings = data.rings
      .map(ring => cleanRing(ring))
      .filter(ring => ring.length >= 3)
      .sort((a, b) => ringAreaM2(b) - ringAreaM2(a));
    if (!rings.length) return null;
    return outlineShape({
      title: data.title || title,
      buildingName: data.title || title,
      address: data.address,
      source: 'tencent-aoi',
      vertices: rings[0],
    });
  } catch (err) {
    const message = err?.message || '查询失败';
    notes.push('腾讯 AOI：' + message);
    if (/未.*授权|未开启|权限|113|199/.test(message)) aoiBlockedUntil = Date.now() + 10 * 60 * 1000;
    return null;
  }
}

const overpassCache = new Map(); // `${lat},${lng},${radius}` -> { at, elements }

async function fetchOverpass(query, cacheKey = '') {
  if (cacheKey) {
    const hit = overpassCache.get(cacheKey);
    if (hit && Date.now() - hit.at < 5 * 60 * 1000) return hit.elements;
  }
  const urls = OUTLINE.overpassUrls;
  if (!urls.length) throw new Error('未配置 Overpass 镜像');
  const tasks = urls.map(async url => {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        Accept: 'application/json',
        'User-Agent': 'CodeJudge-BuildingOutline/1.0',
      },
      body: 'data=' + encodeURIComponent(query),
      signal: AbortSignal.timeout(OUTLINE.timeoutMs),
    });
    if (!response.ok) throw new Error('Overpass HTTP ' + response.status);
    const data = await response.json();
    if (!Array.isArray(data?.elements)) throw new Error('Overpass 响应格式异常');
    return data.elements;
  });
  try {
    const elements = await Promise.any(tasks);
    if (cacheKey) {
      if (overpassCache.size >= 40) {
        const oldest = overpassCache.keys().next().value;
        if (oldest !== undefined) overpassCache.delete(oldest);
      }
      overpassCache.set(cacheKey, { at: Date.now(), elements });
    }
    return elements;
  } catch {
    throw new Error('OpenStreetMap 查询暂不可用');
  }
}

function matchOsmElements(elements, center, name, radiusM) {
  const wanted = normalizeName(name);
  const candidates = [];
  for (const el of Array.isArray(elements) ? elements : []) {
    if (el?.type !== 'way' || !el.tags?.building || !Array.isArray(el.geometry) || el.geometry.length < 3) continue;
    const raw = el.geometry.map(p => ({ lat: Number(p.lat), lng: Number(p.lon ?? p.lng) }));
    const vertices = cleanRing(raw);
    if (vertices.length < 3) continue;
    const area = ringAreaM2(vertices);
    if (area < 4) continue;
    const tags = el.tags || {};
    const names = [tags.name, tags['name:zh'], tags['name:zh-Hans'], tags['addr:housename'], tags.official_name]
      .filter(Boolean).map(normalizeName);
    const nameMatch = wanted ? names.some(n => n && (n === wanted || n.includes(wanted) || wanted.includes(n))) : false;
    if (wanted && !nameMatch) continue;
    const centroid = centroidOf(vertices);
    const contains = pointInRing(center, vertices);
    const centroidDist = distanceMeters(center, centroid);
    const edgeDist = contains ? 0 : pointToRingDistanceM(center, vertices);
    const proximity = contains ? 0 : Math.min(centroidDist, edgeDist);
    if (!wanted && !contains && centroidDist > radiusM) continue;
    candidates.push({
      vertices, centroid, contains, nameMatch, area,
      score: (contains ? 0 : centroidDist) + (wanted ? 0 : 0),
      proximity,
    });
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => {
    if (a.nameMatch !== b.nameMatch) return a.nameMatch ? -1 : 1;
    if (a.contains !== b.contains) return a.contains ? -1 : 1;
    return a.proximity - b.proximity || b.area - a.area;
  });
  return candidates[0];
}

async function tryOsmOutline(center, name, radiusM, notes) {
  const radius = Math.round(radiusM);
  /* 校区 / 前端传入的是 GCJ-02；OpenStreetMap 为 WGS-84，查询与匹配前先转换，避免数百米偏移 */
  const wgsCenter = gcj02ToWgs84(center.lat, center.lng);
  const latKey = Number(wgsCenter.lat).toFixed(5);
  const lngKey = Number(wgsCenter.lng).toFixed(5);
  const query = `[out:json][timeout:${Math.max(3, Math.min(15, Math.round(OUTLINE.timeoutMs / 1000)))}];way["building"](around:${radius},${Number(wgsCenter.lat).toFixed(7)},${Number(wgsCenter.lng).toFixed(7)});out geom;`;
  try {
    const elements = await fetchOverpass(query, `${latKey},${lngKey},${radius}`);
    const hit = matchOsmElements(elements, wgsCenter, name, radiusM);
    if (!hit) return null;
    const tag = hit.vertices && elements.length ? elements.find(el => {
      if (el?.type !== 'way' || !el.tags?.building || !Array.isArray(el.geometry)) return false;
      const vs = cleanRing(el.geometry.map(p => ({ lat: Number(p.lat), lng: Number(p.lon ?? p.lng) })));
      return vs.length === hit.vertices.length && Math.abs(ringAreaM2(vs) - hit.area) < 1;
    })?.tags : null;
    const title = clean(tag?.name || tag?.['name:zh'] || name, 120) || '建筑物';
    const address = clean(tag?.['addr:full'] || [tag?.['addr:street'], tag?.['addr:housenumber']].filter(Boolean).join(' '), 160);
    /* OSM 返回的 WGS-84 顶点转回 GCJ-02，与腾讯 / 高德底图及校区坐标对齐 */
    const vertices = hit.vertices.map(v => {
      const g = wgs84ToGcj02(v.lat, v.lng);
      return { lat: Number(g.lat.toFixed(7)), lng: Number(g.lng.toFixed(7)) };
    });
    return outlineShape({
      title,
      buildingName: title,
      address,
      source: 'osm',
      vertices,
    });
  } catch (err) {
    notes.push('OSM：' + (err?.message || '查询失败'));
    return null;
  }
}

/** 建筑物候选检索（腾讯地点搜索，按建筑类别优先与距离排序）。 */
export async function searchBuildingCandidates(body = {}) {
  const center = parseLatLng(body);
  const keyword = clean(body?.keyword, 60);
  const radiusM = Math.max(20, Math.min(2000, Math.round(Number(body?.radiusM) || OUTLINE.searchRadiusM)));
  const limit = Math.max(1, Math.min(20, Math.round(Number(body?.limit) || 12)));
  /* 优先返回离线全国建筑库候选（无需网络、带区县归属）；剩余位置再由腾讯地点搜索补齐 */
  const localRows = findLocalBuildings(center.lat, center.lng, {
    radiusM, keyword, limit: Math.min(limit, 10),
  }).map(hit => {
    const region = hit.region || regionByAdcode(hit.adcode);
    return {
      id: 'local:' + hit.osmId,
      title: hit.name || '未命名建筑',
      address: region?.label || '离线建筑库',
      category: '离线建筑库',
      tel: '',
      lat: Number(hit.centroid.lat.toFixed(6)),
      lng: Number(hit.centroid.lng.toFixed(6)),
      province: region?.province || '',
      city: region?.city || '',
      district: region?.district || '',
      adcode: region?.adcode || hit.adcode || '',
      source: 'local-index',
      osmId: hit.osmId,
      areaM2: hit.areaM2,
      distanceM: hit.contains ? 0 : Math.round(distanceMeters(center, hit.centroid)),
      region: region || null,
    };
  });
  let remote = [];
  let remoteError = null;
  try {
    const rows = await placeSearch({
      lat: center.lat, lng: center.lng, keyword, radius: radiusM, limit: keyword ? Math.min(20, limit) : 20,
    });
    remote = rows.map(item => ({
      ...item,
      distanceM: Number.isFinite(Number(item.lat)) && Number.isFinite(Number(item.lng))
        ? Math.round(distanceMeters(center, { lat: item.lat, lng: item.lng })) : null,
    }));
    if (!keyword) remote = remote.filter(item => BUILDING_CATEGORY_RE.test(item.category || ''));
  } catch (err) {
    remoteError = err;
    if (!localRows.length) throw err;
  }
  /* 统一排序：名称相关度优先，其次距离；离线 / 在线来源不参与偏置，避免远处未命名离线建筑压过身边的同名地点 */
  const kwNorm = normalizeName(keyword);
  function candidateRank(item) {
    const title = normalizeName(item.title);
    let rel = 0;
    if (kwNorm) {
      if (title === kwNorm) rel = 0;
      else if (title.startsWith(kwNorm) || kwNorm.startsWith(title)) rel = 1;
      else if (title.includes(kwNorm) || kwNorm.includes(title)) rel = 2;
      else rel = 3;
    } else {
      const buildingLike = BUILDING_CATEGORY_RE.test(item.category || '') || item.source === 'local-index';
      if (!buildingLike) rel = 2;
      else if (item.source === 'local-index' && item.title === '未命名建筑') rel = 1;
    }
    return rel * 1e7 + (item.distanceM ?? 1e9);
  }
  const merged = [...localRows, ...remote].sort((a, b) => candidateRank(a) - candidateRank(b));
  const seen = new Set();
  const unique = [];
  for (const item of merged) {
    const titleKey = normalizeName(item.title);
    const dedupeKey = `${titleKey}|${Math.round((item.lat || 0) * 1e4)}|${Math.round((item.lng || 0) * 1e4)}`;
    if (titleKey && seen.has(dedupeKey)) continue;
    if (titleKey) seen.add(dedupeKey);
    /* 同名且相距 80 米以内的在线候选不重复展示离线库已有的建筑 */
    if (item.source !== 'local-index' && titleKey) {
      const dupLocal = localRows.some(local => normalizeName(local.title) === titleKey
        && distanceMeters(local, item) < 80);
      if (dupLocal) continue;
    }
    unique.push(item);
    if (unique.length >= limit) break;
  }
  if (remoteError && !unique.length) throw remoteError;
  return unique;
}

/**
 * 解析建筑物边界轮廓：
 *   - 传入 poiId 时先尝试腾讯 AOI，再按该点 / 名称匹配 OSM；
 *   - 传入 keyword / title 时先用名称搜索合适 POI 再匹配轮廓；
 *   - 均未提供时自动匹配起始点所在或最近的建筑物。
 */
export async function resolveBuildingOutline(body = {}) {
  const center = parseLatLng(body);
  const poiId = clean(body?.poiId, 64);
  const title = clean(body?.title, 120);
  const keyword = clean(body?.keyword, 60);
  const notes = [];
  const radiusM = Math.max(5, Math.min(2000, Math.round(Number(body?.radiusM) || OUTLINE.matchRadiusM)));

  /* 最高优先级：全国离线建筑库（OpenStreetMap 离线索引，GCJ-02，已含区县归属） */
  const localKeyword = keyword || title;
  const localRadius = localKeyword
    ? Math.min(2000, Math.max(radiusM, OUTLINE.searchRadiusM))
    : radiusM;
  const localHits = findLocalBuildings(center.lat, center.lng, {
    radiusM: localRadius, keyword: localKeyword, limit: 3,
  });
  if (localHits.length) return localOutlineShape(localHits[0], localKeyword);

  if (poiId) {
    const aoi = await tryTencentAoi(poiId, title || keyword, notes);
    if (aoi) return aoi;
    const name = title || keyword;
    const osm = await tryOsmOutline(center, name, name ? Math.min(2000, Math.max(radiusM, OUTLINE.matchRadiusM * 4)) : radiusM, notes);
    if (osm) return { ...osm, title: osm.title || title, buildingName: osm.buildingName || title };
  }

  const searchName = keyword || title;
  if (searchName) {
    /* 先通过腾讯地点搜索定位名称对应的 POI，尝试 AOI 与周边 OSM；搜索不可用时再按名称匹配当前位置附近 OSM */
    let candidates = [];
    try {
      candidates = await placeSearch({
        lat: center.lat, lng: center.lng, keyword: searchName, radius: OUTLINE.searchRadiusM, limit: 20,
      });
    } catch (err) {
      notes.push('腾讯地点搜索：' + (err?.message || '查询失败'));
    }
    const hit = candidates.find(item => item && Number.isFinite(Number(item.lat)) && Number.isFinite(Number(item.lng)));
    if (hit) {
      const hitCenter = { lat: hit.lat, lng: hit.lng };
      /* 地点搜索拿到准确坐标后，先在离线库里吸附实际建筑轮廓 */
      const snapped = localOutlineNear(hitCenter, { fallbackName: hit.title || searchName });
      if (snapped) return { ...snapped, address: snapped.address || hit.address || '' };
      const aoi = await tryTencentAoi(hit.id, hit.title || searchName, notes);
      if (aoi) return { ...aoi, address: aoi.address || hit.address };
      const searchRadius = Math.min(2000, Math.max(radiusM, OUTLINE.matchRadiusM * 4));
      const osm = await tryOsmOutline(hitCenter, hit.title || searchName, searchRadius, notes);
      if (osm) return { ...osm, address: osm.address || hit.address };
      const near = await tryOsmOutline(hitCenter, '', searchRadius, notes);
      if (near) return { ...near, title: hit.title || near.title, buildingName: hit.title || near.buildingName, address: near.address || hit.address };
      /* 无官方 / OSM 轮廓：按地图同名地点范围估算可编辑边界（明确标注估算） */
      const estimated = estimateOutline({ name: hit.title || searchName, center: hitCenter, candidates });
      return { ...estimated, address: hit.address || '' };
    }
    const nearOsm = await tryOsmOutline(center, searchName, Math.min(2000, Math.max(radiusM, OUTLINE.matchRadiusM * 4)), notes);
    if (nearOsm) return nearOsm;
  } else {
    /* 未提供名称：先匹配起始点所在 / 最近的 OSM 建筑 */
    const osm = await tryOsmOutline(center, '', radiusM, notes);
    if (osm) return osm;
    /* 再取附近建筑类 POI，逐个尝试 AOI 与 OSM 轮廓 */
    let candidates = [];
    try {
      candidates = await placeSearch({ lat: center.lat, lng: center.lng, keyword: '', radius: Math.min(200, OUTLINE.searchRadiusM), limit: 20 });
    } catch (err) {
      notes.push('腾讯地点搜索：' + (err?.message || '查询失败'));
    }
    const buildingish = candidates
      .filter(item => item && Number.isFinite(Number(item.lat)) && Number.isFinite(Number(item.lng)))
      .sort((a, b) => {
        const sa = BUILDING_CATEGORY_RE.test(a.category || '') ? 0 : 1;
        const sb = BUILDING_CATEGORY_RE.test(b.category || '') ? 0 : 1;
        if (sa !== sb) return sa - sb;
        return distanceMeters(center, { lat: a.lat, lng: a.lng }) - distanceMeters(center, { lat: b.lat, lng: b.lng });
      })
      .slice(0, 2);
    for (const item of buildingish) {
      const itemCenter = { lat: item.lat, lng: item.lng };
      const snapped = localOutlineNear(itemCenter, { fallbackName: item.title });
      if (snapped) return { ...snapped, address: snapped.address || item.address || '', buildingName: snapped.buildingName || item.title };
      const aoi = await tryTencentAoi(item.id, item.title, notes);
      if (aoi) return { ...aoi, address: aoi.address || item.address, buildingName: aoi.buildingName || item.title };
      const itemRadius = Math.min(2000, Math.max(radiusM, OUTLINE.matchRadiusM * 4));
      const itemOsm = await tryOsmOutline(itemCenter, item.title, itemRadius, notes);
      if (itemOsm) return { ...itemOsm, address: itemOsm.address || item.address, buildingName: itemOsm.buildingName || item.title };
      const near = await tryOsmOutline(itemCenter, '', itemRadius, notes);
      if (near) return { ...near, address: near.address || item.address, buildingName: near.buildingName || item.title };
    }
    if (candidates.length || buildingish.length) {
      const best = buildingish[0] || candidates.find(item => item && Number.isFinite(Number(item.lat)) && Number.isFinite(Number(item.lng)));
      if (best) {
        const estimated = estimateOutline({
          name: best.title || '',
          center: { lat: Number(best.lat), lng: Number(best.lng) },
          candidates,
        });
        return { ...estimated, address: best.address || '' };
      }
    }
  }
  const detail = notes.length ? `（${notes.slice(-2).join('；')}）` : '';
  throw fail(`未找到该建筑物的边界轮廓${detail}，请尝试输入更准确的建筑名称、在地图上手动绘制边界，或填写宽度与深度生成矩形轮廓`, 404);
}

/** 测试/诊断用：导出内部几何函数。 */
export function resetOutlineState() { aoiBlockedUntil = 0; overpassCache.clear(); }
export const __test = { cleanRing, ringAreaM2, centroidOf, matchOsmElements, simplifyCount: (ring, max) => cleanRing(ring, max).length };
