/**
 * 题库表里的状态标签：真实鼠标点击要能立刻切换。
 *   ① 点击后按钮文案立即变（不等网络回来）
 *   ② 连点两次能正确来回切换（闭包里存的是初始值就会卡住）
 *   ③ 切换不重建整张表（DOM 引用保持不变，行不会闪）
 *   ④ 学生端可见性跟着变
 * 用法：node tools/check-publish-toggle.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5371);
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

  const admCtx = await browser.createBrowserContext();
  const adm = await admCtx.newPage();
  await adm.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  await adm.setViewport({ width: 1400, height: 900 });
  const errs = [];
  adm.on('pageerror', e => errs.push('adm: ' + e.message));
  adm.on('console', m => { if (m.type() === 'error' && !m.text().includes('favicon')) errs.push('adm console: ' + m.text()); });

  await adm.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await adm.type('#authUser', 'administrator');
  await adm.type('#authPass', PASS);
  await adm.click('#authSubmit');
  await sleep(2200);
  await adm.goto(BASE + '/admin.html', { waitUntil: 'domcontentloaded' });
  await sleep(2600);

  // 后台改成了按视图切换：题库表在「题库」视图里，不切过去它就是 hidden，
  // page.click 会报「not clickable」。先点导航。
  await adm.click('.nav-item[data-view="questions"]');
  await sleep(600);

  const SEL = '#qTable tbody tr:nth-child(1) td:last-child button';
  const readBtn = () => adm.evaluate(sel => {
    const b = document.querySelector(sel);
    return b ? { text: b.textContent, cls: b.className, disabled: b.disabled } : null;
  }, SEL);

  out.initial = await readBtn();

  // 记录 tbody 引用，用来判断有没有被重建
  await adm.evaluate(() => { window.__tbody = document.querySelector('#qTable tbody'); });

  // 真实鼠标点击 1：已发布 → 未发布
  await adm.click(SEL);
  await sleep(1400);
  out.afterClick1 = await readBtn();

  // 点 2：未发布 → 已发布（验证闭包取反正确、且能反复切）
  await adm.click(SEL);
  await sleep(1400);
  out.afterClick2 = await readBtn();

  // 点 3：再回未发布
  await adm.click(SEL);
  await sleep(1400);
  out.afterClick3 = await readBtn();

  out.tableReused = await adm.evaluate(() => window.__tbody === document.querySelector('#qTable tbody'));

  // 学生端可见性（此时 b01 应为未发布）
  const stuCtx = await browser.createBrowserContext();
  const stu = await stuCtx.newPage();
  await stu.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  await stu.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(800);
  await stu.click('#tabRegister');
  await sleep(200);
  await stu.type('#authUser', 'stu_toggle2');
  await stu.type('#authPass', 'pass1234');
  await stu.click('#authSubmit');
  await sleep(2600);
  out.studentOptions = await stu.evaluate(() => document.querySelectorAll('#qSelect option').length);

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
