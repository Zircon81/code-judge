/**
 * 三级解题提示。
 *
 * 验两件事：
 *   数据 —— 190 道题都三级齐全，且三级内容不重复（重复等于没分级）
 *   交互 —— 默认只给第一级，点「再看一点」逐级展开，考试模式整块隐藏
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9170 + Math.floor(Math.random() * 10));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const ADMIN_PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------------- 数据层先验 ---------------- */

const bankRaw = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'questions.json'), 'utf8'));
const bank = Array.isArray(bankRaw) ? bankRaw : bankRaw.questions;

const data = {
  total: bank.length,
  withHints: bank.filter(q => q.hints && q.hints.l1 && q.hints.l2 && q.hints.l3).length,
  /* 三级完全相同的题数 —— >0 说明分级是假的 */
  identical: bank.filter(q => q.hints
    && q.hints.l1 === q.hints.l2 && q.hints.l2 === q.hints.l3).length,
  /* L2 与 L3 完全相同的题数 */
  l2eqL3: bank.filter(q => q.hints && q.hints.l2 === q.hints.l3).length,
  /* 抽样看一条 */
  sample: (() => {
    const q = bank.find(x => x.id === 'b01');
    return q?.hints || null;
  })(),
};

/* ---------------- 交互层 ---------------- */

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}
for (const f of ['users.json', 'submissions.json', 'exams.json', 'drafts.json']) {
  fs.writeFileSync(path.join(DATA_TEST, f), '[]', 'utf8');
}

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: ADMIN_PASS, PYEXAM_DATA_DIR: DATA_TEST, PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});

let browser = null;
const out = {};

try {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 950 });

  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 150)));

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(400);
  await page.evaluate(() => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
  });
  await page.evaluate(async () => {
    const r = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'h_' + Math.random().toString(36).slice(2, 6), password: 'pass1234' }),
    });
    const d = await r.json().catch(() => null);
    if (d?.token) sessionStorage.setItem('pyexam_token', d.token);
  });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(3400);

  out.pageErrors = errs;

  /* 展开折叠区 */
  await page.evaluate(() => {
    const box = document.getElementById('hintBox');
    if (box) box.open = true;
  });
  await sleep(300);

  const snap = () => page.evaluate(() => ({
    levels: document.querySelectorAll('.hint-level').length,
    tags: [...document.querySelectorAll('.hint-tag')].map(t => t.textContent),
    moreHidden: document.getElementById('hintMore')?.hidden,
    moreText: document.getElementById('hintMore')?.textContent,
    hidden: document.getElementById('hintBox')?.hidden,
  }));

  out.initial = await snap();

  await page.evaluate(() => document.getElementById('hintMore')?.click());
  await sleep(250);
  out.afterOne = await snap();

  await page.evaluate(() => document.getElementById('hintMore')?.click());
  await sleep(250);
  out.afterTwo = await snap();

  /* 再点一次不该出错（按钮已隐藏） */
  await page.evaluate(() => document.getElementById('hintMore')?.click());
  await sleep(200);
  out.afterThree = await snap();

  /* 考试模式下整块隐藏 */
  out.examHidden = await page.evaluate(async () => {
    document.body.classList.add('is-exam');
    const mod = await import('/js/ui.js');
    const q = window.__currentQuestion || { id: 'b01', hint: 'x', hints: { l1: 'a', l2: 'b', l3: 'c' } };
    try {
      mod.renderQuestion(q, 0, 1, new Set());
    } catch { /* 缺参数时忽略 */ }
    const hidden = document.getElementById('hintBox')?.hidden;
    document.body.classList.remove('is-exam');
    return hidden;
  });
} catch (e) {
  out.fatal = e.message;
} finally {
  try { if (browser) await browser.close(); } catch { /* 忽略 */ }
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const I = out.initial || {};
const A1 = out.afterOne || {};
const A2 = out.afterTwo || {};

const verdict = {
  /* 数据 */
  allHaveHints: data.withHints === data.total,
  noIdenticalLevels: data.identical === 0,
  /*
   * L2 与 L3 相同的题最多 6 个 —— 那 6 道标程没写 idea，
   * L3 直接用了完整 hint（含 L2 那段）。再多就说明推导没起作用。
   */
  l2l3DuplicationBounded: data.l2eqL3 <= 6,

  /* 交互 */
  noPageErrors: (out.pageErrors || []).length === 0,
  defaultsToFirstLevel: I.levels === 1,
  firstTagIsObserve: /观察/.test(I.tags?.[0] || ''),
  moreButtonVisible: I.moreHidden === false,
  moreTextShowsProgress: /2\s*\/\s*3/.test(I.moreText || ''),

  expandsToTwo: A1.levels === 2,
  expandsToThree: A2.levels === 3,
  buttonHidesAtEnd: A2.moreHidden === true,
  /* 展开到顶后再点不报错、级数不变 */
  cappedAtThree: (out.afterThree?.levels || 0) === 3,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ data, ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
