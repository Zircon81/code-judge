/**
 * 判题结果里要有耗时与内存。
 *   ① 概要有「总耗时」与「峰值内存」
 *   ② 每个测试点右侧有单点耗时
 *   ③ 内存超限判 MLE
 * 用法：node tools/check-judge-mem.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5391);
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

  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 950 });

  /*
   * 先签条款。条款闸门是覆盖在登录闸门之上的 fixed 遮罩，
   * 不先同意的话点击会落在遮罩上，注册根本不触发 ——
   * 这正是本用例长期「通过」却什么也没验到的原因。
   */
  await page.evaluateOnNewDocument(() => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
  });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await page.click('#tabRegister');
  await sleep(200);
  await page.type('#authUser', 'stu_mem');
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');
  await sleep(2600);

  // 正解
  await page.evaluate(() => {
    const s = document.getElementById('source');
    s.value = 'a, b = map(int, input().split())\nprint(a + b)';
    s.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.click('#judgeBtn');
  await sleep(4500);

  out.ac = await page.evaluate(() => {
    const area = document.getElementById('results');
    const meta = area.querySelector('.metric');
    const costs = [...area.querySelectorAll('.case-cost')].map(n => n.textContent);
    return {
      summary: area.querySelector('strong')?.textContent,
      meta: meta ? meta.textContent : '',
      hasTotalMs: /总耗时\s*\d+\s*ms/.test(meta?.textContent || ''),
      hasMem: /峰值内存/.test(meta?.textContent || ''),
      costSample: costs.slice(0, 3),
      costCount: costs.length,
    };
  });

  // 内存超限
  const mle = await page.evaluate(async () => {
    const token = sessionStorage.getItem('pyexam_token');
    const r = await fetch('/api/judge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify({
        questionId: 'b02',
        code: 'x = bytearray(300 * 1024 * 1024)\nprint(1)',
      }),
    });
    const d = await r.json();
    const first = d.cases?.[0] || {};
    return { status: r.status, caseStatus: first.status, memKb: first.memKb };
  });
  out.mle = mle;
} catch (e) {
  out.fatal = e.message;
} finally {
  await browser.close();
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

out.verdict = {
  summaryRendered: /\d+\s*\/\s*\d+\s*组/.test(out.ac?.summary || ''),
  totalTimeShown: out.ac?.hasTotalMs === true,
  peakMemoryShown: out.ac?.hasMem === true,
  perCaseCostShown: (out.ac?.costCount || 0) >= 1,
  mleDetected: out.mle?.caseStatus === 'MLE',
  noFatal: !out.fatal,
};
out.verdict.allPass = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allPass) process.exitCode = 1;
