/**
 * 同一浏览器的不同标签页应该有各自独立的登录状态。
 *   ① 标签页 A 登录管理员
 *   ② 同上下文新开标签页 B —— 应该是未登录（登录闸门可见）
 *   ③ 标签页 B 注册学生，互不影响
 *   ④ 标签页 A 刷新后仍是管理员
 *   ⑤ 服务端不再下发会话 Cookie（Cookie 是跨标签页共享的元凶）
 * 用法：node tools/check-tab-isolation.js
 */
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5121);
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'test-admin-pass';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');
const sleep = ms => new Promise(r => setTimeout(r, ms));

await rm(DATA_TEST, { recursive: true, force: true });
const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1', ADMIN_PASSWORD: PASS, PYEXAM_DATA_DIR: DATA_TEST },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

const out = {};
const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
try {
  for (let i = 0; i < 100; i++) { await sleep(300); if (/机考训练/.test(log)) break; }
  await sleep(700);

  const ctx = browser.defaultBrowserContext();
  const errors = [];

  // 采集登录响应的 Set-Cookie
  let setCookieOnLogin = [];

  // ---- 标签页 A ----
  const pageA = await ctx.newPage();
  await pageA.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  pageA.on('pageerror', e => errors.push('A pageerror: ' + e.message));
  pageA.on('response', async res => {
    if (res.url().includes('/api/auth/login') && res.request().method() === 'POST') {
      setCookieOnLogin = (res.headers()['set-cookie'] || '').split('\n').filter(Boolean);
    }
  });

  await pageA.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await pageA.type('#authUser', 'administrator');
  await pageA.type('#authPass', PASS);
  await pageA.click('#authSubmit');
  await sleep(2400);

  out.tabA = await pageA.evaluate(() => {
    const gate = document.getElementById('authGate');
    return {
      gateVisible: getComputedStyle(gate).display !== 'none',
      badge: document.getElementById('userBadge').textContent.trim(),
      token: !!sessionStorage.getItem('pyexam_token'),
      qOptions: document.querySelectorAll('#qSelect option').length,
    };
  });

  out.serverCookie = {
    count: setCookieOnLogin.length,
    // 只允许出现「清空」的那条（Max-Age=0），不能带 token 值
    onlyClearing: setCookieOnLogin.every(c => /Max-Age=0/.test(c)),
    raw: setCookieOnLogin.map(c => c.slice(0, 60)),
  };

  // ---- 标签页 B：同一浏览器上下文，新开一页 ----
  const pageB = await ctx.newPage();
  await pageB.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  pageB.on('pageerror', e => errors.push('B pageerror: ' + e.message));
  await pageB.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(1800);

  out.tabB = await pageB.evaluate(() => {
    const gate = document.getElementById('authGate');
    return {
      gateVisible: getComputedStyle(gate).display !== 'none',
      badgeHidden: document.getElementById('userBadge').hidden,
      token: !!sessionStorage.getItem('pyexam_token'),
      qOptions: document.querySelectorAll('#qSelect option').length,
    };
  });

  // ---- 标签页 B 注册一个学生 ----
  await pageB.click('#tabRegister');
  await sleep(200);
  await pageB.type('#authUser', 'tab_student');
  await pageB.type('#authPass', 'pass1234');
  await pageB.click('#authSubmit');
  await sleep(2400);

  out.tabBAfterRegister = await pageB.evaluate(() => ({
    gateVisible: getComputedStyle(document.getElementById('authGate')).display !== 'none',
    badge: document.getElementById('userBadge').textContent.trim(),
    adminLinkHidden: document.getElementById('adminLink').hidden,
  }));

  // ---- 标签页 A 刷新，应该还是管理员 ----
  await pageA.reload({ waitUntil: 'domcontentloaded' });
  await sleep(2400);

  out.tabAAfterReload = await pageA.evaluate(() => ({
    gateVisible: getComputedStyle(document.getElementById('authGate')).display !== 'none',
    badge: document.getElementById('userBadge').textContent.trim(),
    adminLinkHidden: document.getElementById('adminLink').hidden,
  }));

  out.errors = errors;
} catch (e) {
  out.fatal = e.message;
} finally {
  await browser.close();
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

console.log(JSON.stringify(out, null, 1));
