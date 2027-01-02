/**
 * 考试地理位置监控与反作弊（腾讯位置服务 + 考生设备精确定位）。
 *
 * 能力：
 *   - IP 定位缓存：学生心跳携带的来源 IP 经腾讯位置服务解析为省市区/坐标；
 *     相同 IP 在缓存期内只请求一次，失败结果短缓存；本机/内网地址不请求外网。
 *   - 设备精确定位：考生端在考试期间经浏览器 Geolocation 上报高精度坐标与误差半径
 *     （仅在考试心跳中携带），服务端优先采用并按误差范围做保守判定：
 *       · 仅当「超出边界的距离 - 定位误差」仍超过阈值时才警告 / 自动交卷；
 *       · 定位误差过大时不做超距处置，避免在房间内被误判；
 *       · 未获得设备定位时回退到 IP 定位（原有行为）。
 *   - 边界形状：圆形（半径）、矩形（宽 × 深 + 旋转）、多边形（顶点）、
 *     建筑物（建筑轮廓，支持名称）；非圆形边界的警告 / 交卷距离按「超出边界」计算。
 *   - 风险与处置判定（支持多校区，按最近 / 所在的启用校区计算）：
 *       · outside-campus：超出最近校区允许范围 / 边界；
 *       · geo-jump：同一考生在考试期间位置跨区突变且距离超过阈值；
 *       · multi-location：同一账号多个在线设备来自相距较远的城市；
 *       · enforcement：超过警告距离 → warn；超过直接交卷距离 → submit。
 *   - 监考汇总地图：把全部启用校区与考生位置合并为一张腾讯静态图（2 倍高清、markers 多标记），
 *     仅管理员接口返回，不下发到学生端。
 *
 * 隐私边界：服务端只使用管理员配置的校区边界、来源 IP 与考生在考试期间主动上报的
 * 设备定位（不读取输入内容、不保存精确坐标历史，仅内存中保留最近状态）；定位数据不写入日志与导出。
 */
import net from 'node:net';
import { createGate } from './gate.js';
import { EXAM_GEO } from './config.js';
import { ipLocation, mapStatus, staticMapDataUrl } from './tencent-map.js';
import {
  readCampus, readActiveCampuses, effectiveRadiusM, effectiveWarnM, effectiveSubmitM, boundaryLabelOf,
  isPolygonBoundary,
} from './campus-location.js';

const ipCache = new Map();
const inflight = new Map();
const watchers = new Map();
const geoGate = createGate(EXAM_GEO.warmConcurrency);

const EARTH_RADIUS_KM = 6371;
const METERS_PER_DEG = 111320;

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

/* ---------------- 几何判定（圆形 / 矩形 / 多边形 / 建筑物） ---------------- */

/** 把经纬度转换为以 (refLat, refLng) 为原点的局部米制坐标（x 东、y 北）。 */
function localXY(refLat, refLng, lat, lng) {
  const cos = Math.max(0.05, Math.cos(refLat * Math.PI / 180));
  return {
    x: (lng - refLng) * METERS_PER_DEG * cos,
    y: (lat - refLat) * METERS_PER_DEG,
  };
}

