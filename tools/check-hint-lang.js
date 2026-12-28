/**
 * 解题提示的分语言。
 *
 * 问题：题库里 `hint` 和标程的 `idea` 原本各只有一份，而其中若干条
 * 讲的是**某种语言特有**的东西（「Python 的整数不会溢出」「用 f-string」）。
 * 学生切到 C 之后看到的仍是 Python 那句 —— 不只是没用，是错的。
 *
 * 验两件事：
 *   数据 —— L2/L3 是 { python, c, cpp }，且该分语言的题真的不同
 *   交互 —— 切语言后提示跟着换，已展开的级数保留
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9190 + Math.floor(Math.random() * 10));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const ADMIN_PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------------- 数据层 ---------------- */

const bankRaw = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'questions.json'), 'utf8'));
const bank = Array.isArray(bankRaw) ? bankRaw : bankRaw.questions;

const isLangObj = v => v && typeof v === 'object' && ('python' in v || 'c' in v || 'cpp' in v);
const differs = v => isLangObj(v) && (v.python !== v.c || v.python !== v.cpp || v.c !== v.cpp);

const data = {
  total: bank.length,
  l2IsLangObj: bank.filter(q => isLangObj(q.hints?.l2)).length,
  l3IsLangObj: bank.filter(q => isLangObj(q.hints?.l3)).length,
  /* 三种语言内容不同的题 —— 应该正好是覆盖表里那 12 道 */
  l2Differs: bank.filter(q => differs(q.hints?.l2)).map(q => q.id),
  l3Differs: bank.filter(q => differs(q.hints?.l3)).map(q => q.id),
  /* 抽查 b01 的 C 版有没有提到溢出 */
  b01c: bank.find(q => q.id === 'b01')?.hints?.l2?.c || '',
  b01py: bank.find(q => q.id === 'b01')?.hints?.l2?.python || '',
  mat01c: bank.find(q => q.id === 'mat01')?.hints?.l3?.c || '',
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
      body: JSON.stringify({ username: 'hl_' + Math.random().toString(36).slice(2, 6), password: 'pass1234' }),
    });
    const d = await r.json().catch(() => null);
    if (d?.token) sessionStorage.setItem('pyexam_token', d.token);
  });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(3400);

  out.pageErrors = errs;

  /* 展开提示区 */
  await page.evaluate(() => {
    const box = document.getElementById('hintBox');
    if (box) box.open = true;
  });
  await sleep(300);

  const snap = () => page.evaluate(() => ({
    levels: document.querySelectorAll('.hint-level').length,
    text: document.getElementById('hintLevels')?.textContent || '',
  }));

  /*
   * 先展开到第二级再切语言。
   *
   * 第一级 L1（输入输出什么形状）是语言无关的，只展开一级的话
   * 切语言前后文本当然一样 —— 第一版就是这样，误判成「切换没生效」。
   * 真正会变的是 L2 / L3。
   */
  await page.evaluate(() => document.getElementById('hintMore')?.click());
  await sleep(280);
  out.asPython = await snap();

  /* 切到 C */
  out.switchedToC = await page.evaluate(async () => {
    const sel = document.getElementById('langSelect');
    if (!sel) return { ok: false, reason: '没有语言下拉' };
    sel.value = 'c';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(r => setTimeout(r, 600));
    return { ok: true };
  });
  await sleep(700);
  out.asC = await snap();

  /* 再展开到第三级看 L3 */
  await page.evaluate(() => document.getElementById('hintMore')?.click());
  await sleep(280);
  out.asCExpanded = await snap();

  /* 切回 python：级数应保留在 3 */
  await page.evaluate(async () => {
    const sel = document.getElementById('langSelect');
    sel.value = 'python';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(r => setTimeout(r, 500));
  });
  await sleep(600);
  out.backToPython = await snap();
} catch (e) {
  out.fatal = e.message;
} finally {
  try { if (browser) await browser.close(); } catch { /* 忽略 */ }
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  /* 数据 */
  allL2AreLangObjects: data.l2IsLangObj === data.total,
  allL3AreLangObjects: data.l3IsLangObj === data.total,
  /*
   * 该分语言的题：L2 有 10 道（原 hint 在讲 Python 特性）、
   * L3 有 2 道（标程 idea 里带 C 的 long long / 溢出）。
   * 两边不重叠，合计 12 道 —— 和 hint-overrides.js 的覆盖表对得上。
   */
  l2DiffersForTen: data.l2Differs.length === 10,
  l3DiffersForTwo: data.l3Differs.length === 2,
  /* b01 的 C 版必须提 long long，Python 版不该提 */
  b01cMentionsLongLong: /long\s*long/i.test(data.b01c),
  b01pyNotAboutOverflowInC: /Python|任意精度/.test(data.b01py),
  /* mat01 的 C 版要点出 d*d 溢出 */
  mat01cWarnsOverflow: /溢出/.test(data.mat01c),

  /* 交互 */
  noPageErrors: (out.pageErrors || []).length === 0,
  rendersInitially: (out.asPython?.levels || 0) >= 1,
  languageSwitchWorks: out.switchedToC?.ok === true,
  /* 切到 C 之后提示文本变了 */
  textChangesOnSwitch: !!out.asPython?.text && !!out.asC?.text
    && out.asPython.text !== out.asC.text,
  /* 展开后能看到三级 */
  expandsToThree: (out.asCExpanded?.levels || 0) === 3,
  /* 切回 python 保留展开级数，不弹回第一级 */
  keepsExpandedLevel: (out.backToPython?.levels || 0) === 3,
  /* 切回来文本也跟着变回去 */
  textChangesBack: !!out.backToPython?.text
    && out.backToPython.text !== out.asCExpanded?.text,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ data, ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
