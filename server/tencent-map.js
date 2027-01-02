/**
 * 腾讯位置服务（https://lbs.qq.com/）服务端接入。
 *
 * 只做服务端调用，Key 不下发到浏览器、不写入日志与错误信息：
 *   - 环境变量 TENCENT_MAP_KEY 优先；
 *   - 否则读取 data/tencent-map.key（仅服务端可读，已被 .gitignore 忽略）。
 *
 * 提供能力：IP 定位、地址解析（地理编码）、实时天气、静态地图（返回 data URL）
 * 与交互地图高清快照（按视野返回 2 倍静态图二进制）。
 * 上游基地址可用 TENCENT_MAP_API_BASE 覆盖（测试或代理环境）；
 * 超时时间可用 TENCENT_MAP_TIMEOUT_MS 覆盖。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR, MAP } from './config.js';
import { openText, isSealed } from './vault.js';

const KEY_FILE = path.join(DATA_DIR, MAP.keyFile);

const STATIC_MAP_TTL_MS = MAP.staticTtlMs;
const STATIC_MAP_MAX_ENTRIES = MAP.staticMaxEntries;
const STATIC_MAP_MAX_BYTES = MAP.staticMaxBytes;
const DEFAULT_STATIC_SIZE = MAP.staticSize;
const DEFAULT_STATIC_ZOOM = MAP.staticZoom;
const ADDRESS_MAX_LENGTH = MAP.addressMaxLength;
const NAME_MAX_LENGTH = MAP.nameMaxLength;

function apiBase() {
  return MAP.apiBase;
}

function timeoutMs() {
  return MAP.timeoutMs;
}

/** 读取 Key；只返回来源与值，调用方不得把值写入响应或日志。 */
function readKey() {
  const fromEnv = String(process.env.TENCENT_MAP_KEY || '').trim();
  if (fromEnv) return { key: fromEnv, source: 'env' };
  try {
    const raw = readFileSync(KEY_FILE, 'utf8').trim();
    /* 新格式为 vault 加密（enc:v1:…），明文旧文件仍兼容读取 */
    const fromFile = raw ? (isSealed(raw) ? openText(raw).trim() : raw) : '';
    if (fromFile) return { key: fromFile, source: 'file' };
  } catch { /* 文件不存在按未配置处理 */ }
  return { key: '', source: 'none' };
}

/** 对外只暴露是否已配置与来源，不暴露 Key。 */
export function mapStatus() {
  const { key, source } = readKey();
  return { configured: !!key, source: key ? source : 'none' };
}

function cleanText(value, max) {
  return String(value ?? '').trim().slice(0, max);
}

function finiteNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function fail(message, status = 502, code = '') {
  return Object.assign(new Error(message), code ? { code } : {}, { status });
}

async function requestJson(pathname, params = {}) {
  const { key } = readKey();
  if (!key) throw fail('未配置腾讯位置服务 Key（设置 TENCENT_MAP_KEY 或 data/tencent-map.key）', 503, 'TENCENT_MAP_NO_KEY');

  const url = new URL(apiBase() + pathname);
  for (const [name, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && String(value) !== '') url.searchParams.set(name, String(value));
  }
  url.searchParams.set('key', key);

  let response;
  try {
    response = await fetch(url, {
      signal: AbortSignal.timeout(timeoutMs()),
      headers: { Accept: 'application/json' },
    });
  } catch (err) {
    const timeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    throw fail(timeout ? '腾讯位置服务请求超时' : '腾讯位置服务暂时不可用', 502, 'TENCENT_MAP_NETWORK');
  }

  let data = null;
  try { data = await response.json(); } catch { data = null; }
  if (!response.ok || !data || typeof data.status !== 'number') {
    throw fail(`腾讯位置服务返回异常（HTTP ${response.status}）`, 502, 'TENCENT_MAP_BAD_RESPONSE');
  }
  if (data.status !== 0) {
    throw fail('腾讯位置服务：' + cleanText(data.message || ('错误码 ' + data.status), 80), 400, 'TENCENT_MAP_ERROR');
  }
  /* 大多数接口把结果放在 result 中；地点搜索等接口直接返回顶层 data/count。 */
  return data.result || data;
}

