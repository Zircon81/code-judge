/**
 * 界面上不出现 ✓ / ✕ 这类符号。
 *
 *   ① 判题结果的四个测试点只有「通过 / 答案错误」文字
 *   ② 整页（含页头按钮、下拉选项）没有勾叉
 *   ③ 下拉用「 · 已通过」后缀表示已完成的题
 *   ④ 判题按钮文案不带 ✓
 * 用法：node tools/check-no-symbols.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5622);
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'test-admin-pass';
const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');
const sleep = ms => new Promise(r => setTimeout(r, ms));

const TICKS = /[\u2713\u2714\u2715\u2716\u2717\u2718]/;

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
  await page.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  await page.setViewport({ width: 1100, height: 1000 });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 90)));

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await page.click('#tabRegister');
  await sleep(200);
  await page.type('#authUser', 'stu_sym');
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');
  await sleep(3200);

  await page.evaluate(() => {
    const tab = document.querySelector('.work-tab[data-work="code"]');
    if (tab) tab.click();
    const s = document.getElementById('source');
    s.value = 'a, b = map(int, input().split())\nprint(a + b)';
    s.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(300);
  await page.click('#judgeBtn');
  await sleep(7000);

  out.passed = await page.evaluate(() => {
    const TICK = /[\u2713\u2714\u2715\u2716\u2717\u2718]/;
    const body = document.body.textContent;
    const cases = [...document.querySelectorAll('#results .case-right > span:first-child')]
      .map(e => e.textContent.trim());
    const hits = [...document.querySelectorAll('*')]
      .filter(el => el.children.length === 0 && TICK.test(el.textContent || ''))
      .map(el => el.tagName + ': ' + el.textContent.trim().slice(0, 40));
    return {
      caseStatuses: cases,
      anyTickOnPage: TICK.test(body),
      tickNodes: hits.slice(0, 8),
      dropdownSample: [...document.getElementById('qSelect').options].slice(0, 2).map(o => o.textContent),
      judgeBtnText: document.getElementById('judgeBtn').textContent.trim(),
    };
  });

  // 再判一次错误答案，确认失败态也不带 ✕
  await page.evaluate(() => {
    const tab = document.querySelector('.work-tab[data-work="code"]');
    if (tab) tab.click();
    const s = document.getElementById('source');
    s.value = 'print(0)';
    s.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(300);
  await page.click('#judgeBtn');
  await sleep(6000);

  out.failed = await page.evaluate(() => ({
    caseStatuses: [...document.querySelectorAll('#results .case-right > span:first-child')]
      .map(e => e.textContent.trim()).slice(0, 3),
    anyTickOnPage: /[\u2713\u2714\u2715\u2716\u2717\u2718]/.test(document.body.textContent),
  }));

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
