/**
 * 选中行为：
 *   ① 按钮、徽标、标签这类展示元素不可选中（拖蓝只会显得脏）
 *   ② 题面正文练习模式可选中，考试模式不可
 *   ③ 代码、样例始终可选中（考试期间也要能选自己写的片段）
 *   ④ 选中色是柔和的品牌色，不是默认深蓝
 * 用法：node tools/check-selection-ui.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5311);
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
  await page.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  await page.setViewport({ width: 1400, height: 900 });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await page.click('#tabRegister');
  await sleep(200);
  await page.type('#authUser', 'stu_sel');
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');
  await sleep(2600);

  // 不启动真实考试，直接切 body 类模拟两种模式，测 CSS 层
  const read = () => page.evaluate(() => {
    const us = sel => {
      const el = document.querySelector(sel);
      return el ? getComputedStyle(el).userSelect : '(missing)';
    };
    return {
      qCardText: us('.q-card .text'),
      chips: us('.chips span'),
      modeBadge: us('.mode-badge'),
      button: us('#judgeBtn'),
      sample: us('.sample'),
      code: us('#source'),
      versionTag: (() => {
    const n = document.querySelector('.version-tag');
    return n ? getComputedStyle(n).userSelect : '(已移除)';
  })(),
      bodyHasExamClass: document.body.classList.contains('is-exam'),
    };
  });

  out.practice = await read();

  // 模拟考试模式
  await page.evaluate(() => document.body.classList.add('is-exam'));
  await sleep(200);
  out.exam = await read();

  // 选中色
  out.selectionStyle = await page.evaluate(() => {
    // ::selection 的样式无法直接 getComputedStyle，改为检查有没有对应规则
    let found = null;
    for (const sheet of document.styleSheets) {
      let rules;
      try { rules = sheet.cssRules; } catch { continue; }
      for (const r of rules) {
        if (r.selectorText === '::selection') found = r.style.background || r.style.backgroundColor;
      }
    }
    return { background: found || '(未找到)' };
  });
} catch (e) {
  out.fatal = e.message;
} finally {
  await browser.close();
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

console.log(JSON.stringify(out, null, 1));
