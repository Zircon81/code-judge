/**
 * 统一配置回归。
 *
 * 覆盖：
 *   - 默认值与既有行为一致（监听、判题限额、认证有效期、监考窗口、投屏、腾讯位置服务）；
 *   - 环境变量可覆盖各模块参数，且判题限额经 limitSummary 同源生效；
 *   - 非法环境变量在启动时明确报错，指出变量名与合法范围；
 *   - 服务端公开接口 GET /api/config 与页面注入 __CODEJUDGE_CONFIG__ 使用同一份前端配置；
 *   - 数据目录集中在 server/config.js，服务端模块不再各自重复解析 PYEXAM_DATA_DIR；
 *   - 前端 config.js 读取注入配置并提供默认值，考试心跳/投屏/监考刷新/交卷重试等接入统一配置。
 * 用法：node tools/check-config.js
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, readdirSync, statSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG_URL = pathToFileURL(path.join(ROOT, 'server/config.js')).href;
const LIMITS_URL = pathToFileURL(path.join(ROOT, 'server/limits.js')).href;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const cleanEnv = { ...process.env };
for (const key of Object.keys(cleanEnv)) {
  if (key.startsWith('PYEXAM_') || key.startsWith('TENCENT_MAP_')) delete cleanEnv[key];
}
for (const key of ['PORT', 'HOST', 'HTTPS', 'TRUST_PROXY', 'ADMIN_PASSWORD', 'ADMIN_USER']) delete cleanEnv[key];

function probe(env, body = '') {
  const script = `
    import * as c from ${JSON.stringify(CONFIG_URL)};
    import { limitSummary } from ${JSON.stringify(LIMITS_URL)};
    const out = {
      root: c.ROOT,
      dataDir: c.DATA_DIR,
      port: c.PORT, host: c.HOST_IP, isLan: c.IS_LAN, https: c.HTTPS,
      limits: c.LIMITS, judge: c.JUDGE, bodyLimits: c.BODY_LIMITS,
      auth: c.AUTH, security: c.SECURITY_LIMITS, presence: c.PRESENCE, screen: c.SCREEN,
      seal: c.SEAL, recovery: c.RECOVERY, docker: c.DOCKER, ipIntel: c.IP_INTEL, store: c.STORE,
      map: c.MAP, campus: c.CAMPUS, outline: c.OUTLINE, buildingIndex: c.BUILDING_INDEX, examGeo: c.EXAM_GEO, files: c.FILE_LIMITS, offline: c.OFFLINE,
      runtime: c.RUNTIME, reminder: c.REMINDER, ai: c.AI, cert: c.CERT, client: c.CLIENT,
      clientConfig: c.clientConfig(), summary: limitSummary(),
    };
    ${body}
    console.log(JSON.stringify(out));
  `;
  return spawnSync(process.execPath, ['--input-type=module', '--eval', script], {
    cwd: ROOT,
    env: { ...cleanEnv, ...env },
    encoding: 'utf8',
    timeout: 30000,
  });
}

function readConfig(env, body = '') {
  const result = probe(env, body);
  assert.equal(result.status, 0, '配置探测失败：' + (result.stderr || result.stdout));
  return JSON.parse(result.stdout.trim().split(/\r?\n/).pop());
}

/* ① 默认值 */
const defaults = readConfig({});
assert.equal(defaults.port, 443, '默认 HTTPS + lan 监听 443');
assert.equal(defaults.host, '0.0.0.0');
assert.equal(defaults.isLan, true);
assert.equal(defaults.https, true);
assert.equal(defaults.limits.timeoutMs, 800);
assert.equal(defaults.limits.pythonTimeoutMs, 1200);
assert.equal(defaults.limits.defaultMemMb, 32);
assert.equal(defaults.judge.cooldownMs, 5000);
assert.equal(defaults.judge.queueMaxPending, 32);
assert.equal(defaults.judge.queuePerKey, 2);
assert.equal(defaults.judge.queueWaitMs, 15000);
assert.equal(defaults.judge.slots, 0);
assert.equal(defaults.bodyLimits.defaultBytes, 2 * 1024 * 1024);
assert.equal(defaults.bodyLimits.largeBytes, 16 * 1024 * 1024);
assert.equal(defaults.bodyLimits.codeBytes, 256 * 1024);
assert.equal(defaults.bodyLimits.stdinBytes, 1024 * 1024);
assert.equal(defaults.auth.sessionTtlMs, 7 * 24 * 3600 * 1000);
assert.equal(defaults.auth.rememberTtlMs, 30 * 24 * 3600 * 1000);
assert.equal(defaults.auth.minPassword, 8);
assert.equal(defaults.security.ipFailThreshold, 12);
assert.equal(defaults.security.lockScore, 75);
assert.equal(defaults.presence.onlineWindowMs, 30000);
assert.equal(defaults.presence.hiddenWindowMs, 90000);
assert.equal(defaults.screen.maxBytes, 600 * 1024);
assert.equal(defaults.map.timeoutMs, 3000);
assert.equal(defaults.map.staticTtlMs, 30 * 60 * 1000);
assert.equal(defaults.campus.weatherTtlMs, 10 * 60 * 1000);
assert.equal(defaults.files.count, 3);
assert.equal(defaults.offline.maxSnapshotChars, 3000000);
assert.equal(defaults.runtime.downloadPort, 8080);
assert.equal(defaults.runtime.wsPingMs, 30000);
assert.equal(defaults.reminder.tickMs, 60000);
assert.equal(defaults.ai.failureCooldownMs, 300000);
assert.equal(defaults.cert.serverDays, 730);
assert.equal(defaults.client.timeoutMs, 4000);
assert.equal(defaults.client.examHeartbeatMs, 10000);
assert.equal(defaults.client.screenIntervalMs, 2200);
assert.equal(defaults.client.monitorRefreshMs, 5000);
assert.equal(defaults.summary.timeoutMs, 800);
assert.equal(defaults.seal.sessionTtlMs, 4 * 3600 * 1000);
assert.equal(defaults.seal.maxSessions, 2000);
assert.equal(defaults.seal.replayWindowMs, 5 * 60 * 1000);
assert.equal(defaults.recovery.drainTimeoutMs, 15000);
assert.equal(defaults.recovery.reloadTimeoutMs, 20000);
assert.equal(defaults.docker.hub, 'docker.m.daocloud.io/library');
assert.equal(defaults.docker.pythonImage, '');
assert.equal(defaults.docker.disabled, false);
assert.equal(defaults.docker.unavailableTtlMs, 30000);
assert.equal(defaults.docker.availableTtlMs, 60000);
assert.equal(defaults.ipIntel.geoCacheTtlMs, 24 * 3600 * 1000);
assert.equal(defaults.ipIntel.geoTimeoutMs, 1300);
assert.equal(defaults.ipIntel.ipApiTimeoutMs, 900);
assert.equal(defaults.store.perfKeep, 200);
assert.equal(defaults.store.maxCodeChars, 64 * 1024);
assert.equal(defaults.store.dedupeWindowMs, 60000);
assert.equal(defaults.store.draftsPerUser, 300);
assert.equal(defaults.examGeo.campusRadiusKm, 80);
assert.equal(defaults.examGeo.jumpKm, 200);
assert.equal(defaults.examGeo.jumpWindowMs, 6 * 3600 * 1000);
assert.equal(defaults.examGeo.ipCacheTtlMs, 6 * 3600 * 1000);
assert.equal(defaults.examGeo.ipFailTtlMs, 10 * 60 * 1000);
assert.equal(defaults.examGeo.maxMarkers, 30);
assert.equal(defaults.examGeo.mapSize, '640*360');
assert.equal(defaults.examGeo.campusRadiusM, 1000);
assert.equal(defaults.examGeo.warnCooldownMs, 180000);
assert.equal(defaults.examGeo.positionMaxAccuracyM, 120);
assert.equal(defaults.campus.maxCampuses, 20);
assert.equal(defaults.campus.defaultRadiusM, 1000);
assert.equal(defaults.campus.defaultWarnM, 0);
assert.equal(defaults.campus.defaultSubmitM, 0);
assert.equal(defaults.campus.mapSize, '800*450');
assert.equal(defaults.campus.mapZoom, 16);
assert.equal(defaults.campus.mapScale, 2);
assert.equal(defaults.campus.maxPolygonVertices, 64);
assert.equal(defaults.campus.maxShapeSizeM, 50000);
assert.equal(defaults.outline.overpassUrls.length, 3);
assert.equal(defaults.outline.timeoutMs, 6000);
assert.equal(defaults.outline.searchRadiusM, 300);
assert.equal(defaults.outline.matchRadiusM, 60);
assert.equal(defaults.outline.maxVertices, 64);
assert.equal(defaults.outline.estimatePaddingM, 15);
assert.equal(defaults.outline.estimateWidthM, 60);
assert.equal(defaults.outline.estimateDepthM, 40);
assert.equal(defaults.buildingIndex.enabled, true);
assert.equal(defaults.buildingIndex.cacheTiles, 24);
assert.ok(defaults.buildingIndex.dir.replace(/\\/g, '/').endsWith('/building-index'), '默认索引目录位于数据目录下 building-index');
assert.equal(defaults.map.staticSize, '640*360');
assert.equal(defaults.map.staticScale, 2);
assert.equal(defaults.map.staticMaxBytes, 4 * 1024 * 1024);
assert.equal(defaults.client.monitorGeoMapMs, 30000);
assert.equal(defaults.clientConfig.monitorGeoMapMs, 30000);
assert.equal(defaults.runtime.shutdownGraceMs, 10000);
assert.equal(defaults.runtime.responseGzipMinBytes, 1024);

