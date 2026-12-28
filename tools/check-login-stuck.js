/**
 * 复现「登录卡在正在登录…」：真实浏览器走一遍 HTTPS 登录，抓控制台、失败请求与各阶段状态。
 * 用法：node tools/check-login-stuck.js
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { rm } from 'node:fs/promises';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (Number(process.env.STUCK_PORT || 4801));
const BASE = `https://127.0.0.1:${PORT}`;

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

for (const f of ['users.json', 'submissions.json', 'exam.json']) {
  await rm(path.join(ROOT, 'data-test', f), { force: true });
}

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PYEXAM_DATA_DIR: (process.env.PYEXAM_TEST_DIR ? path.resolve(process.env.PYEXAM_TEST_DIR) : path.join(ROOT, 'data-test')), ADMIN_PASSWORD: 'test-admin-pass', PORT: String(PORT), HTTPS: '1', HOST: '127.0.0.1' },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });
const sleep = ms => new Promise(r => setTimeout(r, ms));

const out = {};
try {
  for (let i = 0; i < 80; i++) {
    await sleep(300);
    if (/机考训练/.test(log)) break;
  }
  await sleep(800);

  const browser = await puppeteer.launch({
    headless: true,
    args: ['--disable-gpu', '--mute-audio'],
  });
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));

  const errors = [];
  const failed = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('requestfailed', r => failed.push(r.url() + ' :: ' + (r.failure()?.errorText || '')));
  page.on('response', r => {
    if (r.status() >= 400) failed.push(r.status() + ' ' + r.url());
  });

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 20000 });
  await sleep(1200);

  out.beforeLogin = await page.evaluate(() => ({
    gateVisible: getComputedStyle(document.getElementById('authGate')).display !== 'none',
    submitLabel: document.getElementById('authSubmit').textContent.trim(),
  }));

  await page.type('#authUser', 'administrator');
  await page.type('#authPass', 'test-admin-pass');
  await page.click('#authSubmit');

  // 每 700ms 采一次，观察它卡在哪一步
  const timeline = [];
  for (let i = 0; i < 8; i++) {
    await sleep(700);
    const snap = await page.evaluate(() => ({
      gateVisible: getComputedStyle(document.getElementById('authGate')).display !== 'none',
      submitLabel: document.getElementById('authSubmit').textContent.trim(),
      submitDisabled: document.getElementById('authSubmit').disabled,
      statusText: document.getElementById('authStatus').textContent.trim(),
      statusClass: document.getElementById('authStatus').className,
      qOptions: document.querySelectorAll('#qSelect option').length,
      userBadge: document.getElementById('userBadge').textContent,
      serverBadge: document.getElementById('serverBadge').textContent,
    }));
    timeline.push(snap);
    if (!snap.gateVisible && snap.qOptions > 0) break;
  }
  out.timeline = timeline;

  // 直接问一下后端：cookie 到底有没有生效
  out.cookieProbe = await page.evaluate(async () => {
    try {
      const me = await fetch('/api/auth/me').then(r => r.json());
      const q = await fetch('/data/questions.json');
      return { me: me.user ? me.user.username : null, questionsStatus: q.status };
    } catch (e) {
      return { error: String(e) };
    }
  });

  out.documentCookie = await page.evaluate(() => document.cookie ? 'present' : 'empty(HttpOnly不可见属正常)');
  out.errors = errors;
  out.failed = failed.slice(0, 12);
  await browser.close();
} catch (e) {
  out.fatal = e.message;
} finally {
  child.kill();
  await sleep(300);
  for (const f of ['users.json', 'submissions.json', 'exam.json']) {
    await rm(path.join(ROOT, 'data-test', f), { force: true });
  }
}

console.log(JSON.stringify(out, null, 1));
