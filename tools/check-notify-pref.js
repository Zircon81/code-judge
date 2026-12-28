/**
 * 通知偏好的持久化。
 *
 * ① 改开关会存到服务端（不只是 localStorage）
 * ② 服务端重启后偏好还在
 * ③ **localStorage 被清掉（模拟 origin 变化 / 浏览器清理）后能从服务端恢复**
 *    ← 这是这次要修的核心：原来只存 localStorage，地址一变就读不到了
 * ④ 按用户隔离：A 用户设的静默不影响 B 用户
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9740 + Math.floor(Math.random() * 10));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const ADMIN_PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));

function prepare() {
  fs.rmSync(DATA_TEST, { recursive: true, force: true });
  fs.mkdirSync(DATA_TEST, { recursive: true });
  for (const f of ['questions.json', 'topics.json']) {
    const src = path.join(ROOT, 'public', 'data', f);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
  }
  for (const f of ['users.json', 'submissions.json', 'exams.json', 'drafts.json', 'classes.json']) {
    fs.writeFileSync(path.join(DATA_TEST, f), '[]', 'utf8');
  }
}

function startServer() {
  return spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1', ADMIN_PASSWORD: ADMIN_PASS, PYEXAM_DATA_DIR: DATA_TEST, PYEXAM_DISABLE_DOCKER: '1' },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
}

const out = {};
const api = async (token, p, body, method) => {
  const res = await fetch(BASE + p, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
};

let child = null;
try {
  prepare();
  child = startServer();
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const login = await api(null, '/api/auth/login', { username: 'administrator', password: ADMIN_PASS });
  const adminToken = login.data?.token;

  /* 两个学生 */
  const a = await api(null, '/api/auth/register', { username: 'np_a', password: 'pass1234' });
  const b = await api(null, '/api/auth/register', { username: 'np_b', password: 'pass1234' });

  /* ---------- ① 接口层：存取 ---------- */

  const saved = await api(a.data.token, '/api/notify/pref', { pref: { silent: true, sound: false } });
  out.saveStatus = saved.status;
  out.savePref = saved.data?.pref;

  const got = await api(a.data.token, '/api/notify/pref');
  out.getPref = got.data?.pref;

  /* ---------- ② 服务端重启后还在 ---------- */

  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(1000);
  child = startServer();
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const afterRestart = await api(a.data.token, '/api/notify/pref');
  out.afterRestartPref = afterRestart.data?.pref;

  /* ---------- ③ 按用户隔离 ---------- */

  const bPref = await api(b.data.token, '/api/notify/pref');
  out.bPref = bPref.data?.pref;

  /* ---------- ④ 前端：localStorage 被清后能从服务端恢复 ---------- */

  const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });

  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 140)));

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(500);
  await page.evaluate((t) => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
    sessionStorage.setItem('pyexam_token', t);
  }, a.data.token);

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(3200);

  out.afterLogin = await page.evaluate(async () => {
    const { getState } = await import('/js/notify.js');
    return { silent: getState().pref.silent, sound: getState().pref.sound };
  });

  /* 模拟「origin 变了 / 浏览器清了本地存储」：把本地那份抹掉再刷新 */
  await page.evaluate(() => {
    localStorage.removeItem('pyexam:notify:pref:' + (JSON.parse(
      localStorage.getItem('pyexam:notify:pref') || '{}'
    ) ? '' : ''));
    /* 抹掉所有 notify 偏好键 */
    for (const k of Object.keys(localStorage)) {
      if (k.startsWith('pyexam:notify:pref')) localStorage.removeItem(k);
    }
  });

  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(3200);

  out.afterLocalWiped = await page.evaluate(async () => {
    const { getState } = await import('/js/notify.js');
    const keys = Object.keys(localStorage).filter(k => k.startsWith('pyexam:notify:pref'));
    return {
      silent: getState().pref.silent,
      sound: getState().pref.sound,
      localKeys: keys.length,
    };
  });

  out.pageErrors = errs;
  await browser.close();
} catch (e) {
  out.fatal = e.message;
} finally {
  if (child) { try { child.kill('SIGKILL'); } catch { /* 忽略 */ } }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  noPageErrors: (out.pageErrors || []).length === 0,

  /* 接口层 */
  saveStatus: out.saveStatus === 200,
  savePrefSilent: out.savePref?.silent === true,
  savePrefDropsUnknown: !('bogus' in (out.savePref || {})),
  getPrefSilent: out.getPref?.silent === true,

  /* 服务端重启后还在 */
  survivesRestart: out.afterRestartPref?.silent === true,

  /* 按用户隔离：B 没有记录 */
  isolatedByUser: out.bPref === null || out.bPref.silent !== true,

  /* 前端：本地被抹掉后能从服务端恢复 */
  silentRecovered: out.afterLocalWiped?.silent === true,
  soundRecovered: out.afterLocalWiped?.sound === false,
  localCacheRewritten: (out.afterLocalWiped?.localKeys || 0) >= 1,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
