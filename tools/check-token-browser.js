/**
 * 浏览器端验证：登录后清掉所有 Cookie，刷新页面仍应保持登录态。
 * 这模拟「证书错误被跳过后 Secure Cookie 被丢弃」的真实情况。
 * 用法：node tools/check-token-browser.js
 */
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { rm } from 'node:fs/promises';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (Number(process.env.TB_PORT || 4861));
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

await rm(path.join(ROOT, 'data-test', 'users.json'), { force: true });
await rm(path.join(ROOT, 'data-test', 'submissions.json'), { force: true });

const sleep = ms => new Promise(r => setTimeout(r, ms));
const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PYEXAM_DATA_DIR: (process.env.PYEXAM_TEST_DIR ? path.resolve(process.env.PYEXAM_TEST_DIR) : path.join(ROOT, 'data-test')), ADMIN_PASSWORD: 'test-admin-pass', PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

const out = {};
/* 本用例模拟「证书错误被跳过后 Secure Cookie 被丢弃」，浏览器需忽略本地自签证书错误 */
const browser = await puppeteer.launch({ headless: true, acceptInsecureCerts: true, ignoreHTTPSErrors: true, args: ['--disable-gpu', '--mute-audio', '--ignore-certificate-errors'] });
try {
  for (let i = 0; i < 90; i++) {
    await sleep(300);
    if (/机考训练/.test(log)) break;
    if (child.exitCode !== null) break;
  }
  await sleep(800);

  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

  await page.evaluateOnNewDocument(() => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
  });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 20000 });
  await sleep(1000);

  await page.type('#authUser', 'administrator');
  await page.type('#authPass', 'test-admin-pass');
  await page.click('#authSubmit');
  await sleep(2600);

  out.afterLogin = await page.evaluate(() => ({
    gateVisible: getComputedStyle(document.getElementById('authGate')).display !== 'none',
    qOptions: document.querySelectorAll('#qSelect option').length,
    userBadge: document.getElementById('userBadge').textContent,
    tokenInSession: (() => { try { return !!sessionStorage.getItem('pyexam_token'); } catch { return false; } })(),
  }));

  // ① 清掉所有 Cookie（模拟 Secure Cookie 被浏览器丢弃）
  const cookies = await page.cookies();
  for (const c of cookies) await page.deleteCookie(c);
  out.cookiesAfterClear = (await page.cookies()).length;

  // ② 刷新，此时只剩 sessionStorage 里的 token
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(2800);

  out.afterCookieClearAndReload = await page.evaluate(() => ({
    gateVisible: getComputedStyle(document.getElementById('authGate')).display !== 'none',
    qOptions: document.querySelectorAll('#qSelect option').length,
    userBadge: document.getElementById('userBadge').textContent,
    tokenInSession: (() => { try { return !!sessionStorage.getItem('pyexam_token'); } catch { return false; } })(),
  }));

  // ③ 退出后 token 应被清掉，且网关重新显示
  await page.evaluate(() => {
    const b = document.getElementById('logoutBtn');
    if (b) b.click();
  });
  await sleep(2600);
  out.afterLogout = await page.evaluate(() => ({
    gateVisible: getComputedStyle(document.getElementById('authGate')).display !== 'none',
    tokenCleared: (() => { try { return !sessionStorage.getItem('pyexam_token'); } catch { return true; } })(),
  }));

  out.errors = errors;
} catch (e) {
  out.fatal = e.message;
} finally {
  await browser.close().catch(() => {});
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  for (const f of ['users.json', 'submissions.json']) {
    await rm(path.join(ROOT, 'data-test', f), { force: true });
  }
}

out.verdict = {
  loggedIn: out.afterLogin?.gateVisible === false
    && (out.afterLogin?.qOptions || 0) > 0
    && out.afterLogin?.tokenInSession === true,
  cookiesCleared: out.cookiesAfterClear === 0,
  survivesCookieLoss: out.afterCookieClearAndReload?.gateVisible === false
    && (out.afterCookieClearAndReload?.qOptions || 0) > 0
    && out.afterCookieClearAndReload?.tokenInSession === true,
  logoutClearsToken: out.afterLogout?.gateVisible === true
    && out.afterLogout?.tokenCleared === true,
  noPageErrors: (out.errors || []).length === 0,
  noFatal: !out.fatal,
};
out.verdict.allPass = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allPass) process.exitCode = 1;
