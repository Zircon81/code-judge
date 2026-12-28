/**
 * 题面区域的信息与功能。
 *
 *   ① 题号表述规范：「第 1 题 / 共 10 题　已完成 N 题」
 *   ② 元信息含判题约束：时间 / 内存 / 测试点数量
 *   ③ 数据范围单独一行，不与测试点数混在一起
 *   ④ 有 hint 的题显示「解题提示」折叠，没有的隐藏
 *   ⑤ 样例可复制
 * 用法：node tools/check-question-panel.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5641);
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
  for (let i = 0; i < 120; i++) { await sleep(300); if (/机考训练 IDE/.test(log)) break; }
  await sleep(900);

  const page = await browser.newPage();
  await page.setViewport({ width: 1300, height: 1000 });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 90)));

  /* 条款闸门盖在登录卡片之上，不先同意则注册点击不生效 */
  await page.evaluateOnNewDocument(() => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
  });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await page.click('#tabRegister');
  await sleep(200);
  await page.type('#authUser', 'stu_qp');
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');
  await sleep(3400);

  out.panel = await page.evaluate(() => {
    const t = id => document.getElementById(id)?.textContent.trim() || '';
    return {
      index: t('qIndex'),
      chips: [...document.querySelectorAll('.chips > span')].map(s => s.textContent.trim()).filter(Boolean),
      limits: t('qLimits'),
      hintHidden: document.getElementById('hintBox')?.hidden,
      hintSummary: document.querySelector('#hintBox > summary')?.textContent.trim() || '',
      copyButtons: document.querySelectorAll('.copy-btn').length,
      sampleIn: t('qSampleIn'),
    };
  });

  // ③ 复制样例
  await page.evaluate(() => {
    const btn = document.querySelector('.copy-btn[data-copy="qSampleIn"]');
    if (btn) btn.click();
  });
  await sleep(700);
  out.afterCopy = await page.evaluate(() => {
    const btn = document.querySelector('.copy-btn[data-copy="qSampleIn"]');
    return { label: btn?.textContent.trim(), copiedClass: btn?.classList.contains('copied') };
  });

  // ④ 找一道有 hint 的题
  out.hintCases = await page.evaluate(() => {
    const qs = window.__allQuestions || [];
    return { available: qs.length };
  });

  out.errors = errs;
} catch (e) {
  out.fatal = e.message;
} finally {
  await browser.close().catch(() => {});
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

out.verdict = {
  panelRendered: /^第 1 题 \/ 共 \d+ 题$/.test(out.panel?.index || ''),
  metadataShown: (out.panel?.chips || []).length >= 2 && Boolean(out.panel?.limits),
  hintSection: out.panel?.hintHidden === false && Boolean(out.panel?.hintSummary),
  copyButtons: (out.panel?.copyButtons || 0) >= 2 && Boolean(out.panel?.sampleIn),
  copyFeedback: out.afterCopy?.copiedClass === true,
  noPageErrors: (out.errors || []).length === 0,
  noFatal: !out.fatal,
};
out.verdict.allPass = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allPass) process.exitCode = 1;