/** 射线法判断点是否在多边形内（顶点按顺序首尾相连）。 */
export function pointInPolygon(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect = ((yi > y) !== (yj > y))
      && (x < (xj - xi) * (y - yi) / ((yj - yi) || 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function distancePointSegment(x, y, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 <= 0) return Math.hypot(x - ax, y - ay);
  let t = ((x - ax) * dx + (y - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
}

/**
 * 点与多边形边界的关系：inside 是否在内部；distanceM 在外部时为到最近边的距离，
 * 在内部时为 0（另给出到最近边的余量 clearanceM）。
 */
export function pointToPolygon(vertices, point) {
  if (!Array.isArray(vertices) || vertices.length < 3) return null;
  const lat = Number(point?.lat);
  const lng = Number(point?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const refLat = Number(vertices[0].lat);
  const refLng = Number(vertices[0].lng);
  if (!Number.isFinite(refLat) || !Number.isFinite(refLng)) return null;
  const ring = vertices.map(v => {
    const p = localXY(refLat, refLng, Number(v.lat), Number(v.lng));
    return [p.x, p.y];
  });
  const p = localXY(refLat, refLng, lat, lng);
  const inside = pointInPolygon(p.x, p.y, ring);
  let nearest = Infinity;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    nearest = Math.min(nearest, distancePointSegment(p.x, p.y, a[0], a[1], b[0], b[1]));
  }
  if (!Number.isFinite(nearest)) nearest = 0;
  return { inside, distanceM: inside ? 0 : nearest, clearanceM: inside ? nearest : 0 };
}

/** 单个校区对某点的判定（不含定位误差修正）。 */
export function evaluateCampus(campus, geo) {
  if (!campus || campus.enabled === false) return null;
  const lat = Number(geo?.lat);
  const lng = Number(geo?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (!Number.isFinite(Number(campus.lat)) || !Number.isFinite(Number(campus.lng))) return null;
  const boundaryType = campus.boundaryType || 'circle';
  const radiusM = effectiveRadiusM(campus);
  const warnM = effectiveWarnM(campus);
  const submitM = effectiveSubmitM(campus);
  const submitEnabled = submitM > 0;

  if (boundaryType === 'circle' || !isPolygonBoundary(campus)) {
    const km = distanceKm(geo, campus);
    if (km === null) return null;
    const centerDistanceM = km * 1000;
    const outsideDistanceM = Math.max(0, centerDistanceM - radiusM);
    const inside = centerDistanceM <= radiusM;
    const warnBufferM = Math.max(0, warnM - radiusM);
    const submitBufferM = submitEnabled ? Math.max(0, submitM - radiusM) : 0;
    let action = 'none';
    if (!inside) {
      if (submitEnabled && outsideDistanceM > submitBufferM) action = 'submit';
      else if (outsideDistanceM > warnBufferM) action = 'warn';
    }
    return {
      campus,
      boundaryType: 'circle',
      boundaryLabel: boundaryLabelOf('circle'),
      lat: Number(campus.lat),
      lng: Number(campus.lng),
      distanceM: centerDistanceM,
      centerDistanceM,
      outsideDistanceM,
      clearanceM: Math.max(0, radiusM - centerDistanceM),
      inside,
      within: inside,
      outside: !inside,
      radiusM,
      warnM,
      submitM,
      warnBufferM,
      submitBufferM,
      submitEnabled,
      action,
    };
  }

  const poly = pointToPolygon(campus.vertices, geo);
  if (!poly) return null;
  const centerKm = distanceKm(geo, campus);
  const centerDistanceM = centerKm === null ? 0 : centerKm * 1000;
  const outsideDistanceM = poly.distanceM;
  const inside = poly.inside;
  const warnBufferM = Math.max(0, warnM);
  const submitBufferM = submitEnabled ? submitM : 0;
  let action = 'none';
  if (!inside) {
    if (submitEnabled && outsideDistanceM > submitBufferM) action = 'submit';
    else if (outsideDistanceM > warnBufferM) action = 'warn';
  }
  return {
    campus,
    boundaryType,
    boundaryLabel: boundaryLabelOf(boundaryType),
    lat: Number(campus.lat),
    lng: Number(campus.lng),
    distanceM: outsideDistanceM,
    centerDistanceM,
    outsideDistanceM,
    clearanceM: poly.clearanceM,
    inside,
    within: inside,
    outside: !inside,
    radiusM,
    warnM,
    submitM,
    warnBufferM,
    submitBufferM,
    submitEnabled,
    action,
  };
}

/**
 * 定位误差修正：只有「超出距离 - 定位误差」仍超过阈值时才警告 / 交卷。
 * 未提供误差（IP 定位）时保持原有判定不变。
 */
export function applyPositionAccuracy(metrics, accuracyM) {
  if (!metrics) return metrics;
  if (!Number.isFinite(accuracyM) || accuracyM < 0) return metrics;
  const effectiveOutsideM = metrics.outsideDistanceM - accuracyM;
  let action = 'none';
  if (effectiveOutsideM > 0) {
    if (metrics.submitEnabled && effectiveOutsideM > metrics.submitBufferM) action = 'submit';
    else if (effectiveOutsideM > metrics.warnBufferM) action = 'warn';
  }
  return {
    ...metrics,
    accuracyM,
    effectiveOutsideM,
    confidentOutside: effectiveOutsideM > 0,
    uncertain: !metrics.inside && effectiveOutsideM <= 0,
    action,
  };
}

/** 距最近 / 所在的启用校区判定：距离、允许范围、警告距离、直接交卷距离与处置级别。 */
export function nearestCampus(geo, campuses = readActiveCampuses()) {
  if (!geo || geo.status !== 'ok' || geo.lat === null || geo.lng === null
    || !Number.isFinite(Number(geo.lat)) || !Number.isFinite(Number(geo.lng))) return null;
  let best = null;
  for (const campus of campuses || []) {
    if (!campus || campus.enabled === false) continue;
    const metrics = evaluateCampus(campus, geo);
    if (!metrics) continue;
    const score = metrics.inside ? 0 : metrics.outsideDistanceM;
    if (!best || score < best.score || (score === best.score && metrics.centerDistanceM < best.metrics.centerDistanceM)) {
      best = { metrics, score };
    }
  }
  if (!best) return null;
  const accuracyM = Number(geo.accuracyM);
  const metrics = Number.isFinite(accuracyM) && accuracyM >= 0
    ? applyPositionAccuracy(best.metrics, accuracyM)
    : best.metrics;
  return {
    ...metrics,
    km: metrics.centerDistanceM / 1000,
    distanceKm: metrics.centerDistanceM / 1000,
    accuracyM: Number.isFinite(accuracyM) && accuracyM >= 0 ? accuracyM : null,
  };
}

function formatKm(km) {
  if (km >= 100) return String(Math.round(km));
  if (km >= 10) return km.toFixed(1);
  return km.toFixed(2);
}

function campusLabel(campus) {
  return campus?.name || campus?.address || '校区';
}

function accuracySuffix(metrics) {
  return Number.isFinite(Number(metrics.accuracyM)) && Number(metrics.accuracyM) > 0
    ? `，定位精度 ±${Math.round(Number(metrics.accuracyM))} 米`
    : '';
}

function outsideDetail(metrics) {
  const distM = Math.round(metrics.distanceM);
  if (metrics.boundaryType && metrics.boundaryType !== 'circle') {
    return `位于“${campusLabel(metrics.campus)}”${metrics.boundaryLabel}边界外约 ${distM} 米（警告 ${metrics.warnM > 0 ? metrics.warnM + ' 米' : '超出即提醒'} · 交卷 ${metrics.submitM > 0 ? metrics.submitM + ' 米' : '不自动交卷'}${accuracySuffix(metrics)}）`;
  }
  return `距“${campusLabel(metrics.campus)}”约 ${formatKm(metrics.distanceKm)} 公里（约 ${distM} 米，允许 ${metrics.radiusM} 米${accuracySuffix(metrics)}）`;
}

/** 生成发给考生的提醒 / 自动交卷说明。 */
export function geoNotice(metrics) {
  if (!metrics || metrics.action === 'none') return '';
  const name = campusLabel(metrics.campus);
  const polygon = metrics.boundaryType && metrics.boundaryType !== 'circle';
  const distM = Math.round(polygon
    ? (Number.isFinite(metrics.effectiveOutsideM) && metrics.effectiveOutsideM > 0 ? metrics.effectiveOutsideM : metrics.outsideDistanceM)
    : metrics.distanceM);
  const acc = Number.isFinite(Number(metrics.accuracyM)) && Number(metrics.accuracyM) > 0
    ? `（定位精度 ±${Math.round(Number(metrics.accuracyM))} 米）` : '';
  const where = polygon
    ? `当前位置超出“${name}”${metrics.boundaryLabel}边界约 ${distM} 米${acc}`
    : `当前位置距“${name}”约 ${distM} 米${acc}`;
  if (metrics.action === 'submit') {
    return `${where}，已超过直接交卷距离（${metrics.submitM} 米），本场考试已自动交卷。如有异议请联系监考老师。`;
  }
  return `${where}，已超过校区警告距离（${metrics.warnM} 米），请尽快返回校区，否则超出 ${metrics.submitM > 0 ? metrics.submitM + ' 米将自动交卷' : '规定范围将按考试规则处理'}。`;
}

function flagsOf(geo, metrics, watcher) {
  const flags = [];
  if (geo.status === 'ok' && metrics?.outside) {
    flags.push({
      code: 'outside-campus',
      label: '偏离校区',
      detail: outsideDetail(metrics),
    });
  }
  if (watcher && watcher.geo?.status === 'ok' && watcher.geo.ip === geo.ip) {
    for (const flag of watcher.flags || []) {
      if (!flags.some(item => item.code === flag.code)) flags.push({ ...flag });
    }
  }
  return flags;
}

function assessGeo(geo, { metrics = null, watcher = null } = {}) {
  const m = metrics || nearestCampus(geo);
  const flags = flagsOf(geo, m, watcher);
  const distanceKm = m ? Math.round(m.centerDistanceM / 10) / 100 : null;
  const accuracyM = Number.isFinite(Number(m?.accuracyM))
    ? Number(m.accuracyM)
    : (Number.isFinite(Number(geo.accuracyM)) ? Number(geo.accuracyM) : null);
  return {
    ...geo,
    source: geo.source || 'tencent',
    accuracyM,
    distanceKm,
    distanceM: m ? Math.round(m.distanceM) : null,
    centerDistanceM: m ? Math.round(m.centerDistanceM) : null,
    outsideDistanceM: m ? Math.round(m.outsideDistanceM) : null,
    effectiveOutsideM: m && Number.isFinite(Number(m.effectiveOutsideM)) ? Math.round(m.effectiveOutsideM) : null,
    allowedM: m ? m.radiusM : null,
    warnM: m ? m.warnM : null,
    submitM: m ? m.submitM : null,
    withinCampus: m ? m.inside : null,
    confidentOutside: m && typeof m.confidentOutside === 'boolean' ? m.confidentOutside : (m ? m.outside : null),
    uncertain: !!(m && m.uncertain),
    boundaryType: m?.boundaryType || null,
    boundaryLabel: m?.boundaryLabel || '',
    buildingName: m?.campus?.buildingName || '',
    campusId: m?.campus?.id || '',
    campusName: m?.campus?.name || '',
    flags,
    risk: flags.length > 0,
    action: m ? m.action : 'none',
  };
}

function pruneWatchers() {
  if (watchers.size <= 10000) return;
  for (const [key, item] of watchers) {
    if (Date.now() - item.at > EXAM_GEO.jumpWindowMs) watchers.delete(key);
    if (watchers.size <= 5000) break;
  }
}

/** 校验并规整考生设备上报的定位；误差过大或非法时返回 null。 */
export function normalizePosition(position) {
  if (!position || typeof position !== 'object') return null;
  const lat = Number(position.lat);
  const lng = Number(position.lng);
  const accuracy = Number(position.accuracy);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  if (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > 100000) return null;
  if (accuracy > EXAM_GEO.positionMaxAccuracyM) return null;
  return { lat, lng, accuracyM: Math.round(accuracy * 10) / 10 };
}

/**
 * 观察一次考生心跳（来源 IP + 可选的设备精确定位）：更新每场考试的最近位置、
 * 地理风险标记与超距处置。
 * 返回 { geo, flags, newFlags, enforcement }；newFlags 只包含首次出现的风险，
 * enforcement.action 为 none / warn / submit，供调用方执行提醒或强制交卷。
 */
export async function observePresenceGeo({ examId, uid, ip, now = Date.now(), position = null } = {}) {
  if (!examId || !uid) return null;
  const ipNorm = normalizeIp(ip);
  const pos = normalizePosition(position);
  let geo;
  let positionRejected = '';
  if (pos) {
    geo = {
      ip: ipNorm, status: 'ok', source: 'device', label: '设备定位',
      province: '', city: '', district: '', adcode: '',
      lat: pos.lat, lng: pos.lng, accuracyM: pos.accuracyM,
    };
  } else if (position !== null && position !== undefined) {
    const rawAcc = Number(position?.accuracy);
    positionRejected = Number.isFinite(rawAcc) && rawAcc > EXAM_GEO.positionMaxAccuracyM ? 'low-accuracy' : 'invalid';
    /* 有设备定位但精度不足：不用 IP 结果代替做超距处置，避免室内被误判 */
    geo = {
      ip: ipNorm, status: 'ok', source: 'device', label: '设备定位精度不足',
      province: '', city: '', district: '', adcode: '',
      lat: null, lng: null, accuracyM: Number.isFinite(rawAcc) ? rawAcc : null, lowAccuracy: true,
    };
  } else {
    geo = await ipGeo(ip);
  }
  const campuses = readActiveCampuses();
  const key = watcherKey(examId, uid);
  const prev = watchers.get(key) || null;

  if (geo.status !== 'ok') {
    const assessment = assessGeo(geo, { metrics: null, watcher: null });
    if (!prev) watchers.set(key, { ip: geo.ip, geo, at: now, flags: [], notified: new Set() });
    return { geo: assessment, flags: [], newFlags: [], enforcement: { action: 'none' } };
  }
  if (geo.lowAccuracy) {
    const assessment = assessGeo(geo, { metrics: null, watcher: null });
    if (!prev) watchers.set(key, { ip: geo.ip, geo, at: now, flags: [], notified: new Set() });
    return {
      geo: { ...assessment, positionRejected },
      flags: [],
      newFlags: [],
      enforcement: { action: 'none' },
    };
  }

  const metrics = nearestCampus(geo, campuses);
  const flags = [];
  if (metrics?.outside) {
    flags.push({
      code: 'outside-campus',
      label: '偏离校区',
      detail: outsideDetail(metrics),
    });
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

  const assessment = assessGeo(geo, { metrics, watcher: { ip: geo.ip, geo, flags } });
  const action = metrics?.action || 'none';
  const enforcement = {
    action,
    distanceM: metrics ? Math.round(metrics.distanceM) : null,
    outsideDistanceM: metrics ? Math.round(metrics.outsideDistanceM) : null,
    effectiveOutsideM: metrics && Number.isFinite(Number(metrics.effectiveOutsideM)) ? Math.round(metrics.effectiveOutsideM) : null,
    accuracyM: metrics && Number.isFinite(Number(metrics.accuracyM)) ? metrics.accuracyM : null,
    source: geo.source,
    boundaryType: metrics?.boundaryType || 'circle',
    radiusM: metrics ? metrics.radiusM : null,
    warnM: metrics ? metrics.warnM : null,
    submitM: metrics ? metrics.submitM : null,
    campusId: metrics?.campus?.id || '',
    campusName: campusLabel(metrics?.campus || null),
    message: geoNotice(metrics),
  };
  return { geo: assessment, flags, newFlags, enforcement };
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
  const campuses = readActiveCampuses();
  for (const row of rows) {
    const p = row?.presence;
    if (!p?.ip) { row.geo = null; continue; }
    const key = watcherKey(examId, row.uid);
    const watcher = watchers.get(key);
    const watcherGeo = watcher && watcher.ip === normalizeIp(p.ip) && watcher.geo?.source === 'device'
      ? watcher.geo : null;
    /* 考生设备上报的高精度定位优先于 IP 定位；watcher 中保留最近一次设备定位结果 */
    const geo = watcherGeo || await ipGeo(p.ip);
    const metrics = nearestCampus(geo, campuses);
    const assessment = assessGeo(geo, {
      metrics,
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
 * 生成监考位置汇总地图：全部启用校区（绿）+ 正常考生（蓝）+ 位置异常考生（红）。
 * 管理员接口专用；地图由服务端代理生成并缓存，学生端不接触 Key。
 */
export async function buildExamGeoMap(monitoring = [], { refresh = false } = {}) {
  const status = mapStatus();
  const campuses = readActiveCampuses();
  const primary = readCampus();
  const list = Array.isArray(monitoring) ? monitoring : [];
  const located = list
    .filter(row => row?.geo?.status === 'ok' && Number.isFinite(Number(row.geo.lat)) && Number.isFinite(Number(row.geo.lng)))
    .slice()
    .sort((a, b) => Number(!!b.geo.risk) - Number(!!a.geo.risk) || String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hans-CN'));
  const markers = [];
  for (const campus of campuses.slice(0, EXAM_GEO.maxMarkers)) {
    if (!Number.isFinite(Number(campus.lat)) || !Number.isFinite(Number(campus.lng))) continue;
    markers.push({
      kind: 'campus',
      id: campus.id || '',
      name: campus.name || campus.address || '校区',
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

  const primaryActive = campuses.find(c => c.id === primary?.id) || campuses[0] || null;
  const campusSummary = c => ({
    id: c.id || '',
    name: c.name || '',
    address: c.address || '',
    city: c.city || '',
    district: c.district || '',
    lat: c.lat,
    lng: c.lng,
    boundaryType: c.boundaryType || 'circle',
    boundaryLabel: boundaryLabelOf(c.boundaryType || 'circle'),
    buildingName: c.buildingName || '',
    radiusM: effectiveRadiusM(c),
    warnM: effectiveWarnM(c),
    submitM: effectiveSubmitM(c),
  });
  const summary = {
    keyConfigured: status.configured,
    campus: primaryActive ? campusSummary(primaryActive) : (primary ? campusSummary(primary) : null),
    campuses: campuses.map(campusSummary),
    radiusKm: primaryActive ? Math.round(effectiveRadiusM(primaryActive) / 10) / 100 : EXAM_GEO.campusRadiusKm,
    markers,
    mapped: picked.length,
    total: list.length,
    riskCount: picked.filter(row => row.geo?.risk).length,
    truncated: located.length > picked.length,
    generatedAt: Date.now(),
    signature: `${markers.map(m => `${m.kind === 'campus' ? 'c' + (m.id || '') : m.uid}:${Number(m.lat).toFixed(3)},${Number(m.lng).toFixed(3)}:${m.color}`).join('|')}|${EXAM_GEO.mapSize}`,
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
