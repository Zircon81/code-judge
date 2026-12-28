/**
 * 班级学情的界面：
 *   ① 班级行有「学情」按钮
 *   ② 点开后出现报告面板，含专题与学生两张表
 *   ③ 标题与汇总人数正确
 *   ④ 「导出 CSV」按钮在
 *
 * 用法：node tools/check-class-analytics-ui.js
 */
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5537);
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'test-admin-pass';
const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');
const sleep = ms => new Promise(r => setTimeout(r, ms));

await rm(DATA_DIR, { recursive: true, force: true });
const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1', ADMIN_PASSWORD: PASS, PYEXAM_DATA_DIR: DATA_DIR },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

const out = {};
const browser = await puppeteer.launch({ headless: true, protocolTimeout: 60000, args: ['--disable-gpu'] });
try {
  for (let i = 0; i < 120; i++) { await sleep(250); if (/机考训练/.test(log)) break; }
  await sleep(800);

  const login = await (await fetch(BASE + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'administrator', password: PASS }),
  })).json();
  const token = login.token || '';
  const auth = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };

  const students = [];
  for (const name of ['ui_ca_a', 'ui_ca_b']) {
    const res = await (await fetch(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: name, password: 'pass1234' }),
    })).json();
    students.push(res.user?.id);
  }
  const cls = await (await fetch(BASE + '/api/admin/classes', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({ name: '界面学情班', members: students }),
  })).json();

  await fetch(BASE + '/api/judge', {
    method: 'POST',
    headers: { ...auth, Authorization: 'Bearer ' + (await (await fetch(BASE + '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'ui_ca_a', password: 'pass1234' }),
    })).json()).token },
    body: JSON.stringify({ questionId: 'b01', code: 'a, b = map(int, input().split())\nprint(a + b)' }),
  });

  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 950 });
  page.setDefaultTimeout(20000);
  page.on('dialog', d => d.dismiss());
  await page.evaluateOnNewDocument(value => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
    sessionStorage.setItem('pyexam_token', value);
  }, token);
  await page.goto(BASE + '/admin.html#classes', { waitUntil: 'domcontentloaded' });
  await sleep(2500);

  await page.waitForFunction(() => {
    const rows = document.querySelectorAll('#clsTable tbody tr');
    return [...rows].some(row => row.textContent.includes('界面学情班'));
  }, { timeout: 20000 }).catch(() => {});

  out.buttonFound = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('#clsTable tbody tr')];
    const row = rows.find(item => item.textContent.includes('界面学情班'));
    return [...(row?.querySelectorAll('button') || [])].some(btn => btn.textContent.trim() === '学情');
  });

  await page.evaluate(() => {
    const rows = [...document.querySelectorAll('#clsTable tbody tr')];
    const row = rows.find(item => item.textContent.includes('界面学情班'));
    const btn = [...(row?.querySelectorAll('button') || [])].find(item => item.textContent.trim() === '学情');
    btn?.click();
  });

  await page.waitForFunction(() => {
    const box = document.getElementById('clsAnalytics');
    return box && !box.hidden && box.querySelectorAll('table').length >= 2;
  }, { timeout: 20000 }).catch(() => {});

  out.panel = await page.evaluate(() => {
    const box = document.getElementById('clsAnalytics');
    const body = document.getElementById('clsAnalyticsBody');
    return {
      visible: Boolean(box && !box.hidden),
      title: document.getElementById('clsAnalyticsTitle')?.textContent || '',
      meta: document.getElementById('clsAnalyticsMeta')?.textContent || '',
      tables: box?.querySelectorAll('table').length || 0,
      topicRows: box?.querySelectorAll('table')[0]?.querySelectorAll('tbody tr').length || 0,
      studentRows: box?.querySelectorAll('table')[1]?.querySelectorAll('tbody tr').length || 0,
      csvButton: [...(box?.querySelectorAll('button') || [])].some(btn => btn.textContent.includes('CSV')),
      bodyText: (body?.textContent || '').slice(0, 40),
    };
  });
} catch (e) {
  out.fatal = e.message;
} finally {
  await browser.close().catch(() => {});
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_DIR, { recursive: true, force: true }).catch(() => {});
}

out.verdict = {
  buttonFound: out.buttonFound === true,
  panelVisible: out.panel?.visible === true,
  titleMatches: /界面学情班/.test(out.panel?.title || ''),
  summaryShown: /2\s*人/.test(out.panel?.meta || ''),
  twoTables: (out.panel?.tables || 0) >= 2,
  topicRows: (out.panel?.topicRows || 0) > 0,
  studentRows: out.panel?.studentRows === 2,
  csvButton: out.panel?.csvButton === true,
  noFatal: !out.fatal,
};
out.verdict.allPass = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allPass) process.exitCode = 1;
