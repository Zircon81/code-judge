#!/usr/bin/env node
/**
 * 下载并生成离线行政区划 / 区县对应表：
 *   - 全国省 / 市 / 区县三级表（高德行政区划 API，adcode、名称、中心点，GCJ-02）；
 *   - 区县边界（DataV GeoAtlas 公开 GeoJSON，GCJ-02），供全国建筑轮廓库离线归属区县使用。
 *
 * 用法：
 *   AMAP_WEB_KEY=xxx node tools/fetch-regions.mjs
 *   node tools/fetch-regions.mjs --key xxx [--out data/building-index/districts] [--no-boundaries]
 *
 * 输出（默认 data/building-index/districts/，运行时数据目录，不提交版本库）：
 *   regions.json          省 / 市 / 区县三级表 + 中心点
 *   boundaries.json.gz    区县边界（简化后）按 adcode 索引
 *   raw/                  DataV 原始文件缓存，便于重建
 */
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { constants, existsSync, readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
function argValue(name, fallback = '') {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}
const OUT_DIR = path.resolve(ROOT, argValue('--out', 'data/building-index/districts'));
const AMAP_KEY = argValue('--key') || process.env.AMAP_WEB_KEY || process.env.AMAP_KEY || '';
const WITH_BOUNDARIES = !args.includes('--no-boundaries');
const DATAV_BASE = 'https://geo.datav.aliyun.com/areas_v3/bound';
const USER_AGENT = 'CodeJudge-RegionFetch/1.0 (+https://github.com/Zircon81/code-judge)';
const SIMPLIFY_TOL_DEG = 0.00002; // 约 2 米

if (!AMAP_KEY && !args.includes('--boundaries-only')) {
  console.error('缺少高德 Web 服务 Key：请设置环境变量 AMAP_WEB_KEY 或传入 --key');
  process.exit(1);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log('[regions]', ...a);

function centerPair(value) {
  const [lng, lat] = String(value || '').split(',').map(Number);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return [Number(lng.toFixed(6)), Number(lat.toFixed(6))];
}

async function fetchJson(url, { timeoutMs = 20000, retries = 3 } = {}) {
  let lastErr = null;
  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } });
      if (res.status === 404) return { notFound: true };
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const text = await res.text();
      return { json: JSON.parse(text), text };
    } catch (err) {
      lastErr = err;
      if (attempt < retries) await sleep(350 * attempt);
    }
  }
  throw lastErr || new Error('请求失败');
}

/* ---------------- 1) 全国省市区县表 ---------------- */

async function fetchRegions() {
  const url = 'https://restapi.amap.com/v3/config/district?keywords=' + encodeURIComponent('中国')
    + '&subdistrict=3&extensions=base&key=' + encodeURIComponent(AMAP_KEY);
  const { json } = await fetchJson(url);
  if (!json || json.status !== '1') {
    throw new Error('高德行政区划接口失败：' + (json?.info || '未知错误') + '（infocode ' + (json?.infocode || '?') + '）');
  }
  const country = json.districts?.[0];
  if (!country) throw new Error('高德行政区划响应缺少国家节点');
  const provinces = (country.districts || []).map(prov => {
    const center = centerPair(prov.center);
    const rawChildren = Array.isArray(prov.districts) ? prov.districts : [];
    let cities = [];
    if (!rawChildren.length || rawChildren.every(c => c.level === 'district')) {
      /* 直辖市的区或特别行政区的区直接挂在省级下：包装为与省同名的虚拟地级市 */
      cities = [{
        adcode: prov.adcode,
        name: prov.name,
        center,
        synthetic: true,
        districts: rawChildren.map(d => ({ adcode: String(d.adcode), name: d.name, center: centerPair(d.center) })),
      }];
    } else {
      cities = rawChildren.map(city => {
        const cCenter = centerPair(city.center);
        let districts = [];
        if (Array.isArray(city.districts) && city.districts.length) {
          districts = city.districts.map(d => ({ adcode: String(d.adcode), name: d.name, center: centerPair(d.center) }));
        } else if (city.level === 'district') {
          districts = [{ adcode: String(city.adcode), name: city.name, center: cCenter }];
        } else {
          /* 台湾省等：省下直接是县 / 市（无更下一级），自身作为区县级单元 */
          districts = [{ adcode: String(city.adcode), name: city.name, center: cCenter }];
        }
        return { adcode: String(city.adcode), name: city.name, center: cCenter, synthetic: false, leaf: !city.districts?.length, districts };
      });
    }
    return { adcode: String(prov.adcode), name: prov.name, center, cities };
  }).filter(p => p.adcode && p.name);

  let cityCount = 0;
  let districtCount = 0;
  for (const p of provinces) {
    cityCount += p.cities.length;
    for (const c of p.cities) districtCount += c.districts.length;
  }
  return {
    version: 1,
    source: '高德行政区划 API（GCJ-02）',
    generatedAt: new Date().toISOString(),
    counts: { provinces: provinces.length, cities: cityCount, districts: districtCount },
    provinces,
  };
}

