/**
 * 考试地理位置监控与反作弊（基于腾讯位置服务）。
 *
 * 能力：
 *   - IP 定位缓存：学生心跳携带的来源 IP 经腾讯位置服务解析为省市区/坐标；
 *     相同 IP 在缓存期内只请求一次，失败结果短缓存；本机/内网地址不请求外网。
 *   - 风险判定（仅作监考复核线索，不直接认定作弊）：
 *       · outside-campus：IP 位置距已配置校区超过阈值；
 *       · geo-jump：同一考生在考试期间 IP 位置跨城突变且距离超过阈值；
 *       · multi-location：同一账号多个在线设备来自相距较远的城市。
 *   - 监考汇总地图：把校区与考生位置合并为一张腾讯静态图（markers 多标记），
 *     仅管理员接口返回，不下发到学生端。
 *
 * 隐私边界：只使用服务端看到的请求来源 IP 与管理员主动配置的校区地址；
 * 不调用浏览器定位、不采集设备 GPS、不落盘精确坐标历史（仅内存缓存）。
 */
import net from 'node:net';
import { createGate } from './gate.js';
import { EXAM_GEO } from './config.js';
import { ipLocation, mapStatus, staticMapDataUrl } from './tencent-map.js';
import { readCampus } from './campus-location.js';

const ipCache = new Map();
const inflight = new Map();
const watchers = new Map();
const geoGate = createGate(EXAM_GEO.warmConcurrency);

const EARTH_RADIUS_KM = 6371;

function normalizeIp(value) {
  let ip = String(value ?? '').trim();
  if (!ip) return '';
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (ip.startsWith('[') && ip.endsWith(']')) ip = ip.slice(1, -1);
  const zone = ip.indexOf('%');
  if (zone > 0) ip = ip.slice(0, zone);
  return ip;
}

/** 本机 / 内网 / 保留地址：不做公网定位（局域网部署时所有学生都会落在这里）。 */
function ipKind(ip) {
  const family = net.isIP(ip);
  if (!family) return 'unknown';
  if (family === 4) {
    const [a, b] = ip.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127) return 'local';
    if (a === 172 && b >= 16 && b <= 31) return 'local';
    if (a === 192 && b === 168) return 'local';
    if (a === 169 && b === 254) return 'local';
    if (a === 100 && b >= 64 && b <= 127) return 'local';
    if (a >= 224) return 'local';
    return 'public';
  }
  const lower = ip.toLowerCase();
  if (lower === '::1' || lower === '::') return 'local';
  if (/^(fe8|fe9|fea|feb|fc|fd)/.test(lower)) return 'local';
  return 'public';
}

function emptyGeo(ip, status, label, extra = {}) {
  return { ip, status, label, province: '', city: '', district: '', adcode: '', lat: null, lng: null, source: 'tencent', ...extra };
}

function formatGeoLabel(geo) {
  const province = String(geo.province || '');
  const city = String(geo.city || '');
  const district = String(geo.district || '');
  const parts = [province];
  if (city && city !== province) parts.push(city);
  if (district && district !== city) parts.push(district);
  const label = parts.filter(Boolean).join('');
  return label || city || province || '未知位置';
}

function putCache(ip, ttl, data) {
  if (ipCache.size >= EXAM_GEO.ipCacheEntries && !ipCache.has(ip)) {
    const oldest = ipCache.keys().next().value;
    if (oldest !== undefined) ipCache.delete(oldest);
  }
  ipCache.delete(ip);
  ipCache.set(ip, { at: Date.now(), ttl, data });
}

function cached(ip) {
  const item = ipCache.get(ip);
  if (!item) return null;
  if (Date.now() - item.at >= item.ttl) {
    ipCache.delete(ip);
    return null;
  }
  return item.data;
}

