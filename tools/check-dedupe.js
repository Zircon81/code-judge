/**
 * 复现「一次判题留下两条记录」。
 * 用法：node tools/check-dedupe.js
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { readFile, rm } from 'node:fs/promises';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (Number(process.env.DEDUPE_PORT || 4594));
const BASE = 'http://127.0.0.1:' + PORT;
const SUBS = path.join(ROOT, 'data-test', 'submissions.json');

const requireHere = createRequire(import.meta.url);
let puppeteer = null;
try { puppeteer = requireHere('puppeteer'); } catch { /* 向上找 */ }
if (!puppeteer) {
  let dir = ROOT;
  for (let i = 0; i < 6 && !puppeteer; i++) {
    dir = path.dirname(dir);
    try { puppeteer = createRequire(path.join(dir, 'package.json'))('puppeteer'); } catch { /* 下一级 */ }
  }
}
if (!puppeteer) throw new Error('未找到 puppeteer');

await rm(SUBS, { force: true });

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PYEXAM_DATA_DIR: (process.env.PYEXAM_TEST_DIR ? path.resolve(process.env.PYEXAM_TEST_DIR) : path.join(ROOT, 'data-test')), ADMIN_PASSWORD: 'test-admin-pass', PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1' },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function countRecords() {
  try {
    const raw = await readFile(SUBS, 'utf8');
    return JSON.parse(raw);
  } catch { return []; }
}

async function main() {
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { }
  }

  const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu', '--mute-audio'] });
  const page = await browser.newPage();
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelectorAll('#qSelect option').length > 0, { timeout: 15000 });

  const out = {};

  // 场景 A：鼠标点一次「正式判题」
  await page.evaluate(() => {
    const el = document.getElementById('source');
    el.value = 'a, b = map(int, input().split())\nprint(a + b)';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.click('#judgeBtn');
  await page.waitForFunction(() => document.getElementById('stateBadge').textContent.includes('Accepted'), { timeout: 60000 });
  await sleep(600);
  out.afterSingleClick = (await countRecords()).length;

  // 场景 B：按钮仍带焦点时按 Enter（HTML 按钮会把 Enter 转成 click）
  await rm(SUBS, { force: true });
  await page.evaluate(() => document.getElementById('judgeBtn').focus());
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.getElementById('stateBadge').textContent.includes('Accepted'), { timeout: 60000 });
  await sleep(600);
  out.afterEnterOnFocusedButton = (await countRecords()).length;

  // 场景 C：连点两下
  await rm(SUBS, { force: true });
  await page.evaluate(() => {
    const btn = document.getElementById('judgeBtn');
    btn.click();
    btn.click();
    btn.click();
  });
  await page.waitForFunction(() => document.getElementById('stateBadge').textContent.includes('Accepted'), { timeout: 60000 });
  await sleep(1200);
  out.afterTripleClick = (await countRecords()).length;

  // 场景 D：直接打两次相同的 API 请求
  await rm(SUBS, { force: true });
  const body = JSON.stringify({ questionId: 'b01', code: 'x=1' });
  await fetch(BASE + '/api/judge', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
  await fetch(BASE + '/api/judge', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
  await sleep(400);
  out.afterTwoApiCalls = (await countRecords()).length;

  out.detail = (await countRecords()).map(r => ({ id: r.id, q: r.questionId, ts: r.ts, hash: r.codeHash }));

  console.log(JSON.stringify(out, null, 1));
  await browser.close();
}

try {
  await main();
} catch (e) {
  console.error('FAIL:', e.message);
  console.error(log.split('\n').slice(-8).join('\n'));
} finally {
  child.kill();
}
