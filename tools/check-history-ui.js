/**
 * 提交历史面板。
 *
 *   ① 顶部摘要只说有信息量的（通过几条），不再「13 条里 13 条有源码」
 *   ② 按天分组，组内时间只显示时分
 *   ③ 通过的行左侧有绿条
 *   ④ 操作按钮默认无边框，删除悬停变红
 *   ⑤ 文案：源码 / 载入 / 删除
 * 用法：node tools/check-history-ui.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5801);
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
  await page.type('#authUser', 'stu_hist');
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');
  await sleep(8000);

  // 判一次通过、一次失败，才有对比
  const judge = async code => {
    await page.evaluate(() => {
      const tab = document.querySelector('.work-tab[data-work="code"]');
      if (tab) tab.click();
    });
    await sleep(300);
    await page.evaluate(c => {
      const s = document.getElementById('source');
      s.value = c;
      s.dispatchEvent(new Event('input', { bubbles: true }));
    }, code);
    await sleep(500);
    await page.click('#judgeBtn');
    await sleep(6000);
  };

  await judge('a, b = map(int, input().split())\nprint(a + b)');
  await judge('print(0)');
  await judge('a, b = map(int, input().split())\nprint(a + b)');

  // 切到「结果」页签能看到历史卡片
  await sleep(500);

  out.panel = await page.evaluate(() => {
    const metric = document.getElementById('historyMetric')?.textContent.trim() || '';
    const days = [...document.querySelectorAll('#historyList .history-day')].map(d => d.textContent.trim());
    const rows = [...document.querySelectorAll('#historyList .history-row')];
    const style = el => (el ? getComputedStyle(el) : null);

    const firstOk = rows.find(r => r.classList.contains('is-ok'));
    const firstBad = rows.find(r => !r.classList.contains('is-ok'));

    const btn = rows[0]?.querySelector('.h-tools .tiny');
    const del = rows[0]?.querySelector('.h-tools .tiny:last-child');

    return {
      metric,
      // 摘要里不该再出现「其中 N 条保存了源码」这种 13/13 的废话
      hasSourceNoise: /其中 \d+ 条保存了源码/.test(metric),
      dayGroups: days,
      rowCount: rows.length,
      okCount: rows.filter(r => r.classList.contains('is-ok')).length,
      // 通过行左侧应该是绿色
      okBorderColor: firstOk ? style(firstOk).borderLeftColor : '',
      badBorderColor: firstBad ? style(firstBad).borderLeftColor : '',
      // 按钮默认透明底
      btnBg: btn ? style(btn).backgroundColor : '',
      btnBorder: btn ? style(btn).borderLeftColor : '',
      toolsText: [...(rows[0]?.querySelectorAll('.h-tools .tiny') || [])].map(b => b.textContent.trim()),
      delHoverColor: del ? style(del).color : '',
      // 时间只显示时分
      timeText: rows[0]?.querySelector('.h-meta')?.textContent.trim() || '',
    };
  });

  // 悬停删除按钮应变红
  const delBtn = await page.$('#historyList .history-row .h-tools .tiny:last-child');
  if (delBtn) {
    await delBtn.hover();
    await sleep(400);
    out.delHover = await page.evaluate(() => {
      const d = document.querySelector('#historyList .history-row .h-tools .tiny:last-child');
      return { color: d ? getComputedStyle(d).color : '', bg: d ? getComputedStyle(d).backgroundColor : '' };
    });
  }

  const card = await page.$('#historyList');
  if (card) await card.screenshot({ path: path.join(ROOT, 'hist-ui.png') });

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
