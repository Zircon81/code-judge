/**
 * 全国离线建筑轮廓库（OpenStreetMap 离线索引）+ 离线区县对应表运行时查询。
 *
 * 数据目录默认 data/building-index（由 tools/fetch-regions.mjs 与 tools/build-building-index.py 生成）：
 *   manifest.json                 索引元信息（瓦片级别、建筑总数、区县归属统计）
 *   tiles/{x}/{y}.json.gz         z=12 瓦片分片，每个建筑包含 OSM ID、名称、区县 adcode、面积与 GCJ-02 顶点
 *   districts/regions.json        全国省 / 市 / 区县三级表（adcode、名称、中心点）
 *
 * 运行时只读小文件并按 LRU 缓存瓦片；索引缺失或未启用时自动跳过，不影响在线数据源回退。
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';
import { BUILDING_INDEX } from './config.js';

const METERS_PER_DEG = 111320;
const TILE_RADIUS = 1;
const MAX_TILE_CACHE_CHECK_MS = 30000;

let manifestCache = null;
let regionsCache = null;
const tileCache = new Map();

function indexDir() {
  return BUILDING_INDEX.dir;
}

function manifestPath() {
  return path.join(indexDir(), 'manifest.json');
}

function regionsPath() {
  return path.join(indexDir(), 'districts', 'regions.json');
}

function safeJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function loadManifest() {
  if (!BUILDING_INDEX.enabled) return null;
  const file = manifestPath();
  if (!existsSync(file)) return null;
  try {
    const mtime = statSync(file).mtimeMs;
    if (manifestCache && manifestCache.mtime === mtime) return manifestCache.data;
    const data = safeJson(file);
    manifestCache = data ? { mtime, data } : null;
    if (manifestCache) {
      /* 数据更新后丢弃旧瓦片与区县缓存 */
      tileCache.clear();
      regionsCache = null;
    }
    return data;
  } catch {
    return null;
  }
}

function loadRegions() {
  if (regionsCache) return regionsCache;
  const data = safeJson(regionsPath());
  if (!data) return null;
  const byCode = new Map();
  const flat = [];
  for (const prov of Array.isArray(data.provinces) ? data.provinces : []) {
    for (const city of Array.isArray(prov.cities) ? prov.cities : []) {
      for (const dist of Array.isArray(city.districts) ? city.districts : []) {
        const adcode = String(dist.adcode || '');
        if (!adcode) continue;
        const syntheticCity = city.synthetic || city.name === prov.name || /^(北京|上海|天津|重庆)(城区|郊县)$/.test(city.name || '');
        const cityName = syntheticCity ? '' : (city.name || '');
        const entry = {
          adcode,
          name: dist.name || '',
          province: prov.name || '',
          city: cityName,
          district: dist.name || '',
          cityCode: city.adcode || '',
          provinceCode: prov.adcode || '',
          center: Array.isArray(dist.center) ? dist.center : null,
          label: [prov.name, cityName, dist.name].filter(Boolean).join(' '),
        };
        byCode.set(adcode, entry);
        flat.push(entry);
      }
    }
  }
  regionsCache = {
    raw: data,
    byCode,
    flat,
    counts: {
      provinces: data.counts?.provinces ?? (data.provinces || []).length,
      cities: data.counts?.cities ?? 0,
      districts: data.counts?.districts ?? flat.length,
    },
  };
  return regionsCache;
}

/** 按 adcode 查询区县信息（省 / 市 / 区县全称与中心点）。 */
export function regionByAdcode(adcode) {
  const code = String(adcode || '').trim();
  if (!code) return null;
  const regions = loadRegions();
  return regions?.byCode.get(code) || null;
}

/** 按省 / 市 / 区县名称或 adcode 搜索离线区县表（最多 limit 条）。 */
export function searchRegions(keyword, limit = 20) {
  const regions = loadRegions();
  if (!regions) return [];
  const kw = String(keyword || '').trim().toLowerCase();
  if (!kw) return regions.flat.slice(0, Math.max(1, limit)).map(r => ({ ...r, center: r.center }));
  const rows = [];
  for (const item of regions.flat) {
    const hay = `${item.adcode} ${item.province} ${item.city} ${item.district} ${item.label}`.toLowerCase();
    if (!hay.includes(kw)) continue;
    rows.push({ ...item });
    if (rows.length >= limit) break;
  }
  return rows;
}