const plain = readConfig({ HTTPS: '0', HOST: 'local' });
assert.equal(plain.https, false);
assert.equal(plain.host, '127.0.0.1');
assert.equal(plain.isLan, false);
assert.equal(plain.port, 4567, 'HTTP 本地模式默认端口 4567');

/* ② 环境变量覆盖 */
const overridden = readConfig({
  PORT: '5123', HOST: '127.0.0.1', HTTPS: '0',
  PYEXAM_DATA_DIR: path.join(ROOT, 'data-config-probe'),
  PYEXAM_JUDGE_TIMEOUT_MS: '1500',
  PYEXAM_JUDGE_PY_TIMEOUT_MS: '1800',
  PYEXAM_JUDGE_QUEUE_MAX_PENDING: '12',
  PYEXAM_JUDGE_QUEUE_PER_KEY: '3',
  PYEXAM_JUDGE_QUEUE_WAIT_MS: '2500',
  PYEXAM_JUDGE_SLOTS: '4',
  PYEXAM_BODY_LIMIT_BYTES: '1048576',
  PYEXAM_SESSION_TTL_MS: '3600000',
  PYEXAM_MAX_SESSIONS: '5',
  PYEXAM_PRESENCE_ONLINE_MS: '45000',
  PYEXAM_SCREEN_MAX_BYTES: '123456',
  PYEXAM_SCREEN_KEEP_MS: '60000',
  PYEXAM_CLIENT_EXAM_HEARTBEAT_MS: '7000',
  PYEXAM_CLIENT_SCREEN_INTERVAL_MS: '3000',
  PYEXAM_CLIENT_MONITOR_REFRESH_MS: '6000',
  PYEXAM_DOWNLOAD_PORT: '9123',
  PYEXAM_OFFLINE_MAX_CHARS: '123456',
  PYEXAM_FILE_COUNT: '5',
  PYEXAM_AI_CHAT_TIMEOUT_MS: '45000',
  PYEXAM_CA_YEARS: '20',
  TENCENT_MAP_TIMEOUT_MS: '2500',
  TENCENT_MAP_STATIC_TTL_MS: '900000',
  PYEXAM_SEAL_MAX_SESSIONS: '100',
  PYEXAM_DRAIN_TIMEOUT_MS: '5000',
  PYEXAM_DOCKER_HUB: 'registry.example/library',
  PYEXAM_DISABLE_DOCKER: '1',
  PYEXAM_INTEL_GEO_TIMEOUT_MS: '2500',
  PYEXAM_MAX_CODE_CHARS: '4096',
  PYEXAM_SHUTDOWN_GRACE_MS: '3000',
  PYEXAM_GEO_CAMPUS_RADIUS_KM: '35',
  PYEXAM_GEO_CAMPUS_RADIUS_M: '1500',
  PYEXAM_GEO_WARN_COOLDOWN_MS: '60000',
  PYEXAM_GEO_JUMP_KM: '500',
  PYEXAM_GEO_MAX_MARKERS: '12',
  PYEXAM_GEO_MAX_ACCURACY_M: '80',
  PYEXAM_CAMPUS_MAX: '8',
  PYEXAM_CAMPUS_RADIUS_M: '1200',
  PYEXAM_CAMPUS_WARN_M: '1800',
  PYEXAM_CAMPUS_SUBMIT_M: '5000',
  PYEXAM_CAMPUS_MAP_SIZE: '800*450',
  PYEXAM_CAMPUS_MAP_ZOOM: '15',
  PYEXAM_CAMPUS_MAP_SCALE: '1',
  PYEXAM_CAMPUS_MAX_VERTICES: '32',
  PYEXAM_CAMPUS_MAX_SHAPE_M: '20000',
  PYEXAM_OUTLINE_OVERPASS_URLS: 'http://127.0.0.1:9999/a, http://127.0.0.1:9999/b',
  PYEXAM_OUTLINE_TIMEOUT_MS: '4000',
  PYEXAM_OUTLINE_SEARCH_RADIUS_M: '200',
  PYEXAM_OUTLINE_MATCH_RADIUS_M: '30',
  PYEXAM_OUTLINE_MAX_VERTICES: '40',
  PYEXAM_OUTLINE_ESTIMATE_PADDING_M: '25',
  PYEXAM_OUTLINE_ESTIMATE_WIDTH_M: '80',
  PYEXAM_OUTLINE_ESTIMATE_DEPTH_M: '50',
  PYEXAM_BUILDING_INDEX_ENABLED: '0',
  PYEXAM_BUILDING_INDEX_DIR: 'data/custom-building-index',
  PYEXAM_BUILDING_INDEX_CACHE_TILES: '12',
  TENCENT_MAP_STATIC_SIZE: '500*300',
  TENCENT_MAP_STATIC_SCALE: '1',
  TENCENT_MAP_TILE_HOST: 'http://127.0.0.1:9999',
  TENCENT_MAP_TILE_STYLE_ID: '3',
  TENCENT_MAP_TILE_VERSION: '999',
  TENCENT_MAP_TILE_MIN_ZOOM: '3',
  TENCENT_MAP_TILE_MAX_ZOOM: '17',
  TENCENT_MAP_TILE_CACHE_ENTRIES: '64',
  TENCENT_MAP_TILE_CACHE_BYTES: '1048576',
  TENCENT_MAP_TILE_TIMEOUT_MS: '3000',
  TENCENT_MAP_TILE_MAX_BYTES: '131072',
  TENCENT_MAP_SNAPSHOT_TTL_MS: '600000',
  TENCENT_MAP_SNAPSHOT_MAX_ENTRIES: '12',
  TENCENT_MAP_SNAPSHOT_CACHE_BYTES: '2097152',
  PYEXAM_CLIENT_MONITOR_GEO_MAP_MS: '15000',
});
assert.equal(overridden.port, 5123);
assert.equal(overridden.host, '127.0.0.1');
assert.equal(overridden.https, false);
assert.equal(overridden.dataDir, path.join(ROOT, 'data-config-probe'));
assert.equal(overridden.limits.timeoutMs, 1500);
assert.equal(overridden.summary.timeoutMs, 1500, 'limitSummary 与 LIMITS 同源');
assert.equal(overridden.limits.pythonTimeoutMs, 1800);
assert.equal(overridden.judge.queueMaxPending, 12);
assert.equal(overridden.judge.queuePerKey, 3);
assert.equal(overridden.judge.queueWaitMs, 2500);
assert.equal(overridden.judge.slots, 4);
assert.equal(overridden.bodyLimits.defaultBytes, 1048576);
assert.equal(overridden.auth.sessionTtlMs, 3600000);
assert.equal(overridden.auth.maxSessions, 5);
assert.equal(overridden.presence.onlineWindowMs, 45000);
assert.equal(overridden.screen.maxBytes, 123456);
assert.equal(overridden.map.timeoutMs, 2500);
assert.equal(overridden.map.staticTtlMs, 900000);
assert.equal(overridden.map.tileHost, 'http://127.0.0.1:9999');
assert.equal(overridden.map.tileStyleId, 3);
assert.equal(overridden.map.tileVersion, '999');
assert.equal(overridden.map.tileMinZoom, 3);
assert.equal(overridden.map.tileMaxZoom, 17);
assert.equal(overridden.map.tileCacheEntries, 64);
assert.equal(overridden.map.tileCacheBytes, 1048576);
assert.equal(overridden.map.tileTimeoutMs, 3000);
assert.equal(overridden.map.tileMaxBytes, 131072);
assert.equal(overridden.map.snapshotTtlMs, 600000);
assert.equal(overridden.map.snapshotMaxEntries, 12);
assert.equal(overridden.map.snapshotCacheBytes, 2097152);
assert.equal(overridden.runtime.downloadPort, 9123);
assert.equal(overridden.offline.maxSnapshotChars, 123456);
assert.equal(overridden.files.count, 5);
assert.equal(overridden.ai.externalChatTimeoutMs, 45000);
assert.equal(overridden.cert.caYears, 20);
assert.equal(overridden.client.examHeartbeatMs, 7000);
assert.equal(overridden.client.screenIntervalMs, 3000);
assert.equal(overridden.client.monitorRefreshMs, 6000);
assert.equal(overridden.clientConfig.examHeartbeatMs, 7000, 'clientConfig 与 CLIENT 同源');
assert.equal(overridden.clientConfig.limits.timeoutMs, 1500);
assert.equal(overridden.seal.maxSessions, 100);
assert.equal(overridden.recovery.drainTimeoutMs, 5000);
assert.equal(overridden.docker.hub, 'registry.example/library');
assert.equal(overridden.docker.disabled, true);
assert.equal(overridden.ipIntel.geoTimeoutMs, 2500);
assert.equal(overridden.store.maxCodeChars, 4096);
assert.equal(overridden.runtime.shutdownGraceMs, 3000);
assert.equal(overridden.examGeo.campusRadiusKm, 35);
assert.equal(overridden.examGeo.campusRadiusM, 1500);
assert.equal(overridden.examGeo.warnCooldownMs, 60000);
assert.equal(overridden.examGeo.jumpKm, 500);
assert.equal(overridden.examGeo.maxMarkers, 12);
assert.equal(overridden.examGeo.positionMaxAccuracyM, 80);
assert.equal(overridden.campus.maxCampuses, 8);
assert.equal(overridden.campus.defaultRadiusM, 1200);
assert.equal(overridden.campus.defaultWarnM, 1800);
assert.equal(overridden.campus.defaultSubmitM, 5000);
assert.equal(overridden.campus.mapSize, '800*450');
assert.equal(overridden.campus.mapZoom, 15);
assert.equal(overridden.campus.mapScale, 1);
assert.equal(overridden.campus.maxPolygonVertices, 32);
assert.equal(overridden.campus.maxShapeSizeM, 20000);
assert.deepEqual(overridden.outline.overpassUrls, ['http://127.0.0.1:9999/a', 'http://127.0.0.1:9999/b']);
assert.equal(overridden.outline.timeoutMs, 4000);
assert.equal(overridden.outline.searchRadiusM, 200);
assert.equal(overridden.outline.matchRadiusM, 30);
assert.equal(overridden.outline.maxVertices, 40);
assert.equal(overridden.outline.estimatePaddingM, 25);
assert.equal(overridden.outline.estimateWidthM, 80);
assert.equal(overridden.outline.estimateDepthM, 50);
assert.equal(overridden.buildingIndex.enabled, false);
assert.equal(overridden.buildingIndex.cacheTiles, 12);
assert.ok(overridden.buildingIndex.dir.replace(/\\/g, '/').endsWith('/data/custom-building-index'), '索引目录应支持环境变量覆盖');
assert.equal(overridden.map.staticSize, '500*300');
assert.equal(overridden.map.staticScale, 1);
assert.equal(overridden.client.monitorGeoMapMs, 15000);
assert.equal(overridden.clientConfig.monitorGeoMapMs, 15000);

