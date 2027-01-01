/**
 * 界面流程：未登录闸门 → 注册成管理员 → 主界面 → 后台页 → 退出。
 * 用法：node tools/check-admin-ui.js
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { rm } from 'node:fs/promises';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (Number(process.env.ADMINUI_PORT || 4751));
const BASE = `http://127.0.0.1:${PORT}`;

const requireHere = createRequire(import.meta.url);
let puppeteer = null;
try { puppeteer = requireHere('puppeteer'); } catch { /* 向上找 */ }
if (!puppeteer) {
  let dir = ROOT;
  for (let i = 0; i < 6 && !puppeteer; i++) {
    dir = path.dirname(dir);
    try { puppeteer = createRequire(path.join(dir, 'package.json'))('puppeteer'); } catch { /* 下一级 */ }
  }
}
if (!puppeteer) throw new Error('未找到 puppeteer');

for (const f of ['users.json', 'submissions.json', 'exam.json', 'session.key']) {
  await rm(path.join(ROOT, 'data-test', f), { force: true });
}

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PYEXAM_DATA_DIR: (process.env.PYEXAM_TEST_DIR ? path.resolve(process.env.PYEXAM_TEST_DIR) : path.join(ROOT, 'data-test')), ADMIN_PASSWORD: 'test-admin-pass', PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1' },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
const sleep = ms => new Promise(r => setTimeout(r, ms));

const out = {};
let browser;
try {
  for (let i = 0; i < 60; i++) {
    await sleep(250);
    try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch { }
  }

  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu', '--mute-audio'] });
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('dialog', d => d.accept());

  await page.setViewport({ width: 1280, height: 900 });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(1200);

  out.gate = await page.evaluate(() => ({
    gateVisible: getComputedStyle(document.getElementById('authGate')).display !== 'none',
    qOptions: document.querySelectorAll('#qSelect option').length,
    submitLabel: document.getElementById('authSubmit').textContent.trim(),
    hint: document.querySelector('.auth-sub')?.textContent.replace(/\s+/g, ' ').trim() || '',
  }));

  // 用内置管理员登录（账号在服务启动时自动创建）
  await page.type('#authUser', 'administrator');
  await page.type('#authPass', 'test-admin-pass');
  await page.click('#authSubmit');

  await page.waitForFunction(() => (getComputedStyle(document.getElementById('authGate')).display === 'none'), { timeout: 15000 });
  await page.waitForFunction(() => document.querySelectorAll('#qSelect option').length > 0, { timeout: 15000 });
  await sleep(800);

  out.afterRegister = await page.evaluate(() => ({
    gateHidden: (getComputedStyle(document.getElementById('authGate')).display === 'none'),
    userBadge: document.getElementById('userBadge')?.textContent || '',
    adminLinkVisible: getComputedStyle(document.getElementById('adminLink')).display !== 'none',
    logoutVisible: getComputedStyle(document.getElementById('logoutBtn')).display !== 'none',
    qOptions: document.querySelectorAll('#qSelect option').length,
  }));

  // 后台页
  await page.goto(BASE + '/admin.html', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.nav-item[data-view="users"]');
  await page.click('.nav-item[data-view="users"]');
  await page.waitForFunction(() => document.querySelectorAll('#userTable tbody tr').length > 0, { timeout: 15000 });
  await sleep(600);

  out.adminPage = await page.evaluate(() => ({
    userBadge: document.getElementById('userBadge')?.textContent || '',
    statBoxes: document.querySelectorAll('.stat-box').length,
    statValues: Array.from(document.querySelectorAll('.stat-box b')).map(b => b.textContent),
    userRows: document.querySelectorAll('#userTable tbody tr').length,
    subRows: document.querySelectorAll('#subTable tbody tr').length,
    qRows: document.querySelectorAll('#qTable tbody tr').length,
    examFlag: document.getElementById('ovExam').textContent,
    title: document.title,
  }));

  // 学生账号看不到后台
  const page2 = await browser.newPage();
  await page2.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  await page2.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(600);
  // 先退出当前会话（cookie 是共享的），再用新账号
  /* 服务端以 Authorization 令牌鉴权：退出时带上当前令牌，并清掉共享的「记住我」令牌 */
  await page.evaluate(async () => {
    const token = sessionStorage.getItem('pyexam_token') || localStorage.getItem('pyexam_remember') || '';
    await fetch('/api/auth/logout', { method: 'POST', headers: token ? { Authorization: 'Bearer ' + token } : {} });
    try { sessionStorage.removeItem('pyexam_token'); localStorage.removeItem('pyexam_remember'); } catch { /* ignore */ }
  });
  await page2.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);

  await page2.click('#tabRegister');
  await sleep(150);
  await page2.type('#authUser', 'alice');
  await page2.type('#authPass', 'pass1234');
  await page2.click('#authSubmit');
  await page2.waitForFunction(() => (getComputedStyle(document.getElementById('authGate')).display === 'none'), { timeout: 15000 });
  await sleep(800);

  out.studentView = await page2.evaluate(() => ({
    userBadge: document.getElementById('userBadge')?.textContent || '',
    adminLinkHidden: (getComputedStyle(document.getElementById('adminLink')).display === 'none'),
  }));

  // 学生强行访问后台页会被踢回
  await page2.goto(BASE + '/admin.html', { waitUntil: 'domcontentloaded' });
  await sleep(2000);
  out.studentAdminRedirect = page2.url().endsWith('/') || page2.url().includes('index.html');

  out.errors = errors;
  await browser.close();
} catch (e) {
  out.fatal = e.message;
} finally {
  await browser?.close().catch(()=>{});
  child.kill();
  await sleep(300);
  for (const f of ['users.json', 'submissions.json', 'exam.json']) {
    await rm(path.join(ROOT, 'data-test', f), { force: true });
  }
}

console.log(JSON.stringify(out, null, 1));