/** 离线建筑库与区县表运行状态（后台展示、回归断言使用）。 */
export function buildingIndexStatus() {
  const enabled = BUILDING_INDEX.enabled;
  if (!enabled) {
    return { enabled: false, ready: false, message: '离线建筑库已禁用（PYEXAM_BUILDING_INDEX_ENABLED=0）' };
  }
  const manifest = loadManifest();
  if (!manifest) {
    return {
      enabled: true,
      ready: false,
      message: '离线建筑库尚未构建：请运行 tools/fetch-regions.mjs 与 tools/build-building-index.py',
    };
  }
  const regions = loadRegions();
  const districts = manifest.districts || {};
  const sizeMB = Number(manifest.compressedBytes || 0) / 1048576;
  return {
    enabled: true,
    ready: true,
    format: manifest.format || '',
    generatedAt: manifest.generatedAt || '',
    tileZoom: manifest.tileZoom || 12,
    tileCount: manifest.tileCount || 0,
    buildingCount: manifest.buildingCount || 0,
    compressedBytes: manifest.compressedBytes || 0,
    sizeMB: Number(sizeMB.toFixed(2)),
    source: manifest.source || null,
    regions: {
      ready: !!regions,
      provinces: regions?.counts.provinces ?? districts.provinces ?? 0,
      cities: regions?.counts.cities ?? districts.cities ?? 0,
      districts: regions?.counts.districts ?? districts.districts ?? 0,
      boundaryDistricts: districts.boundaryDistricts || 0,
      districtsWithBuildings: districts.districtsWithBuildings || 0,
      mappedBuildings: districts.mappedBuildings || 0,
      unmappedBuildings: districts.unmappedBuildings || 0,
      tableSource: districts.source || '',
      districtsWithBuildingsOfTotal: `${districts.districtsWithBuildings || 0}/${regions?.counts.districts ?? districts.districts ?? 0}`,
    },
  };
}

function tilePosition(lat, lng, zoom) {
  const n = 2 ** zoom;
  const lngRad = lat * Math.PI / 180;
  const x = Math.floor((lng + 180) / 360 * n);
  const y = Math.floor((1 - Math.log(Math.tan(lngRad) + 1 / Math.cos(lngRad)) / Math.PI) / 2 * n);
  return {
    x: Math.max(0, Math.min(n - 1, x)),
    y: Math.max(0, Math.min(n - 1, y)),
  };
}

function parseTile(json) {
  const buildings = [];
  for (const row of Array.isArray(json?.b) ? json.b : []) {
    if (!Array.isArray(row) || row.length < 5) continue;
    const [osmId, name, adcode, area, flat] = row;
    if (!Array.isArray(flat) || flat.length < 6) continue;
    let minLng = Infinity, maxLng = -Infinity, minLat = Infinity, maxLat = -Infinity;
    for (let i = 0; i + 1 < flat.length; i += 2) {
      const lng = Number(flat[i]);
      const lat = Number(flat[i + 1]);
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
    if (!Number.isFinite(minLng) || !Number.isFinite(minLat)) continue;
    buildings.push({
      osmId,
      name: String(name || ''),
      adcode: String(adcode || ''),
      areaM2: Number(area) || 0,
      flat,
      bbox: [minLng, minLat, maxLng, maxLat],
    });
  }
  return buildings;
}

function loadTile(x, y) {
  const key = `${x}/${y}`;
  if (tileCache.has(key)) {
    const hit = tileCache.get(key);
    tileCache.delete(key);
    tileCache.set(key, hit);
    return hit;
  }
  const file = path.join(indexDir(), 'tiles', String(x), `${y}.json.gz`);
  if (!existsSync(file)) {
    rememberTile(key, null);
    return null;
  }
  try {
    const json = JSON.parse(gunzipSync(readFileSync(file)).toString('utf8'));
    const buildings = parseTile(json);
    rememberTile(key, buildings);
    return buildings;
  } catch {
    rememberTile(key, null);
    return null;
  }
}

function rememberTile(key, value) {
  tileCache.set(key, value);
  const max = Math.max(2, BUILDING_INDEX.cacheTiles);
  while (tileCache.size > max) {
    const oldest = tileCache.keys().next().value;
    tileCache.delete(oldest);
  }
}

/** 点在多边形内（经纬度环，首尾不闭合）。 */
function pointInRing(lng, lat, flat) {
  let inside = false;
  const n = flat.length / 2;
  let jx = flat[flat.length - 2];
  let jy = flat[flat.length - 1];
  for (let i = 0; i < n; i += 1) {
    const ix = flat[i * 2];
    const iy = flat[i * 2 + 1];
    if (((iy > lat) !== (jy > lat)) && (lng < (jx - ix) * (lat - iy) / ((jy - iy) || 1e-18) + ix)) {
      inside = !inside;
    }
    jx = ix;
    jy = iy;
  }
  return inside;
}

function distanceToRingM(flat, lat, lng) {
  const cos = Math.max(0.05, Math.cos(lat * Math.PI / 180));
  let best = Infinity;
  const n = flat.length / 2;
  let ax = (flat[0] - lng) * METERS_PER_DEG * cos;
  let ay = (flat[1] - lat) * METERS_PER_DEG;
  for (let i = 1; i <= n; i += 1) {
    const idx = (i % n) * 2;
    const bx = (flat[idx] - lng) * METERS_PER_DEG * cos;
    const by = (flat[idx + 1] - lat) * METERS_PER_DEG;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 > 0 ? (-(ax * dx + ay * dy)) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const px = ax + t * dx;
    const py = ay + t * dy;
    const d = Math.hypot(px, py);
    if (d < best) best = d;
    ax = bx;
    ay = by;
  }
  return best;
}

function normalizeName(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[\s()（）[\]【】·\-_—,，.。:：]/g, '');
}

