/**
 * 「记住我」持久登录 + 三端客户端权限申请回归。
 *
 * 覆盖：
 *   · /api/auth/login 默认会话约 7 天，remember:true 约 30 天（注册与登录一致）
 *   · 30 天令牌可正常访问 /api/auth/me，退出后服务端会话立即失效
 *   · 登录页具备 remember 复选框、密码管理器友好的 autocomplete/name 属性
 *   · 前端令牌持久化逻辑（localStorage 记住令牌、30 天提示、不保存明文密码）
 *   · Android / HarmonyOS 权限清单与运行时申请；桌面 Tauri 能力清单有效
 * 用法：node tools/check-remember-permissions.js
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { copyFile, mkdtemp } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const DAY = 24 * 60 * 60 * 1000;

async function freePort() {
  const srv = createServer();
  srv.listen(0, '127.0.0.1');
  await once(srv, 'listening');
  const port = srv.address().port;
  await new Promise(resolve => srv.close(resolve));
  return port;
}

function tokenPayload(token) {
  return JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8'));
}

const dir = await mkdtemp(join(tmpdir(), 'judge-remember-'));
for (const name of ['questions.json', 'solutions.json']) {
  const src = join(ROOT, 'data', name);
  if (existsSync(src)) await copyFile(src, join(dir, name));
}
for (const name of ['questions.json', 'solutions.json', 'topics.json']) {
  const src = join(ROOT, 'public', 'data', name);
  if (existsSync(src)) await copyFile(src, join(dir, name));
}

const port = await freePort();
const BASE = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(port),
    HTTPS: '0',
    HOST: '127.0.0.1',
    ADMIN_PASSWORD: 'test-remember-7f3a',
    PYEXAM_DATA_DIR: dir,
    PYEXAM_DISABLE_DOCKER: '1',
    PYEXAM_AI_WARMUP: '0',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});

async function api(pathname, { method = 'GET', token = '', body } = {}) {
  const res = await fetch(BASE + '/api' + pathname, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* non-json */ }
  return { status: res.status, data, text };
}

