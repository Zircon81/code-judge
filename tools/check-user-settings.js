/**
 * 用户设置跟账号走。
 *
 * ① 改设置会存到服务端
 * ② 服务端重启后还在
 * ③ **localStorage 被清掉（模拟换浏览器）后能从服务端恢复**
 * ④ 换账号不串味：A 设的主题不会跑到 B 身上
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9750 + Math.floor(Math.random() * 10));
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

  const a = await api(null, '/api/auth/register', { username: 'us_a', password: 'pass1234' });
  const b = await api(null, '/api/auth/register', { username: 'us_b', password: 'pass1234' });

  /* ---------- ① 接口层：存取 ---------- */

  const saved = await api(a.data.token, '/api/user/settings', { patch: { theme: 'dark', splitRatio: 0.62 } });
  out.saveStatus = saved.status;
  out.savedTheme = saved.data?.settings?.theme;

  const got = await api(a.data.token, '/api/user/settings');
  out.gotTheme = got.data?.settings?.theme;
  out.gotRatio = got.data?.settings?.splitRatio;

  /* ---------- ② 服务端重启后还在 ---------- */

  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(1000);
  child = startServer();
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const afterRestart = await api(a.data.token, '/api/user/settings');
  out.afterRestartTheme = afterRestart.data?.settings?.theme;

  /* ---------- ③ 换账号不串味 ---------- */

  const bSettings = await api(b.data.token, '/api/user/settings');
  out.bTheme = bSettings.data?.settings?.theme;

  /* ---------- ④ 前端：清掉本地后从服务端恢复 ---------- */

  const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });

  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 160)));

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(500);
  await page.evaluate((t) => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
    sessionStorage.setItem('pyexam_token', t);
  }, a.data.token);

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(3500);

  out.afterLogin = await page.evaluate(async () => {
    const { getSetting } = await import('/js/settings.js');
    return {
      theme: getSetting('theme', 'auto'),
      ratio: getSetting('splitRatio', null),
      appliedTheme: document.documentElement.dataset.theme,
    };
  });

  /* 模拟「换浏览器」：把所有本地设置清掉，再刷新 */
  await page.evaluate(() => {
    for (const k of Object.keys(localStorage)) {
      if (k.startsWith('pyexam:u:') || k === 'pyexam_theme') localStorage.removeItem(k);
    }
  });

  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(3500);

  out.afterLocalWiped = await page.evaluate(async () => {
    const { getSetting } = await import('/js/settings.js');
    return {
      theme: getSetting('theme', 'auto'),
      ratio: getSetting('splitRatio', null),
      appliedTheme: document.documentElement.dataset.theme,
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
  savedTheme: out.savedTheme === 'dark',
  gotTheme: out.gotTheme === 'dark',
  gotRatio: out.gotRatio === 0.62,

  /* 服务端重启后还在 */
  survivesRestart: out.afterRestartTheme === 'dark',

  /* 换账号不串味 */
  isolatedByUser: out.bTheme === undefined || out.bTheme === null,

  /* 前端：本地被清后从服务端恢复 */
  themeRecovered: out.afterLocalWiped?.theme === 'dark',
  ratioRecovered: out.afterLocalWiped?.ratio === 0.62,
  themeApplied: out.afterLocalWiped?.appliedTheme === 'dark',
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
