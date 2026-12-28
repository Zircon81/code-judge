/**
 * 提交历史默认只显示最近 5 条，其余折叠。
 *
 *   ① 默认可见记录数 = 5（不含折叠区里的）
 *   ② 折叠区里有剩余记录，且有「展开其余 N 条」按钮
 *   ③ 点展开后全部可见，按钮文案变「收起旧记录」
 *   ④ 再点一次收回去
 *   ⑤ 不足 6 条时没有展开按钮
 * 用法：node tools/check-history-fold.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5821);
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
  for (let i = 0; i < 140; i++) { await sleep(300); if (/机考训练 IDE/.test(log)) break; }
  await sleep(900);

  const page = await browser.newPage();
  await page.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  await page.setViewport({ width: 1200, height: 1000 });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 100)));

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await page.click('#tabRegister');
  await sleep(200);
  await page.type('#authUser', 'stu_fold');
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');
  await sleep(7500);

  // 造 8 条不同的记录（每题换不同答案，避免被合并）
  const codes = [
    'print(0)', 'print(1)', 'print(2)', 'print(3)',
    'print(4)', 'print(5)', 'print(6)', 'print(7)',
  ];

  for (const c of codes) {
    await page.evaluate(() => {
      const tab = document.querySelector('.work-tab[data-work="code"]');
      if (tab) tab.click();
    });
    await sleep(250);
    await page.evaluate(code => {
      const s = document.getElementById('source');
      s.value = code;
      s.dispatchEvent(new Event('input', { bubbles: true }));
    }, c);
    await sleep(300);
    await page.click('#judgeBtn');
    await sleep(4500);
  }

  // 等历史列表刷新
  await sleep(1200);

  const read = () => page.evaluate(() => {
    const all = [...document.querySelectorAll('#historyList .history-row')];
    const extra = document.querySelector('#historyList .history-extra');
    const toggle = document.querySelector('#historyList .history-more');
    const visible = all.filter(r => r.offsetParent !== null);

    return {
      total: all.length,
      visible: visible.length,
      hasExtra: !!extra,
      extraHidden: extra ? extra.hidden : null,
      toggleText: toggle ? toggle.textContent.trim() : '',
    };
  });

  out.collapsed = await read();

  // 展开
  const btn = await page.$('#historyList .history-more');
  if (btn) {
    await btn.click();
    await sleep(600);
    out.expanded = await read();

    // 再收起
    await btn.click();
    await sleep(600);
    out.recollapsed = await read();
  }

  if (btn) await page.click('#historyList .history-more');
  await sleep(500);
  const card = await page.$('#historyList');
  if (card) await card.screenshot({ path: path.join(ROOT, 'hist-fold.png') });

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
