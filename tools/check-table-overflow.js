/**
 * 成绩明细表（每题一列，60 列）必须在卡片内横向滚动，不能撑破布局。
 *   ① 表格外层有 .table-wrap
 *   ② 表格比容器宽时，容器可滚动（scrollWidth > clientWidth）
 *   ③ 表格右边界不超过卡片右边界
 *   ④ 整页没有横向溢出
 * 用法：node tools/check-table-overflow.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5271);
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

  // 管理员发 60 题（不传 questionIds 就是全量）
  const admCtx = await browser.createBrowserContext();
  const adm = await admCtx.newPage();
  await adm.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  await adm.setViewport({ width: 1280, height: 900 });
  await adm.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await adm.type('#authUser', 'administrator');
  await adm.type('#authPass', PASS);
  await adm.click('#authSubmit');
  await sleep(2200);

  const examId = await adm.evaluate(async () => {
    const token = sessionStorage.getItem('pyexam_token');
    const r = await fetch('/api/exam/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify({ title: '宽表测试', durationMs: 30 * 60 * 1000 }),
    });
    const d = await r.json();
    return d.exam ? d.exam.id : null;
  });

  // 学生注册 + 交卷（有 submitted 记录就会出现在成绩表里）
  const stuCtx = await browser.createBrowserContext();
  const stu = await stuCtx.newPage();
  await stu.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  await stu.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(800);
  await stu.click('#tabRegister');
  await sleep(200);
  await stu.type('#authUser', 'stu_wide');
  await stu.type('#authPass', 'pass1234');
  await stu.click('#authSubmit');
  await sleep(2600);

  await stu.evaluate(async () => {
    const token = sessionStorage.getItem('pyexam_token');
    await fetch('/api/exam/finish', {
      method: 'POST',
      headers: token ? { Authorization: 'Bearer ' + token } : {},
    });
  });

  await adm.evaluate(async (id) => {
    const token = sessionStorage.getItem('pyexam_token');
    await fetch('/api/exam/end', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify({ examId: id }),
    });
  }, examId);
  await sleep(400);

  // 后台 → 考试记录 → 点「成绩」
  await adm.goto(BASE + '/admin.html', { waitUntil: 'domcontentloaded' });
  await sleep(2600);

  // 后台改成按视图切换：考试记录默认 hidden，先点导航切过去
  await adm.click('.nav-item[data-view="exams"]');
  await sleep(700);

  await adm.evaluate(() => {
    const row = [...document.querySelectorAll('#examTable tbody tr')]
      .find(r => r.textContent.includes('宽表测试'));
    if (!row) return;
    const btn = [...row.querySelectorAll('button')].find(b => b.textContent === '成绩');
    if (btn) btn.click();
  });
  await sleep(2200);

  out.check = await adm.evaluate(() => {
    const detail = document.getElementById('examDetail');
    const wrap = detail.querySelector('.table-wrap');
    const table = detail.querySelector('table');
    const card = detail.closest('.card');
    if (!wrap || !table) return { rendered: false, text: detail.textContent.slice(0, 60) };

    const wr = wrap.getBoundingClientRect();
    const cr = card.getBoundingClientRect();

    // 真的滚一下：能改变 scrollLeft 才算「可横向滑动」，光有 overflow 样式不算
    const before = wrap.scrollLeft;
    wrap.scrollLeft = 500;
    const after = wrap.scrollLeft;
    wrap.scrollLeft = before;

    return {
      rendered: true,
      hasWrap: true,
      columns: table.querySelectorAll('thead th').length,
      tableWider: table.scrollWidth > wrap.clientWidth,
      scrollable: wrap.scrollWidth > wrap.clientWidth
        && ['auto', 'scroll'].includes(getComputedStyle(wrap).overflowX),
      // 实际能滚动到的距离
      maxScrollLeft: wrap.scrollWidth - wrap.clientWidth,
      actualScrolled: after > 0,
      scrolledTo: Math.round(after),
      // 横向滚动条占的高度（>0 说明滚动条是画出来的）。
      // 无头浏览器用悬浮滚动条，这里可能接近 0，真实浏览器会占 11px。
      scrollbarHeight: wrap.offsetHeight - wrap.clientHeight,
      // 宽表必须强制显示滚动条轨道，否则用户看不出还能往右拖
      isWide: wrap.classList.contains('is-wide'),
      overflowX: getComputedStyle(wrap).overflowX,
      // 有没有给出「可以左右拖」的提示
      hasTip: !!detail.querySelector('.scroll-tip'),
      tipText: detail.querySelector('.scroll-tip')?.textContent || '',
      wrapInsideCard: wr.right <= cr.right + 1,
      pageOverflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
    };
  });

  // 截一张图，人眼确认滚动条与提示都在
  await adm.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
  await sleep(400);
  const el = await adm.$('#examDetail');
  if (el) await el.screenshot({ path: path.join(ROOT, 'table-check.png') }).catch(() => { });
} catch (e) {
  out.fatal = e.message;
} finally {
  await browser.close();
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

console.log(JSON.stringify(out, null, 1));