let ok = false;
try {
  for (let i = 0; i < 120; i++) {
    await sleep(250);
    try {
      const res = await fetch(BASE + '/api/health', { signal: AbortSignal.timeout(1500) });
      if (res.ok) break;
    } catch { /* wait */ }
  }

  const username = 'remember_' + Date.now().toString(36).slice(-6);
  const password = 'remember-pass-9271';
  const reg = await api('/auth/register', { method: 'POST', body: { username, password } });
  assert.equal(reg.status, 200, reg.text);
  const regExp = tokenPayload(reg.data.token).exp - Date.now();
  assert(regExp > 6.8 * DAY && regExp < 7.2 * DAY, '普通注册会话应约 7 天');
  console.log('PASS  注册默认会话 7 天');

  const quick = await api('/auth/login', { method: 'POST', body: { username, password } });
  assert.equal(quick.status, 200, quick.text);
  const quickExp = tokenPayload(quick.data.token).exp - Date.now();
  assert(quickExp > 6.8 * DAY && quickExp < 7.2 * DAY, '不勾选记住我应为 7 天会话');
  console.log('PASS  未勾选记住我：7 天会话');

  const remembered = await api('/auth/login', { method: 'POST', body: { username, password, remember: true } });
  assert.equal(remembered.status, 200, remembered.text);
  const longToken = remembered.data.token;
  const longExp = tokenPayload(longToken).exp - Date.now();
  assert(longExp > 29.8 * DAY && longExp < 30.2 * DAY, '记住我会话应约 30 天');
  console.log('PASS  勾选记住我：30 天持久会话');

  const me = await api('/auth/me', { token: longToken });
  assert.equal(me.status, 200, me.text);
  assert.equal(me.data.user.username, username);
  const out = await api('/auth/logout', { method: 'POST', token: longToken });
  assert.equal(out.status, 200, out.text);
  const after = await api('/auth/me', { token: longToken });
  assert(after.status === 200 && after.data?.user === null || after.status === 401 || after.status === 403, '退出后持久令牌应失效: ' + after.status + ' ' + after.text);
  console.log('PASS  30 天令牌可访问且退出后失效');

  const html = readFileSync(join(ROOT, 'public/index.html'), 'utf8');
  assert.match(html, /id="authRemember"[^>]*checked/);
  assert.match(html, /autocomplete="username"/);
  assert.match(html, /autocomplete="current-password"/);
  assert.match(html, /记住我/);
  assert.match(html, /30 天/);
  const apiJs = readFileSync(join(ROOT, 'public/js/api.js'), 'utf8');
  assert.match(apiJs, /pyexam_remember/);
  assert.match(apiJs, /rememberEnabled\(/);
  assert.match(apiJs, /function setToken\(token, remember = false\)/);
  const mainJs = readFileSync(join(ROOT, 'public/js/main.js'), 'utf8');
  assert.match(mainJs, /authRemember/);
  assert.match(mainJs, /clearAuth/);
  console.log('PASS  登录页记住我、密码管理器属性与令牌持久化接线');

  const manifest = readFileSync(join(ROOT, 'mobile/android/app/src/main/AndroidManifest.xml'), 'utf8');
  for (const perm of [
    'android.permission.CAMERA',
    'android.permission.RECORD_AUDIO',
    'android.permission.ACCESS_FINE_LOCATION',
    'android.permission.ACCESS_WIFI_STATE',
    'android.permission.POST_NOTIFICATIONS',
    'android.permission.NEARBY_WIFI_DEVICES',
    'android.permission.READ_MEDIA_IMAGES',
    'android.permission.VIBRATE',
  ]) assert(manifest.includes(perm), 'Android 缺少权限 ' + perm);
  const activity = readFileSync(join(ROOT, 'mobile/android/app/src/main/java/com/codejudge/mobile/MainActivity.java'), 'utf8');
  assert.match(activity, /requestAllPermissions\(\)/);
  assert.match(activity, /requestPermissions\(/);
  const apk = join(ROOT, 'mobile/android/build/CodeJudge-debug.apk');
  assert(existsSync(apk) && readFileSync(apk).length > 100000, 'Android 调试包未构建');
  const screenshot = readFileSync(apk).subarray(0, 4);
  assert.equal(screenshot[0], 0x50);
  console.log('PASS  Android 权限清单、运行时申请与 APK 构建');

  const moduleJson = JSON.parse(readFileSync(join(ROOT, 'mobile/harmony/entry/src/main/module.json5'), 'utf8'));
  const perms = moduleJson.module.requestPermissions;
  const byName = Object.fromEntries(perms.map(p => [p.name, p]));
  for (const name of ['ohos.permission.INTERNET', 'ohos.permission.GET_NETWORK_INFO', 'ohos.permission.GET_WIFI_INFO',
    'ohos.permission.VIBRATE', 'ohos.permission.CAMERA', 'ohos.permission.MICROPHONE', 'ohos.permission.APPROXIMATELY_LOCATION']) {
    assert(byName[name], '鸿蒙缺少权限 ' + name);
  }
  for (const name of ['ohos.permission.CAMERA', 'ohos.permission.MICROPHONE', 'ohos.permission.APPROXIMATELY_LOCATION']) {
    assert(byName[name].reason && byName[name].usedScene, '鸿蒙用户授权权限缺少理由或使用场景：' + name);
  }
  const indexEts = readFileSync(join(ROOT, 'mobile/harmony/entry/src/main/ets/pages/Index.ets'), 'utf8');
  assert.match(indexEts, /requestPermissionsFromUser/);
  assert.match(indexEts, /ohos\.permission\.CAMERA/);
  console.log('PASS  鸿蒙权限清单与运行时申请');

  const capPath = join(ROOT, 'desktop/capabilities/default.json');
  assert(existsSync(capPath), '缺少桌面 Tauri 能力清单');
  const cap = JSON.parse(readFileSync(capPath, 'utf8'));
  assert.equal(cap.identifier, 'default');
  assert(cap.windows.includes('main') && cap.windows.includes('platform'));
  assert(cap.permissions.includes('core:default'));
  assert(cap.permissions.includes('core:window:allow-close'));
  assert(cap.permissions.includes('core:window:allow-set-focus'));
  assert(cap.permissions.includes('core:webview:allow-clear-all-browsing-data'));
  for (const item of cap.permissions) {
    if (item !== 'core:default') assert(/^core:[a-z]+:allow-[a-z-]+$/.test(item), '能力标识格式异常：' + item);
  }
  console.log('PASS  桌面端 Tauri 能力清单');
  ok = true;
} finally {
  server.kill('SIGKILL');
  await sleep(400);
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* 占用时保留临时目录 */ }
}
if (!ok) process.exitCode = 1;
