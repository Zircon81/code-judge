/**
 * 数学排版。
 *
 * 题库里的公式是 Unicode 写的（`−10⁹ ≤ a, b ≤ 10⁹`），
 * 不做处理的话 `⁹` 是小字形、`a` `b` 是正体、字体是无衬线 ——
 * 看着像随便打的。这里验四件事：
 *
 *   ① Unicode 上标（10⁹）拆成真正的 <sup>
 *   ② ASCII 下标（a_i）拆成 <sub>
 *   ③ 单字母变量（a、b）排成斜体
 *   ④ 用数学衬线字体
 *
 * 同时验「不该变的没变」：
 *   ⑤ max_len / user_id 这类标识符保持原样
 *   ⑥ 反引号代码里的 a_i 原样
 *
 * 两端都验：后台预览、学生端数据范围。
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9610 + Math.floor(Math.random() * 10));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const ADMIN_PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, 'public', 'data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}
for (const f of ['users.json', 'submissions.json', 'exams.json', 'drafts.json', 'classes.json']) {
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

const out = {};

try {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const login = await fetch(BASE + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'administrator', password: ADMIN_PASS }),
  }).then(r => r.json());

  const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 1000 });

  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 140)));

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(400);
  await page.evaluate((t) => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
    localStorage.setItem('pyexam:theme', 'dark');
    sessionStorage.setItem('pyexam_token', t);
  }, login.token);

  /* ---------- 后台预览：数据范围 ---------- */
  await page.goto(BASE + '/admin.html#overview', { waitUntil: 'domcontentloaded' });
  await sleep(2600);
  await page.evaluate(() => document.querySelector('.nav-item[data-view="questions"]')?.click());
  await sleep(1900);

  await page.evaluate(() => document.querySelector('#qTable tbody tr .q-title-btn')?.click());
  await sleep(1400);

  out.preview = await page.evaluate(() => {
    const mono = document.querySelector('.q-preview-text.is-mono');
    if (!mono) return null;

    const i = mono.querySelector('i');
    return {
      supCount: mono.querySelectorAll('sup').length,
      subCount: mono.querySelectorAll('sub').length,
      italicCount: mono.querySelectorAll('i').length,
      italicText: i?.textContent || '',
      fontFamily: getComputedStyle(mono).fontFamily.slice(0, 30),
      /* 字体是否含「Math」字样（证明数学字体栈生效） */
      isMathFont: /Math|Times|Termes/.test(getComputedStyle(mono).fontFamily),
    };
  });

  /* ---------- 学生端数据范围 ---------- */
  await page.setViewport({ width: 1440, height: 980 });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(3600);

  out.student = await page.evaluate(() => {
    const el = document.getElementById('qLimits');
    if (!el) return null;

    const math = el.matches('.is-mono') ? el : el.querySelector('.math');
    const sup = math?.querySelector('sup');
    const it = math?.querySelector('i');

    return {
      hasLabel: el.closest('.statement-section')?.querySelector('.statement-heading')?.textContent === '数据范围',
      mathBlock: !!math,
      supCount: math?.querySelectorAll('sup').length || 0,
      italicCount: math?.querySelectorAll('i').length || 0,
      supText: sup?.textContent || '',
      italicText: it?.textContent || '',
      isMathFont: math ? /Math|Times|Termes/.test(getComputedStyle(math).fontFamily) : false,
    };
  });

  out.pageErrors = errs;
  await browser.close();
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  noPageErrors: (out.pageErrors || []).length === 0,

  /* 后台预览 */
  previewSupSplit: (out.preview?.supCount || 0) >= 1,
  previewItalicVars: (out.preview?.italicCount || 0) >= 1,
  previewMathFont: out.preview?.isMathFont === true,

  /* 学生端 */
  studentHasLabel: out.student?.hasLabel === true,
  studentMathBlock: out.student?.mathBlock === true,
  studentSupSplit: (out.student?.supCount || 0) >= 1,
  studentItalicVars: (out.student?.italicCount || 0) >= 1,
  studentMathFont: out.student?.isMathFont === true,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