/* ③ 辅助解析函数 */
const helper = readConfig({ TEST_BOOL: 'yes', TEST_NUM: '0.75' }, `
  process.env.TEST_BOOL_EMPTY = '';
  out.helpers = {
    boolTrue: c.envBool('TEST_BOOL', false),
    boolFallback: c.envBool('TEST_BOOL_EMPTY', true),
    number: c.envNumber('TEST_NUM', 0.5, { min: 0, max: 1 }),
    string: c.envString('TEST_STRING_EMPTY', 'fallback'),
  };
`);
assert.equal(helper.helpers.boolTrue, true);
assert.equal(helper.helpers.boolFallback, true);
assert.equal(helper.helpers.number, 0.75);
assert.equal(helper.helpers.string, 'fallback');

/* ④ 非法值在启动时明确报错 */
const invalidCases = [
  ['PYEXAM_JUDGE_TIMEOUT_MS', 'abc', '整数'],
  ['PYEXAM_JUDGE_TIMEOUT_MS', '20', '100–60000'],
  ['PYEXAM_DOWNLOAD_PORT', '99999', '1–65535'],
  ['TENCENT_MAP_TIMEOUT_MS', '10', '500–15000'],
  ['TENCENT_MAP_TILE_MAX_ZOOM', '99', '1–20'],
  ['TENCENT_MAP_SNAPSHOT_MAX_ENTRIES', '0', '1–1000'],
  ['PYEXAM_GEO_MAX_ACCURACY_M', '0', '5–5000'],
  ['PYEXAM_CAMPUS_MAX_VERTICES', '2', '3–256'],
  ['PYEXAM_OUTLINE_TIMEOUT_MS', '100', '1000–30000'],
  ['PYEXAM_OUTLINE_MAX_VERTICES', '2', '3–200'],
  ['PYEXAM_OUTLINE_ESTIMATE_PADDING_M', '999', '0–500'],
  ['PYEXAM_BUILDING_INDEX_CACHE_TILES', '1', '2–200'],
  ['PYEXAM_SESSION_TTL_MS', '0', '不小于 60000'],
  ['PYEXAM_CLIENT_SCREEN_JPEG_QUALITY', '2', '0.1–1'],
  ['PYEXAM_JUDGE_QUEUE_MAX_PENDING', '1.5', '整数'],
];
for (const [name, value, expected] of invalidCases) {
  const bad = probe({ [name]: value });
  assert.notEqual(bad.status, 0, `${name}=${value} 应启动失败`);
  assert.ok(bad.stderr.includes(name), `${name} 错误信息应包含变量名`);
  assert.ok(bad.stderr.includes(expected), `${name} 错误信息应说明合法范围（${expected}）`);
}
const badBool = probe({ TEST_BOOL: 'maybe' }, "out.bool = c.envBool('TEST_BOOL', false);");
assert.notEqual(badBool.status, 0, '非法布尔值应报错');
assert.ok(badBool.stderr.includes('TEST_BOOL'));