/** IP 定位：返回省市区、行政区划代码与坐标。 */
export async function ipLocation(ip) {
  const result = await requestJson('/ws/location/v1/ip', { ip });
  const location = result.location || {};
  const ad = result.ad_info || {};
  return {
    country: cleanText(ad.nation, 40),
    province: cleanText(ad.province, 60),
    city: cleanText(ad.city, 60),
    district: cleanText(ad.district, 60),
    adcode: cleanText(ad.adcode, 12),
    lat: finiteNumber(location.lat),
    lng: finiteNumber(location.lng),
  };
}

/** 地址解析（地理编码）：把文本地址转换为坐标与行政区划。 */
export async function geocode(address, { region = '' } = {}) {
  const text = cleanText(address, ADDRESS_MAX_LENGTH);
  if (text.length < 2) throw fail('请输入完整地址', 400, 'TENCENT_MAP_ADDRESS');
  const result = await requestJson('/ws/geocoder/v1/', {
    address: text,
    region: cleanText(region, 20),
  });
  const location = result.location || {};
  const lat = finiteNumber(location.lat);
  const lng = finiteNumber(location.lng);
  if (lat === null || lng === null) throw fail('未找到该地址对应的位置', 400, 'TENCENT_MAP_NOT_FOUND');
  const comp = result.address_components || {};
  const ad = result.ad_info || {};
  return {
    title: cleanText(result.title, 120),
    address: text,
    lat,
    lng,
    province: cleanText(comp.province, 60),
    city: cleanText(comp.city, 60),
    district: cleanText(comp.district, 60),
    adcode: cleanText(ad.adcode, 12),
    reliability: finiteNumber(result.reliability) || 0,
    level: finiteNumber(result.level) || 0,
  };
}

/** 逆地理编码：把坐标解析为地址与行政区划（地图选点时补全地址）。 */
export async function reverseGeocode(lat, lng) {
  const latitude = finiteNumber(lat);
  const longitude = finiteNumber(lng);
  if (latitude === null || longitude === null || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    throw fail('坐标无效', 400, 'TENCENT_MAP_LOCATION');
  }
  const result = await requestJson('/ws/geocoder/v1/', {
    location: `${latitude},${longitude}`,
    get_poi: 0,
  });
  const comp = result.address_components || {};
  const ad = result.ad_info || {};
  const recommend = cleanText(result.formatted_addresses?.recommend, 120);
  const address = cleanText(result.address, 120) || recommend;
  return {
    title: cleanText(result.title, 120) || recommend || '',
    address,
    lat: latitude,
    lng: longitude,
    province: cleanText(comp.province, 60),
    city: cleanText(comp.city, 60),
    district: cleanText(comp.district, 60),
    adcode: cleanText(ad.adcode, 12),
  };
}

/** 地点搜索（周边）：用于建筑物候选检索；空关键词按周边全部 POI 返回。 */
export async function placeSearch({ lat, lng, keyword = '', radius = 300, limit = 10 } = {}) {
  const latNum = finiteNumber(lat);
  const lngNum = finiteNumber(lng);
  if (latNum === null || lngNum === null || Math.abs(latNum) > 90 || Math.abs(lngNum) > 180) {
    throw fail('坐标无效', 400, 'TENCENT_MAP_COORDS');
  }
  const r = Math.round(Number(radius));
  if (!Number.isFinite(r) || r < 10 || r > 50000) throw fail('搜索半径无效（10–50000 米）', 400, 'TENCENT_MAP_RADIUS');
  const size = Math.max(1, Math.min(20, Math.round(Number(limit)) || 10));
  const result = await requestJson('/ws/place/v1/search', {
    keyword: cleanText(keyword, 60),
    boundary: `nearby(${latNum},${lngNum},${r})`,
    page_size: size,
    orderby: '_distance',
  });
  const rows = Array.isArray(result.data) ? result.data : [];
  return rows.map(item => ({
    id: cleanText(item.id, 64),
    title: cleanText(item.title, 120),
    address: cleanText(item.address, 160),
    category: cleanText(item.category, 80),
    tel: cleanText(item.tel, 40),
    lat: finiteNumber(item.location?.lat),
    lng: finiteNumber(item.location?.lng),
    province: cleanText(item.ad_info?.province, 60),
    city: cleanText(item.ad_info?.city, 60),
    district: cleanText(item.ad_info?.district, 60),
  }));
}

