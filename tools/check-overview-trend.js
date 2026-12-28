/**
 * 概览页的 7 天趋势条。
 *
 * 增强前后差在哪：
 *
 *   原来  每天只有一个「提交次数」。只知道「今天很忙」，
 *         不知道忙完有没有做对。
 *   现在  每天带 count / passed / users / date，柱子分两段
 *         （实色通过、淡色未通过），并给出与前 7 天的环比。
 *
 * 验收：
 *   ① 服务端 daily 是对象数组，字段齐全，passed ≤ count
 *   ② 真实提交后，通过数落在正确的日子上
 *   ③ 前端画出双段柱（通过段 + 未通过段都在）
 *   ④ 有图例、有环比文案、今天那列有强调类
 *   ⑤ 空数据时给提示文案而不是七根空柱
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const DIR = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (10010 + Math.floor(Math.random() * 8));
const BASE = 'http://127.0.0.1:' + PORT;
const ADMIN_PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const out = {};

fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, 'public', 'data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DIR, f));
}
for (const f of ['users.json', 'submissions.json', 'exams.json', 'drafts.json', 'classes.json',
  'assignments.json', 'papers.json', 'notes.json', 'favorites.json']) {
  fs.writeFileSync(path.join(DIR, f), '[]', 'utf8');
}

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: ADMIN_PASS, PYEXAM_DATA_DIR: DIR, PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});

const api = async (token, p, body, method) => {
  const res = await fetch(BASE + p, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  return { status: res.status, data };
};

try {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const admin = await api(null, '/api/auth/login', { username: 'administrator', password: ADMIN_PASS });
  const adminToken = admin.data?.token;
  const stu = await api(null, '/api/auth/register', { username: 'tr_s', password: 'pass1234' });
  const stuToken = stu.data?.token;

  /* ① 空数据时的结构 */
  const ov0 = await api(adminToken, '/api/admin/overview');
  const d0 = ov0.data?.daily || [];
  out.emptyLength = d0.length;
  out.emptyShape = d0.every(x => typeof x === 'object' && x && 'count' in x && 'passed' in x && 'users' in x);
  out.emptyAllZero = d0.every(x => Number(x.count) === 0);
  out.emptyPrevWeek = ov0.data?.prevWeekCount;
  out.hasPrevWeekField = 'prevWeekCount' in (ov0.data || {});

  /* ② 一次通过 + 一次未通过 */
  await api(stuToken, '/api/judge', {
    code: 'a,b=map(int,input().split())\nprint(a+b)', questionId: 'b01', language: 'python',
  });
  await sleep(5200);
  await api(stuToken, '/api/judge', {
    code: 'print("wrong")', questionId: 'b01', language: 'python',
  });

  const ov1 = await api(adminToken, '/api/admin/overview');
  const d1 = ov1.data?.daily || [];
  const today = d1[d1.length - 1] || {};
  out.todayCount = Number(today.count) || 0;
  out.todayPassed = Number(today.passed) || 0;
  out.todayUsers = Number(today.users) || 0;
  out.todayDate = String(today.date || '');
  out.passedNotExceed = d1.every(x => Number(x.passed) <= Number(x.count));

  /* ③~④ 前端渲染 */
  const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 1000 });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 160)));

  /*
   * 先在同源下写好 token，再进后台。
   *
   * 直接打开 /admin.html 会在没有令牌时被弹回首页，
   * 之后 reload 就变成重载首页了 —— 后面的 DOM 断言全落空。
   */
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(800);
  await page.evaluate((t) => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
    sessionStorage.setItem('pyexam_token', t);
  }, adminToken);

  await page.goto(BASE + '/admin.html', { waitUntil: 'domcontentloaded' });
  await sleep(3500);

  /* 默认可能停在别的视图，显式点一次「概览」 */
  await page.evaluate(() => {
    document.querySelector('.nav-item[data-view="overview"]')?.click();
  });
  await sleep(2500);

  out.diag = await page.evaluate(() => ({
    url: location.pathname,
    hasTrend: !!document.getElementById('ovTrend'),
    hasBars: !!document.getElementById('ovTrendBars'),
    hasLegendEl: !!document.querySelector('.ov-trend-legend'),
    trendHidden: document.getElementById('ovTrend')?.hidden,
    barsHidden: document.getElementById('ovTrendBars')?.hidden,
    stamp: document.getElementById('ovStamp')?.textContent || '',
    navCount: document.querySelectorAll('.nav-item').length,
    gateVisible: !document.getElementById('adminGate')?.hidden,
    bodyText: (document.body.innerText || '').slice(0, 120),
  }));

  out.ui = await page.evaluate(() => {
    const bars = document.getElementById('ovTrendBars');
    const cols = [...(bars?.querySelectorAll('.ov-bar-col') || [])];
    return {
      colCount: cols.length,
      passSegs: bars?.querySelectorAll('.ov-bar-pass').length || 0,
      missSegs: bars?.querySelectorAll('.ov-bar-miss').length || 0,
      todayCol: !!bars?.querySelector('.ov-bar-col.is-today'),
      legend: !!document.querySelector('.ov-trend-legend .ov-legend-pass'),
      deltaText: document.getElementById('ovTrendDelta')?.textContent || '',
      sumText: document.getElementById('ovTrendSum')?.textContent || '',
      emptyHidden: document.getElementById('ovTrendEmpty')?.hidden,
      /* 有提交的那列，两段高度加起来应该接近整个柱高 */
      stackHeights: cols.map(c => {
        const stack = c.querySelector('.ov-bar-stack');
        const pass = c.querySelector('.ov-bar-pass');
        const miss = c.querySelector('.ov-bar-miss');
        return {
          stack: stack ? stack.style.height : '',
          pass: pass ? pass.style.height : '',
          miss: miss ? miss.style.height : '',
        };
      }).filter(x => x.pass || x.miss),
      ariaLabel: bars?.querySelector('.ov-bar-col:last-child')?.getAttribute('aria-label') || '',
    };
  });

  out.pageErrors = errs;
  await browser.close();
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const heights = out.ui?.stackHeights || [];
const sumOk = heights.every(h => {
  const p = parseFloat(h.pass) || 0;
  const m = parseFloat(h.miss) || 0;
  /* 通过 + 未通过 应约等于 100（同一根柱子的两段） */
  return Math.abs(p + m - 100) <= 1;
});