/* ⑤ 模块接线与去重复断言 */
const read = rel => readFileSync(path.join(ROOT, rel), 'utf8');
const serverFiles = [];
for (const entry of readdirSync(path.join(ROOT, 'server'))) {
  if (entry.endsWith('.js')) serverFiles.push('server/' + entry);
}
const routeDir = path.join(ROOT, 'server', 'routes');
for (const entry of readdirSync(routeDir)) {
  const full = path.join(routeDir, entry);
  if (entry.endsWith('.js')) serverFiles.push(path.relative(ROOT, full).replace(/\\/g, '/'));
  else if (statSync(full).isDirectory()) {
    for (const sub of readdirSync(full)) {
      if (sub.endsWith('.js')) serverFiles.push(path.relative(ROOT, path.join(full, sub)).replace(/\\/g, '/'));
    }
  }
}
for (const rel of serverFiles) {
  if (rel === 'server/config.js') continue;
  const src = read(rel);
  assert.ok(!/const\s+(DATA_DIR|DIRECTORY|directory|dir|dataDir)\s*=\s*process\.env\.PYEXAM_DATA_DIR/.test(src),
    `${rel} 不应重复解析 PYEXAM_DATA_DIR`);
  assert.ok(!/\bconst\s+DATA_DIR\s*=/.test(src) || rel === 'server/index.js', `${rel} 不应重复定义 DATA_DIR`);
}
assert.ok(read('server/config.js').includes('export const DATA_DIR'));
assert.ok(read('server/limits.js').includes("from './config.js'"));
for (const [rel, needle] of [
  ['server/judge.js', 'JUDGE.checkerTimeoutMs'],
  ['server/judge.js', 'JUDGE.warmTimeoutMs'],
  ['server/gate.js', 'JUDGE.slots'],
  ['server/auth.js', 'AUTH.sessionTtlMs'],
  ['server/security.js', 'SECURITY_LIMITS'],
  ['server/exam-presence.js', 'PRESENCE.onlineWindowMs'],
  ['server/exam-screen.js', 'SCREEN.maxBytes'],
  ['server/ws.js', 'RUNTIME.wsPingMs'],
  ['server/tencent-map.js', 'MAP.timeoutMs'],
  ['server/campus-location.js', 'CAMPUS.weatherTtlMs'],
  ['server/campus-location.js', 'CAMPUS.mapSize'],
  ['server/campus-location.js', 'CAMPUS.mapScale'],
  ['server/campus-location.js', 'CAMPUS.maxPolygonVertices'],
  ['server/campus-location.js', 'CAMPUS.maxShapeSizeM'],
  ['server/tencent-map.js', 'MAP.staticScale'],
  ['server/map-tiles.js', 'MAP.tileHost'],
  ['server/map-tiles.js', 'MAP.tileMaxZoom'],
  ['server/map-tiles.js', 'MAP.tileCacheBytes'],
  ['server/tencent-map.js', 'MAP.snapshotTtlMs'],
  ['server/routes/admin/location.js', 'fetchTile'],
  ['server/routes/admin/location.js', 'staticMapSnapshot'],
  ['server/file-input.js', 'FILE_LIMITS.zipMaxOutputBytes'],
  ['server/offline-sync.js', 'OFFLINE.maxSnapshotChars'],
  ['server/reminder.js', 'REMINDER.tickMs'],
  ['server/ai-engine.js', 'AI.failureCooldownMs'],
  ['server/ai-providers.js', 'AI.externalChatTimeoutMs'],
  ['server/cert.js', 'CERT.serverDays'],
  ['server/client-download.js', 'RUNTIME.downloadPort'],
  ['server/seal.js', 'SEAL.sessionTtlMs'],
  ['server/recovery.js', 'RECOVERY.drainTimeoutMs'],
  ['server/docker.js', 'DOCKER.pythonImage'],
  ['server/ip-intel.js', 'IP_INTEL.geoTimeoutMs'],
  ['server/store.js', 'STORE.maxCodeChars'],
  ['server/exam-geo.js', 'EXAM_GEO.campusRadiusKm'],
  ['server/exam.js', 'EXAM_GEO.warnCooldownMs'],
  ['server/exam-geo.js', 'EXAM_GEO.jumpKm'],
  ['server/exam-geo.js', 'EXAM_GEO.maxMarkers'],
  ['server/exam-geo.js', 'EXAM_GEO.positionMaxAccuracyM'],
  ['server/building-outline.js', 'OUTLINE.overpassUrls'],
  ['server/building-outline.js', 'OUTLINE.timeoutMs'],
  ['server/building-outline.js', 'OUTLINE.maxVertices'],
  ['server/building-outline.js', 'OUTLINE.estimatePaddingM'],
  ['server/building-outline.js', 'OUTLINE.estimateWidthM'],
  ['server/building-outline.js', 'OUTLINE.estimateDepthM'],
  ['server/routes/admin/location.js', 'building-outline'],
  ['server/routes/admin/location.js', 'region-search'],
  ['server/building-outline.js', 'findLocalBuildings'],
  ['server/building-index.js', 'findLocalBuildings'],
  ['server/building-index.js', 'BUILDING_INDEX.cacheTiles'],
  ['server/geo-coords.js', 'wgs84ToGcj02'],
  ['server/index.js', 'TRUST_PROXY'],
  ['server/routes/exam.js', 'SCREEN_BODY_LIMIT'],
  ['server/routes/judge.js', 'BODY_LIMITS.stdinBytes'],
]) {
  assert.ok(read(rel).includes(needle), `${rel} 应使用统一配置 ${needle}`);
}
assert.ok(read('server/index.js').includes('__CODEJUDGE_CONFIG__'), '页面应注入前端运行时配置');
assert.ok(read('server/routes/system.js').includes("route === 'config'"));
assert.ok(read('public/js/config.js').includes('__CODEJUDGE_CONFIG__') && read('public/js/config.js').includes('runtimeNumber'));
for (const [rel, needle] of [
  ['public/js/exam-presence.js', 'CONFIG.examHeartbeatMs'],
  ['public/js/exam-screen.js', 'CONFIG.screenIntervalMs'],
  ['public/js/exam-screen.js', 'CONFIG.screenMaxWidth'],
  ['public/js/exam-screen.js', 'CONFIG.screenJpegQuality'],
  ['public/js/exam-monitor.js', 'CONFIG.monitorRefreshMs'],
  ['public/js/exam-monitor.js', 'CONFIG.monitorScreenFreshMs'],
  ['public/js/exam-monitor.js', 'CONFIG.monitorGeoMapMs'],
  ['public/js/main.js', 'CONFIG.draftPushDebounceMs'],
  ['public/js/main.js', 'CONFIG.finishRetryMs'],
  ['public/js/main.js', 'CONFIG.modePollMs'],
  ['public/js/runner.js', 'CONFIG.timeoutMs'],
]) {
  assert.ok(read(rel).includes(needle), `${rel} 应使用前端统一配置 ${needle}`);
}
const readme = read('README.md');
for (const key of ['PYEXAM_JUDGE_TIMEOUT_MS', 'PYEXAM_CLIENT_EXAM_HEARTBEAT_MS', 'PYEXAM_PRESENCE_ONLINE_MS', 'PYEXAM_GEO_CAMPUS_RADIUS_KM', 'PYEXAM_CAMPUS_RADIUS_M', 'TENCENT_MAP_STATIC_SCALE', 'server/config.js']) {
  assert.ok(readme.includes(key), `README 环境变量附录应说明 ${key}`);
}