/**
 * AOI 边界查询：按 POI ID 获取兴趣面轮廓（腾讯位置服务高级付费能力）。
 * 返回多边形外环（[lng, lat] 数组的数组）；未授权或无轮廓时抛出带说明的错误。
 */
export async function placeAoi(poiId) {
  const id = cleanText(poiId, 64);
  if (!/^[A-Za-z0-9_-]{4,64}$/.test(id)) throw fail('POI 标识无效', 400, 'TENCENT_MAP_POI');
  const result = await requestJson('/ws/place/v1/aoi', { id });
  const item = (Array.isArray(result.data) ? result.data : []).find(row => row?.polygon);
  if (!item) throw fail('该地点没有可用的 AOI 轮廓', 404, 'TENCENT_MAP_NO_AOI');
  const coordinates = Array.isArray(item.polygon.coordinates) ? item.polygon.coordinates : [];
  const rings = coordinates
    .map(ring => (Array.isArray(ring) ? ring : []).map(pt => {
      const lngNum = finiteNumber(Array.isArray(pt) ? pt[0] : pt?.lng);
      const latNum = finiteNumber(Array.isArray(pt) ? pt[1] : pt?.lat);
      return latNum === null || lngNum === null ? null : { lat: latNum, lng: lngNum };
    }).filter(Boolean))
    .filter(ring => ring.length >= 3);
  if (!rings.length) throw fail('该地点没有可用的 AOI 轮廓', 404, 'TENCENT_MAP_NO_AOI');
  return {
    title: cleanText(item.title, 120),
    address: cleanText(item.address, 160),
    lat: finiteNumber(item.location?.lat),
    lng: finiteNumber(item.location?.lng),
    rings,
  };
}

/** 实时天气：按行政区划代码查询。 */
export async function weather(adcode) {
  const code = cleanText(adcode, 12);
  if (!/^\d{6}$/.test(code)) throw fail('缺少有效的行政区划代码', 400, 'TENCENT_MAP_ADCODE');
  const result = await requestJson('/ws/weather/v1/', { adcode: code });
  const realtime = Array.isArray(result.realtime) ? result.realtime[0] : null;
  if (!realtime) throw fail('暂无该地区天气数据', 404, 'TENCENT_MAP_WEATHER');
  const infos = realtime.infos || {};
  return {
    province: cleanText(realtime.province, 60),
    city: cleanText(realtime.city, 60),
    district: cleanText(realtime.district, 60),
    adcode: cleanText(realtime.adcode || code, 12),
    updatedAt: cleanText(realtime.update_time, 40),
    weather: cleanText(infos.weather, 40),
    temperature: finiteNumber(infos.temperature),
    windDirection: cleanText(infos.wind_direction, 20),
    windPower: cleanText(infos.wind_power, 20),
    humidity: finiteNumber(infos.humidity),
    airPressure: finiteNumber(infos.air_pressure),
  };
}

const staticMapCache = new Map();

function cacheStaticMap(key, value) {
  const now = Date.now();
  for (const [itemKey, item] of staticMapCache) {
    if (now - item.at > STATIC_MAP_TTL_MS) staticMapCache.delete(itemKey);
  }
  while (staticMapCache.size >= STATIC_MAP_MAX_ENTRIES) {
    const oldest = staticMapCache.keys().next().value;
    staticMapCache.delete(oldest);
  }
  staticMapCache.set(key, { at: now, value });
}

/**
 * 静态地图：由服务端代取并转为 data URL，前端不需要接触 Key。
 * 仅接受有限范围内的坐标与受控尺寸，避免被当作任意图片代理。
 */
const MARKER_COLORS = new Set(['red', 'blue', 'green', 'purple', 'yellow', 'orange', 'pink', 'gray', 'black', 'white']);

