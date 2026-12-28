/**
 * 题面统计 + IDE 新增能力。
 *
 *   ① 单题统计：通过率、尝试次数、我的最好成绩
 *   ② 考完试（无提交）时也给出「还没有人提交过」
 *   ③ 字号 A- / A+：真的改了 CSS 变量，且行号与高亮不跑偏
 *   ④ 多行 Tab：选中 3 行按 Tab，三行都缩进
 *   ⑤ Ctrl+D 复制当前行
 *   ⑥ Alt+↑ 把当前行上移
 * 用法：node tools/check-ide-upgrade.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5651);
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
  await page.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  await page.setViewport({ width: 1300, height: 1000 });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 90)));

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await page.click('#tabRegister');
  await sleep(200);
  await page.type('#authUser', 'stu_ide');
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');
  await sleep(3400);

  // ① 未提交时的统计
  out.statsEmpty = await page.evaluate(() => ({
    hidden: document.getElementById('qStats').hidden,
    text: document.getElementById('qStats').textContent.trim(),
  }));

  // 判一次错误答案，再看统计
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

  out.statsAfter = await page.evaluate(() => ({
    hidden: document.getElementById('qStats').hidden,
    text: document.getElementById('qStats').textContent.trim(),
  }));

  // ③ 字号
  const fontSize = () => page.evaluate(() => {
    const box = document.getElementById('editorBox');
    return {
      cssVar: box.style.getPropertyValue('--code-font-size') || '(未设)',
      sourcePx: getComputedStyle(document.getElementById('source')).fontSize,
      lineHeight: getComputedStyle(document.getElementById('source')).lineHeight,
      stored: localStorage.getItem('pyexam:font-size'),
    };
  });

  // 判题后界面自动切到「结果」页签，编辑器被隐藏，先切回「代码」
  await page.evaluate(() => {
    const tab = document.querySelector('.work-tab[data-work="code"]');
    if (tab) tab.click();
  });
  await sleep(400);

  out.fontBefore = await fontSize();
  await page.click('#fontIncBtn');
  await sleep(300);
  await page.click('#fontIncBtn');
  await sleep(300);
  out.fontAfter = await fontSize();

  // ④ 多行 Tab
  await page.evaluate(() => {
    const s = document.getElementById('source');
    s.value = 'aaa\nbbb\nccc';
    s.dispatchEvent(new Event('input', { bubbles: true }));
    s.focus();
    s.setSelectionRange(0, 11);   // 选中三行
  });
  await sleep(200);
  await page.keyboard.press('Tab');
  await sleep(300);
  out.multiIndent = await page.evaluate(() => document.getElementById('source').value);

  // ⑤ Ctrl+D 复制当前行
  await page.evaluate(() => {
    const s = document.getElementById('source');
    s.value = 'line1\nline2';
    s.dispatchEvent(new Event('input', { bubbles: true }));
    s.focus();
    s.setSelectionRange(6, 6);    // 光标在第二行
  });
  await sleep(200);
  await page.keyboard.down('Control');
  await page.keyboard.press('KeyD');
  await page.keyboard.up('Control');
  await sleep(300);
  out.duplicated = await page.evaluate(() => document.getElementById('source').value);

  // ⑥ Alt+↑ 上移
  await page.evaluate(() => {
    const s = document.getElementById('source');
    s.value = 'first\nsecond';
    s.dispatchEvent(new Event('input', { bubbles: true }));
    s.focus();
    s.setSelectionRange(8, 8);    // 光标在 second
  });
  await sleep(200);
  await page.keyboard.down('Alt');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.up('Alt');
  await sleep(300);
  out.moved = await page.evaluate(() => document.getElementById('source').value);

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