/* ⑥ 真实服务：/api/config 与页面注入 */
const freePort = await new Promise((resolve, reject) => {
  const srv = net.createServer();
  srv.once('error', reject);
  srv.listen(0, '127.0.0.1', () => {
    const { port } = srv.address();
    srv.close(() => resolve(port));
  });
});
const dataDir = mkdtempSync(path.join(tmpdir(), 'judge-config-'));
const serverEnv = {
  ...cleanEnv,
  PORT: String(freePort),
  HOST: '127.0.0.1',
  HTTPS: '0',
  ADMIN_PASSWORD: 'test-config-pass',
  PYEXAM_DATA_DIR: dataDir,
  PYEXAM_TEST_MODE: '1',
  PYEXAM_AI_WARMUP: '0',
  PYEXAM_DISABLE_DOCKER: '1',
  PYEXAM_JUDGE_TIMEOUT_MS: '1500',
  PYEXAM_CLIENT_EXAM_HEARTBEAT_MS: '7000',
  PYEXAM_CLIENT_SCREEN_INTERVAL_MS: '3000',
  PYEXAM_CLIENT_MONITOR_REFRESH_MS: '6000',
};
const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: serverEnv,
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});
let log = '';
child.stdout.on('data', chunk => { log += chunk; });
child.stderr.on('data', chunk => { log += chunk; });
const base = `http://127.0.0.1:${freePort}`;
try {
  let ready = false;
  for (let i = 0; i < 160; i += 1) {
    if (/机考训练 IDE|监听/.test(log)) { ready = true; break; }
    if (child.exitCode !== null) break;
    await sleep(200);
  }
  assert.ok(ready, '服务应启动成功：' + log.slice(-500));

  const configRes = await fetch(base + '/api/config', { signal: AbortSignal.timeout(15000) });
  assert.equal(configRes.status, 200);
  const client = await configRes.json();
  assert.equal(client.examHeartbeatMs, 7000);
  assert.equal(client.screenIntervalMs, 3000);
  assert.equal(client.monitorRefreshMs, 6000);
  assert.equal(client.timeoutMs, 4000, '未覆盖的前端参数保持默认值');
  assert.equal(client.limits.timeoutMs, 1500, '公开配置反映服务端判题限额');
  assert.equal(JSON.stringify(client).includes('test-config-pass'), false, '公开配置不得泄露口令');
  assert.equal('password' in client, false);
  assert.equal('adminPassword' in client, false);

  const htmlRes = await fetch(base + '/', { signal: AbortSignal.timeout(15000) });
  assert.equal(htmlRes.status, 200);
  const html = await htmlRes.text();
  const marker = html.indexOf('globalThis.__CODEJUDGE_CONFIG__=');
  assert.ok(marker > 0, '首页应注入 __CODEJUDGE_CONFIG__');
  assert.ok(html.indexOf('</head>') > marker, '注入脚本应位于 </head> 之前');
  const line = html.slice(marker).split('\n')[0];
  assert.ok(line.includes('"examHeartbeatMs":7000'), '注入配置应与 /api/config 一致');
  assert.ok(line.includes('"timeoutMs":1500'), '注入配置应包含判题限额');
  assert.ok(!line.includes('test-config-pass'), '注入配置不得包含口令');

  const adminRes = await fetch(base + '/admin.html', { signal: AbortSignal.timeout(15000) });
  assert.equal(adminRes.status, 200);
  const adminHtml = await adminRes.text();
  assert.ok(adminHtml.includes('globalThis.__CODEJUDGE_CONFIG__='), '后台页面也应注入运行时配置');
} finally {
  child.kill();
  await new Promise(resolve => {
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ignore */ } resolve(); }, 3000);
    child.once('exit', () => { clearTimeout(timer); resolve(); });
  });
  rmSync(dataDir, { recursive: true, force: true });
}

console.log(JSON.stringify({
  ok: true,
  checks: [
    'defaults', 'env-overrides', 'helper-parsers', 'invalid-env-errors',
    'module-wiring', 'data-dir-dedupe', 'frontend-config',
    'api-config', 'html-injection', 'secret-redaction',
  ],
}));