function cleanMarker(marker) {
  const lat = finiteNumber(marker?.lat);
  const lng = finiteNumber(marker?.lng);
  if (lat === null || lng === null || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    throw fail('标记坐标无效', 400, 'TENCENT_MAP_COORDS');
  }
  const color = String(marker?.color || 'red').toLowerCase();
  const label = /^[A-Za-z0-9]{1,2}$/.test(String(marker?.label || '')) ? String(marker.label) : '';
  return { lat, lng, color: MARKER_COLORS.has(color) ? color : 'red', label };
}

/** 按标记点跨度推算合适的缩放级别（无显式 zoom 时使用）。 */
function autoZoom(points, minZoom, maxZoom) {
  if (!points.length) return maxZoom;
  const lats = points.map(p => p.lat), lngs = points.map(p => p.lng);
  const latMin = Math.min(...lats), latMax = Math.max(...lats);
  const lngMin = Math.min(...lngs), lngMax = Math.max(...lngs);
  const midLat = (latMin + latMax) / 2;
  const spanKm = Math.max(
    (latMax - latMin) * 111,
    (lngMax - lngMin) * 111 * Math.max(0.1, Math.cos(midLat * Math.PI / 180)),
  );
  let zoom = 4;
  if (spanKm <= 1) zoom = 15;
  else if (spanKm <= 5) zoom = 13;
  else if (spanKm <= 20) zoom = 11;
  else if (spanKm <= 80) zoom = 9;
  else if (spanKm <= 300) zoom = 7;
  else if (spanKm <= 1000) zoom = 5;
  return Math.max(minZoom, Math.min(maxZoom, zoom));
}

/**
 * 静态地图：由服务端代取并转为 data URL，前端不需要接触 Key。
 * 仅接受有限范围内的坐标与受控尺寸，避免被当作任意图片代理。
 * 支持传入多个 markers（最多 100 个）用于监考位置分布图；不传时保持单点行为。
 */
