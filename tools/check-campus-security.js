/**
 * 多校区、地图清晰度与超距反作弊回归（本地 Mock 腾讯位置服务）。
 *
 * 覆盖：
 *   ① 校区存储兼容旧版单校区并升级为多校区 v2；增删改、设为主校区与参数校验
 *   ② 高清地图：校区地图请求 900*506 + scale=2 + zoom=16，静态图默认 2 倍图
 *   ③ 多校区判定：按最近的启用校区计算距离；允许范围内 / 警告区间 / 直接交卷区间
 *   ④ 服务端集成：心跳超出警告距离 → 记录警告并在下一次心跳下发给考生；
 *      超出直接交卷距离 → 强制交卷并写入处罚台账，学生无法继续作答；
 *      位于第二校区范围 → 不告警；监考地图标注全部校区
 *   ⑤ 管理事件、审计标签与后台/学生端接线断言
 * 用法：node tools/check-campus-security.js
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gcj02ToWgs84 } from '../server/geo-coords.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(path.join(tmpdir(), 'judge-campus-security-'));
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a8b60000000049454e44ae426082', 'hex');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const CAMPUS_YUEHAI = {
  name: '粤海校区', address: '广东省深圳市南山区南海大道3688号', region: '深圳',
  title: '深圳大学(粤海校区)', lat: 22.532742, lng: 113.936696,
  province: '广东省', city: '深圳市', district: '南山区', adcode: '440305',
};
const CAMPUS_LIHU = {
  name: '丽湖校区', address: '广东省深圳市南山区深圳大学丽湖校区', region: '深圳',
  title: '深圳大学(丽湖校区)', lat: 22.5940, lng: 113.9780,
  province: '广东省', city: '深圳市', district: '南山区', adcode: '440305',
};
const LOCATIONS = {
  '1.2.3.4': { province: '广东省', city: '深圳市', district: '南山区', adcode: 440305, lat: 22.532742, lng: 113.936696 },
  '2.2.2.2': { province: '广东省', city: '深圳市', district: '南山区', adcode: 440305, lat: 22.5940, lng: 113.9780 },
  /* 距粤海校区约 1 公里：超过 600 米警告线、未到 5000 米交卷线 */
  '4.4.4.4': { province: '广东省', city: '深圳市', district: '南山区', adcode: 440305, lat: 22.541742, lng: 113.936696 },
  '5.6.7.8': { province: '北京市', city: '北京市', district: '朝阳区', adcode: 110105, lat: 39.9219, lng: 116.4436 },
  /* 距粤海校区约 5.5 公里、距丽湖校区约 13 公里：最近为粤海校区，超过 5000 米交卷线 */
  '7.7.7.7': { province: '广东省', city: '深圳市', district: '南山区', adcode: 440305, lat: 22.4827, lng: 113.936696 },
};
const state = { staticCalls: [], geocodeHits: 0, tileCalls: [], placeSearchHits: 0, aoiCalls: 0, overpassCalls: 0 };

function sendJson(res, value) {
  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

const mock = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/ws/location/v1/ip') {
    if (url.searchParams.get('key') !== 'campus-test-key') return sendJson(res, { status: 311, message: 'key 参数错误' });
    const info = LOCATIONS[url.searchParams.get('ip') || ''];
    if (!info) return sendJson(res, { status: 0, message: 'Success', result: { location: { lat: null, lng: null }, ad_info: { nation: '中国' } } });
    return sendJson(res, {
      status: 0, message: 'Success',
      result: {
        location: { lat: info.lat, lng: info.lng },
        ad_info: { nation: '中国', province: info.province, city: info.city, district: info.district, adcode: info.adcode },
      },
    });
  }
  if (url.pathname === '/ws/geocoder/v1/') {
    if (url.searchParams.get('key') !== 'campus-test-key') return sendJson(res, { status: 311, message: 'key 参数错误' });
    state.geocodeHits += 1;
    const locParam = url.searchParams.get('location');
    if (locParam) {
      const [rLat, rLng] = String(locParam).split(',').map(Number);
      const nearYuehai = Math.abs(rLat - CAMPUS_YUEHAI.lat) < 0.02 && Math.abs(rLng - CAMPUS_YUEHAI.lng) < 0.02;
      const info = nearYuehai ? CAMPUS_YUEHAI : CAMPUS_LIHU;
      const revAddress = nearYuehai ? '广东省深圳市南山区南海大道3688号（地图选点）' : '广东省深圳市南山区深圳大学丽湖校区（地图选点）';
      return sendJson(res, {
        status: 0, message: 'Success',
        result: {
          title: '地图选点位置',
          address: revAddress,
          formatted_addresses: { recommend: revAddress },
          location: { lat: rLat, lng: rLng },
          address_components: { province: info.province, city: info.city, district: info.district },
          ad_info: { adcode: info.adcode },
        },
      });
    }
    const address = url.searchParams.get('address') || '';
    if (address.includes('不存在')) return sendJson(res, { status: 347, message: '查询无结果' });
    const info = address.includes('丽湖') ? CAMPUS_LIHU : CAMPUS_YUEHAI;
    return sendJson(res, {
      status: 0, message: 'Success',
      result: {
        title: info.title,
        location: { lat: info.lat, lng: info.lng },
        address_components: { province: info.province, city: info.city, district: info.district },
        ad_info: { adcode: info.adcode },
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
          update_time: '2027-01-02 12:00',
          infos: { weather: '多云', temperature: 18, wind_direction: '北风', wind_power: '3-4级', humidity: 52, air_pressure: 1014 },
        }],
      },
    });
  }
  if (url.pathname === '/ws/place/v1/search') {
    if (url.searchParams.get('key') !== 'campus-test-key') return sendJson(res, { status: 311, message: 'key 参数错误' });
    state.placeSearchHits += 1;
    const keyword = url.searchParams.get('keyword') || '';
    const nearby = /nearby\(([\d.\-]+),([\d.\-]+),([\d.]+)\)/.exec(url.searchParams.get('boundary') || '');
    const baseLat = nearby ? Number(nearby[1]) : CAMPUS_YUEHAI.lat;
    const baseLng = nearby ? Number(nearby[2]) : CAMPUS_YUEHAI.lng;
    if (keyword.includes('估算园区')) {
      const data = [
        [0, 0, '估算园区'],
        [0.0005, 0.0003, '估算园区一期'],
        [-0.0004, 0.0004, '估算园区二期'],
        [0.0002, -0.0004, '估算园区停车场'],
      ].map(([dLat, dLng, title], index) => ({
        id: 'poi-est-' + index, title, address: '估算园区内', category: '房产小区:住宅区:住宅小区',
        location: { lat: baseLat + dLat, lng: baseLng + dLng },
      }));
      return sendJson(res, { status: 0, message: 'Success', count: data.length, data });
    }
    if (keyword.includes('孤立建筑')) {
      const data = [{ id: 'poi-alone', title: '孤立建筑', address: '测试路', category: '房产小区:商务楼宇', location: { lat: baseLat, lng: baseLng } }];
      return sendJson(res, { status: 0, message: 'Success', count: 1, data });
    }
    const all = [
      { id: 'poi-aoi', title: '测试大楼', address: '测试路1号', category: '房产小区:商务楼宇', location: { lat: CAMPUS_YUEHAI.lat, lng: CAMPUS_YUEHAI.lng } },
      { id: 'poi-osm', title: '开源楼', address: '测试路2号', category: '教育学校:大学', location: { lat: CAMPUS_YUEHAI.lat + 0.0001, lng: CAMPUS_YUEHAI.lng } },
    ];
    const data = all.filter(item => !keyword || item.title.includes(keyword));
    return sendJson(res, { status: 0, message: 'Success', count: data.length, data });
  }
  if (url.pathname === '/ws/place/v1/aoi') {
    if (url.searchParams.get('key') !== 'campus-test-key') return sendJson(res, { status: 311, message: 'key 参数错误' });
    state.aoiCalls += 1;
    const id = url.searchParams.get('id') || '';
    if (id === 'poi-aoi') {
      const dLat = 20 / 111320;
      const dLng = 20 / (111320 * Math.cos(CAMPUS_YUEHAI.lat * Math.PI / 180));
      const lng = CAMPUS_YUEHAI.lng;
      const lat = CAMPUS_YUEHAI.lat;
      return sendJson(res, {
        status: 0, message: 'Success',
        result: {
          count: 1,
          data: [{
            id, title: '测试大楼', address: '测试路1号', location: { lat, lng },
            polygon: {
              type: 'Polygon',
              coordinates: [[
                [lng - dLng, lat - dLat], [lng + dLng, lat - dLat], [lng + dLng, lat + dLat], [lng - dLng, lat + dLat], [lng - dLng, lat - dLat],
              ]],
            },
          }],
        },
      });
    }
    return sendJson(res, { status: 113, message: '此功能未被授权' });
  }
  if (url.pathname === '/overpass') {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      state.overpassCalls += 1;
      const around = /around:\d+,([\d.\-]+),([\d.\-]+)/.exec(body || '');
      const qLat = around ? Number(around[1]) : CAMPUS_YUEHAI.lat;
      if (Math.abs(qLat - CAMPUS_YUEHAI.lat) > 0.02) {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ elements: [] }));
        return;
      }
      /* OSM 为 WGS-84：模拟的「开源楼」位于粤海校区偏移点在 WGS-84 下的真实位置 */
      const wgsHit = gcj02ToWgs84(CAMPUS_YUEHAI.lat + 0.0001, CAMPUS_YUEHAI.lng);
      const lat = wgsHit.lat;
      const lng = wgsHit.lng;
      const dLat = 15 / 111320;
      const dLng = 20 / (111320 * Math.cos(lat * Math.PI / 180));
      const geometry = [
        { lat: lat - dLat, lon: lng - dLng },
        { lat: lat - dLat, lon: lng + dLng },
        { lat: lat + dLat, lon: lng + dLng },
        { lat: lat + dLat, lon: lng - dLng },
        { lat: lat - dLat, lon: lng - dLng },
      ];
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        elements: [{ type: 'way', id: 1001, tags: { building: 'university', name: '开源楼' }, geometry }],
      }));
    });
    return;
  }
  if (url.pathname === '/ws/staticmap/v2/') {
    if (url.searchParams.get('key') !== 'campus-test-key') return sendJson(res, { status: 311, message: 'key 参数错误' });
    state.staticCalls.push({
      center: url.searchParams.get('center'),
      zoom: url.searchParams.get('zoom'),
      size: url.searchParams.get('size'),
      scale: url.searchParams.get('scale'),
      markers: url.searchParams.getAll('markers'),
    });
    res.writeHead(200, { 'content-type': 'image/png' });
    return res.end(PNG);
  }
  if (url.pathname === '/tile') {
    state.tileCalls.push({
      z: url.searchParams.get('z'),
      x: url.searchParams.get('x'),
      y: url.searchParams.get('y'),
      styleid: url.searchParams.get('styleid'),
      version: url.searchParams.get('version'),
    });
    res.writeHead(200, { 'content-type': 'image/png' });
    return res.end(PNG);
  }
  return sendJson(res, { status: 404, message: '未知接口' });
});