/** 两点球面距离（公里）。 */
export function distanceKm(a, b) {
  const lat1 = Number(a?.lat);
  const lng1 = Number(a?.lng);
  const lat2 = Number(b?.lat);
  const lng2 = Number(b?.lng);
  if (![lat1, lng1, lat2, lng2].every(Number.isFinite)) return null;
  const rad = deg => deg * Math.PI / 180;
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * 解析 IP 地理位置（带缓存）。本机/内网/非法地址不发外网请求。
 * @returns {Promise<{ip:string,status:'ok'|'local'|'unknown'|'failed'|'unconfigured',label:string,
 *   province?:string,city?:string,district?:string,adcode?:string,lat?:number|null,lng?:number|null,reason?:string}>}
 */
export async function ipGeo(rawIp, { refresh = false } = {}) {
  const ip = normalizeIp(rawIp);
  if (!ip) return emptyGeo('', 'unknown', '无来源地址');
  const kind = ipKind(ip);
  if (kind === 'local') return emptyGeo(ip, 'local', '本机或局域网地址');
  if (kind === 'unknown') return emptyGeo(ip, 'unknown', '地址格式无效');
  if (!mapStatus().configured) return emptyGeo(ip, 'unconfigured', '未配置腾讯位置服务');
  if (!refresh) {
    const hit = cached(ip);
    if (hit) return hit;
  }
  if (inflight.has(ip)) return inflight.get(ip);

  const task = geoGate.run(async () => {
    try {
      const data = await ipLocation(ip);
      const geo = {
        ip,
        status: 'ok',
        source: 'tencent',
        province: data.province || '',
        city: data.city || '',
        district: data.district || '',
        adcode: data.adcode || '',
        lat: Number.isFinite(data.lat) ? data.lat : null,
        lng: Number.isFinite(data.lng) ? data.lng : null,
      };
      geo.label = formatGeoLabel(geo);
      putCache(ip, EXAM_GEO.ipCacheTtlMs, geo);
      return geo;
    } catch (error) {
      const failed = emptyGeo(ip, 'failed', '位置解析失败', { reason: error?.message || '解析失败' });
      putCache(ip, EXAM_GEO.ipFailTtlMs, failed);
      return failed;
    }
  }).finally(() => { inflight.delete(ip); });
  inflight.set(ip, task);
  return task;
}

/** 心跳路径的预热：只触发解析，不阻塞心跳响应。 */
export function warmIpGeo(rawIp) {
  return ipGeo(rawIp).catch(() => null);
}

function watcherKey(examId, uid) {
  return `${String(examId || '')}:${String(uid || '')}`;
}

function flagsOf(geo, campus, watcher) {
  const flags = [];
  if (geo.status === 'ok' && campus && Number.isFinite(Number(campus.lat)) && Number.isFinite(Number(campus.lng))) {
    const km = distanceKm(geo, campus);
    if (km !== null && km > EXAM_GEO.campusRadiusKm) {
      flags.push({
        code: 'outside-campus',
        label: '偏离校区',
        detail: `距校区约 ${Math.round(km)} 公里（${campus.name || '校区'}）`,
      });
    }
  }
  if (watcher && watcher.geo?.status === 'ok' && watcher.geo.ip === geo.ip) {
    for (const flag of watcher.flags || []) {
      if (!flags.some(item => item.code === flag.code)) flags.push({ ...flag });
    }
  }
  return flags;
}

function assessGeo(geo, { campus = readCampus(), watcher = null } = {}) {
  const flags = flagsOf(geo, campus, watcher);
  let distance = null;
  let withinCampus = null;
  if (geo.status === 'ok' && campus && Number.isFinite(Number(campus.lat)) && Number.isFinite(Number(campus.lng))) {
    distance = distanceKm(geo, campus);
    if (distance !== null) {
      distance = Math.round(distance * 10) / 10;
      withinCampus = distance <= EXAM_GEO.campusRadiusKm;
    }
  }
  return {
    ...geo,
    distanceKm: distance,
    withinCampus,
    campusName: campus?.name || '',
    flags,
    risk: flags.length > 0,
  };
}

function pruneWatchers() {
  if (watchers.size <= 10000) return;
  for (const [key, item] of watchers) {
    if (Date.now() - item.at > EXAM_GEO.jumpWindowMs) watchers.delete(key);
    if (watchers.size <= 5000) break;
  }
}

/**
 * 观察一次考生心跳来源 IP：更新每场考试的最近位置与地理风险标记。
 * 返回 { geo, flags, newFlags }；newFlags 只包含首次出现的风险，供调用方记一次监考线索。
 */
export async function observePresenceGeo({ examId, uid, ip, now = Date.now() } = {}) {
  if (!examId || !uid) return null;
  const geo = await ipGeo(ip);
  const campus = readCampus();
  const key = watcherKey(examId, uid);
  const prev = watchers.get(key) || null;

  if (geo.status !== 'ok') {
    const assessment = assessGeo(geo, { campus, watcher: null });
    if (!prev) watchers.set(key, { ip: geo.ip, geo, at: now, flags: [], notified: new Set() });
    return { geo: assessment, flags: [], newFlags: [] };
  }

  const flags = [];
  if (campus && Number.isFinite(Number(campus.lat)) && Number.isFinite(Number(campus.lng))) {
    const km = distanceKm(geo, campus);
    if (km !== null && km > EXAM_GEO.campusRadiusKm) {
      flags.push({
        code: 'outside-campus',
        label: '偏离校区',
        detail: `距校区约 ${Math.round(km)} 公里（${campus.name || '校区'}）`,
      });
    }
  }
  let jumpAt = 0;
  if (prev?.geo?.status === 'ok' && prev.geo.ip !== geo.ip && now - prev.at >= 0 && now - prev.at <= EXAM_GEO.jumpWindowMs) {
    const km = distanceKm(prev.geo, geo);
    if (km !== null && km > EXAM_GEO.jumpKm) {
      const from = prev.geo.city || prev.geo.label || prev.geo.ip;
      const to = geo.city || geo.label || geo.ip;
      flags.push({
        code: 'geo-jump',
        label: '位置跨城变化',
        detail: `约 ${Math.round(km)} 公里（${from} → ${to}）`,
      });
      jumpAt = now;
    }
  }
  /* 已发生的跨城位移在时间窗内保持可见，后续同一位置心跳不会把历史异常洗掉。 */
  if (!jumpAt && prev?.jumpAt && now - prev.jumpAt <= EXAM_GEO.jumpWindowMs) {
    jumpAt = prev.jumpAt;
    const old = (prev.flags || []).find(flag => flag.code === 'geo-jump');
    if (old) flags.push({ ...old });
  }
  const notified = new Set(prev?.notified || []);
  const newFlags = flags.filter(flag => !notified.has(flag.code));
  for (const flag of newFlags) notified.add(flag.code);
  watchers.set(key, { ip: geo.ip, geo, at: now, flags, notified, jumpAt });
  pruneWatchers();

  const assessment = assessGeo(geo, { campus, watcher: { ip: geo.ip, geo, flags } });
  return { geo: assessment, flags, newFlags };
}

/**
 * 给监考监控行补充地理位置与风险标记（不修改在线心跳存储）。
 */
export async function enrichMonitoringGeo(rows, examId = '') {
  if (!Array.isArray(rows) || !rows.length) return rows;
  const ips = new Set();
  for (const row of rows) {
    const p = row?.presence;
    if (!p) continue;
    for (const ip of [p.ip, ...(Array.isArray(p.ips) ? p.ips : [])]) {
      const norm = normalizeIp(ip);
      if (norm) ips.add(norm);
    }
  }
  if (ips.size) await Promise.all([...ips].map(ip => ipGeo(ip).catch(() => null)));
  const campus = readCampus();
  for (const row of rows) {
    const p = row?.presence;
    if (!p?.ip) { row.geo = null; continue; }
    const geo = await ipGeo(p.ip);
    const key = watcherKey(examId, row.uid);
    const watcher = watchers.get(key);
    const assessment = assessGeo(geo, {
      campus,
      watcher: watcher && watcher.ip === normalizeIp(p.ip) ? watcher : null,
    });
    if (Array.isArray(p.ips) && p.ips.length > 1 && geo.status === 'ok') {
      for (const otherIp of p.ips) {
        if (normalizeIp(otherIp) === normalizeIp(p.ip)) continue;
        const other = await ipGeo(otherIp);
        if (other.status !== 'ok') continue;
        const km = distanceKm(geo, other);
        if (km !== null && km > EXAM_GEO.jumpKm) {
          const detail = `同时在线设备相距约 ${Math.round(km)} 公里（${geo.city || geo.label} ↔ ${other.city || other.label}）`;
          if (!assessment.flags.some(flag => flag.code === 'multi-location')) {
            assessment.flags.push({ code: 'multi-location', label: '多端异地同时在线', detail });
          }
          break;
        }
      }
    }
    assessment.risk = assessment.flags.length > 0;
    row.geo = assessment;
  }
  return rows;
}

function fitMap(points) {
  if (!points.length) return null;
  const lats = points.map(p => Number(p.lat));
  const lngs = points.map(p => Number(p.lng));
  const minLat = Math.min(...lats), maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs), maxLng = Math.max(...lngs);
  const lat = (minLat + maxLat) / 2;
  const lng = (minLng + maxLng) / 2;
  const spanKm = Math.max(
    (maxLat - minLat) * 111,
    (maxLng - minLng) * 111 * Math.max(0.1, Math.cos(lat * Math.PI / 180)),
  );
  let zoom = EXAM_GEO.mapZoomMin;
  if (spanKm <= 1) zoom = 15;
  else if (spanKm <= 5) zoom = 13;
  else if (spanKm <= 20) zoom = 11;
  else if (spanKm <= 80) zoom = 9;
  else if (spanKm <= 300) zoom = 7;
  else if (spanKm <= 1000) zoom = 5;
  zoom = Math.max(EXAM_GEO.mapZoomMin, Math.min(EXAM_GEO.mapZoomMax, zoom));
  return { lat, lng, zoom };
}