export async function staticMapDataUrl({
  lat, lng, zoom, size = '', markers = null, center = null, refresh = false, scale = undefined,
} = {}) {
  const hasMarkers = Array.isArray(markers);
  if (hasMarkers && (!markers.length || markers.length > 100)) {
    throw fail('标记数量应为 1–100 个', 400, 'TENCENT_MAP_MARKERS');
  }
  let points;
  if (hasMarkers) {
    points = markers.map(cleanMarker);
  } else {
    const latNum = finiteNumber(lat);
    const lngNum = finiteNumber(lng);
    if (latNum === null || lngNum === null || Math.abs(latNum) > 90 || Math.abs(lngNum) > 180) {
      throw fail('坐标无效', 400, 'TENCENT_MAP_COORDS');
    }
    points = [{ lat: latNum, lng: lngNum, color: 'red', label: '' }];
  }

  let centerLat;
  let centerLng;
  if (hasMarkers && center && finiteNumber(center.lat) !== null && finiteNumber(center.lng) !== null
    && Math.abs(finiteNumber(center.lat)) <= 90 && Math.abs(finiteNumber(center.lng)) <= 180) {
    centerLat = finiteNumber(center.lat);
    centerLng = finiteNumber(center.lng);
  } else if (hasMarkers) {
    centerLat = points.reduce((sum, p) => sum + p.lat, 0) / points.length;
    centerLng = points.reduce((sum, p) => sum + p.lng, 0) / points.length;
  } else {
    centerLat = points[0].lat;
    centerLng = points[0].lng;
  }

  const zoomNum = hasMarkers
    ? (zoom === undefined || zoom === null || !Number.isFinite(Number(zoom))
      ? autoZoom(points, 4, DEFAULT_STATIC_ZOOM)
      : Math.max(4, Math.min(18, Math.round(Number(zoom)))))
    : Math.max(5, Math.min(18, Math.round(Number(zoom) || DEFAULT_STATIC_ZOOM)));
  /*
   * 清晰度：scale=2 时腾讯按 size 的宽高各乘 2 返回图片（4–17 级缩放支持），
   * 页面上仍按 CSS 尺寸显示即可在高分屏 / 宽面板下保持清晰。
   */
  const requestedScale = Number(scale);
  let scaleNum = requestedScale === 1 || requestedScale === 2 ? requestedScale : Number(MAP.staticScale) || 2;
  if (scaleNum === 2 && zoomNum > 17) scaleNum = 1;
  const rawSize = /^(\d{2,4})\*(\d{2,4})$/.exec(String(size || DEFAULT_STATIC_SIZE));
  const sizeW = rawSize ? Number(rawSize[1]) : 0;
  const sizeH = rawSize ? Number(rawSize[2]) : 0;
  const sizeOk = sizeW >= 50 && sizeW <= 1680 && sizeH >= 50 && sizeH <= 1200
    && !(scaleNum === 2 && (sizeW > 900 || sizeH > 900));
  const dim = sizeOk ? `${sizeW}*${sizeH}` : DEFAULT_STATIC_SIZE;
  const cacheKey = hasMarkers
    ? `m|${points.map(p => `${p.lat.toFixed(3)},${p.lng.toFixed(3)},${p.color},${p.label}`).join(';')}|${centerLat.toFixed(3)},${centerLng.toFixed(3)}|${zoomNum}|${dim}|${scaleNum}`
    : `${points[0].lat.toFixed(3)},${points[0].lng.toFixed(3)},${zoomNum},${dim}|${scaleNum}`;
  const hit = refresh ? null : staticMapCache.get(cacheKey);
  if (hit && Date.now() - hit.at < STATIC_MAP_TTL_MS) return hit.value;

  const { key } = readKey();
  if (!key) throw fail('未配置腾讯位置服务 Key', 503, 'TENCENT_MAP_NO_KEY');

  const url = new URL(apiBase() + '/ws/staticmap/v2/');
  url.searchParams.set('center', `${centerLat},${centerLng}`);
  url.searchParams.set('zoom', String(zoomNum));
  url.searchParams.set('size', dim);
  url.searchParams.set('scale', String(scaleNum));
  for (const point of points) {
    const value = hasMarkers
      ? `size:mid|color:${point.color}${point.label ? '|label:' + point.label : ''}|${point.lat},${point.lng}`
      : `size:mid|color:red|${point.lat},${point.lng}`;
    url.searchParams.append('markers', value);
  }
  url.searchParams.set('key', key);

  let response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs()) });
  } catch (err) {
    const timeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    throw fail(timeout ? '静态地图请求超时' : '静态地图暂时不可用', 502, 'TENCENT_MAP_NETWORK');
  }
  const contentType = String(response.headers.get('content-type') || '').toLowerCase();
  if (!response.ok || !contentType.startsWith('image/')) {
    throw fail('静态地图返回异常', 502, 'TENCENT_MAP_BAD_MAP');
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (!buffer.length || buffer.length > STATIC_MAP_MAX_BYTES) {
    throw fail('静态地图体积异常', 502, 'TENCENT_MAP_BAD_MAP');
  }
  const dataUrl = `data:${contentType.split(';')[0]};base64,${buffer.toString('base64')}`;
  cacheStaticMap(cacheKey, dataUrl);
  return dataUrl;
}

const snapshotCache = new Map(); // key -> { buffer, contentType, at, bytes }
let snapshotBytes = 0;

function cleanSnapshotView({ lat, lng, zoom, width, height }) {
  const latNum = finiteNumber(lat);
  const lngNum = finiteNumber(lng);
  if (latNum === null || lngNum === null || Math.abs(latNum) > 85 || Math.abs(lngNum) > 180) {
    throw fail('坐标无效', 400, 'TENCENT_MAP_COORDS');
  }
  const zoomNum = finiteNumber(zoom);
  if (zoomNum === null) throw fail('缩放级别无效', 400, 'TENCENT_MAP_ZOOM');
  const z = Math.max(4, Math.min(18, Math.round(zoomNum)));
  const wNum = finiteNumber(width);
  const hNum = finiteNumber(height);
  if (wNum === null || hNum === null || wNum < 200 || hNum < 120 || wNum > 1600 || hNum > 1200) {
    throw fail('地图尺寸无效（宽 200–1600，高 120–1200）', 400, 'TENCENT_MAP_SIZE');
  }
  /*
   * 静态地图 scale=2 时腾讯接口对宽高有更严格限制（约 900×600）：
   * 超过时按宽高比等比缩小请求尺寸，输出仍是 2 倍图，
   * 前端铺满容器时由浏览器高质量缩放，仍明显清晰于 256 瓦片。
   */
  const scale = z <= 17 ? 2 : 1;
  const maxW = scale === 2 ? 900 : 1600;
  const maxH = scale === 2 ? 600 : 1200;
  let cssW = Math.round(wNum);
  let cssH = Math.round(hNum);
  if (cssW > maxW || cssH > maxH) {
    const factor = Math.min(maxW / cssW, maxH / cssH);
    cssW = Math.max(200, Math.round(cssW * factor));
    cssH = Math.max(120, Math.round(cssH * factor));
  }
  return { lat: latNum, lng: lngNum, zoom: z, width: cssW, height: cssH, scale };
}

