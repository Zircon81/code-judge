/**
 * 判题状态条的文案必须是中文。
 *
 * 曾出现过「全部通过」是中文、但失败分支还是 `Wrong Answer` 的情况 ——
 * 通过时看到中文，错的时候突然冒出英文，看起来像没做完的翻译。
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (8820 + Math.floor(Math.random() * 10));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}
for (const f of ['users.json', 'submissions.json', 'exams.json']) {
  fs.writeFileSync(path.join(DATA_TEST, f), '[]', 'utf8');
}

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: 'test-admin-pass',
    PYEXAM_DATA_DIR: DATA_TEST,
    PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});

let browser = null;
const out = {};

const readBadge = page => page.evaluate(
  () => (document.getElementById('stateBadge')?.textContent || '').trim(),
);

/*
 * 往编辑器里塞代码并跑一次试运行。
 *
 * waitMs 要盖住判题本身的耗时：超时用例要等满 CONFIG.timeoutMs（4 秒）
 * 才有结果，等 2.5 秒只会读到「试运行中…」—— 第一版就是这么假失败的。
 */
const runCode = async (page, code, waitMs = 2500) => {
  await page.evaluate((c) => {
    const ta = document.querySelector('.monaco-host textarea, .cm-content, #source');
    if (!ta) return;
    ta.focus();
    if ('value' in ta && ta.tagName === 'TEXTAREA') {
      ta.value = c;
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }, code);
  await sleep(300);

  /* 走真实按钮，不直接调内部函数 */
  await page.evaluate(() => document.getElementById('runBtn')?.click());
  await sleep(waitMs);

  return readBadge(page);
};

try {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(600);
  await page.evaluate(() => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
  });
  await page.evaluate(async () => {
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'vd_' + Math.random().toString(36).slice(2, 6),
        password: 'pass1234',
      }),
    });
    const data = await res.json().catch(() => null);
    if (data?.token) sessionStorage.setItem('pyexam_token', data.token);
  });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(3200);

  out.initial = await readBadge(page);

  /* ① 答案错误 */
  out.wrongAnswer = await runCode(page, 'print("____")\n');

  /* ② 样例通过 */
  const expected = await page.evaluate(
    () => document.getElementById('sampleOut')?.textContent || '',
  );
  out.sampleExpected = expected.slice(0, 40);

  /* ③ 运行超时（死循环，超过 CONFIG.timeoutMs，等够 7 秒） */
  out.timeout = await runCode(page, 'while True:\n    pass\n', 7000);
} catch (e) {
  out.fatal = e.message;
} finally {
  try { if (browser) await browser.close(); } catch { /* 忽略 */ }
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

/* 状态条里不该出现这些英文 verdict */
const ENGLISH = /Wrong Answer|Time Limit Exceeded|Memory Limit Exceeded|Runtime Error|Accepted|Compile Error/i;

const verdict = {
  startsWithChinese: out.initial === '尚未运行',

  /* 核心：错误答案显示「答案错误」，不是 Wrong Answer */
  wrongAnswerIsChinese: out.wrongAnswer === '答案错误',
  wrongAnswerHasNoEnglish: !ENGLISH.test(out.wrongAnswer || ''),

  /* 超时也是中文 */
  timeoutIsChinese: out.timeout === '运行超时',
  timeoutHasNoEnglish: !ENGLISH.test(out.timeout || ''),
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
