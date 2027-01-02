/**
 * 腾讯位置服务（https://lbs.qq.com/）服务端接入。
 *
 * 只做服务端调用，Key 不下发到浏览器、不写入日志与错误信息：
 *   - 环境变量 TENCENT_MAP_KEY 优先；
 *   - 否则读取 data/tencent-map.key（仅服务端可读，已被 .gitignore 忽略）。
 *
 * 提供能力：IP 定位、地址解析（地理编码）、实时天气、静态地图（返回 data URL）。
 * 上游基地址可用 TENCENT_MAP_API_BASE 覆盖（测试或代理环境）；
 * 超时时间可用 TENCENT_MAP_TIMEOUT_MS 覆盖。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR, MAP } from './config.js';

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
    const fromFile = readFileSync(KEY_FILE, 'utf8').trim();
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
  return data.result || {};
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

/** 清空静态地图缓存（测试与配置切换时使用）。 */
export function clearTencentMapCache() {
  staticMapCache.clear();
}

export const LIMITS = {
  ADDRESS_MAX_LENGTH,
  NAME_MAX_LENGTH,
};