/**
 * 在离线全国建筑库中查询附近 / 指定名称的建筑。
 * @returns {Array<{osmId:number,name:string,adcode:string,areaM2:number,vertices:Array<{lat:number,lng:number}>,centroid:{lat:number,lng:number},contains:boolean,distanceM:number,region:object|null}>}
 */
export function findLocalBuildings(lat, lng, { radiusM = 60, keyword = '', limit = 8 } = {}) {
  const anchorLat = Number(lat);
  const anchorLng = Number(lng);
  if (!Number.isFinite(anchorLat) || !Number.isFinite(anchorLng)) return [];
  const manifest = loadManifest();
  if (!manifest) return [];
  const zoom = Number(manifest.tileZoom) || 12;
  const { x, y } = tilePosition(anchorLat, anchorLng, zoom);
  const radius = Math.max(5, Math.min(2000, Number(radiusM) || 60));
  const wanted = normalizeName(keyword);
  const maxResults = Math.max(1, Math.min(30, Number(limit) || 8));
  const candidates = [];
  const seen = new Set();

  for (let dx = -TILE_RADIUS; dx <= TILE_RADIUS; dx += 1) {
    for (let dy = -TILE_RADIUS; dy <= TILE_RADIUS; dy += 1) {
      const buildings = loadTile(x + dx, y + dy);
      if (!buildings) continue;
      for (const b of buildings) {
        if (seen.has(b.osmId)) continue;
        const [minLng, minLat, maxLng, maxLat] = b.bbox;
        const padLat = radius / 111320;
        const padLng = radius / (METERS_PER_DEG * Math.max(0.05, Math.cos(anchorLat * Math.PI / 180)));
        if (anchorLng < minLng - padLng || anchorLng > maxLng + padLng
          || anchorLat < minLat - padLat || anchorLat > maxLat + padLat) continue;
        const nameNorm = normalizeName(b.name);
        let nameMatch = false;
        if (wanted) {
          if (!nameNorm) continue;
          nameMatch = nameNorm === wanted || nameNorm.includes(wanted) || wanted.includes(nameNorm);
          if (!nameMatch) continue;
        }
        const inside = pointInRing(anchorLng, anchorLat, b.flat);
        let edgeDistance = 0;
        if (!inside) edgeDistance = distanceToRingM(b.flat, anchorLat, anchorLng);
        if (edgeDistance > radius && !inside) continue;
        seen.add(b.osmId);
        const n = b.flat.length / 2;
        let sumLat = 0, sumLng = 0;
        const vertices = [];
        for (let i = 0; i < n; i += 1) {
          const lngV = b.flat[i * 2];
          const latV = b.flat[i * 2 + 1];
          sumLat += latV;
          sumLng += lngV;
          vertices.push({ lat: latV, lng: lngV });
        }
        const centroid = { lat: sumLat / n, lng: sumLng / n };
        const cosLat = Math.cos(anchorLat * Math.PI / 180);
        const centroidDistance = Math.hypot(
          (centroid.lng - anchorLng) * METERS_PER_DEG * cosLat,
          (centroid.lat - anchorLat) * METERS_PER_DEG,
        );
        candidates.push({
          osmId: b.osmId,
          name: b.name,
          adcode: b.adcode,
          areaM2: b.areaM2,
          vertices,
          centroid,
          contains: inside,
          distanceM: Math.round(inside ? 0 : edgeDistance),
          centroidDistanceM: Math.round(centroidDistance),
          nameMatch,
          region: regionByAdcode(b.adcode),
        });
      }
    }
  }
  candidates.sort((a, b) => {
    if (a.nameMatch !== b.nameMatch) return a.nameMatch ? -1 : 1;
    if (a.contains !== b.contains) return a.contains ? -1 : 1;
    return a.distanceM - b.distanceM || a.centroidDistanceM - b.centroidDistanceM || b.areaM2 - a.areaM2;
  });
  return candidates.slice(0, maxResults);
}

/** 测试与索引重建后清空缓存。 */
export function resetBuildingIndexState() {
  manifestCache = null;
  regionsCache = null;
  tileCache.clear();
}

export const __test = { parseTile, pointInRing, distanceToRingM, tilePosition };
