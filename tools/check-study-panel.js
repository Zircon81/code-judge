/**
 * Phase 2.1 搜索筛选 + 2.2 错题本。
 *   ① 搜关键词，下拉选项变少且仍能切题
 *   ② 清空搜索，选项恢复
 *   ③ 筛选「已通过」只留通过的题
 *   ④ 做错一题 → 错题本出现；做对 → 消失
 *   ⑤ 点错题本能跳到那道题
 * 用法：node tools/check-study-panel.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5401);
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
  const errs = [];
  page.on('pageerror', e => errs.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !m.text().includes('favicon') && !m.text().includes('403')) errs.push('console: ' + m.text()); });

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);

  /*
   * 先同意条款。
   *
   * 条款闸门是一层 fixed 遮罩（z-index 300），盖在所有页面元素之上 ——
   * 未同意时 page.click 会命中遮罩，报 "Node is either not clickable"。
   * 这里用的是真实鼠标点击，程序化 el.click() 才会绕过遮罩。
   */
  await page.evaluate(() => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
  });
  await page.reload({ waitUntil: 'domcontentloaded' });

  /*
   * 等闸门真正撤掉再点。
   *
   * 固定 sleep 在并发跑（--jobs）时不够 —— CPU 被其它用例占着，
   * 1.2 秒可能还没渲染完，click 又落到遮罩上。
   */
  for (let i = 0; i < 30; i++) {
    const gone = await page.evaluate(() => {
      const g = document.getElementById('termsGate');
      return !g || g.hidden || getComputedStyle(g).display === 'none';
    });
    if (gone) break;
    await sleep(200);
  }
  await sleep(300);

  await page.click('#tabRegister');
  await sleep(200);
  await page.type('#authUser', 'stu_study');
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');
  await sleep(2600);

  const optionCount = () => page.evaluate(() => document.querySelectorAll('#qSelect option').length);

  out.initial = { options: await optionCount() };

  // ① 搜索
  await page.click('#qSearch');
  await page.type('#qSearch', '两数');
  await sleep(500);
  out.search = {
    options: await optionCount(),
    firstText: await page.evaluate(() => document.querySelector('#qSelect option')?.textContent),
    selectDisabled: await page.evaluate(() => document.getElementById('qSelect').disabled),
  };

  // 切到搜出来的那题，题面应该跟着变
  await page.evaluate(() => {
    const sel = document.getElementById('qSelect');
    sel.value = sel.options[0].value;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await sleep(500);
  out.afterPick = {
    title: await page.evaluate(() => document.getElementById('qTitle').textContent),
    index: await page.evaluate(() => document.getElementById('qIndex').textContent),
  };

  // ② 清空
  await page.evaluate(() => {
    const s = document.getElementById('qSearch');
    s.value = '';
    s.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(400);
  out.cleared = { options: await optionCount() };

  // ④ 先做错一题，错题本应该有它
  await page.evaluate(async () => {
    const token = sessionStorage.getItem('pyexam_token');
    await fetch('/api/judge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify({ questionId: 'b01', code: 'print(0)' }),
    });
  });
  await sleep(800);

  await page.click('#studyBtn');
  await sleep(1200);
  out.mistakesAfterWrong = await page.evaluate(() => ({
    visible: !document.getElementById('studyPanel').hidden,
    text: document.getElementById('studyPanel').textContent.replace(/\s+/g, ' ').trim().slice(0, 90),
    rows: document.querySelectorAll('#studyPanel .history-row').length,
    tabs: [...document.querySelectorAll('#studyPanel .study-tab')].map(b => b.textContent),
    activeTab: document.querySelector('#studyPanel .study-tab.is-active')?.textContent,
  }));

  // 切到「每日一题」与「打卡」两个页签
  out.tabs = {};
  for (const [label, key] of [['每日一题', 'daily'], ['打卡', 'heatmap']]) {
    await page.evaluate(l => {
      const btn = [...document.querySelectorAll('#studyPanel .study-tab')].find(b => b.textContent === l);
      if (btn) btn.click();
    }, label);
    await sleep(1200);
    out.tabs[key] = await page.evaluate(() => ({
      active: document.querySelector('#studyPanel .study-tab.is-active')?.textContent,
      body: document.getElementById('studyBody')?.textContent.replace(/\s+/g, ' ').trim().slice(0, 70),
      hasDailyCard: !!document.querySelector('#studyPanel .daily-card'),
      cells: document.querySelectorAll('#studyPanel .heat-cell').length,
    }));
  }

  // 回到错题本，供后面的跳转断言使用
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('#studyPanel .study-tab')].find(b => b.textContent === '错题本');
    if (btn) btn.click();
  });
  await sleep(1000);

  // 点错题本里那题，应该跳到题面
  await page.evaluate(() => document.querySelector('#studyPanel .history-row')?.click());
  await sleep(900);
  out.jump = await page.evaluate(() => ({
    panelHidden: document.getElementById('studyPanel').hidden,
    qId: document.getElementById('qIndex').textContent,
    title: document.getElementById('qTitle').textContent,
  }));

  // ③ 做对同一题，错题本应该清空
  await page.evaluate(async () => {
    const token = sessionStorage.getItem('pyexam_token');
    await fetch('/api/judge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify({ questionId: 'b01', code: 'a, b = map(int, input().split())\nprint(a + b)' }),
    });
  });
  await sleep(800);
  const mis = await page.evaluate(async () => {
    const token = sessionStorage.getItem('pyexam_token');
    const r = await fetch('/api/mistakes', { headers: token ? { Authorization: 'Bearer ' + token } : {} });
    const d = await r.json();
    return (d.mistakes || []).map(x => x.questionId);
  });
  out.mistakesAfterRight = mis;

  // ③ 筛选「已通过」
  await page.select('#qFilter', 'done');
  await sleep(500);
  out.filterDone = { options: await optionCount() };
  await page.select('#qFilter', 'todo');
  await sleep(500);
  out.filterTodo = { options: await optionCount() };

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
