/**
 * 试运行不能变成「标准答案查询器」。
 *
 * 漏洞原型：expectedFor 原来会在 tests 里按输入查找，找到就返回期望输出。
 * 学生枚举输入 → 拿到整张答案表 → 硬编码过关。
 *
 * 现在只有「原样跑样例」才给答案。这个脚本验两件事：
 *   ① 样例输入 → 显示预期输出
 *   ② 自定义输入 → 不显示答案，但要回显「本次输入」
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (6840 + Math.floor(Math.random() * 40));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'solutions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
  const alt = path.join(ROOT, 'data', f);
  const from = fs.existsSync(src) ? src : alt;
  if (fs.existsSync(from)) fs.copyFileSync(from, path.join(DATA_TEST, f));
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

/** 读 results 区的文本（本次输入 + 预期输出两块）。 */
const READ_RESULTS = () => {
  const area = document.getElementById('results');
  if (!area || area.hidden) return { hidden: true, text: '' };
  return {
    hidden: false,
    text: (area.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 160),
  };
};

try {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  await page.setViewport({ width: 1360, height: 940 });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);

  await page.click('#tabRegister');
  await sleep(200);
  await page.type('#authUser', 'oracle_' + Math.random().toString(36).slice(2, 6));
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');
  await sleep(7500);

  /* 当前题目的样例输入 / 输出，从题面读 */
  out.sample = await page.evaluate(() => ({
    input: (document.getElementById('qSampleIn')?.textContent || '').trim(),
    output: (document.getElementById('qSampleOut')?.textContent || '').trim(),
    stdin: (document.getElementById('stdin')?.value || '').trim(),
  }));

  /* ① 原样跑样例：应该给答案 */
  await page.evaluate(() => {
    const el = document.getElementById('stdin');
    const restore = document.getElementById('restoreBtn');
    if (restore) restore.click();
    if (el) el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(300);

  await page.evaluate(() => document.getElementById('runBtn')?.click());
  await sleep(6000);

  out.sampleRun = await page.evaluate(READ_RESULTS);
  out.sampleStdinAfterRestore = await page.evaluate(
    () => (document.getElementById('stdin')?.value || '').trim(),
  );

  /* ② 自定义输入：不该给答案，但要回显输入 */
  const customInput = '123 456';
  await page.evaluate(text => {
    const el = document.getElementById('stdin');
    el.value = text;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, customInput);
  await sleep(300);

  await page.evaluate(() => document.getElementById('runBtn')?.click());
  await sleep(6000);

  out.customRun = await page.evaluate(READ_RESULTS);

  out.verdict = {
    /* 样例跑完必须能读到预期输出 */
    sampleShowsAnswer: out.sampleRun.hidden === false
      && /预期输出/.test(out.sampleRun.text)
      && !/不提供标准答案/.test(out.sampleRun.text),

    /* 恢复样例按钮真的把输入还原了 */
    restoreWorks: out.sampleStdinAfterRestore === out.sample.input,

    /* 自定义输入：回显输入，但不给答案 */
    customShowsInput: out.customRun.hidden === false
      && out.customRun.text.includes(customInput),
    customHidesAnswer: !/不提供标准答案/.test(out.customRun.text)
      ? false
      : !/\b8\b/.test(out.customRun.text.replace(customInput, '')),
  };
  out.verdict.allOk = Object.values(out.verdict).every(Boolean);
} catch (e) {
  out.fatal = e.message;
} finally {
  try { if (browser) await browser.close(); } catch { /* 忽略 */ }
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

console.log(JSON.stringify(out, null, 1));
if (!out.verdict?.allOk) process.exitCode = 1;