const verdict = {
  noFatal: !out.fatal,
  noPageErrors: (out.pageErrors || []).length === 0,

  /* ① 服务端结构 */
  sevenDays: out.emptyLength === 7,
  dailyIsObjectArray: out.emptyShape === true,
  emptyWeekAllZero: out.emptyAllZero === true,
  hasPrevWeekField: out.hasPrevWeekField === true,
  emptyPrevWeekZero: out.emptyPrevWeek === 0,

  /* ② 通过数落在今天 */
  todayHasTwoSubmissions: out.todayCount === 2,
  todayHasOnePass: out.todayPassed === 1,
  todayHasOneUser: out.todayUsers === 1,
  todayHasDateLabel: /^\d{1,2}\/\d{2}$/.test(out.todayDate || ''),
  passedNeverExceedsCount: out.passedNotExceed === true,

  /* ③ 双段柱 */
  sevenColumns: out.ui?.colCount === 7,
  hasPassSegment: (out.ui?.passSegs || 0) >= 1,
  hasMissSegment: (out.ui?.missSegs || 0) >= 1,
  segmentsFillWholeBar: sumOk,
  todayColumnMarked: out.ui?.todayCol === true,

  /* ④ 图例 / 环比 / 明细 */
  hasLegend: out.ui?.legend === true,
  deltaMentionsPrevWeek: /前 7 天|持平/.test(out.ui?.deltaText || ''),
  sumShowsPassed: /通过/.test(out.ui?.sumText || ''),
  ariaHasDetail: /提交 2 次/.test(out.ui?.ariaLabel || ''),

  /* ⑤ 有数据时不该显示空态提示 */
  emptyHintHidden: out.ui?.emptyHidden === true,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
