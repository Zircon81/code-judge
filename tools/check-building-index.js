/**
 * 全国离线建筑库 + 离线区县对应表 + 坐标转换回归。
 *
 * 使用临时目录构造一个 z=12 离线瓦片（含 2 栋建筑）与精简区县表，验证：
 *   ① 索引状态、区县表查询（adcode / 关键词）、建筑库按点/名称匹配；
 *   ② 建筑物边界解析优先命中离线库（source=local-index），并带区县归属；
 *   ③ 候选搜索在腾讯地点服务不可用时仍返回离线候选；
 *   ④ WGS-84 ↔ GCJ-02 转换精度（修复 OSM 轮廓约 600 米偏移）；
 *   ⑤ 构建脚本 / 路由 / 后台界面接线。
 * 用法：node tools/check-building-index.js
 */
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temp = mkdtempSync(path.join(tmpdir(), 'judge-building-index-'));
const indexDir = path.join(temp, 'building-index');
const read = rel => readFileSync(path.join(ROOT, rel), 'utf8');

process.env.PYEXAM_DATA_DIR = temp;
process.env.PYEXAM_BUILDING_INDEX_DIR = indexDir;
delete process.env.TENCENT_MAP_KEY;
delete process.env.AMAP_WEB_KEY;
delete process.env.AMAP_KEY;

const LAT = 24.355716;
const LNG = 114.109155;
const M_PER_DEG = 111320;

function offsetPoint(lat, lng, northM, eastM) {
  const cos = Math.cos(lat * Math.PI / 180);
  return [Number((lng + eastM / (M_PER_DEG * cos)).toFixed(6)), Number((lat + northM / M_PER_DEG).toFixed(6))];
}

function ring(lat, lng, halfW, halfD) {
  return [
    ...offsetPoint(lat, lng, -halfD, -halfW),
    ...offsetPoint(lat, lng, -halfD, halfW),
    ...offsetPoint(lat, lng, halfD, halfW),
    ...offsetPoint(lat, lng, halfD, -halfW),
  ];
}