function candidateLabel(index) {
  if (index < 26) return String.fromCharCode(65 + index);
  return String(index + 1);
}

/**
 * 生成监考位置汇总地图：校区（绿）+ 正常考生（蓝）+ 位置异常考生（红）。
 * 管理员接口专用；地图由服务端代理生成并缓存，学生端不接触 Key。
 */
export async function buildExamGeoMap(monitoring = [], { refresh = false } = {}) {
  const status = mapStatus();
  const campus = readCampus();
  const list = Array.isArray(monitoring) ? monitoring : [];
  const located = list
    .filter(row => row?.geo?.status === 'ok' && Number.isFinite(Number(row.geo.lat)) && Number.isFinite(Number(row.geo.lng)))
    .slice()
    .sort((a, b) => Number(!!b.geo.risk) - Number(!!a.geo.risk) || String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hans-CN'));
  const markers = [];
  if (campus && Number.isFinite(Number(campus.lat)) && Number.isFinite(Number(campus.lng))) {
    markers.push({
      kind: 'campus',
      name: campus.name || '校区',
      lat: Number(campus.lat),
      lng: Number(campus.lng),
      color: 'green',
      label: '',
      risk: false,
    });
  }
  const limit = Math.max(0, EXAM_GEO.maxMarkers - markers.length);
  const picked = located.slice(0, limit);
  picked.forEach((row, index) => {
    const risk = !!row.geo.risk;
    markers.push({
      kind: 'candidate',
      uid: row.uid || '',
      name: row.name || row.uid || '',
      lat: Number(row.geo.lat),
      lng: Number(row.geo.lng),
      color: risk ? 'red' : 'blue',
      label: candidateLabel(index),
      risk,
      city: row.geo.city || '',
      district: row.geo.district || '',
    });
  });

  const summary = {
    keyConfigured: status.configured,
    campus: campus ? {
      name: campus.name || '', address: campus.address || '',
      city: campus.city || '', district: campus.district || '', lat: campus.lat, lng: campus.lng,
    } : null,
    radiusKm: EXAM_GEO.campusRadiusKm,
    markers,
    mapped: picked.length,
    total: list.length,
    riskCount: picked.filter(row => row.geo?.risk).length,
    truncated: located.length > picked.length,
    generatedAt: Date.now(),
    signature: `${markers.map(m => `${m.kind === 'campus' ? 'c' : m.uid}:${Number(m.lat).toFixed(3)},${Number(m.lng).toFixed(3)}:${m.color}`).join('|')}|${EXAM_GEO.mapSize}`,
  };

  if (!status.configured) {
    return { ...summary, configured: false, mapImage: null, reason: 'no-key', mapError: '' };
  }
  if (!picked.length) {
    return { ...summary, configured: true, mapImage: null, reason: 'no-location', mapError: '' };
  }
  const fit = fitMap(markers);
  try {
    const mapImage = await staticMapDataUrl({
      markers: markers.map(m => ({ lat: m.lat, lng: m.lng, color: m.color, label: m.label })),
      center: { lat: fit.lat, lng: fit.lng },
      zoom: fit.zoom,
      size: EXAM_GEO.mapSize,
      refresh,
    });
    return { ...summary, configured: true, mapImage, reason: '', mapError: '' };
  } catch (error) {
    return { ...summary, configured: true, mapImage: null, reason: 'map-error', mapError: error?.message || '地图生成失败' };
  }
}

/** 清理某场考试（或不传时全部）的地理观察状态。 */
export function clearExamGeo(examId = '') {
  if (!examId) {
    watchers.clear();
    return;
  }
  const prefix = String(examId) + ':';
  for (const key of watchers.keys()) {
    if (key.startsWith(prefix)) watchers.delete(key);
  }
}

/** 测试或配置切换时重置定位缓存与观察状态。 */
export function resetExamGeoCache() {
  ipCache.clear();
  inflight.clear();
  watchers.clear();
}

/** 供测试与诊断：缓存与观察状态规模。 */
export function examGeoStats() {
  return { ipCache: ipCache.size, inflight: inflight.size, watchers: watchers.size };
}

export const GEO_FLAG_LABEL = Object.freeze({
  'outside-campus': '偏离校区',
  'geo-jump': '位置跨城变化',
  'multi-location': '多端异地同时在线',
});
