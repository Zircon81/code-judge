/**
 * 成绩单上的「看答案」必须真的跳到题目并展开参考答案。
 *   ① 点击后成绩单收起
 *   ② solutionBox 展开、内容可见
 *   ③ 页面滚到题面附近（不是停在顶部）
 *   ④ 重复点第二次仍然生效（答案已缓存时不能哑掉）
 * 用法：node tools/check-answer-jump.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5241);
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

  // 管理员：发布 → 收卷
  const admCtx = await browser.createBrowserContext();
  const adm = await admCtx.newPage();
  await adm.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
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
      body: JSON.stringify({ title: '看答案测试', durationMs: 20 * 60 * 1000, questionIds: ['b01', 'b02'] }),
    });
    const d = await r.json();
    return d.exam ? d.exam.id : null;
  });
  out.examId = !!examId;

  // 学生：判一题 + 交卷
  const stuCtx = await browser.createBrowserContext();
  const stu = await stuCtx.newPage();
  await stu.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  await stu.setViewport({ width: 1400, height: 950 });
  const errs = [];
  stu.on('pageerror', e => errs.push('pageerror: ' + e.message));
  stu.on('console', m => { if (m.type() === 'error' && !m.text().includes('favicon')) errs.push('console: ' + m.text()); });

  await stu.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(800);
  await stu.click('#tabRegister');
  await sleep(200);
  await stu.type('#authUser', 'stu_ans');
  await stu.type('#authPass', 'pass1234');
  await stu.click('#authSubmit');
  await sleep(2600);

  // 直接调判题接口，省去点编辑器
  await stu.evaluate(async () => {
    const token = sessionStorage.getItem('pyexam_token');
    await fetch('/api/judge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify({ questionId: 'b01', code: 'a, b = map(int, input().split())\nprint(a + b)' }),
    });
    await fetch('/api/exam/finish', {
      method: 'POST',
      headers: token ? { Authorization: 'Bearer ' + token } : {},
    });
  });

  // 管理员收卷
  await adm.evaluate(async (id) => {
    const token = sessionStorage.getItem('pyexam_token');
    await fetch('/api/exam/end', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify({ examId: id }),
    });
  }, examId);
  await sleep(400);

  // 学生刷新 → 打开考试中心 → 点历史 → 点「看答案」
  await stu.reload({ waitUntil: 'domcontentloaded' });
  await sleep(2600);

  /*
   * 打开考试中心用程序化点击。
   *
   * 条款闸门是 z-index 300 的 fixed 遮罩；此处若用真实鼠标点击，
   * 闸门尚未撤掉时会命中遮罩，报 "Node is either not clickable"。
   * 该测试不验证闸门本身，用 el.click() 绕开它即可。
   */
  await stu.evaluate(() => document.getElementById('myResultBtn')?.click());
  await sleep(1600);

  // 先进入成绩详情：点历史里那场
  await stu.evaluate(() => {
    const row = document.querySelector('#examHub .history-pick .history-row');
    if (row && !row.disabled) row.click();
  });
  await sleep(1500);

  out.beforeClick = await stu.evaluate(() => ({
    hubVisible: !document.getElementById('examHub').hidden,
    hasAnswerBtn: [...document.querySelectorAll('#examHub button')].some(b => b.textContent === '看答案'),
  }));

  // 点「看答案」
  await stu.evaluate(() => {
    const btn = [...document.querySelectorAll('#examHub button')].find(b => b.textContent === '看答案');
    if (btn) btn.click();
  });
  await sleep(1800);

  out.afterClick = await stu.evaluate(() => {
    const hub = document.getElementById('examHub');
    const box = document.getElementById('solutionBox');
    const content = document.getElementById('solutionContent');
    const card = document.querySelector('.q-card');
    const r = card.getBoundingClientRect();
    return {
      hubHidden: hub.hidden || getComputedStyle(hub).display === 'none',
      boxOpen: box.open,
      boxHidden: box.hidden,
      contentVisible: content ? (!content.hidden && content.getBoundingClientRect().height > 0) : false,
      codeText: (document.getElementById('solutionCode')?.textContent || '').slice(0, 30),
      // 题面是否滚进了视口
      cardInView: r.top >= -50 && r.top < window.innerHeight,
      scrollY: Math.round(window.scrollY),
    };
  });

  // 再点一次（答案已缓存，确认不哑）
  await stu.evaluate(() => document.getElementById('myResultBtn')?.click());
  await sleep(1400);
  await stu.evaluate(() => {
    const row = document.querySelector('#examHub .history-pick .history-row');
    if (row && !row.disabled) row.click();
  });
  await sleep(1200);
  await stu.evaluate(() => {
    const btn = [...document.querySelectorAll('#examHub button')].find(b => b.textContent === '看答案');
    if (btn) btn.click();
  });
  await sleep(1500);

  out.secondClick = await stu.evaluate(() => {
    const box = document.getElementById('solutionBox');
    const content = document.getElementById('solutionContent');
    return {
      hubHidden: document.getElementById('examHub').hidden,
      boxOpen: box.open,
      contentVisible: content ? (!content.hidden && content.getBoundingClientRect().height > 0) : false,
    };
  });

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
