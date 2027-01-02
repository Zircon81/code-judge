/**
 * 腾讯位置服务接入回归（本地 Mock，不发起真实网络请求）。
 *
 * 覆盖：
 *   - Key 读取顺序：环境变量 TENCENT_MAP_KEY 优先于 data/tencent-map.key；未配置时明确报错
 *   - IP 定位、地理编码、实时天气、静态地图（data URL）与缓存
 *   - 安全中心 IP 查询合并腾讯位置与 ip-api 信息，返回地图且不泄露 Key
 *   - 校区位置保存 / 公开信息 / 清除（含天气缓存与静态地图）
 *   - 后台与公开路由、管理界面、学生端页脚的接线断言
 * 用法：node tools/check-tencent-map.js
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(path.join(tmpdir(), 'judge-tencent-map-'));
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a8b60000000049454e44ae426082', 'hex');

const state = { expectedKey: 'file-key', hits: [] };

function sendJson(res, value) {
  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

state.server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const key = url.searchParams.get('key') || '';
  state.hits.push({ path: url.pathname, key });

  if (url.pathname.startsWith('/ip-api/json/')) {
    return sendJson(res, {
      status: 'success', country: '中国', regionName: '广东省', city: '深圳市',
      isp: '中国电信', org: '中国电信', as: 'AS4134', mobile: false, proxy: false, hosting: false,
    });
  }
  if (url.pathname === '/tile') {
    state.tileHits = (state.tileHits || 0) + 1;
    state.lastTileQuery = {
      z: url.searchParams.get('z'), x: url.searchParams.get('x'), y: url.searchParams.get('y'),
      styleid: url.searchParams.get('styleid'), version: url.searchParams.get('version'),
    };
    const z = url.searchParams.get('z');
    const x = url.searchParams.get('x');
    if (z === '5' && x === '10') {
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      return res.end(PNG);
    }
    if (z === '5' && x === '11') {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end('<html>upstream error</html>');
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    return res.end('not found');
  }
  if (url.pathname === '/ws/staticmap/v2/') {
    if (key !== state.expectedKey) return sendJson(res, { status: 311, message: 'key 参数错误' });
    state.staticParams = state.staticParams || [];
    state.staticParams.push({
      center: url.searchParams.get('center'),
      zoom: url.searchParams.get('zoom'),
      size: url.searchParams.get('size'),
      scale: url.searchParams.get('scale'),
      markers: url.searchParams.getAll('markers'),
    });
    res.writeHead(200, { 'content-type': 'image/png' });
    return res.end(PNG);
  }
  if (key !== state.expectedKey) return sendJson(res, { status: 311, message: 'key 参数错误' });

  if (url.pathname === '/ws/location/v1/ip') {
    return sendJson(res, {
      status: 0, message: 'Success',
      result: {
        ip: url.searchParams.get('ip') || '',
        location: { lat: 22.54286, lng: 114.05956 },
        ad_info: { nation: '中国', province: '广东省', city: '深圳市', district: '南山区', adcode: 440305 },
      },
    });
  }
  if (url.pathname === '/ws/geocoder/v1/') {
    const address = url.searchParams.get('address') || '';
    if (address.includes('不存在')) return sendJson(res, { status: 347, message: '查询无结果' });
    return sendJson(res, {
      status: 0, message: 'Success',
      result: {
        title: '深圳大学(粤海校区)',
        location: { lat: 22.532742, lng: 113.936696 },
        address_components: { province: '广东省', city: '深圳市', district: '南山区', street: '', street_number: '' },
        ad_info: { adcode: '440305' },
        reliability: 7, level: 9,
      },
    });
  }
  if (url.pathname === '/ws/weather/v1/') {
    return sendJson(res, {
      status: 0, message: 'Success',
      result: {
        realtime: [{
          province: '广东省', city: '深圳市', district: '南山区', adcode: Number(url.searchParams.get('adcode')),
          update_time: '2027-01-01 19:25',
          infos: { weather: '多云', temperature: 15, wind_direction: '东北风', wind_power: '2-3级', humidity: 49, air_pressure: 1016 },
        }],
      },
    });
  }
  return sendJson(res, { status: 404, message: '未知接口' });
});

await new Promise(resolve => state.server.listen(0, '127.0.0.1', resolve));
const port = state.server.address().port;
const base = `http://127.0.0.1:${port}`;

process.env.PYEXAM_DATA_DIR = dir;
process.env.PYEXAM_TEST_MODE = '1';
process.env.TENCENT_MAP_API_BASE = base;
process.env.TENCENT_MAP_TIMEOUT_MS = '2000';
process.env.TENCENT_MAP_TILE_HOST = base;
process.env.TENCENT_MAP_TILE_STYLE_ID = '7';
process.env.TENCENT_MAP_TILE_VERSION = '257';
process.env.SECURITY_GEO_LOOKUP = '1';
process.env.SECURITY_GEO_API = base + '/ip-api/json/';
delete process.env.TENCENT_MAP_KEY;
writeFileSync(path.join(dir, 'tencent-map.key'), 'file-key', 'utf8');

try {
  const map = await import('../server/tencent-map.js');
  const tiles = await import('../server/map-tiles.js');
  const campus = await import('../server/campus-location.js');
  const intel = await import('../server/ip-intel.js');
  const sec = await import('../server/security.js');

  /* ① Key 来源与优先级 */
  assert.deepEqual(map.mapStatus(), { configured: true, source: 'file' }, '未设置环境变量时应读取 data/tencent-map.key');
  const ip = await map.ipLocation('113.108.0.1');
  assert.equal(ip.city, '深圳市');
  assert.equal(ip.district, '南山区');
  assert.equal(ip.adcode, '440305');
  assert.equal(ip.lat, 22.54286);
  assert.equal(state.hits.at(-1).key, 'file-key', '请求应携带文件中的 Key');

  process.env.TENCENT_MAP_KEY = 'env-key';
  state.expectedKey = 'env-key';
  assert.deepEqual(map.mapStatus(), { configured: true, source: 'env' }, '环境变量应优先于 Key 文件');
  const geo = await map.geocode('广东省深圳市南山区南海大道3688号', { region: '深圳' });
  assert.equal(geo.title, '深圳大学(粤海校区)');
  assert.equal(geo.district, '南山区');
  assert.equal(state.hits.at(-1).key, 'env-key', '请求应携带环境变量中的 Key');
  const bad = await map.geocode('不存在的地址').then(() => null, err => err);
  assert.ok(bad && /查询无结果|腾讯位置服务/.test(bad.message), '地理编码失败应返回可读错误');
  assert.ok(!String(bad.message).includes('env-key'), '错误信息不得包含 Key');

  process.env.TENCENT_MAP_KEY = 'wrong-key';
  const wrong = await map.ipLocation('113.108.0.1').then(() => null, err => err);
  assert.ok(wrong && wrong.status === 400 && !String(wrong.message).includes('wrong-key'), 'Key 错误应明确报错且不泄露 Key');
  process.env.TENCENT_MAP_KEY = 'env-key';
  state.expectedKey = 'env-key';

  /* ② 天气与静态地图（含缓存） */
  const weather = await map.weather('440305');
  assert.equal(weather.weather, '多云');
  assert.equal(weather.temperature, 15);
  assert.equal(weather.windDirection, '东北风');
  const mapHitsBefore = state.hits.filter(h => h.path === '/ws/staticmap/v2/').length;
  const mapA = await map.staticMapDataUrl({ lat: geo.lat, lng: geo.lng });
  const mapB = await map.staticMapDataUrl({ lat: geo.lat, lng: geo.lng });
  assert.ok(mapA.startsWith('data:image/png;base64,'), '静态地图应返回 data URL');
  assert.equal(mapA, mapB);
  assert.equal(state.hits.filter(h => h.path === '/ws/staticmap/v2/').length, mapHitsBefore + 1, '相同坐标的静态地图应命中缓存');

  /* ②-2 交互地图瓦片代理：XYZ → TMS 翻转、魔数校验、缓存与坐标校验 */
  const tileA = await tiles.fetchTile(5, 10, 4);
  assert.equal(tileA.type, 'image/png');
  assert.equal(tileA.cached, false);
  assert.equal(state.lastTileQuery.y, '27', '标准 XYZ 瓦片应翻转为上游 TMS 的 y（2^5-1-4）');
  assert.equal(state.lastTileQuery.styleid, '7');
  assert.equal(state.lastTileQuery.version, '257');
  const tileHits = state.tileHits;
  const tileB = await tiles.fetchTile(5, 10, 4);
  assert.equal(tileB.cached, true);
  assert.equal(state.tileHits, tileHits, '相同瓦片应命中服务端缓存');
  assert.ok(tiles.tileCacheStats().entries >= 1 && tiles.tileCacheStats().bytes > 0);
  for (const [z, x, y] of [[3, 0, 0], [19, 0, 0], [5, -1, 0], [5, 32, 0], [5, 'a', 0]]) {
    const err = await tiles.fetchTile(z, x, y).then(() => null, e => e);
    assert.equal(err?.status, 400, `非法瓦片坐标 ${z}/${x}/${y} 应返回 400`);
  }
  const badHtml = await tiles.fetchTile(5, 11, 4).then(() => null, e => e);
  assert.equal(badHtml?.status, 502, '上游返回非图片内容应拒绝');
  const badUpstream = await tiles.fetchTile(5, 12, 4).then(() => null, e => e);
  assert.equal(badUpstream?.status, 502, '上游 404 应降级为 502');
  tiles.clearTileCache();
  assert.equal(tiles.tileCacheStats().entries, 0);

  /* ②-3 高清地图快照：无标记 2 倍图、尺寸裁剪与缓存 */
  const snapA = await map.staticMapSnapshot({ lat: 24.355716, lng: 114.109155, zoom: 10, width: 800, height: 420 });
  assert.equal(snapA.contentType, 'image/png');
  assert.equal(snapA.cached, false);
  assert.ok(Buffer.isBuffer(snapA.buffer) && snapA.buffer.length > 0);
  const snapParams = state.staticParams.at(-1);
  assert.equal(snapParams.center, '24.355716,114.109155');
  assert.equal(snapParams.zoom, '10');
  assert.equal(snapParams.size, '800*420');
  assert.equal(snapParams.scale, '2');
  assert.equal(snapParams.markers.length, 0, '快照不带标记');
  const snapCalls = state.staticParams.length;
  const snapB = await map.staticMapSnapshot({ lat: 24.355716, lng: 114.109155, zoom: 10, width: 800, height: 420 });
  assert.equal(snapB.cached, true);
  assert.equal(state.staticParams.length, snapCalls, '相同视野快照应命中缓存');
  await map.staticMapSnapshot({ lat: 24.355716, lng: 114.109155, zoom: 10, width: 1200, height: 700 });
  assert.equal(state.staticParams.at(-1).size, '900*525', '超大画布按宽高比裁剪到 900 宽');
  assert.equal(state.staticParams.at(-1).scale, '2');
  await map.staticMapSnapshot({ lat: 24.355716, lng: 114.109155, zoom: 18, width: 640, height: 360 });
  assert.equal(state.staticParams.at(-1).scale, '1', '18 级缩放使用 1 倍图');
  for (const bad of [
    { lat: 999, lng: 0, zoom: 10, width: 800, height: 420 },
    { lat: 24, lng: 114, zoom: 'x', width: 800, height: 420 },
    { lat: 24, lng: 114, zoom: 10, width: 10, height: 10 },
  ]) {
    const err = await map.staticMapSnapshot(bad).then(() => null, e => e);
    assert.equal(err?.status, 400, '非法快照参数应返回 400');
  }

  /* ③ 校区位置：保存 / 公开信息 / 天气缓存 / 清除 */
  assert.equal((await campus.campusStatus()).configured, false, '初始未配置校区位置');
  const saved = await campus.saveCampus({ name: '测试校区', region: '深圳', address: '广东省深圳市南山区南海大道3688号' });
  assert.equal(saved.configured, true);
  assert.equal(saved.location.name, '测试校区');
  assert.equal(saved.location.district, '南山区');
  assert.equal(saved.location.adcode, '440305');
  assert.equal(saved.weather.weather, '多云');
  assert.ok(saved.mapImage.startsWith('data:image/'), '保存后应返回位置地图');
  assert.ok(existsSync(path.join(dir, 'campus-location.json')), '校区配置应落盘');
  assert.ok(!readFileSync(path.join(dir, 'campus-location.json'), 'utf8').includes('env-key'), '校区配置不得写入 Key');
  const weatherHits = state.hits.filter(h => h.path === '/ws/weather/v1/').length;
  const again = await campus.campusStatus({ withMap: false });
  assert.equal(again.weather.weather, '多云');
  assert.equal(state.hits.filter(h => h.path === '/ws/weather/v1/').length, weatherHits, '天气应命中短时缓存');
  await campus.campusStatus({ withMap: false, refreshWeather: true });
  assert.equal(state.hits.filter(h => h.path === '/ws/weather/v1/').length, weatherHits + 1, 'refresh 应跳过天气缓存');
  const pub = await campus.publicCampusInfo();
  assert.equal(pub.configured, true);
  assert.equal(pub.name, '测试校区');
  assert.equal(pub.mapImage, undefined, '公开信息不返回地图 data URL');
  assert.equal(pub.keyConfigured, undefined, '公开信息不暴露 Key 配置状态');
  assert.equal(JSON.stringify(pub).includes('env-key'), false);

  /* ④ 安全中心 IP 查询：合并腾讯位置与 ip-api，返回地图 */
  const lookup = await sec.lookupIpForAdmin('113.108.0.1');
  assert.equal(lookup.geo.district, '南山区');
  assert.equal(lookup.geo.adcode, '440305');
  assert.equal(lookup.geo.lat, 22.54286);
  assert.equal(lookup.geo.provider, 'tencent+ip-api');
  assert.ok(lookup.mapImage && lookup.mapImage.startsWith('data:image/png;base64,'), 'IP 查询结果应包含位置地图');
  assert.ok(!JSON.stringify(lookup).includes('env-key'), 'IP 查询结果不得泄露 Key');
  assert.equal(intel.intelStats().tencentMap, true, '情报统计应显示腾讯位置服务已接入');

  /* ⑤ 未配置 Key 时降级 */
  delete process.env.TENCENT_MAP_KEY;
  unlinkSync(path.join(dir, 'tencent-map.key'));
  assert.deepEqual(map.mapStatus(), { configured: false, source: 'none' });
  const noKey = await map.geocode('深圳大学').then(() => null, err => err);
  assert.equal(noKey?.code, 'TENCENT_MAP_NO_KEY');
  assert.equal(noKey?.status, 503);

  /* ⑥ 接线检查 */
  const read = rel => readFileSync(path.join(ROOT, rel), 'utf8');
  const adminRoute = read('server/routes/admin/location.js');
  assert.ok(adminRoute.includes("act === 'save'") && adminRoute.includes("act === 'clear'") && adminRoute.includes("location.campus.save"));
  assert.ok(adminRoute.includes("parts[2] === 'tile'") && adminRoute.includes('fetchTile') && adminRoute.includes("'X-Tile-Cache'"));
  assert.ok(read('public/js/api.js').includes('export async function adminLocationTile'));
  assert.ok(read('server/routes/admin/index.js').includes('createAdminLocationRoutes'));
  assert.ok(read('server/routes/system.js').includes("route === 'location'"));
  const adminHtml = read('public/admin.html');
  assert.ok(adminHtml.includes('id="campusAddress"') && adminHtml.includes('id="campusSave"') && adminHtml.includes('id="campusResult"'));
  const adminJs = read('public/js/admin.js');
  assert.ok(adminJs.includes('renderCampus') && adminJs.includes('adminLocationAction') && adminJs.includes('sec-map')
    && adminJs.includes('腾讯位置服务') && adminJs.includes('intel.tencentMap'));
  const mainJs = read('public/js/main.js');
  assert.ok(mainJs.includes('loadCampusInfo') && mainJs.includes('getCampusLocation'));
  const apiJs = read('public/js/api.js');
  assert.ok(apiJs.includes('export function adminLocation') && apiJs.includes('export function getCampusLocation'));
  const labels = read('public/js/audit-labels.js');
  assert.ok(labels.includes("'location.campus.save'") && labels.includes("'location.campus.clear'"));
  const html = read('public/index.html');
  assert.ok(html.includes('id="campusInfo"'));
  const serverSrc = read('server/tencent-map.js');
  assert.ok(serverSrc.includes('TENCENT_MAP_KEY') && serverSrc.includes('tencent-map.key'), '服务端应只从环境变量或本地 Key 文件读取');
  assert.ok(!/key\s*=\s*['"][A-Z0-9-]{20,}['"]/i.test(serverSrc), '代码中不得硬编码 Key');

  console.log(JSON.stringify({
    ok: true,
    checks: ['key-source', 'ip-location', 'geocode', 'weather', 'static-map-cache', 'tile-proxy', 'snapshot-hd', 'campus-save-public-clear', 'lookup-merge-map', 'no-key-fallback', 'wiring'],
  }));
} finally {
  await new Promise(resolve => state.server.close(resolve));
  rmSync(dir, { recursive: true, force: true });
}
