/**
 * 考试地理位置监控与反作弊回归（本地 Mock 腾讯位置服务，不发起真实网络请求）。
 *
 * 覆盖：
 *   - IP 定位缓存、本机/内网地址跳过、失败短缓存、未配置 Key 降级；
 *   - 校区距离判定（偏离校区）、同一考生位置跨城突变（geo-jump）；
 *   - 监考监控行地理增强（本地/公网/多端异地同时在线 multi-location）；
 *   - 监考汇总地图：校区 + 正常/异常考生多标记静态图、缓存与刷新；
 *   - 服务端集成：考前心跳带来源 IP（TRUST_PROXY）→ 结果附带 geo 与 geo-anomaly 线索 →
 *     管理员位置地图接口返回地图、学生无法访问；
 *   - 接线断言：心跳接入、事件类型、监控面板位置异常筛选与地图占位、前端 API 封装。
 * 用法：node tools/check-exam-geo.js
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, copyFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(path.join(tmpdir(), 'judge-exam-geo-'));
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a8b60000000049454e44ae426082', 'hex');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const state = {
  ipHits: new Map(),
  staticCalls: [],
  failStatic: false,
};

const LOCATIONS = {
  '1.2.3.4': { province: '广东省', city: '深圳市', district: '南山区', adcode: 440305, lat: 22.532742, lng: 113.936696 },
  '5.6.7.8': { province: '北京市', city: '北京市', district: '朝阳区', adcode: 110105, lat: 39.9219, lng: 116.4436 },
  '9.9.9.9': { province: '广东省', city: '广州市', district: '天河区', adcode: 440106, lat: 23.1291, lng: 113.2644 },
};

function sendJson(res, value) {
  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

const mock = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/ws/location/v1/ip') {
    if (url.searchParams.get('key') !== 'geo-test-key') return sendJson(res, { status: 311, message: 'key 参数错误' });
    const ip = url.searchParams.get('ip') || '';
    state.ipHits.set(ip, (state.ipHits.get(ip) || 0) + 1);
    if (ip === '6.6.6.6') return sendJson(res, { status: 311, message: '模拟上游错误' });
    const info = LOCATIONS[ip];
    if (!info) return sendJson(res, { status: 0, message: 'Success', result: { location: { lat: null, lng: null }, ad_info: { nation: '中国' } } });
    return sendJson(res, {
      status: 0, message: 'Success',
      result: {
        location: { lat: info.lat, lng: info.lng },
        ad_info: { nation: '中国', province: info.province, city: info.city, district: info.district, adcode: info.adcode },
      },
    });
  }
  if (url.pathname === '/ws/staticmap/v2/') {
    if (url.searchParams.get('key') !== 'geo-test-key') return sendJson(res, { status: 311, message: 'key 参数错误' });
    state.staticCalls.push({
      center: url.searchParams.get('center'),
      zoom: url.searchParams.get('zoom'),
      size: url.searchParams.get('size'),
      markers: url.searchParams.getAll('markers'),
    });
    if (state.failStatic) return sendJson(res, { status: 311, message: '模拟静态图错误' });
    res.writeHead(200, { 'content-type': 'image/png' });
    return res.end(PNG);
  }
  return sendJson(res, { status: 404, message: '未知接口' });
});

await new Promise(resolve => mock.listen(0, '127.0.0.1', resolve));
const mockBase = `http://127.0.0.1:${mock.address().port}`;

const CAMPUS = {
  name: '深圳大学粤海校区',
  address: '广东省深圳市南山区南海大道3688号',
  region: '广东深圳',
  title: '深圳大学粤海校区',
  lat: 22.532742, lng: 113.936696,
  province: '广东省', city: '深圳市', district: '南山区', adcode: '440305',
  updatedAt: Date.now(),
};
writeFileSync(path.join(dir, 'campus-location.json'), JSON.stringify(CAMPUS), 'utf8');

process.env.PYEXAM_DATA_DIR = dir;
process.env.TENCENT_MAP_KEY = 'geo-test-key';
process.env.TENCENT_MAP_API_BASE = mockBase;
process.env.TENCENT_MAP_TIMEOUT_MS = '1500';
process.env.PYEXAM_GEO_CAMPUS_RADIUS_KM = '50';
process.env.PYEXAM_GEO_JUMP_KM = '200';
process.env.PYEXAM_GEO_JUMP_WINDOW_MS = '3600000';
process.env.PYEXAM_GEO_MAP_SIZE = '640*360';
process.env.PYEXAM_GEO_MAX_MARKERS = '10';

const geo = await import('../server/exam-geo.js');
const map = await import('../server/tencent-map.js');

let server = null;
try {
  /* ① 本机 / 内网 / 非法地址不请求外网 */
  assert.equal((await geo.ipGeo('127.0.0.1')).status, 'local');
  assert.equal((await geo.ipGeo('192.168.1.20')).status, 'local');
  assert.equal((await geo.ipGeo('10.0.0.8')).status, 'local');
  assert.equal((await geo.ipGeo('::1')).status, 'local');
  assert.equal((await geo.ipGeo('不是IP')).status, 'unknown');
  assert.equal(state.ipHits.size, 0, '本机/内网/非法地址不应请求腾讯位置服务');

  /* ② IP 定位缓存 */
  const near = await geo.ipGeo('1.2.3.4');
  assert.equal(near.status, 'ok');
  assert.equal(near.label, '广东省深圳市南山区');
  assert.equal(near.lat, LOCATIONS['1.2.3.4'].lat);
  assert.equal(state.ipHits.get('1.2.3.4'), 1);
  const nearAgain = await geo.ipGeo('1.2.3.4');
  assert.equal(nearAgain.label, near.label);
  assert.equal(state.ipHits.get('1.2.3.4'), 1, '相同 IP 在缓存期内不应重复请求');
  assert.ok(geo.examGeoStats().ipCache >= 1);

  /* ③ 校区内 → 无风险；偏离校区 + 跨城 → 两个风险且只报一次新线索 */
  const T0 = Date.now();
  const first = await geo.observePresenceGeo({ examId: 'e1', uid: 'u1', ip: '1.2.3.4', now: T0 });
  assert.equal(first.geo.status, 'ok');
  assert.equal(first.geo.distanceKm, 0);
  assert.equal(first.geo.withinCampus, true);
  assert.equal(first.geo.risk, false);
  assert.equal(first.flags.length, 0);

  const jump = await geo.observePresenceGeo({ examId: 'e1', uid: 'u1', ip: '5.6.7.8', now: T0 + 60000 });
  assert.equal(jump.geo.status, 'ok');
  assert.equal(jump.geo.risk, true);
  assert.ok(jump.geo.distanceKm > 1500 && jump.geo.distanceKm < 2500, '北京到深圳校区距离应在 1500–2500 公里：' + jump.geo.distanceKm);
  const codes = jump.flags.map(f => f.code).sort();
  assert.ok(codes.includes('outside-campus'), '应标记偏离校区');
  assert.ok(codes.includes('geo-jump'), '应标记位置跨城变化');
  assert.equal(jump.newFlags.length, 2, '首次出现两种风险');
  const again = await geo.observePresenceGeo({ examId: 'e1', uid: 'u1', ip: '5.6.7.8', now: T0 + 120000 });
  assert.equal(again.geo.risk, true);
  assert.equal(again.newFlags.length, 0, '同类风险在同一场考试内只应记一次新线索');
  assert.ok(again.flags.some(f => f.code === 'outside-campus' && /公里/.test(f.detail)));
  assert.ok(again.flags.some(f => f.code === 'geo-jump'), '历史跨城位移在同一位置后续心跳中应保持可见');
  assert.equal(state.ipHits.get('5.6.7.8'), 1, '北京 IP 应命中缓存');

  /* 清除某场考试状态后，位置突变重新观察 */
  geo.clearExamGeo('e1');
  assert.equal(geo.examGeoStats().watchers, 0);
  await geo.observePresenceGeo({ examId: 'e1', uid: 'u2', ip: '1.2.3.4', now: T0 });
  const jump2 = await geo.observePresenceGeo({ examId: 'e1', uid: 'u2', ip: '5.6.7.8', now: T0 + 1000 });
  assert.ok(jump2.flags.some(f => f.code === 'geo-jump'));

  /* ④ 失败结果短缓存与未配置降级 */
  const failed = await geo.ipGeo('6.6.6.6');
  assert.equal(failed.status, 'failed');
  assert.ok(failed.label.includes('失败'));
  assert.equal(failed.lat, null);
  const failedAgain = await geo.ipGeo('6.6.6.6');
  assert.equal(failedAgain.status, 'failed');
  assert.equal(state.ipHits.get('6.6.6.6'), 1, '失败结果在短缓存期内不重复请求');
  const failedObserve = await geo.observePresenceGeo({ examId: 'e2', uid: 'u9', ip: '6.6.6.6' });
  assert.equal(failedObserve.geo.risk, false);
  assert.equal(failedObserve.flags.length, 0);

  /* ⑤ 监考监控行地理增强：本地/正常/偏离/多端异地 */
  const rows = [
    { uid: 'u1', name: '甲', presence: { ip: '1.2.3.4', ips: ['1.2.3.4'] } },
    { uid: 'u2', name: '乙', presence: { ip: '9.9.9.9', ips: ['9.9.9.9'] } },
    { uid: 'u3', name: '丙', presence: { ip: '127.0.0.1', ips: ['127.0.0.1'] } },
    { uid: 'u4', name: '丁', presence: { ip: '1.2.3.4', ips: ['1.2.3.4', '5.6.7.8'] } },
    { uid: 'u5', name: '戊', presence: null },
  ];
  await geo.enrichMonitoringGeo(rows, 'e3');
  assert.equal(rows[0].geo.status, 'ok');
  assert.equal(rows[0].geo.risk, false);
  assert.equal(rows[1].geo.status, 'ok');
  assert.equal(rows[1].geo.withinCampus, false);
  assert.ok(rows[1].geo.flags.some(f => f.code === 'outside-campus'));
  assert.equal(rows[2].geo.status, 'local');
  assert.equal(rows[2].geo.risk, false);
  assert.ok(rows[3].geo.flags.some(f => f.code === 'multi-location'), '同一账号两台在线设备跨城应标记多端异地');
  assert.equal(rows[4].geo, null);

  /* ⑥ 监考汇总地图：多标记、颜色、缓存与刷新 */
  const beforeStatic = state.staticCalls.length;
  const geoMap = await geo.buildExamGeoMap(rows);
  assert.equal(geoMap.keyConfigured, true);
  assert.equal(geoMap.configured, true);
  assert.equal(geoMap.campus.name, CAMPUS.name);
  assert.equal(geoMap.radiusKm, 50);
  assert.equal(geoMap.mapped, 3, '仅公网 IP 且解析成功的考生进入地图');
  assert.ok(geoMap.riskCount >= 2);
  const campusMarker = geoMap.markers.find(m => m.kind === 'campus');
  assert.ok(campusMarker && campusMarker.color === 'green');
  assert.ok(geoMap.markers.some(m => m.kind === 'candidate' && m.color === 'blue' && m.uid === 'u1'));
  assert.ok(geoMap.markers.some(m => m.kind === 'candidate' && m.color === 'red' && m.uid === 'u2'));
  const redU4 = geoMap.markers.find(m => m.uid === 'u4');
  assert.equal(redU4.color, 'red', '多端异地考生应标红');
  assert.ok(geoMap.mapImage && geoMap.mapImage.startsWith('data:image/png;base64,'));
  assert.equal(state.staticCalls.length, beforeStatic + 1, '首次应请求静态图');
  const staticReq = state.staticCalls.at(-1);
  assert.equal(staticReq.size, '640*360');
  assert.equal(staticReq.markers.length, 4, '校区 + 3 位考生共 4 个标记');
  assert.ok(staticReq.markers.some(m => m.includes('color:green')));
  assert.ok(staticReq.markers.some(m => m.includes('color:red')));
  assert.ok(staticReq.markers.some(m => m.includes('color:blue')));
  assert.ok(staticReq.center && staticReq.zoom);
  const geoMapCached = await geo.buildExamGeoMap(rows);
  assert.equal(geoMapCached.mapImage, geoMap.mapImage);
  assert.equal(state.staticCalls.length, beforeStatic + 1, '相同标记集合应命中静态图缓存');
  await geo.buildExamGeoMap(rows, { refresh: true });
  assert.equal(state.staticCalls.length, beforeStatic + 2, 'refresh 应重新生成静态图');
  assert.equal(geoMapCached.signature, geoMap.signature);

  const noLocRows = [{ uid: 'l1', name: '本地', presence: { ip: '127.0.0.1' } }];
  const noLoc = await geo.buildExamGeoMap(noLocRows);
  assert.equal(noLoc.reason, 'no-location');
  assert.equal(noLoc.mapImage, null);

  const failBefore = state.staticCalls.length;
  state.failStatic = true;
  const failedMap = await geo.buildExamGeoMap([{ uid: 'u1', name: '甲', geo: rows[0].geo }], { refresh: true });
  assert.equal(failedMap.reason, 'map-error');
  assert.equal(failedMap.mapImage, null);
  assert.ok(failedMap.mapError);
  state.failStatic = false;
  assert.ok(state.staticCalls.length > failBefore);

  /* ⑦ 未配置 Key 降级 */
  const savedKey = process.env.TENCENT_MAP_KEY;
  delete process.env.TENCENT_MAP_KEY;
  const hitsBeforeNoKey = state.ipHits.size;
  const unconfigured = await geo.ipGeo('8.8.8.8');
  assert.equal(unconfigured.status, 'unconfigured');
  assert.equal(unconfigured.label, '未配置腾讯位置服务');
  assert.equal(state.ipHits.size, hitsBeforeNoKey, '未配置 Key 不应发起网络请求');
  const mapNoKey = await geo.buildExamGeoMap(rows);
  assert.equal(mapNoKey.keyConfigured, false);
  assert.equal(mapNoKey.configured, false);
  assert.equal(mapNoKey.reason, 'no-key');
  assert.equal(mapNoKey.mapImage, null);
  process.env.TENCENT_MAP_KEY = savedKey;

  /* ⑧ 距离函数与静态地图参数校验 */
  const km = geo.distanceKm(CAMPUS, LOCATIONS['5.6.7.8']);
  assert.ok(km > 1800 && km < 2100);
  assert.equal(geo.distanceKm({ lat: 22, lng: 113 }, { lat: 22, lng: 113 }), 0);
  assert.equal(geo.distanceKm({ lat: 'x' }, CAMPUS), null);
  const tooMany = Array.from({ length: 101 }, () => ({ lat: 22.5, lng: 113.9 }));
  await assert.rejects(() => map.staticMapDataUrl({ markers: tooMany }), error => error.status === 400 && error.code === 'TENCENT_MAP_MARKERS');
  await assert.rejects(() => map.staticMapDataUrl({ markers: [{ lat: 999, lng: 0 }] }), error => error.code === 'TENCENT_MAP_COORDS');
  const badColor = await map.staticMapDataUrl({ markers: [{ lat: 22.5, lng: 113.9, color: 'javascript', label: '<' }] });
  assert.ok(badColor.startsWith('data:image/png;base64,'));
  const lastStatic = state.staticCalls.at(-1);
  assert.ok(lastStatic.markers[0].includes('color:red'), '未知颜色应回退为 red');
  assert.ok(!lastStatic.markers[0].includes('label:'), '非法标记字母应被忽略');

  /* ⑨ 服务端集成：心跳来源 IP（TRUST_PROXY）→ 结果 geo/事件 → 管理员地图接口 */
  const srvDir = mkdtempSync(path.join(tmpdir(), 'judge-exam-geo-srv-'));
  for (const f of ['questions.json']) copyFileSync(path.join(ROOT, 'data', f), path.join(srvDir, f));
  for (const f of ['solutions.json', 'topics.json']) {
    const src = path.join(ROOT, 'public', 'data', f);
    if (existsSync(src)) copyFileSync(src, path.join(srvDir, f));
  }
  writeFileSync(path.join(srvDir, 'users.json'), '[]', 'utf8');
  writeFileSync(path.join(srvDir, 'submissions.json'), '[]', 'utf8');
  writeFileSync(path.join(srvDir, 'campus-location.json'), JSON.stringify(CAMPUS), 'utf8');
  const port = await new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port: p } = probe.address();
      probe.close(() => resolve(p));
    });
  });
  const base = `http://127.0.0.1:${port}`;
  const adminPass = 'test-geo-admin-pass';
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env, PORT: String(port), HTTPS: '0', HOST: '127.0.0.1', ADMIN_PASSWORD: adminPass,
      PYEXAM_DATA_DIR: srvDir, PYEXAM_DISABLE_DOCKER: '1', PYEXAM_TEST_MODE: '1', PYEXAM_AI_WARMUP: '0',
      SECURITY_GEO_LOOKUP: '0', TRUST_PROXY: '1',
      TENCENT_MAP_KEY: 'geo-test-key', TENCENT_MAP_API_BASE: mockBase, TENCENT_MAP_TIMEOUT_MS: '1500',
      PYEXAM_GEO_CAMPUS_RADIUS_KM: '50', PYEXAM_GEO_JUMP_KM: '200', PYEXAM_GEO_JUMP_WINDOW_MS: '3600000',
    },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  server = child;
  let log = '';
  child.stdout.on('data', d => { log += d; });
  child.stderr.on('data', d => { log += d; });
  const call = async (token, p, body, headers = {}) => {
    const r = await fetch(base + p, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    let data = null;
    try { data = await r.json(); } catch { /* ignore */ }
    return { status: r.status, data };
  };

  let ready = false;
  for (let i = 0; i < 120; i += 1) {
    await sleep(250);
    try { if ((await fetch(base + '/api/health')).ok) { ready = true; break; } } catch { /* waiting */ }
  }
  assert.ok(ready, '测试服务应启动成功：' + log.slice(-400));

  const admin = await call(null, '/api/auth/login', { username: 'administrator', password: adminPass });
  assert.equal(admin.status, 200);
  const adminToken = admin.data?.token;
  assert.ok(adminToken);
  const UA_CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
  const username = 'geo_' + Math.random().toString(36).slice(2, 7);
  const reg = await call(null, '/api/auth/register', { username, password: 'geoPass8657' }, { 'X-Forwarded-For': '1.2.3.4', 'User-Agent': UA_CHROME });
  assert.equal(reg.status, 200, '注册应成功：' + JSON.stringify(reg.data));
  const token = reg.data.token;
  const uid = reg.data.user.id;
  const bank = JSON.parse(readFileSync(path.join(srvDir, 'questions.json'), 'utf8'));
  const list = Array.isArray(bank) ? bank : bank.questions;
  const q0 = list.find(q => q.published !== false) || list[0];
  const started = await call(adminToken, '/api/exam/start', { title: '地理监考集成测试', durationMs: 10 * 60 * 1000, questionIds: [q0.id] });
  assert.equal(started.status, 200, '发布考试应成功：' + JSON.stringify(started.data));
  const examId = started.data.exam.id;

  const beat = await call(token, '/api/exam/presence', {
    examId, sessionId: 'sess-geo-0001', questionId: q0.id, entered: true, fullscreen: true, hidden: false, idleSec: 0,
  }, { 'X-Forwarded-For': '1.2.3.4', 'User-Agent': UA_CHROME });
  assert.equal(beat.status, 200, '首次心跳应成功：' + JSON.stringify(beat.data));
  await sleep(300);

  let results = await call(adminToken, `/api/admin/exams/${examId}/results`);
  assert.equal(results.status, 200);
  let row = results.data.monitoring.find(m => m.uid === uid);
  assert.ok(row, '监考列表应包含考生');
  assert.ok(row.presence?.ips?.includes('1.2.3.4'), '在线状态应附带活跃 IP 集合：' + JSON.stringify(row.presence));
  assert.equal(row.geo?.status, 'ok');
  assert.equal(row.geo?.label, '广东省深圳市南山区');
  assert.equal(row.geo?.risk, false);
  assert.equal(row.geo?.withinCampus, true);
  assert.ok(!(row.events || []).some(e => e.kind === 'geo-anomaly'), '校区内不应产生地理异常');

  const beat2 = await call(token, '/api/exam/presence', {
    examId, sessionId: 'sess-geo-0001', questionId: q0.id, entered: true, fullscreen: true, hidden: false, idleSec: 0,
  }, { 'X-Forwarded-For': '5.6.7.8', 'User-Agent': UA_CHROME });
  assert.equal(beat2.status, 200);

  let eventRow = null;
  for (let i = 0; i < 20; i += 1) {
    await sleep(150);
    results = await call(adminToken, `/api/admin/exams/${examId}/results`);
    row = results.data.monitoring.find(m => m.uid === uid);
    eventRow = (row?.events || []).find(e => e.kind === 'geo-anomaly');
    if (eventRow && row?.geo?.risk) break;
  }
  assert.ok(row.geo?.risk, '跨城后结果应标记地理风险');
  assert.ok(row.geo?.flags?.some(f => f.code === 'geo-jump'));
  assert.ok(row.geo?.flags?.some(f => f.code === 'outside-campus'));
  assert.ok(eventRow, '跨城后应记录 geo-anomaly 监考线索');
  assert.equal(eventRow.counted, false, '默认规则不自动计点，仅作复核线索');

  const mapRes = await call(adminToken, `/api/admin/exams/${examId}/geo-map`);
  assert.equal(mapRes.status, 200, '管理员应能获取监考位置地图：' + JSON.stringify(mapRes.data).slice(0, 200));
  assert.equal(mapRes.data.keyConfigured, true);
  assert.equal(mapRes.data.campus.name, CAMPUS.name);
  assert.ok(mapRes.data.markers.some(m => m.kind === 'campus' && m.color === 'green'));
  assert.ok(mapRes.data.markers.some(m => m.kind === 'candidate' && m.uid === uid && m.color === 'red'));
  assert.ok(mapRes.data.mapImage && mapRes.data.mapImage.startsWith('data:image/png;base64,'));
  assert.equal(JSON.stringify(mapRes.data).includes('geo-test-key'), false, '地图响应不得泄露 Key');

  const denied = await call(token, `/api/admin/exams/${examId}/geo-map`);
  assert.equal(denied.status, 403, '学生不能访问管理员监考位置地图');

  /* 多端异地同时在线：同账号另一会话从校区所在城市在线（另取令牌，避免单会话跨网漂移） */
  const login2 = await call(null, '/api/auth/login', { username, password: 'geoPass8657' }, { 'X-Forwarded-For': '1.2.3.4', 'User-Agent': UA_CHROME });
  assert.equal(login2.status, 200, '同账号第二会话登录应成功：' + JSON.stringify(login2.data));
  const token2 = login2.data?.token;
  assert.ok(token2);
  const beat3 = await call(token2, '/api/exam/presence', {
    examId, sessionId: 'sess-geo-0002', questionId: q0.id, entered: true, fullscreen: true, hidden: false, idleSec: 0,
  }, { 'X-Forwarded-For': '1.2.3.4', 'User-Agent': UA_CHROME });
  assert.equal(beat3.status, 200, '第二会话心跳应成功：' + JSON.stringify(beat3.data));
  await sleep(200);
  results = await call(adminToken, `/api/admin/exams/${examId}/results`);
  row = results.data.monitoring.find(m => m.uid === uid);
  assert.ok(row.geo?.flags?.some(f => f.code === 'multi-location'), '两个在线会话跨城应标记多端异地：' + JSON.stringify(row.geo?.flags));

  child.kill();
  await new Promise(resolve => {
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ignore */ } resolve(); }, 3000);
    child.once('exit', () => { clearTimeout(timer); resolve(); });
  });
  server = null;
  rmSync(srvDir, { recursive: true, force: true });

  /* ⑩ 接线断言 */
  const read = rel => readFileSync(path.join(ROOT, rel), 'utf8');
  const presenceRoute = read('server/routes/exam.js');
  assert.ok(presenceRoute.includes('observePresenceGeo') && presenceRoute.includes("'geo-anomaly'"), '心跳应观察来源 IP 位置并记录地理异常');
  assert.ok(presenceRoute.includes('clearExamGeo'), '收卷应清理地理观察状态');
  assert.ok(read('server/exam.js').includes('enrichMonitoringGeo') && read('server/exam.js').includes("'geo-anomaly'"), '考试结果应增强地理信息');
  assert.ok(read('server/routes/admin/exams.js').includes("parts[3] === 'geo-map'") && read('server/routes/admin/exams.js').includes('buildExamGeoMap'));
  assert.ok(read('public/js/conduct-labels.js').includes("'geo-anomaly'"));
  assert.ok(read('public/js/api.js').includes('adminExamGeoMap'));
  const monitorSrc = read('public/js/exam-monitor.js');
  assert.ok(monitorSrc.includes('monitor-geo-map') && monitorSrc.includes("geo: '位置异常'") && monitorSrc.includes('geo-flags') && monitorSrc.includes('loadGeoMap'));
  assert.ok(read('public/css/records.css').includes('.monitor-geo-map-img') && read('public/css/records.css').includes('.monitor-geo-flag'));
  assert.ok(read('server/config.js').includes('EXAM_GEO') && read('server/config.js').includes('PYEXAM_GEO_CAMPUS_RADIUS_KM'));

  console.log(JSON.stringify({
    ok: true,
    checks: [
      'local-skip', 'ip-cache', 'campus-outside', 'geo-jump', 'failure-cache',
      'enrich-monitoring', 'multi-location', 'exam-map-markers', 'map-cache',
      'no-key', 'geo-validation', 'server-integration', 'permissions', 'wiring',
    ],
  }));
} finally {
  if (server) {
    try { server.kill(); } catch { /* ignore */ }
  }
  await new Promise(resolve => mock.close(resolve));
  geo?.resetExamGeoCache?.();
  map?.clearTencentMapCache?.();
  rmSync(dir, { recursive: true, force: true });
}