/**
 * 高清交互地图快照：按当前视野中心 / 缩放 / 画布尺寸请求腾讯静态地图（优先 2 倍图），
 * 由服务端缓存后返回二进制图片。用于交互地图静止时替换 256 瓦片，提升低倍率与大尺寸清晰度。
 */
export async function staticMapSnapshot({ lat, lng, zoom, width, height } = {}) {
  const view = cleanSnapshotView({ lat, lng, zoom, width, height });
  const key = `${view.lat.toFixed(5)},${view.lng.toFixed(5)},${view.zoom},${view.width}x${view.height}@${view.scale}`;
  const now = Date.now();
  const hit = snapshotCache.get(key);
  if (hit && now - hit.at < MAP.snapshotTtlMs) {
    snapshotCache.delete(key);
    snapshotCache.set(key, hit);
    return { buffer: hit.buffer, contentType: hit.contentType, cached: true, width: view.width, height: view.height, zoom: view.zoom, scale: view.scale };
  }

  const { key: apiKey } = readKey();
  if (!apiKey) throw fail('未配置腾讯位置服务 Key', 503, 'TENCENT_MAP_NO_KEY');

  const url = new URL(apiBase() + '/ws/staticmap/v2/');
  url.searchParams.set('center', `${view.lat},${view.lng}`);
  url.searchParams.set('zoom', String(view.zoom));
  url.searchParams.set('size', `${view.width}*${view.height}`);
  url.searchParams.set('scale', String(view.scale));
  url.searchParams.set('key', apiKey);

  let response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs()) });
  } catch (err) {
    const timeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    throw fail(timeout ? '地图快照请求超时' : '地图快照暂时不可用', 502, 'TENCENT_MAP_NETWORK');
  }
  const contentType = String(response.headers.get('content-type') || '').toLowerCase();
  if (!response.ok || !contentType.startsWith('image/')) {
    throw fail('地图快照返回异常', 502, 'TENCENT_MAP_BAD_MAP');
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (!buffer.length || buffer.length > STATIC_MAP_MAX_BYTES) {
    throw fail('地图快照体积异常', 502, 'TENCENT_MAP_BAD_MAP');
  }
  if (snapshotCache.has(key)) {
    snapshotBytes -= snapshotCache.get(key).bytes || 0;
    snapshotCache.delete(key);
  }
  snapshotCache.set(key, { buffer, contentType, at: now, bytes: buffer.length });
  snapshotBytes += buffer.length;
  for (const [itemKey, item] of snapshotCache) {
    if (now - item.at > MAP.snapshotTtlMs) {
      snapshotCache.delete(itemKey);
      snapshotBytes -= item.bytes;
    }
  }
  while (snapshotCache.size > MAP.snapshotMaxEntries || snapshotBytes > MAP.snapshotCacheBytes) {
    const oldest = snapshotCache.keys().next().value;
    if (oldest === undefined || oldest === key) break;
    snapshotBytes -= snapshotCache.get(oldest).bytes;
    snapshotCache.delete(oldest);
  }
  return { buffer, contentType, cached: false, width: view.width, height: view.height, zoom: view.zoom, scale: view.scale };
}

/** 清空静态地图与高清快照缓存（测试与配置切换时使用）。 */
export function clearTencentMapCache() {
  staticMapCache.clear();
  snapshotCache.clear();
  snapshotBytes = 0;
}

export const LIMITS = {
  ADDRESS_MAX_LENGTH,
  NAME_MAX_LENGTH,
};