await new Promise(resolve => mock.listen(0, '127.0.0.1', resolve));
const mockBase = `http://127.0.0.1:${mock.address().port}`;

process.env.PYEXAM_DATA_DIR = dir;
process.env.TENCENT_MAP_KEY = 'campus-test-key';
process.env.TENCENT_MAP_API_BASE = mockBase;
process.env.TENCENT_MAP_TIMEOUT_MS = '2000';
process.env.PYEXAM_GEO_CAMPUS_RADIUS_KM = '2';
process.env.PYEXAM_CAMPUS_MAP_SIZE = '900*506';
process.env.PYEXAM_CAMPUS_MAP_ZOOM = '16';
process.env.PYEXAM_CAMPUS_MAP_SCALE = '2';
process.env.PYEXAM_CAMPUS_MAX = '8';
process.env.PYEXAM_OUTLINE_OVERPASS_URLS = mockBase + '/overpass';
process.env.PYEXAM_OUTLINE_TIMEOUT_MS = '2000';

const campus = await import('../server/campus-location.js');
const geo = await import('../server/exam-geo.js');
const map = await import('../server/tencent-map.js');
const outline = await import('../server/building-outline.js');

let server = null;
try {
  /* ① 旧版单校区兼容 + 多校区 CRUD + 校验 */
  writeFileSync(path.join(dir, 'campus-location.json'), JSON.stringify({
    ...CAMPUS_YUEHAI, updatedAt: Date.now(),
  }), 'utf8');
  const legacy = campus.readCampuses();
  assert.equal(legacy.length, 1, '旧版单校区应读取为一个校区');
  assert.equal(legacy[0].id, 'main');
  assert.equal(legacy[0].radiusM, 2000, '旧版未设置范围时应沿用公里配置');
  assert.equal(campus.readCampus().lat, CAMPUS_YUEHAI.lat);
  const legacyStatus = await campus.campusStatus({ withMap: false });
  assert.equal(legacyStatus.configured, true);
  assert.equal(legacyStatus.campuses.length, 1);
  assert.equal(legacyStatus.location.id, 'main');

  await campus.clearCampus();
  assert.equal((await campus.campusStatus({ withMap: false })).configured, false);

  const yuehai = await campus.saveCampus({
    name: '粤海校区', region: '深圳', address: CAMPUS_YUEHAI.address,
    radiusM: 300, warnM: 600, submitM: 5000,
  });
  assert.equal(yuehai.configured, true);
  assert.equal(yuehai.location.name, '粤海校区');
  assert.equal(yuehai.location.radiusM, 300);
  assert.equal(yuehai.location.warnM, 600);
  assert.equal(yuehai.location.submitM, 5000);
  assert.equal(yuehai.location.isPrimary, true, '第一个校区自动成为主校区');
  assert.ok(yuehai.mapImage.startsWith('data:image/png;base64,'));
  assert.equal(state.staticCalls.at(-1).size, '900*506', '校区地图应请求大尺寸');
  assert.equal(state.staticCalls.at(-1).scale, '2', '校区地图应请求 2 倍高清图');
  assert.equal(state.staticCalls.at(-1).zoom, '16');
  assert.ok(yuehai.weather && yuehai.weather.weather === '多云');

  const lihu = await campus.saveCampus({
    name: '丽湖校区', region: '深圳', address: CAMPUS_LIHU.address,
    radiusM: 800, warnM: 1200, submitM: 0,
  });
  assert.equal(lihu.campuses.length, 2);
  assert.equal(lihu.primaryId, yuehai.location.id, '新增第二校区不应改变主校区');
  assert.equal(lihu.location.name, '丽湖校区');
  assert.equal(lihu.location.isPrimary, false);
  const stored = JSON.parse(readFileSync(path.join(dir, 'campus-location.json'), 'utf8'));
  assert.equal(stored.version, 2);
  assert.equal(stored.campuses.length, 2);
  assert.ok(!JSON.stringify(stored).includes('campus-test-key'), '校区数据不得写入 Key');

  // 校验
  const rejects = async (payload, re) => {
    const err = await campus.saveCampus(payload).then(() => null, e => e);
    assert.ok(err && err.status === 400 && re.test(err.message), '应拒绝非法参数：' + JSON.stringify(payload));
  };
  await rejects({ address: 'x' }, /完整地址/);
  await rejects({ address: CAMPUS_YUEHAI.address, radiusM: 5 }, /允许范围/);
  await rejects({ address: CAMPUS_YUEHAI.address, radiusM: 500, warnM: 400 }, /警告距离/);
  await rejects({ address: CAMPUS_YUEHAI.address, radiusM: 500, warnM: 800, submitM: 600 }, /直接交卷/);
  await rejects({ address: '不存在的地址', radiusM: 500 }, /腾讯位置服务|无结果/);
  assert.equal(campus.readCampuses().length, 2, '校验失败不应写入新校区');

  // 更新第二校区、设为主校区、删除
  const edited = await campus.saveCampus({
    id: lihu.location.id, name: '丽湖校区', region: '深圳', address: CAMPUS_LIHU.address,
    radiusM: 900, warnM: 1500, submitM: 4000, enabled: true,
  });
  assert.equal(edited.location.radiusM, 900);
  assert.equal(edited.campuses.find(c => c.id === lihu.location.id).warnM, 1500);
  const switched = await campus.setPrimaryCampus(lihu.location.id);
  assert.equal(switched.primaryId, lihu.location.id);
  assert.equal(switched.campuses.find(c => c.id === lihu.location.id).isPrimary, true);
  const removed = await campus.removeCampus(yuehai.location.id);
  assert.equal(removed.campuses.length, 1);
  assert.equal(removed.primaryId, lihu.location.id, '删除主校区后应顺延剩余校区');
  const removedAll = await campus.removeCampus(lihu.location.id);
  assert.equal(removedAll.configured, false);
  assert.equal(existsSync(path.join(dir, 'campus-location.json')), false);

  /* 准备固定两校区用于地理判定 */
  await campus.saveCampus({
    name: '粤海校区', region: '深圳', address: CAMPUS_YUEHAI.address,
    radiusM: 300, warnM: 600, submitM: 5000,
  });
  await campus.saveCampus({
    name: '丽湖校区', region: '深圳', address: CAMPUS_LIHU.address,
    radiusM: 800, warnM: 1200, submitM: 0,
  });
  const campuses = campus.readActiveCampuses();
  assert.equal(campuses.length, 2);

  /* ② 静态地图清晰度默认值 */
  map.clearTencentMapCache();
  await map.staticMapDataUrl({ lat: CAMPUS_YUEHAI.lat, lng: CAMPUS_YUEHAI.lng });
  assert.equal(state.staticCalls.at(-1).size, '640*360', '默认静态图尺寸');
  assert.equal(state.staticCalls.at(-1).scale, '2', '默认静态图应使用 2 倍清晰度');
  await map.staticMapDataUrl({ lat: CAMPUS_YUEHAI.lat, lng: CAMPUS_YUEHAI.lng, size: '1600*900', scale: 2 });
  const afterOversize = state.staticCalls.at(-1);
  assert.equal(afterOversize.scale, '2');
  assert.equal(afterOversize.size, '640*360', '2 倍图尺寸超出建议范围时回退默认尺寸');

  /* ③ 多校区距离判定与处置级别 */
  geo.resetExamGeoCache();
  const nearLihu = await geo.observePresenceGeo({ examId: 'ev', uid: 'u-lihu', ip: '2.2.2.2' });
  assert.equal(nearLihu.geo.campusName, '丽湖校区', '应匹配最近的校区');
  assert.equal(nearLihu.geo.withinCampus, true);
  assert.equal(nearLihu.geo.action, 'none');
  assert.equal(nearLihu.enforcement.action, 'none');

  const warnObs = await geo.observePresenceGeo({ examId: 'ev', uid: 'u-warn', ip: '4.4.4.4' });
  assert.equal(warnObs.geo.campusName, '粤海校区');
  assert.ok(warnObs.geo.distanceM > 900 && warnObs.geo.distanceM < 1100, '距离应约为 1000 米：' + warnObs.geo.distanceM);
  assert.equal(warnObs.geo.withinCampus, false);
  assert.equal(warnObs.geo.action, 'warn');
  assert.equal(warnObs.enforcement.action, 'warn');
  assert.match(warnObs.enforcement.message, /警告|返回校区/);
  assert.ok(warnObs.newFlags.some(f => f.code === 'outside-campus'));
  assert.ok(warnObs.geo.flags.some(f => f.code === 'outside-campus' && /公里/.test(f.detail) && /米/.test(f.detail)));

  const submitObs = await geo.observePresenceGeo({ examId: 'ev', uid: 'u-submit', ip: '7.7.7.7' });
  assert.equal(submitObs.geo.action, 'submit');
  assert.equal(submitObs.enforcement.action, 'submit');
  assert.match(submitObs.enforcement.message, /自动交卷/);
  assert.ok(submitObs.geo.distanceM > 5000);

  /* 监考地图：两校区均标注 */
  map.clearTencentMapCache();
  const geoMap = await geo.buildExamGeoMap([
    { uid: 'u-lihu', name: '甲', geo: nearLihu.geo },
    { uid: 'u-warn', name: '乙', geo: warnObs.geo },
  ]);
  assert.equal(geoMap.campuses.length, 2);
  assert.equal(geoMap.markers.filter(m => m.kind === 'campus').length, 2, '两校区都应出现在地图上');
  const mapCall = state.staticCalls.at(-1);
  assert.equal(mapCall.scale, '2', '监考地图同样使用 2 倍清晰度');
  assert.equal(mapCall.markers.filter(m => m.includes('color:green')).length, 2);

  /* ③b 边界形状（多边形 / 矩形 / 建筑物）、地图选点与定位精度保守判定 */
  const P = { lat: CAMPUS_YUEHAI.lat, lng: CAMPUS_YUEHAI.lng };
  const dLat = 20 / 111320;
  const dLng = 20 / (111320 * Math.cos(P.lat * Math.PI / 180));
  const polyVertices = [
    { lat: P.lat - dLat, lng: P.lng - dLng },
    { lat: P.lat - dLat, lng: P.lng + dLng },
    { lat: P.lat + dLat, lng: P.lng + dLng },
    { lat: P.lat + dLat, lng: P.lng - dLng },
  ];
  const at = (northM, eastM = 0) => ({
    lat: P.lat + northM / 111320,
    lng: P.lng + eastM / (111320 * Math.cos(P.lat * Math.PI / 180)),
  });
  const polySaved = await campus.saveCampus({
    name: '多边形范围', region: '深圳', boundaryType: 'polygon', vertices: polyVertices,
    warnM: 20, submitM: 50, lat: P.lat, lng: P.lng,
  });
  assert.equal(polySaved.location.boundaryType, 'polygon');
  assert.equal(polySaved.location.coordSource, 'map', '地图选点应标记坐标来源');
  assert.equal(polySaved.location.vertices.length, 4);
  assert.ok(/南山区/.test(polySaved.location.address), '地图选点应逆地理编码补全地址：' + polySaved.location.address);
  const polyLoc = polySaved.location;
  const pInside = geo.evaluateCampus(polyLoc, at(0, 0));
  assert.equal(pInside.inside, true);
  assert.equal(pInside.action, 'none');
  const pNear = geo.evaluateCampus(polyLoc, at(30, 0));
  assert.equal(pNear.inside, false);
  assert.ok(pNear.outsideDistanceM > 8 && pNear.outsideDistanceM < 12, '边界外 10 米：' + pNear.outsideDistanceM);
  assert.equal(pNear.action, 'none', '未超过警告缓冲距离不应告警');
  const pWarn = geo.evaluateCampus(polyLoc, at(50, 0));
  assert.ok(pWarn.outsideDistanceM > 28 && pWarn.outsideDistanceM < 32);
  assert.equal(pWarn.action, 'warn');
  const pSubmit = geo.evaluateCampus(polyLoc, at(90, 0));
  assert.equal(pSubmit.action, 'submit');

  /* 定位误差修正：仅当超出距离扣除误差后仍超过阈值才处置 */
  const noisyWarn = geo.applyPositionAccuracy(pWarn, 25);
  assert.equal(noisyWarn.action, 'none', '定位误差 25 米时不应因边界外 30 米而告警');
  assert.equal(noisyWarn.confidentOutside, true);
  assert.ok(noisyWarn.effectiveOutsideM < 10);
  const uncertainWarn = geo.applyPositionAccuracy(pWarn, 35);
  assert.equal(uncertainWarn.uncertain, true, '误差大于超出距离时应标记为不确定');
  assert.equal(uncertainWarn.action, 'none');
  assert.equal(geo.applyPositionAccuracy(pWarn, 5).action, 'warn');
  assert.equal(geo.applyPositionAccuracy(pSubmit, 30).action, 'warn', '误差 30 米时 70 米外不自动交卷，仅警告');
  assert.equal(geo.applyPositionAccuracy(pSubmit, 10).action, 'submit');
  const nearestNoisy = geo.nearestCampus({ status: 'ok', ...at(50, 0), accuracyM: 25 }, [polyLoc]);
  assert.equal(nearestNoisy.action, 'none');
  assert.equal(nearestNoisy.accuracyM, 25);
  assert.equal(geo.nearestCampus({ status: 'ok', ...at(50, 0), accuracyM: 5 }, [polyLoc]).action, 'warn');

  /* 矩形：宽 60 深 40，旋转 0 */
  const rectSaved = await campus.saveCampus({
    name: '矩形范围', region: '深圳', address: CAMPUS_YUEHAI.address,
    boundaryType: 'rectangle', widthM: 60, depthM: 40, rotation: 0, warnM: 10, submitM: 30,
  });
  const rectLoc = rectSaved.location;
  assert.equal(rectLoc.boundaryType, 'rectangle');
  assert.equal(rectLoc.vertices.length, 4, '矩形应生成 4 个角点');
  assert.equal(geo.evaluateCampus(rectLoc, at(19, 29)).inside, true, '矩形内靠近角点应判定在内');
  const rectEdge = geo.evaluateCampus(rectLoc, at(25, 0));
  assert.equal(rectEdge.inside, false);
  assert.ok(Math.abs(rectEdge.outsideDistanceM - 5) < 1.5, '矩形边界外 5 米：' + rectEdge.outsideDistanceM);
  assert.equal(geo.evaluateCampus(rectLoc, at(32, 0)).action, 'warn');
  assert.equal(geo.evaluateCampus(rectLoc, at(55, 0)).action, 'submit');

  /* 建筑物：宽 30 深 20，旋转 90 度（宽沿南北、深沿东西），带名称 */
  const bSaved = await campus.saveCampus({
    name: '科技楼范围', region: '深圳', address: CAMPUS_YUEHAI.address,
    boundaryType: 'building', buildingName: '科技楼', widthM: 30, depthM: 20, rotation: 90, warnM: 5, submitM: 0,
  });
  const bLoc = bSaved.location;
  assert.equal(bLoc.boundaryType, 'building');
  assert.equal(bLoc.buildingName, '科技楼');
  assert.equal(bLoc.vertices.length, 4, '建筑物按宽深生成轮廓');
  assert.equal(geo.evaluateCampus(bLoc, at(14, 0)).inside, true);
  assert.equal(geo.evaluateCampus(bLoc, at(18, 0)).action, 'none', '超出建筑物边界 3 米未到 5 米警告线');
  const bWarn = geo.evaluateCampus(bLoc, at(22, 0));
  assert.equal(bWarn.action, 'warn', '超出建筑物边界 7 米应警告');
  assert.equal(bWarn.boundaryType, 'building');
  assert.equal(bWarn.campus.buildingName, '科技楼');
  assert.equal(geo.evaluateCampus(bLoc, at(0, 9)).inside, true);

  /* 非圆形边界自定义顶点（手绘建筑物轮廓） */
  const customSaved = await campus.saveCampus({
    name: '手绘建筑', region: '深圳', address: CAMPUS_YUEHAI.address,
    boundaryType: 'building', buildingName: '手绘楼', vertices: polyVertices, warnM: 0, submitM: 40,
  });
  assert.equal(customSaved.location.vertices.length, 4);
  assert.equal(customSaved.location.buildingName, '手绘楼');
  assert.equal(geo.evaluateCampus(customSaved.location, at(0, 0)).inside, true);

  // 非圆形边界参数校验
  await rejects({ name: '坏多边形', region: '深圳', address: CAMPUS_YUEHAI.address, boundaryType: 'polygon', vertices: polyVertices.slice(0, 2) }, /至少需要 3 个顶点/);
  await rejects({ name: '坏矩形', region: '深圳', address: CAMPUS_YUEHAI.address, boundaryType: 'rectangle', widthM: 10 }, /宽度与深度/);
  await rejects({ name: '坏类型', region: '深圳', address: CAMPUS_YUEHAI.address, boundaryType: 'star', radiusM: 500 }, /边界类型无效/);
  await rejects({ name: '坏缓冲', region: '深圳', address: CAMPUS_YUEHAI.address, boundaryType: 'polygon', vertices: polyVertices, warnM: 50, submitM: 20 }, /直接交卷距离不能小于警告距离/);
  await rejects({ name: '坏顶点超限', region: '深圳', address: CAMPUS_YUEHAI.address, boundaryType: 'polygon', vertices: Array.from({ length: 300 }, (_, i) => at(i, i)) }, /顶点|至少/);

  /* 清理临时校区，保留原两校区供后续集成测试使用 */
  for (const id of [polyLoc.id, rectLoc.id, bLoc.id, customSaved.location.id]) await campus.removeCampus(id);
  assert.equal(campus.readActiveCampuses().length, 2);

  /* 设备定位优先于 IP 定位，并按误差判定 */
  geo.resetExamGeoCache();
  const posInside = await geo.observePresenceGeo({
    examId: 'pos', uid: 'u-inside', ip: '5.6.7.8',
    position: { lat: P.lat, lng: P.lng, accuracy: 12 },
  });
  assert.equal(posInside.geo.source, 'device', '有设备定位时应使用设备定位而非异地 IP');
  assert.equal(posInside.geo.withinCampus, true);
  assert.equal(posInside.enforcement.action, 'none', '设备定位在允许范围内不应因异地 IP 触发交卷');
  assert.equal(posInside.geo.accuracyM, 12);

  const posNoisy = await geo.observePresenceGeo({
    examId: 'pos', uid: 'u-noisy', ip: '4.4.4.4',
    position: { ...at(650, 0), accuracy: 100 },
  });
  assert.equal(posNoisy.geo.action, 'none', '边界外 350 米但定位误差 100 米，扣除后未过 300 米警告线');
  assert.equal(posNoisy.enforcement.action, 'none');
  assert.ok(posNoisy.geo.effectiveOutsideM < 300);
  const posPreciseWarn = await geo.observePresenceGeo({
    examId: 'pos', uid: 'u-pw', ip: '4.4.4.4',
    position: { ...at(650, 0), accuracy: 20 },
  });
  assert.equal(posPreciseWarn.enforcement.action, 'warn', '高精度定位超出警告线应警告');
  assert.equal(posPreciseWarn.enforcement.source, 'device');
  const posLowAccuracy = await geo.observePresenceGeo({
    examId: 'pos', uid: 'u-low', ip: '7.7.7.7',
    position: { ...at(650, 0), accuracy: 5000 },
  });
  assert.equal(posLowAccuracy.enforcement.action, 'none', '定位精度过差时不应自动处置');
  assert.equal(posLowAccuracy.geo.positionRejected, 'low-accuracy');

  /* ③c 建筑物边界自动标记：POI 候选、腾讯 AOI、OSM 回退与失败提示 */
  outline.resetOutlineState();
  const bCandidates = await outline.searchBuildingCandidates({ lat: P.lat, lng: P.lng, keyword: '', radiusM: 300 });
  assert.equal(bCandidates.length, 2, '附近候选建筑物应返回：' + JSON.stringify(bCandidates));
  assert.ok(bCandidates.every(item => item.distanceM != null && item.id && item.title));
  assert.ok(state.placeSearchHits >= 1);
  const bKeywordCandidates = await outline.searchBuildingCandidates({ lat: P.lat, lng: P.lng, keyword: '测试', radiusM: 300 });
  assert.equal(bKeywordCandidates.length, 1);
  assert.equal(bKeywordCandidates[0].title, '测试大楼');

  const aoiOutline = await outline.resolveBuildingOutline({ lat: P.lat, lng: P.lng, poiId: 'poi-aoi', title: '测试大楼' });
  assert.equal(aoiOutline.source, 'tencent-aoi');
  assert.equal(aoiOutline.buildingName, '测试大楼');
  assert.ok(aoiOutline.vertexCount >= 4 && aoiOutline.vertexCount <= 64);
  assert.ok(Math.abs(aoiOutline.areaM2 - 1600) < 120, 'AOI 40×40 米轮廓面积约 1600 ㎡：' + aoiOutline.areaM2);
  assert.ok(Math.abs(aoiOutline.center.lat - P.lat) < 1e-4 && Math.abs(aoiOutline.center.lng - P.lng) < 1e-4);
  assert.match(aoiOutline.sourceLabel, /腾讯位置服务/);

  outline.resetOutlineState();
  const osmOutline = await outline.resolveBuildingOutline({ lat: P.lat + 0.0001, lng: P.lng, poiId: 'poi-osm', title: '开源楼' });
  assert.equal(osmOutline.source, 'osm', 'AOI 未授权时应回退 OpenStreetMap');
  assert.equal(osmOutline.buildingName, '开源楼');
  assert.ok(osmOutline.vertices.length >= 4 && osmOutline.vertices.length <= 64);
  assert.ok(osmOutline.areaM2 > 1000 && osmOutline.areaM2 < 1400, 'OSM 约 40×30 米轮廓：' + osmOutline.areaM2);
  assert.equal(osmOutline.sourceLabel, 'OpenStreetMap');
  assert.ok(state.overpassCalls >= 1);
  assert.ok(Math.abs(osmOutline.center.lat - (P.lat + 0.0001)) < 0.0002
    && Math.abs(osmOutline.center.lng - P.lng) < 0.0002,
    'OSM 轮廓 WGS-84 应转回 GCJ-02 并与校区对齐（避免约 600 米偏移）：' + JSON.stringify(osmOutline.center));

  outline.resetOutlineState();
  const kwOutline = await outline.resolveBuildingOutline({ lat: P.lat, lng: P.lng, keyword: '测试大楼' });
  assert.equal(kwOutline.source, 'tencent-aoi', '按名称搜索命中 POI 后应可获取 AOI 轮廓');
  assert.equal(kwOutline.title, '测试大楼');

  outline.resetOutlineState();
  const missing = await outline.resolveBuildingOutline({ lat: P.lat + 1, lng: P.lng + 1, keyword: '不存在的建筑' })
    .then(() => null, err => err);
  assert.ok(missing && missing.status === 404 && /未找到/.test(missing.message), '无轮廓数据时应返回 404 与手动绘制提示');
  assert.ok(/手动绘制|宽度与深度/.test(missing.message));

  /* 无官方 / OSM 轮廓时按地图同名地点范围估算可编辑边界 */
  outline.resetOutlineState();
  const estCluster = await outline.resolveBuildingOutline({ lat: 22.6, lng: 113.8, keyword: '估算园区' });
  assert.equal(estCluster.source, 'estimated');
  assert.equal(estCluster.estimated, true);
  assert.equal(estCluster.sourceLabel, '地图数据估算');
  assert.equal(estCluster.buildingName, '估算园区');
  assert.equal(estCluster.vertexCount, 4, '同名地点群估算应为规整的 4 顶点旋转矩形');
  assert.ok(estCluster.sizeM.widthM > 60 && estCluster.sizeM.depthM > 60, '同名地点群估算尺寸：' + JSON.stringify(estCluster.sizeM));
  assert.ok(estCluster.areaM2 > 2000, '估算面积：' + estCluster.areaM2);
  outline.resetOutlineState();
  const estAlone = await outline.resolveBuildingOutline({ lat: 22.65, lng: 113.85, keyword: '孤立建筑' });
  assert.equal(estAlone.source, 'estimated');
  assert.equal(estAlone.estimated, true);
  assert.equal(estAlone.vertexCount, 4, '单点估算应生成 4 顶点矩形');
  assert.ok(Math.abs(estAlone.areaM2 - 2400) < 200, '单点默认 60×40 米矩形：' + estAlone.areaM2);
  assert.ok(Math.abs(estAlone.sizeM.widthM - 60) <= 2 && Math.abs(estAlone.sizeM.depthM - 40) <= 2, '默认宽深：' + JSON.stringify(estAlone.sizeM));

  /* ④ 服务端集成：警告与自动交卷 */
  const srvDir = mkdtempSync(path.join(tmpdir(), 'judge-campus-security-srv-'));
  for (const f of ['questions.json']) copyFileSync(path.join(ROOT, 'data', f), path.join(srvDir, f));
  for (const f of ['solutions.json', 'topics.json']) {
    const src = path.join(ROOT, 'public', 'data', f);
    if (existsSync(src)) copyFileSync(src, path.join(srvDir, f));
  }
  writeFileSync(path.join(srvDir, 'users.json'), '[]', 'utf8');
  writeFileSync(path.join(srvDir, 'submissions.json'), '[]', 'utf8');
  writeFileSync(path.join(srvDir, 'campus-location.json'), JSON.stringify({
    version: 2,
    primaryId: 'c-yuehai',
    campuses: [
      { id: 'c-yuehai', name: '粤海校区', address: CAMPUS_YUEHAI.address, region: '深圳', ...CAMPUS_YUEHAI, radiusM: 300, warnM: 600, submitM: 5000, enabled: true, updatedAt: Date.now() },
      { id: 'c-lihu', name: '丽湖校区', address: CAMPUS_LIHU.address, region: '深圳', ...CAMPUS_LIHU, radiusM: 800, warnM: 1200, submitM: 0, enabled: true, updatedAt: Date.now() },
    ],
  }), 'utf8');
  const port = await new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port: p } = probe.address();
      probe.close(() => resolve(p));
    });
  });
  const base = `http://127.0.0.1:${port}`;
  const adminPass = 'test-campus-admin-pass';
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env, PORT: String(port), HTTPS: '0', HOST: '127.0.0.1', ADMIN_PASSWORD: adminPass,
      PYEXAM_DATA_DIR: srvDir, PYEXAM_DISABLE_DOCKER: '1', PYEXAM_TEST_MODE: '1', PYEXAM_AI_WARMUP: '0',
      SECURITY_GEO_LOOKUP: '0', TRUST_PROXY: '1',
      TENCENT_MAP_KEY: 'campus-test-key', TENCENT_MAP_API_BASE: mockBase, TENCENT_MAP_TIMEOUT_MS: '2000',
      TENCENT_MAP_TILE_HOST: mockBase, TENCENT_MAP_TILE_STYLE_ID: '7', TENCENT_MAP_TILE_VERSION: '257',
      PYEXAM_GEO_CAMPUS_RADIUS_KM: '2', PYEXAM_GEO_WARN_COOLDOWN_MS: '60000',
      PYEXAM_GEO_JUMP_KM: '200', PYEXAM_GEO_JUMP_WINDOW_MS: '3600000',
      PYEXAM_OUTLINE_OVERPASS_URLS: mockBase + '/overpass', PYEXAM_OUTLINE_TIMEOUT_MS: '2000',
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
  const adminToken = admin.data?.token;
  assert.ok(adminToken);

  const callRaw = async (token, p) => {
    const r = await fetch(base + p, { headers: token ? { Authorization: 'Bearer ' + token } : {} });
    return {
      status: r.status,
      type: r.headers.get('content-type') || '',
      cache: r.headers.get('x-tile-cache') || r.headers.get('x-map-snapshot') || '',
      buffer: Buffer.from(await r.arrayBuffer()),
    };
  };

  /* 管理端瓦片代理：鉴权、TMS 翻转、缓存与坐标校验 */
  const tileNoAuth = await callRaw(null, '/api/admin/location/tile/5/10/4');
  assert.equal(tileNoAuth.status, 401, '未登录不应读取地图瓦片');
  const tileOne = await callRaw(adminToken, '/api/admin/location/tile/5/10/4');
  assert.equal(tileOne.status, 200, '管理员应可读取地图瓦片');
  assert.equal(tileOne.type, 'image/png');
  assert.equal(tileOne.cache, 'miss');
  assert.ok(tileOne.buffer.subarray(0, 8).equals(PNG.subarray(0, 8)), '瓦片应返回图片二进制');
  assert.equal(state.tileCalls.length, 1, '首次瓦片请求应回源一次');
  assert.equal(state.tileCalls[0].y, '27', '标准 XYZ 的 y 应翻转为上游 TMS（2^5-1-4）');
  assert.equal(state.tileCalls[0].styleid, '7');
  const tileTwo = await callRaw(adminToken, '/api/admin/location/tile/5/10/4');
  assert.equal(tileTwo.status, 200);
  assert.equal(tileTwo.cache, 'hit');
  assert.equal(state.tileCalls.length, 1, '重复瓦片请求应命中服务端缓存');
  for (const badPath of ['/api/admin/location/tile/5/32/0', '/api/admin/location/tile/x/0/0', '/api/admin/location/tile/19/0/0', '/api/admin/location/tile/5/1/2/3']) {
    const badTile = await callRaw(adminToken, badPath);
    assert.equal(badTile.status, 400, `非法瓦片请求 ${badPath} 应返回 400`);
  }

  /* 管理端高清快照：2 倍图、无标记、缓存与参数校验 */
  const shotNoAuth = await callRaw(null, '/api/admin/location/snapshot?lat=24.355716&lng=114.109155&zoom=10&w=800&h=420');
  assert.equal(shotNoAuth.status, 401, '未登录不应读取地图快照');
  const shotOne = await callRaw(adminToken, '/api/admin/location/snapshot?lat=24.355716&lng=114.109155&zoom=10&w=800&h=420');
  assert.equal(shotOne.status, 200, '管理员应可读取地图快照');
  assert.equal(shotOne.type, 'image/png');
  assert.equal(shotOne.cache, 'miss');
  const shotCall = state.staticCalls.at(-1);
  assert.equal(shotCall.center, '24.355716,114.109155');
  assert.equal(shotCall.zoom, '10');
  assert.equal(shotCall.size, '800*420');
  assert.equal(shotCall.scale, '2', '快照应请求 2 倍高清图');
  assert.equal(shotCall.markers.length, 0, '快照不应带标记');
  const shotCalls = state.staticCalls.length;
  const shotTwo = await callRaw(adminToken, '/api/admin/location/snapshot?lat=24.355716&lng=114.109155&zoom=10&w=800&h=420');
  assert.equal(shotTwo.status, 200);
  assert.equal(shotTwo.cache, 'hit');
  assert.equal(state.staticCalls.length, shotCalls, '相同视野快照应命中缓存');
  const shotClamped = await callRaw(adminToken, '/api/admin/location/snapshot?lat=24.355716&lng=114.109155&zoom=10&w=1200&h=700');
  assert.equal(shotClamped.status, 200);
  assert.equal(state.staticCalls.at(-1).size, '900*525', '超大画布应等比裁剪到 900 宽');
  assert.equal(state.staticCalls.at(-1).scale, '2');
  assert.equal((await callRaw(adminToken, '/api/admin/location/snapshot?lat=999&lng=0&zoom=10&w=800&h=420')).status, 400);
  assert.equal((await callRaw(adminToken, '/api/admin/location/snapshot?lat=24.3&lng=114.1&zoom=10&w=10&h=10')).status, 400);

  /* 管理端建筑物自动标记接口 */
  const bSearchRes = await call(adminToken, '/api/admin/location', { action: 'building-search', lat: CAMPUS_YUEHAI.lat, lng: CAMPUS_YUEHAI.lng, keyword: '测试' });
  assert.equal(bSearchRes.status, 200, '建筑物候选搜索应成功：' + JSON.stringify(bSearchRes.data).slice(0, 160));
  assert.equal(bSearchRes.data.candidates?.length, 1);
  const bOutlineRes = await call(adminToken, '/api/admin/location', { action: 'building-outline', lat: CAMPUS_YUEHAI.lat, lng: CAMPUS_YUEHAI.lng, poiId: 'poi-aoi', title: '测试大楼' });
  assert.equal(bOutlineRes.status, 200, '建筑物轮廓接口应成功：' + JSON.stringify(bOutlineRes.data).slice(0, 160));
  assert.equal(bOutlineRes.data.outline?.source, 'tencent-aoi');
  assert.ok((bOutlineRes.data.outline?.vertices?.length || 0) >= 4);
  const bOutlineBad = await call(adminToken, '/api/admin/location', { action: 'building-outline', lat: CAMPUS_YUEHAI.lat, lng: CAMPUS_YUEHAI.lng, keyword: '不存在的建筑' });
  assert.equal(bOutlineBad.status, 404, '无轮廓数据应返回 404');
  assert.ok(/未找到/.test(bOutlineBad.data?.error || ''));
  const bOutlineAnon = await call(null, '/api/admin/location', { action: 'building-outline', lat: CAMPUS_YUEHAI.lat, lng: CAMPUS_YUEHAI.lng, poiId: 'poi-aoi' });
  assert.equal(bOutlineAnon.status, 401, '未登录不应调用建筑物轮廓接口');

  /* 管理端校区接口：按 campusId 查看详情、切换主校区 */
  const adminLocLihu = await call(adminToken, '/api/admin/location?campusId=c-lihu');
  assert.equal(adminLocLihu.status, 200, '管理端校区状态接口应可用：' + JSON.stringify(adminLocLihu.data).slice(0, 160));
  assert.equal(adminLocLihu.data.location?.name, '丽湖校区');
  assert.equal(adminLocLihu.data.campuses?.length, 2);
  assert.ok(String(adminLocLihu.data.mapImage || '').startsWith('data:image/'), '管理端校区详情应返回高清地图');
  const primarySwitch = await call(adminToken, '/api/admin/location', { action: 'primary', id: 'c-lihu' });
  assert.equal(primarySwitch.status, 200);
  assert.equal(primarySwitch.data.primaryId, 'c-lihu');
  const primaryBack = await call(adminToken, '/api/admin/location', { action: 'primary', id: 'c-yuehai' });
  assert.equal(primaryBack.status, 200);
  assert.equal(primaryBack.data.primaryId, 'c-yuehai');

  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
  const registered = {};
  const registerIp = { warn: '4.4.4.4', submit: '7.7.7.7', lihu: '2.2.2.2', device: '5.6.7.8' };
  for (const name of ['warn', 'submit', 'lihu', 'device']) {
    const reg = await call(null, '/api/auth/register', { username: 'campus_' + name, password: 'geoPass8657' }, { 'X-Forwarded-For': registerIp[name], 'User-Agent': UA });
    assert.equal(reg.status, 200, '注册应成功：' + JSON.stringify(reg.data));
    registered[name] = { token: reg.data.token, id: reg.data.user.id };
  }
  const tileStudent = await callRaw(registered.warn.token, '/api/admin/location/tile/5/10/4');
  assert.equal(tileStudent.status, 403, '学生不应读取后台地图瓦片');
  const shotStudent = await callRaw(registered.warn.token, '/api/admin/location/snapshot?lat=24.355716&lng=114.109155&zoom=10&w=800&h=420');
  assert.equal(shotStudent.status, 403, '学生不应读取后台地图快照');
  const bank = JSON.parse(readFileSync(path.join(srvDir, 'questions.json'), 'utf8'));
  const list = Array.isArray(bank) ? bank : bank.questions;
  const q0 = list.find(q => q.published !== false) || list[0];
  const started = await call(adminToken, '/api/exam/start', { title: '校区范围反作弊集成测试', durationMs: 10 * 60 * 1000, questionIds: [q0.id] });
  assert.equal(started.status, 200, '发布考试应成功：' + JSON.stringify(started.data));
  const examId = started.data.exam.id;

  const beat = (who, ip, questionId = q0.id, extra = {}) => call(registered[who].token, '/api/exam/presence', {
    examId, sessionId: 'sess-campus-' + who, questionId, entered: true, fullscreen: true, hidden: false, idleSec: 0,
    ...extra,
  }, { 'X-Forwarded-For': ip, 'User-Agent': UA });

  const resultsOf = async () => {
    const r = await call(adminToken, `/api/admin/exams/${examId}/results`);
    assert.equal(r.status, 200);
    return r.data;
  };
  const waitRow = async (uid, predicate) => {
    let row = null;
    for (let i = 0; i < 40; i += 1) {
      await sleep(150);
      const data = await resultsOf();
      row = data.monitoring.find(m => m.uid === uid);
      if (row && predicate(row)) return { row, data };
    }
    throw new Error('等待监考行状态超时：' + JSON.stringify(row && {
      geo: row.geo, submitted: row.submitted, forced: row.forced, geoAlert: row.geoAlert, events: row.events?.length,
    }));
  };

  /* ④a 第二校区范围内不告警 */
  const lihuBeat = await beat('lihu', '2.2.2.2');
  assert.equal(lihuBeat.status, 200);
  const lihuPoll = await waitRow(registered.lihu.id, row => row.geo?.status === 'ok');
  assert.equal(lihuPoll.row.geo.campusName, '丽湖校区');
  assert.equal(lihuPoll.row.geo.withinCampus, true);
  assert.equal(lihuPoll.row.geo.risk, false);
  assert.ok(!(lihuPoll.row.events || []).some(e => e.kind === 'geo-anomaly'));

  /* ④a2 设备精确定位优先：IP 在异地但设备定位在校区内，不告警也不交卷 */
  const deviceBeat = await beat('device', '5.6.7.8', q0.id, {
    position: { lat: CAMPUS_YUEHAI.lat, lng: CAMPUS_YUEHAI.lng, accuracy: 12 },
  });
  assert.equal(deviceBeat.status, 200);
  const devicePoll = await waitRow(registered.device.id, row => row.geo?.source === 'device');
  assert.equal(devicePoll.row.geo.campusName, '粤海校区');
  assert.equal(devicePoll.row.geo.source, 'device', '监考面板应显示设备定位结果');
  assert.equal(devicePoll.row.geo.accuracyM, 12);
  assert.equal(devicePoll.row.geo.withinCampus, true);
  assert.equal(devicePoll.row.geo.risk, false, '设备定位在校区内不应判为位置异常');
  assert.equal(devicePoll.row.forced, false);
  assert.equal(devicePoll.row.submitted, 0);
  assert.ok(!(devicePoll.row.events || []).some(e => e.kind === 'geo-anomaly'));

  /* ④b 超出警告距离：记录 geoAlert，下一次心跳返回给学生 */
  const warnBeat = await beat('warn', '4.4.4.4');
  assert.equal(warnBeat.status, 200);
  const warnPoll = await waitRow(registered.warn.id, row => row.geoAlert?.action === 'warn');
  assert.equal(warnPoll.row.geo.action, 'warn');
  assert.equal(warnPoll.row.geo.campusName, '粤海校区');
  assert.equal(warnPoll.row.forced, false);
  assert.equal(warnPoll.row.submitted, 0);
  assert.ok(warnPoll.row.warningAt > 0);
  assert.match(warnPoll.row.geoAlert.message, /警告|返回校区/);
  assert.ok((warnPoll.row.events || []).some(e => e.kind === 'geo-anomaly'));

  const warnAgain = await beat('warn', '4.4.4.4');
  assert.equal(warnAgain.status, 200);
  assert.equal(warnAgain.data.geoAlert?.action, 'warn', '后续心跳应把校区警告下发给学生');
  assert.ok(warnAgain.data.geoAlert?.at > 0);
  assert.equal(warnAgain.data.forced || false, false, '警告不应自动交卷');

  /* ④c 超出直接交卷距离：立即强制交卷，写入处罚台账，学生收到提交态 */
  const submitBeat = await beat('submit', '7.7.7.7');
  assert.equal(submitBeat.status, 200);
  const submitPoll = await waitRow(registered.submit.id, row => !!row.submitted && row.forced === true);
  assert.ok(submitPoll.row.geoAlert?.action === 'submit');
  assert.equal(submitPoll.row.autoReason, 'geo');
  assert.ok(submitPoll.row.submitted > 0);
  assert.ok(submitPoll.row.ledger?.some(item => item.penalty === 'submit' && item.kind === 'geo-anomaly'));
  assert.ok((submitPoll.row.events || []).some(e => e.kind === 'geo-anomaly' && e.penalty === 'submit'));
  assert.ok(submitPoll.row.geo.distanceM > 5000);

  const submitAfter = await beat('submit', '7.7.7.7');
  assert.equal(submitAfter.status, 200);
  assert.equal(submitAfter.data.submitted, true, '自动交卷后心跳应返回已交卷');
  assert.equal(submitAfter.data.forced, true);
  assert.equal(submitAfter.data.geoAlert?.action, 'submit', '提交态也应携带自动交卷原因');
  assert.match(submitAfter.data.geoAlert.message, /自动交卷/);

  /* 管理事件中心记录警告与自动交卷 */
  const waitEvent = async type => {
    for (let i = 0; i < 30; i += 1) {
      await sleep(150);
      const ev = await call(adminToken, '/api/admin/events?limit=50');
      if ((ev.data?.items || []).some(item => item.type === type)) return true;
    }
    return false;
  };
  assert.ok(await waitEvent('exam.geo-warn'), '管理事件中心应记录超距警告');
  assert.ok(await waitEvent('exam.geo-submit'), '管理事件中心应记录超距自动交卷');

  /* 监考地图：两校区标注 */
  map.clearTencentMapCache();
  state.staticCalls.length = 0;
  const mapRes = await call(adminToken, `/api/admin/exams/${examId}/geo-map`);
  assert.equal(mapRes.status, 200);
  assert.equal(mapRes.data.campuses?.length, 2, '监考地图应包含全部启用校区');
  assert.equal(mapRes.data.markers.filter(m => m.kind === 'campus').length, 2);
  const geoMapCall = state.staticCalls.find(c => c.markers.some(m => m.includes('color:green')));
  assert.ok(geoMapCall, '应请求包含校区标记的静态地图');
  assert.equal(geoMapCall.scale, '2', '监考地图应请求 2 倍清晰度');
  assert.ok(!JSON.stringify(mapRes.data).includes('campus-test-key'), '地图响应不得泄露 Key');

  await call(adminToken, '/api/exam/end', { examId });
  child.kill();
  await new Promise(resolve => {
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ignore */ } resolve(); }, 3000);
    child.once('exit', () => { clearTimeout(timer); resolve(); });
  });
  server = null;
  rmSync(srvDir, { recursive: true, force: true });

  /* ⑤ 接线与界面断言 */
  const read = rel => readFileSync(path.join(ROOT, rel), 'utf8');
  const adminHtml = read('public/admin.html');
  assert.ok(adminHtml.includes('id="campusList"') && adminHtml.includes('id="campusRadiusM"')
    && adminHtml.includes('id="campusWarnM"') && adminHtml.includes('id="campusSubmitM"')
    && adminHtml.includes('id="campusNew"'), '后台校区面板应包含多校区列表与范围/警告/交卷字段');
  assert.ok(adminHtml.includes('id="campusBoundaryType"') && adminHtml.includes('id="campusPickPoint"')
    && adminHtml.includes('id="campusDrawToggle"') && adminHtml.includes('id="campusShapeWidthM"')
    && adminHtml.includes('id="campusBuildingName"') && adminHtml.includes('id="campusVertexInfo"')
    && adminHtml.includes('value="building"'), '后台校区面板应支持边界类型、地图选点与建筑物轮廓');
  assert.ok(adminHtml.includes('id="campusBuildingAuto"') && adminHtml.includes('id="campusBuildingSearch"')
    && adminHtml.includes('id="campusBuildingSearchBtn"') && adminHtml.includes('id="campusBuildingAutoBtn"')
    && adminHtml.includes('id="campusBuildingCandidates"') && adminHtml.includes('id="campusBuildingStatus"'),
  '后台校区面板应包含建筑物自动标记区与候选列表');
  const adminJs = read('public/js/admin.js');
  assert.ok(adminJs.includes('renderCampusList') && adminJs.includes('campusRuleText')
    && adminJs.includes('openCampusMapDialog') && adminJs.includes('查看大图'), '后台应支持校区列表、规则预览与高清大图查看');
  assert.ok(adminJs.includes('createCampusMap') && adminJs.includes('showCampusStatus')
    && adminJs.includes('resetCampusStatus') && adminJs.includes('campusStatusTimer')
    && adminJs.includes('syncCampusMapPreview'), '后台应接入交互地图与自动消失的校区状态提示');
  assert.ok(adminJs.includes('handleCampusPickPoint') && adminJs.includes('handleCampusAddVertex')
    && adminJs.includes('handleCampusVerticesChange') && adminJs.includes('rectangleVertices')
    && adminJs.includes('campusBoundaryType'), '后台应支持地图选点、顶点绘制拖动与多形状边界');
  assert.ok(adminJs.includes('searchCampusBuildings') && adminJs.includes('autoMarkCampusBuilding')
    && adminJs.includes('applyBuildingOutline') && adminJs.includes('building-outline')
    && adminJs.includes('building-search') && adminJs.includes('campusBuildingCandidates')
    && adminJs.includes('outline.estimated') && adminJs.includes('已生成估算轮廓'),
  '后台应支持建筑物候选搜索与边界自动标记并自动填入顶点，且区分估算轮廓提示');
  const mapJs = read('public/js/campus-map.js');
  assert.ok(mapJs.includes('export function createCampusMap')
    && mapJs.includes("addEventListener('wheel'") && mapJs.includes("addEventListener('pointerdown'")
    && mapJs.includes("addEventListener('dblclick'") && mapJs.includes('adminLocationTile')
    && mapJs.includes('adminLocationSnapshot') && mapJs.includes('cm-snapshot')
    && mapJs.includes('scheduleSnapshot') && mapJs.includes('has-snapshot')
    && mapJs.includes('cm-circle-allow') && mapJs.includes('cm-circle-warn') && mapJs.includes('cm-circle-submit')
    && mapJs.includes('cm-toolbar') && mapJs.includes('cm-legend') && mapJs.includes('cm-scale')
    && mapJs.includes('cx: anchor.x.toFixed(1), cy: anchor.y.toFixed(1)')
    && mapJs.includes('cm-shape-allow') && mapJs.includes('cm-shape-warn') && mapJs.includes('cm-shape-submit')
    && mapJs.includes('offsetPolygon') && mapJs.includes('cm-vertex') && mapJs.includes('onPickPoint')
    && mapJs.includes('onAddVertex') && mapJs.includes('rectangleVertices') && mapJs.includes('building'),
  '交互地图应支持拖拽/滚轮/双击/缩放按钮，绘制圆形/多边形/建筑物边界、顶点编辑与高清快照');
  const recordsCss = read('public/css/records.css');
  assert.ok(recordsCss.includes('.campus-layout') && recordsCss.includes('.campus-map-dialog')
    && recordsCss.includes('.campus-card.is-active'), '校区面板应有新版布局与高清地图样式');
  assert.ok(recordsCss.includes('.cm-stage') && recordsCss.includes('.cm-toolbar')
    && recordsCss.includes('.cm-circle-allow') && recordsCss.includes('.cm-circle-warn')
    && recordsCss.includes('.cm-circle-submit') && recordsCss.includes('.campus-status.is-flash')
    && recordsCss.includes('.cm-snapshot') && recordsCss.includes('has-snapshot')
    && recordsCss.includes('.cm-shape-allow') && recordsCss.includes('.cm-vertex')
    && recordsCss.includes('.campus-boundary-row') && recordsCss.includes('.campus-vertex-tools')
    && recordsCss.includes('.campus-building-auto') && recordsCss.includes('.cba-item')
    && recordsCss.includes('height: clamp(430px, 48vw, 640px)'),
  '样式应覆盖交互地图控件、范围形状、顶点编辑、放大的地图界面与状态提示条');
  assert.ok(read('public/js/api.js').includes('export async function adminLocationTile')
    && read('public/js/api.js').includes('export async function adminLocationSnapshot'));
  const examRoute = read('server/routes/exam.js');
  assert.ok(examRoute.includes('applyGeoEnforcement') && examRoute.includes("audit(req, 'exam.geoWarn'")
    && examRoute.includes("audit(req, 'exam.geoSubmit'") && examRoute.includes('body?.position')
    && examRoute.includes('observePresenceGeo({ examId: exam.id, uid: req.user.id, ip, now, position })'),
  '心跳应接收设备定位并执行超距处置与审计');
  const presenceJs = read('public/js/exam-presence.js');
  assert.ok(presenceJs.includes('watchPosition') && presenceJs.includes('enableHighAccuracy')
    && presenceJs.includes('clearWatch') && presenceJs.includes('smoothPosition')
    && presenceJs.includes('position'), '学生端考试心跳应采集并平滑高精度设备定位');
  const examSrc = read('server/exam.js');
  assert.ok(examSrc.includes('applyGeoEnforcement') && examSrc.includes('geoSubmitAt') && examSrc.includes('geoAlert'));
  assert.ok(examSrc.includes('exam.submitted?.[userId]'), '已交卷考生不应再写入作答');
  const campusSrc = read('server/campus-location.js');
  assert.ok(campusSrc.includes('readActiveCampuses') && campusSrc.includes('effectiveRadiusM')
    && campusSrc.includes('setPrimaryCampus') && campusSrc.includes('removeCampus'));
  const mapSrc = read('server/tencent-map.js');
  assert.ok(mapSrc.includes("url.searchParams.set('scale'") && mapSrc.includes('scaleNum')
    && mapSrc.includes('export async function reverseGeocode')
    && mapSrc.includes('export async function placeSearch') && mapSrc.includes('export async function placeAoi')
    && mapSrc.includes("data.result || data"));
  const outlineSrc = read('server/building-outline.js');
  assert.ok(outlineSrc.includes('searchBuildingCandidates') && outlineSrc.includes('resolveBuildingOutline')
    && outlineSrc.includes('tryTencentAoi') && outlineSrc.includes('fetchOverpass') && outlineSrc.includes('matchOsmElements')
    && outlineSrc.includes('tencent-aoi') && outlineSrc.includes("source: 'osm'") && outlineSrc.includes('OpenStreetMap')
    && outlineSrc.includes('estimateOutline') && outlineSrc.includes("source: 'estimated'")
    && outlineSrc.includes('convexHull') && outlineSrc.includes('地图数据估算')
    && outlineSrc.includes('minAreaRect') && outlineSrc.includes('estimateTitleMatches')
    && outlineSrc.includes('candidateRank') && outlineSrc.includes('localOutlineNear'),
  '建筑轮廓模块应使用最小面积旋转矩形估算、标题匹配过滤、候选相关度排序与 POI 离线吸附');
  const adminJsForGeo = read('public/js/admin.js');
  assert.ok(adminJsForGeo.includes('pointInCampusPolygon') && adminJsForGeo.includes('keepAnchor')
    && adminJsForGeo.includes('campusMapCtl?.fit?.()') && adminJsForGeo.includes('syncCampusPolicyPreview')
    && adminJsForGeo.includes('buildCampusPolicyChain'),
  '后台应保留边界内原定位、自动适配取景并实时同步处置链路草稿预览');
  assert.ok(read('public/js/campus-map.js').includes('fit: () => { fitted = false; render(); }'),
    '交互地图应提供显式重新取景方法');
  const locationRoute = read('server/routes/admin/location.js');
  assert.ok(locationRoute.includes("act === 'building-search'") && locationRoute.includes("act === 'building-outline'"));
  const geoJs = read('server/exam-geo.js');
  assert.ok(geoJs.includes('pointToPolygon') && geoJs.includes('applyPositionAccuracy')
    && geoJs.includes('normalizePosition') && geoJs.includes('positionMaxAccuracyM')
    && geoJs.includes('source: \'device\''), '地理位置模块应支持任意边界与设备定位误差判定');
  const campusJs = read('server/campus-location.js');
  assert.ok(campusJs.includes('rectangleVertices') && campusJs.includes('polygonAreaM2')
    && campusJs.includes('boundaryType') && campusJs.includes('buildingName')
    && campusJs.includes('reverseGeocode'), '校区模块应支持多边界形状与地图选点');
  const labels = read('public/js/audit-labels.js');
  assert.ok(labels.includes("'exam.geoWarn'") && labels.includes("'exam.geoSubmit'")
    && labels.includes("'location.campus.delete'") && labels.includes("'location.campus.primary'"));
  const mainJs = read('public/js/main.js');
  assert.ok(mainJs.includes('geoAlert') && mainJs.includes('校区范围提醒') && mainJs.includes('超出校区范围，已自动交卷'));
  const configSrc = read('server/config.js');
  assert.ok(configSrc.includes('PYEXAM_CAMPUS_RADIUS_M') && configSrc.includes('PYEXAM_GEO_WARN_COOLDOWN_MS')
    && configSrc.includes('PYEXAM_CAMPUS_MAP_SIZE') && configSrc.includes('TENCENT_MAP_STATIC_SCALE')
    && configSrc.includes('PYEXAM_GEO_MAX_ACCURACY_M') && configSrc.includes('PYEXAM_CAMPUS_MAX_VERTICES')
    && configSrc.includes('PYEXAM_CAMPUS_MAX_SHAPE_M')
    && configSrc.includes('PYEXAM_OUTLINE_OVERPASS_URLS') && configSrc.includes('PYEXAM_OUTLINE_MAX_VERTICES')
    && configSrc.includes('PYEXAM_OUTLINE_ESTIMATE_PADDING_M'));
  console.log(JSON.stringify({
    ok: true,
    checks: [
      'legacy-campus', 'multi-campus-crud', 'campus-validation', 'map-hd',
      'tile-proxy', 'tile-cache', 'snapshot-hd', 'nearest-campus', 'warn-distance', 'submit-distance', 'monitor-map',
      'shapes-polygon-rect-building', 'map-pick-reverse-geocode', 'position-accuracy', 'device-overrides-ip',
      'building-auto-outline', 'building-search', 'building-aoi', 'building-osm-fallback', 'building-estimated-fallback',
      'osm-gcj-alignment', 'outline-rect-preview',
      'server-warn', 'server-submit', 'server-device-position', 'events', 'wiring',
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
