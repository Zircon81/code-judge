/**
 * 三种主题模式：白天 → 黑夜 → 跟随系统 循环。
 *   ① 首次打开是 auto：跟随系统深色
 *   ② 点一次 → 白天（背景变浅、localStorage 记 light）
 *   ③ 再点 → 黑夜（背景变深、记 dark）
 *   ④ 再点 → auto（清掉记录、回到跟随系统）
 *   ⑤ 刷新后保持当前模式
 *   ⑥ 后台页同样可用
 * 用法：node tools/check-theme.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5341);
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

  const page = await browser.newPage();
  await page.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  await page.setViewport({ width: 1280, height: 900 });

  const snap = () => page.evaluate(() => {
    const btn = document.getElementById('themeBtn');
    return {
      mode: btn?.dataset.mode,
      theme: document.documentElement.dataset.theme,
      bg: getComputedStyle(document.body).backgroundColor,
      icon: btn?.textContent,
      title: btn?.title,
      stored: localStorage.getItem('pyexam_theme'),
    };
  });

  // 系统深色，首次打开
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  out.beforeLogin = await snap();

  await page.click('#tabRegister');
  await sleep(200);
  await page.type('#authUser', 'stu_theme3');
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');
  await sleep(2400);

  out.step0Auto = await snap();

  await page.click('#themeBtn');
  await sleep(350);
  out.step1Light = await snap();

  await page.click('#themeBtn');
  await sleep(350);
  out.step2Dark = await snap();

  await page.click('#themeBtn');
  await sleep(350);
  out.step3Auto = await snap();

  // 再切到白天后刷新，确认持久化
  await page.click('#themeBtn');
  await sleep(300);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(2200);
  out.afterReload = await snap();

  // 后台页
  await page.goto(BASE + '/admin.html', { waitUntil: 'domcontentloaded' });
  await sleep(2200);
  out.adminPage = await snap();
} catch (e) {
  out.fatal = e.message;
} finally {
  await browser.close();
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

console.log(JSON.stringify(out, null, 1));