function tileXY(lat, lng, zoom = 12) {
  const n = 2 ** zoom;
  const x = Math.floor((lng + 180) / 360 * n);
  const latRad = lat * Math.PI / 180;
  const y = Math.floor((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * n);
  return { x, y };
}

/* ---------------- 构造最小离线索引 ---------------- */
mkdirSync(path.join(indexDir, 'districts'), { recursive: true });
mkdirSync(path.join(indexDir, 'tiles'), { recursive: true });

const regions = {
  version: 1,
  source: 'test-regions',
  generatedAt: '2027-01-02T00:00:00Z',
  counts: { provinces: 1, cities: 1, districts: 2 },
  provinces: [{
    adcode: '440000', name: '广东省', center: [113.266887, 23.133306],
    cities: [{
      adcode: '440200', name: '韶关市', center: [113.597233, 24.810403], synthetic: false,
      districts: [
        { adcode: '440229', name: '翁源县', center: [114.129986, 24.350581] },
        { adcode: '440203', name: '武江区', center: [113.587386, 24.792926] },
      ],
    }],
  }],
};
writeFileSync(path.join(indexDir, 'districts', 'regions.json'), JSON.stringify(regions), 'utf8');

const t = tileXY(LAT, LNG, 12);
const unnamedCenter = offsetPoint(LAT, LNG, 0, 0.002);
const buildings = [
  [1001, '测试大楼', '440229', 400, ring(LAT, LNG, 10, 10)],
  [1002, '邻近楼', '440229', 900, ring(LAT + 0.0008, LNG, 15, 15)],
  [1003, '', '440229', 225, ring(unnamedCenter[1], unnamedCenter[0], 7.5, 7.5)],
];

const tileDoc = { v: 1, b: buildings };
const tileJson = JSON.stringify(tileDoc);
const tileGz = gzipSync(Buffer.from(tileJson, 'utf8'));
const tileDir = path.join(indexDir, 'tiles', String(t.x));
mkdirSync(tileDir, { recursive: true });
writeFileSync(path.join(tileDir, `${t.y}.json.gz`), tileGz);

const manifest = {
  version: 1,
  format: 'tiles-z12-json-gz',
  generatedAt: '2027-01-02T00:00:00Z',
  tileZoom: 12,
  tileCount: 1,
  buildingCount: buildings.length,
  compressedBytes: tileGz.length,
  source: { name: 'OpenStreetMap（测试）', license: 'ODbL 1.0 © OpenStreetMap contributors' },
  districts: {
    source: '高德行政区划 API + DataV GeoAtlas（GCJ-02）',
    provinces: 1, cities: 1, districts: 2, boundaryDistricts: 1,
    districtsWithBuildings: 1, mappedBuildings: 2, unmappedBuildings: 0,
  },
  bounds: [114.1, 24.35, 114.12, 24.36],
};
writeFileSync(path.join(indexDir, 'manifest.json'), JSON.stringify(manifest), 'utf8');

/* ---------------- 导入被测模块 ---------------- */
const { BUILDING_INDEX } = await import('../server/config.js');
const geoCoords = await import('../server/geo-coords.js');
const index = await import('../server/building-index.js');
const outline = await import('../server/building-outline.js');

try {
  assert.equal(BUILDING_INDEX.dir, indexDir, '配置应支持 PYEXAM_BUILDING_INDEX_DIR 覆盖');
  assert.equal(BUILDING_INDEX.enabled, true);
  assert.equal(BUILDING_INDEX.cacheTiles, 24);

  /* ① 状态与区县表 */
  const status = index.buildingIndexStatus();
  assert.equal(status.ready, true);
  assert.equal(status.buildingCount, 3);
  assert.equal(status.tileCount, 1);
  assert.equal(status.regions.provinces, 1);
  assert.equal(status.regions.districts, 2);
  assert.equal(status.regions.districtsWithBuildings, 1);
  assert.ok(/OpenStreetMap/.test(status.source?.name || ''));

  const region = index.regionByAdcode('440229');
  assert.equal(region.label, '广东省 韶关市 翁源县');
  assert.equal(region.province, '广东省');
  assert.equal(region.city, '韶关市');
  assert.equal(region.district, '翁源县');
  assert.equal(index.regionByAdcode('999999'), null);
  assert.equal(index.searchRegions('翁源').length, 1);
  assert.equal(index.searchRegions('440203')[0].name, '武江区');
  assert.equal(index.searchRegions('不存在的地方').length, 0);
  assert.equal(index.searchRegions('', 10).length, 2);

  /* ② 离线建筑匹配 */
  const inside = index.findLocalBuildings(LAT, LNG, { radiusM: 20 });
  assert.ok(inside.length >= 1, '起点应命中离线建筑');
  assert.equal(inside[0].name, '测试大楼');
  assert.equal(inside[0].contains, true);
  assert.equal(inside[0].distanceM, 0);
  assert.equal(inside[0].region.label, '广东省 韶关市 翁源县');
  assert.ok(inside[0].vertices.length >= 4);

  const byName = index.findLocalBuildings(LAT, LNG, { radiusM: 300, keyword: '邻近' });
  assert.equal(byName.length, 1);
  assert.equal(byName[0].name, '邻近楼');
  assert.ok(byName[0].distanceM > 60 && byName[0].distanceM < 110, '邻近楼中心约 89 米：' + byName[0].distanceM);

  assert.equal(index.findLocalBuildings(LAT, LNG, { radiusM: 20, keyword: '不存在' }).length, 0);
  const unnamedHits = index.findLocalBuildings(LAT, LNG, { radiusM: 300 });
  assert.equal(unnamedHits.length, 3);
  assert.ok(unnamedHits[0].contains, '最近且位于点内的建筑排最前');
  assert.equal(index.findLocalBuildings(LAT + 0.02, LNG, { radiusM: 60 }).length, 0, '远处不应误匹配');

  /* ③ 边界解析优先离线库并带区县归属 */
  outline.resetOutlineState();
  const localRes = await outline.resolveBuildingOutline({ lat: LAT, lng: LNG });
  assert.equal(localRes.source, 'local-index');
  assert.equal(localRes.sourceLabel, '离线建筑库（OpenStreetMap）');
  assert.equal(localRes.estimated, false);
  assert.equal(localRes.title, '测试大楼');
  assert.equal(localRes.district.adcode, '440229');
  assert.equal(localRes.district.label, '广东省 韶关市 翁源县');
  assert.ok(localRes.areaM2 > 350 && localRes.areaM2 < 450, '10×10 米建筑约 400 ㎡：' + localRes.areaM2);
  assert.equal(localRes.license, '© OpenStreetMap contributors（ODbL）');
  assert.equal(localRes.osmId, 1001);

  outline.resetOutlineState();
  const namedRes = await outline.resolveBuildingOutline({ lat: LAT, lng: LNG, keyword: '邻近楼' });
  assert.equal(namedRes.source, 'local-index');
  assert.equal(namedRes.title, '邻近楼');
  assert.ok(namedRes.areaM2 > 850 && namedRes.areaM2 < 950);

  /* ④ 候选搜索：腾讯 Key 不可用时仍返回离线候选 */
  const candidates = await outline.searchBuildingCandidates({ lat: LAT, lng: LNG, radiusM: 300, limit: 5 });
  assert.ok(candidates.length >= 2, '应返回离线候选：' + JSON.stringify(candidates));
  assert.ok(candidates[0].id.startsWith('local:'), '离线候选应排在最前');
  assert.equal(candidates[0].source, 'local-index');
  assert.equal(candidates[0].category, '离线建筑库');
  assert.equal(candidates[0].title, '测试大楼');
  assert.ok(candidates.some(c => c.title === '未命名建筑'), '未命名离线建筑也应作为候选返回');
  assert.equal(candidates[0].address, '广东省 韶关市 翁源县');
  assert.equal(candidates.find(c => c.title === '邻近楼')?.source, 'local-index');
  const namedCandidates = await outline.searchBuildingCandidates({ lat: LAT, lng: LNG, keyword: '测试', radiusM: 300, limit: 5 });
  assert.equal(namedCandidates[0].title, '测试大楼');

  /* ⑤ 坐标系转换 */
  const wgs = geoCoords.gcj02ToWgs84(22.532742, 113.936696);
  assert.ok(Math.abs(wgs.lat - 22.532742) > 0.001 && Math.abs(wgs.lng - 113.936696) > 0.001, '深圳区域 GCJ→WGS 应有明显偏移');
  const back = geoCoords.wgs84ToGcj02(wgs.lat, wgs.lng);
  assert.ok(Math.abs(back.lat - 22.532742) < 1e-6 && Math.abs(back.lng - 113.936696) < 1e-6, '往返转换应回到原点');
  const offsetM = geoCoords.haversineMeters({ lat: 22.532742, lng: 113.936696 }, wgs);
  assert.ok(offsetM > 400 && offsetM < 800, '深圳区域偏移约 600 米：' + offsetM);
  const ny = geoCoords.gcj02ToWgs84(40.7128, -74.0060);
  assert.deepEqual(ny, { lat: 40.7128, lng: -74.006 }, '境外坐标不应偏移');
  const m = geoCoords.haversineMeters({ lat: 22.53, lng: 113.93 }, { lat: 22.53, lng: 113.94 });
  assert.ok(m > 1000 && m < 1200, 'Haversine 约 1029 米：' + m);

  /* ⑥ 接线与脚本 */
  const outlineSrc = read('server/building-outline.js');
  assert.ok(outlineSrc.includes('findLocalBuildings') && outlineSrc.includes("'local-index'")
    && outlineSrc.includes('gcj02ToWgs84') && outlineSrc.includes('wgs84ToGcj02')
    && outlineSrc.includes('离线建筑库（OpenStreetMap）') && outlineSrc.includes('© OpenStreetMap contributors（ODbL）'),
  'build-outline 应先查离线库，并在 OSM 查询前后做 GCJ/WGS 转换');
  const indexSrc = read('server/building-index.js');
  assert.ok(indexSrc.includes('findLocalBuildings') && indexSrc.includes('buildingIndexStatus')
    && indexSrc.includes('regionByAdcode') && indexSrc.includes('searchRegions') && indexSrc.includes('tiles'),
  'building-index 应提供状态、区县查询与离线建筑匹配');
  const routeSrc = read('server/routes/admin/location.js');
  assert.ok(routeSrc.includes('buildingIndex') && routeSrc.includes("act === 'region-search'")
    && routeSrc.includes("act === 'building-search'") && routeSrc.includes("act === 'building-outline'"),
  '后台校区路由应返回离线库状态并支持区县 / 建筑查询');
  const adminJs = read('public/js/admin.js');
  assert.ok(adminJs.includes('renderCampusBuildingIndex') && adminJs.includes('campusBuildingIndexNote')
    && adminJs.includes('outline.district') && adminJs.includes('离线区县表回填')
    && adminJs.includes('离线建筑库（OpenStreetMap）') && adminJs.includes('keepAnchor')
    && adminJs.includes('syncCampusPolicyPreview'),
  '后台应展示离线建筑库状态、区县归属并回填区域，同时保留原定位与同步草稿预览');
  const adminHtml = read('public/admin.html');
  assert.ok(adminHtml.includes('id="campusBuildingIndexNote"') && adminHtml.includes('全国离线建筑库（OpenStreetMap'),
  '后台校区面板应包含离线建筑库状态与说明');
  const recordsCss = read('public/css/records.css');
  assert.ok(recordsCss.includes('.cba-index-note') && recordsCss.includes('cba-head-hint'));
  const configSrc = read('server/config.js');
  assert.ok(configSrc.includes('PYEXAM_BUILDING_INDEX_ENABLED') && configSrc.includes('PYEXAM_BUILDING_INDEX_DIR')
    && configSrc.includes('PYEXAM_BUILDING_INDEX_CACHE_TILES') && configSrc.includes('BUILDING_INDEX'));
  assert.ok(existsSync(path.join(ROOT, 'tools/fetch-regions.mjs')) && existsSync(path.join(ROOT, 'tools/build-building-index.py')));
  const fetchRegions = read('tools/fetch-regions.mjs');
  assert.ok(fetchRegions.includes('AMAP_WEB_KEY') && fetchRegions.includes('subdistrict=3')
    && fetchRegions.includes('geo.datav.aliyun.com') && fetchRegions.includes('boundaries.json.gz')
    && fetchRegions.includes('simplifyLine'), '区县表脚本应下载高德行政区划与 DataV 区县边界');
  const buildScript = read('tools/build-building-index.py');
  assert.ok(buildScript.includes('import osmium') && buildScript.includes('gcj_offset')
    && buildScript.includes('DistrictIndex') && buildScript.includes('tile_xy')
    && buildScript.includes('manifest.json') && buildScript.includes('tiles-z') && buildScript.includes('ODbL'),
  '全国库构建脚本应解析 PBF、转 GCJ-02、归属区县并输出瓦片与 manifest');

  console.log(JSON.stringify({
    ok: true,
    checks: [
      'index-status', 'regions-table', 'local-lookup', 'local-keyword', 'local-outline',
      'local-candidates-offline', 'coord-wgs-gcj', 'wiring', 'scripts',
    ],
  }));
} finally {
  index.resetBuildingIndexState();
  rmSync(temp, { recursive: true, force: true });
}
