/**
 * 后台侧边栏 / 汉堡菜单 / 视图切换。
 *   ① 桌面：侧边栏固定可见，汉堡隐藏，默认显示概览
 *   ② 点导航项：只显示对应区块，其余 hidden
 *   ③ 地址栏 hash 跟着变，刷新后仍在同一视图
 *   ④ 窄屏：汉堡出现、侧边栏移出视口
 *   ⑤ 点汉堡：抽屉滑入 + 遮罩出现 + body 锁定滚动
 *   ⑥ 点导航项：抽屉关闭
 * 用法：node tools/check-admin-nav.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5511);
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
  for (let i = 0; i < 120; i++) { await sleep(300); if (/机考训练/.test(log)) break; }
  await sleep(700);

  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  const errs = [];
  page.on('pageerror', e => errs.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !m.text().includes('favicon')) errs.push('console: ' + m.text().slice(0, 100)); });

  // 登录拿 token，写进 localStorage，再开后台页
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(800);
  const token = await page.evaluate(async pass => {
    const r = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'administrator', password: pass }),
    });
    const d = await r.json();
    if (d.token) sessionStorage.setItem('pyexam_token', d.token);
    return d.token || '';
  }, PASS);

  await page.goto(BASE + '/admin.html', { waitUntil: 'domcontentloaded' });
  await sleep(2500);

  const layout = () => page.evaluate(() => {
    const nav = document.getElementById('adminNav');
    const toggle = document.getElementById('navToggle');
    const scrim = document.getElementById('navScrim');
    const nr = nav.getBoundingClientRect();
    return {
      navVisible: nr.width > 0 && nr.right > 0 && getComputedStyle(nav).position !== 'fixed',
      navLeft: Math.round(nr.left),
      navWidth: Math.round(nr.width),
      toggleVisible: getComputedStyle(toggle).display !== 'none',
      scrimHidden: scrim.hidden,
      bodyOpen: document.body.classList.contains('nav-open'),
      overflow: getComputedStyle(document.body).overflow,
    };
  });

  const views = () => page.evaluate(() => {
    const cards = [...document.querySelectorAll('#adminMain > .card[data-view]')];
    return {
      total: cards.length,
      shown: cards.filter(c => !c.hidden).map(c => c.dataset.view),
      active: document.querySelector('.nav-item.is-active')?.dataset.view || null,
      hash: location.hash,
    };
  });

  out.desktopInitial = { ...(await layout()), ...(await views()) };

  // ② 点「题库」
  await page.click('.nav-item[data-view="questions"]');
  await sleep(600);
  out.afterClickQuestions = await views();

  // ③ 刷新后仍在题库
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(2200);
  out.afterReload = await views();

  // 切到考试记录，验证多次切换
  await page.click('.nav-item[data-view="exams"]');
  await sleep(500);
  out.afterClickExams = await views();

  // ④ 窄屏
  await page.setViewport({ width: 400, height: 850 });
  await sleep(700);
  out.mobileClosed = await layout();

  // ⑤ 点汉堡
  await page.click('#navToggle');
  await sleep(600);
  out.mobileOpen = await layout();

  // ⑥ 点导航项 → 抽屉关闭
  await page.click('.nav-item[data-view="users"]');
  await sleep(700);
  out.mobileAfterPick = { ...(await layout()), ...(await views()) };

  // 关闭按钮
  await page.click('#navToggle');
  await sleep(500);
  out.mobileReopened = await layout();
  await page.screenshot({ path: path.join(ROOT, 'admin-mobile.png') });

  await page.click('#navClose');
  await sleep(500);
  out.afterCloseBtn = await layout();
  await page.screenshot({ path: path.join(ROOT, 'admin-mobile-closed.png') });

  await page.setViewport({ width: 1440, height: 900 });
  await sleep(600);
  await page.click('.nav-item[data-view="overview"]');
  await sleep(500);
  await page.screenshot({ path: path.join(ROOT, 'admin-desktop.png') });

  out.errors = errs;
} catch (e) {
  out.fatal = e.message;
} finally {
  await browser.close();
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

console.log(JSON.stringify(out, null, 1));