/* ---------------- 2) 区县边界（DataV GeoAtlas） ---------------- */

function readJsonFile(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
}
function writeJsonFile(file, data) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(data), 'utf8');
}

/** 道格拉斯-普克简化（经纬度平面）。 */
function simplifyLine(points, tol) {
  if (points.length <= 3) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [start, end] = stack.pop();
    let maxDist = -1;
    let index = -1;
    const [x1, y1] = points[start];
    const [x2, y2] = points[end];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len2 = dx * dx + dy * dy;
    for (let i = start + 1; i < end; i += 1) {
      const [px, py] = points[i];
      let d;
      if (len2 <= 1e-18) {
        d = Math.hypot(px - x1, py - y1);
      } else {
        let t = ((px - x1) * dx + (py - y1) * dy) / len2;
        t = Math.max(0, Math.min(1, t));
        d = Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
      }
      if (d > maxDist) { maxDist = d; index = i; }
    }
    if (maxDist > tol && index > start && index < end) {
      keep[index] = 1;
      stack.push([start, index], [index, end]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

function cleanRing(coords) {
  const pts = [];
  for (const pt of Array.isArray(coords) ? coords : []) {
    const lng = Number(Array.isArray(pt) ? pt[0] : pt?.lng);
    const lat = Number(Array.isArray(pt) ? pt[1] : pt?.lat);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    const prev = pts[pts.length - 1];
    if (prev && Math.abs(prev[0] - lng) < 1e-7 && Math.abs(prev[1] - lat) < 1e-7) continue;
    pts.push([Number(lng.toFixed(6)), Number(lat.toFixed(6))]);
  }
  if (pts.length > 1) {
    const a = pts[0], b = pts[pts.length - 1];
    if (Math.abs(a[0] - b[0]) < 1e-7 && Math.abs(a[1] - b[1]) < 1e-7) pts.pop();
  }
  if (pts.length < 3) return null;
  const simplified = simplifyLine(pts, SIMPLIFY_TOL_DEG);
  return simplified.length >= 3 ? simplified.map(p => [Number(p[0].toFixed(5)), Number(p[1].toFixed(5))]) : null;
}

function geometryPolygons(geometry) {
  if (!geometry) return [];
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates]
    : geometry.type === 'MultiPolygon' ? geometry.coordinates
      : [];
  const out = [];
  for (const poly of polygons) {
    const rings = [];
    for (const ring of poly || []) {
      const cleaned = cleanRing(ring);
      if (cleaned) rings.push(cleaned);
    }
    if (rings.length) out.push(rings);
  }
  return out;
}

function bboxOfPolygons(polygons) {
  let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
  for (const poly of polygons) for (const ring of poly) for (const [lng, lat] of ring) {
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  return [minLng, minLat, maxLng, maxLat];
}

async function fetchBoundaries(regions) {
  const rawDir = path.join(OUT_DIR, 'raw');
  mkdirSync(rawDir, { recursive: true });
  const districtMeta = new Map(); // adcode -> { name, province, city }
  for (const prov of regions.provinces) {
    for (const city of prov.cities) {
      for (const d of city.districts) {
        districtMeta.set(String(d.adcode), { name: d.name, province: prov.name, city: city.name, provinceCode: prov.adcode, cityCode: city.adcode });
      }
    }
  }

  /* 收集需要下载的 DataV 文件：直辖市 / 特别行政区 / 省直辖县 -> 省文件；普通地市 -> 市文件 */
  const jobs = new Map(); // key -> { urlFull, fallbackSingle, districts:Set }
  const MUNICIPALITIES = new Set(['110000', '120000', '310000', '500000']);
  for (const prov of regions.provinces) {
    const provinceWide = MUNICIPALITIES.has(prov.adcode) || prov.cities.some(c => c.synthetic);
    if (provinceWide) {
      const set = new Set();
      for (const city of prov.cities) for (const d of city.districts) set.add(String(d.adcode));
      jobs.set(String(prov.adcode), { urlFull: `${DATAV_BASE}/${prov.adcode}_full.json`, fallbackSingle: `${DATAV_BASE}/${prov.adcode}.json`, districts: set });
      continue;
    }
    for (const city of prov.cities) {
      const set = new Set(city.districts.map(d => String(d.adcode)));
      jobs.set(String(city.adcode), { urlFull: `${DATAV_BASE}/${city.adcode}_full.json`, fallbackSingle: `${DATAV_BASE}/${city.adcode}.json`, districts: set });
    }
  }
  log(`区县边界待下载分区 ${jobs.size} 个（缓存目录 ${path.relative(ROOT, rawDir)}）`);

  const keys = [...jobs.keys()];
  const boundaries = new Map(); // adcode -> { adcode, name, bbox, polygons }
  let downloaded = 0, cached = 0, failed = 0;
  let cursor = 0;
  const WORKERS = 8;

  async function processJob(key) {
    const job = jobs.get(key);
    const cacheFile = path.join(rawDir, `${key}_full.json`);
    let doc = readJsonFile(cacheFile);
    if (doc) {
      cached += 1;
    } else {
      try {
        let res = await fetchJson(job.urlFull);
        if (res.notFound) res = await fetchJson(job.fallbackSingle);
        if (res.notFound || !res.json) { failed += 1; return; }
        doc = res.json;
        writeJsonFile(cacheFile, doc);
        downloaded += 1;
      } catch (err) {
        failed += 1;
        log(`下载失败 ${key}: ${err.message}`);
        return;
      }
    }
    const features = Array.isArray(doc.features) ? doc.features : [];
    for (const feature of features) {
      const props = feature.properties || {};
      let adcode = String(props.adcode || '').trim();
      if (!adcode) continue;
      /* 只接收行政区划表中的区县级单元（省文件里会包含省 / 市自身要素，跳过） */
      if (!job.districts.has(adcode)) {
        const byName = [...job.districts].find(code => districtMeta.get(code)?.name === props.name && districtMeta.get(code)?.provinceCode === String(props.adcode).slice(0, 2) + '0000');
        if (byName) adcode = byName;
        else continue;
      }
      const polygons = geometryPolygons(feature.geometry);
      if (!polygons.length) continue;
      const meta = districtMeta.get(adcode) || {};
      boundaries.set(adcode, {
        adcode,
        name: props.name || meta.name || '',
        bbox: bboxOfPolygons(polygons),
        polygons,
      });
    }
  }

  async function worker() {
    while (cursor < keys.length) {
      const key = keys[cursor++];
      await processJob(key);
      const done = cursor;
      if (done % 40 === 0 || done === keys.length) log(`下载进度 ${done}/${keys.length}（新下载 ${downloaded} / 缓存 ${cached} / 失败 ${failed}）`);
    }
  }
  await Promise.all(Array.from({ length: WORKERS }, () => worker()));

  /* 合并区县中心点：边界没有覆盖到的区县不写入 boundaries，但 regions.json 仍有中心点 */
  const list = [...boundaries.values()].map(item => {
    const meta = districtMeta.get(item.adcode) || {};
    return { ...item, name: item.name || meta.name || '' };
  });
  let pointCount = 0;
  for (const d of list) for (const poly of d.polygons) for (const ring of poly) pointCount += ring.length;
  log(`区县边界完成：${list.length} 个区县，${pointCount} 个顶点，失败分区 ${failed}`);
  return {
    version: 1,
    source: 'DataV GeoAtlas（腾讯 / 高德 GCJ-02）',
    generatedAt: new Date().toISOString(),
    simplifyToleranceDeg: SIMPLIFY_TOL_DEG,
    districts: list,
  };
}

/* ---------------- 主流程 ---------------- */

async function main() {
  await mkdir(OUT_DIR, { recursive: true });
  const regionsFile = path.join(OUT_DIR, 'regions.json');
  let regions;
  if (args.includes('--boundaries-only') && existsSync(regionsFile)) {
    regions = JSON.parse(await readFile(regionsFile, 'utf8'));
  } else {
    regions = await fetchRegions();
    await writeFile(regionsFile, JSON.stringify(regions), 'utf8');
    log(`行政区划表完成：${regions.counts.provinces} 省 / ${regions.counts.cities} 市 / ${regions.counts.districts} 区县 → ${path.relative(ROOT, regionsFile)}`);
  }
  if (WITH_BOUNDARIES) {
    const boundaries = await fetchBoundaries(regions);
    const body = Buffer.from(JSON.stringify(boundaries), 'utf8');
    const gz = gzipSync(body, { level: 9 });
    const outFile = path.join(OUT_DIR, 'boundaries.json.gz');
    await writeFile(outFile, gz);
    log(`区县边界写入 ${path.relative(ROOT, outFile)}：原始 ${(body.length / 1048576).toFixed(1)} MB，压缩 ${(gz.length / 1048576).toFixed(1)} MB`);
  }
}

main().catch(err => { console.error('[regions] 失败：', err.message); process.exit(1); });
