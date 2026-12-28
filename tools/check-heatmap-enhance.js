/**
 * 打卡面板：指标、刻度、交互。
 *
 * 增强前的三点不足：
 *   ① 只有一行「N 天有提交 · 累计 M 次」，没有连续天数 ——
 *      连续天数才是打卡类功能的核心驱动指标。
 *   ② 没有月份与星期刻度，53 列的点阵无法定位到具体时段。
 *   ③ 色阶用 Math.ceil(n / 2) 封顶 4 档，每天 8 次与 100 次同色。
 *
 * 验收：
 *   A. 服务端返回 summary，连续天数、本周、本月与 days 自洽
 *   B. 前端渲染 4 张指标卡、月份与星期刻度、53 × 7 格
 *   C. 今天高亮、未来格占位、图例 5 档
 *   D. 悬停显示日期与次数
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (10040 + Math.floor(Math.random() * 8));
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

  const stu = await api(null, '/api/auth/register', { username: 'heat_s', password: 'pass1234' });
  const token = stu.data?.token;

  /* A. 空数据：summary 各项为 0，不报错 */
  const empty = await api(token, '/api/heatmap');
  const es = empty.data?.summary || {};
  out.emptyStatus = empty.status;
  out.emptyActive = es.activeDays;
  out.emptyStreak = es.currentStreak;
  out.emptyTotal = es.total;

  /* 提交一次，产生今天的打卡 */
  await api(token, '/api/judge', {
    code: 'a,b=map(int,input().split())\nprint(a+b)', questionId: 'b01', language: 'python',
  });

  const hm = await api(token, '/api/heatmap');
  const data = hm.data || {};
  const days = data.days || [];
  const sum = data.summary || {};

  out.hasDays = Array.isArray(days);
  out.hasSummary = !!data.summary;
  out.todayEntry = days.find(d => d.count > 0);
  out.activeDays = sum.activeDays;
  out.total = sum.total;
  out.currentStreak = sum.currentStreak;
  out.longestStreak = sum.longestStreak;
  out.thisWeek = sum.thisWeek;
  out.thisMonth = sum.thisMonth;
  out.bestDay = sum.bestDay;
  out.hasBestDay = !!sum.bestDay && typeof sum.bestDay.count === 'number';

  /* 自洽校验：活跃天数等于 days 长度，总数等于各日之和 */
  out.activeMatchesDays = sum.activeDays === days.length;
  out.totalMatchesSum = sum.total === days.reduce((n, d) => n + d.count, 0);
  out.streakWithinRange = sum.currentStreak <= sum.longestStreak
    && sum.longestStreak <= sum.activeDays;

  /* B~D. 界面 */
  const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 1000 });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 160)));

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await page.evaluate((t) => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
    sessionStorage.setItem('pyexam_token', t);
  }, token);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(3500);

  await page.evaluate(() => document.getElementById('studyBtn')?.click());
  await sleep(900);
  await page.evaluate(() => {
    const tab = [...document.querySelectorAll('.study-tab')].find(b => (b.textContent || '').includes('打卡'));
    tab?.click();
  });
  await sleep(1500);

  out.ui = await page.evaluate(() => {
    const qa = s => [...document.querySelectorAll(s)];
    const q = s => document.querySelector(s);
    const grid = q('.heat-grid');
    return {
      stats: qa('.heat-stat').length,
      statLabels: qa('.heat-stat-label').map(x => x.textContent.trim()),
      monthTags: qa('.heat-month').length,
      /*
       * 刻度与格子同处一个网格：星期占第 1 列、月份占第 1 行。
       * 因此计数按类名筛，不能再用 grid.children.length ——
       * 那样会把 7 个星期标签与十余个月份标签一起算进去。
       */
      weekdays: qa('.heat-weekday').length,
      cells: qa('.heat-grid .heat-cell').length,
      future: qa('.heat-cell.is-future').length,
      today: qa('.heat-cell.is-today').length,
      legendCells: qa('.heat-legend .heat-cell').length,
      hasTip: !!q('.heat-tip'),
      cellSize: (() => {
        const c = q('.heat-grid .heat-cell');
        if (!c) return '';
        const st = getComputedStyle(c);
        return st.width;
      })(),
      ariaSample: qa('.heat-cell[aria-label]')[0]?.getAttribute('aria-label') || '',
      delta: q('.heat-delta')?.textContent || '',
      /* 宽度取自元素实际排布，用于确认点阵铺满内容区 */
      gridW: Math.round(grid?.getBoundingClientRect().width || 0),
      bodyW: Math.round(q('#studyBody')?.getBoundingClientRect().width || 0),
    };
  });

  /* 悬停：把鼠标移到今天那格上，浮层应出现且有内容 */
  const box = await page.evaluate(() => {
    const c = document.querySelector('.heat-cell.is-today');
    if (!c) return null;
    const r = c.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  if (box) {
    await page.mouse.move(box.x, box.y);
    await sleep(400);
  }
  out.tip = await page.evaluate(() => {
    const t = document.querySelector('.heat-tip');
    return {
      hidden: t ? t.hidden : true,
      text: (t?.textContent || '').trim(),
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

const verdict = {
  noFatal: !out.fatal,
  noPageErrors: (out.pageErrors || []).length === 0,

  /* A. 服务端 summary */
  heatmapOk: out.emptyStatus === 200,
  emptyIsZero: out.emptyActive === 0 && out.emptyStreak === 0 && out.emptyTotal === 0,
  summaryPresent: out.hasSummary === true,
  todayRecorded: (out.todayEntry?.count || 0) >= 1,
  activeCounted: out.activeDays >= 1,
  totalCounted: out.total >= 1,
  streakAtLeastOne: out.currentStreak >= 1,
  longestAtLeastOne: out.longestStreak >= 1,
  weekCounted: out.thisWeek >= 1,
  monthCounted: out.thisMonth >= 1,
  bestDayGiven: out.hasBestDay === true,
  summarySelfConsistent: out.activeMatchesDays === true && out.totalMatchesSum === true,
  streakOrdered: out.streakWithinRange === true,

  /* B. 指标卡与刻度 */
  fourStats: out.ui?.stats === 4,
  statsCoverStreak: (out.ui?.statLabels || []).includes('当前连续')
    && (out.ui?.statLabels || []).includes('最长连续'),
  monthScale: (out.ui?.monthTags || 0) >= 10,
  weekdayScale: out.ui?.weekdays === 7,

  /* C. 网格与色阶 */
  cellsAreFullYear: out.ui?.cells === 53 * 7,
  futurePlaceholders: (out.ui?.future || 0) >= 1,
  todayMarked: out.ui?.today === 1,
  legendFiveLevels: out.ui?.legendCells === 5,
  cellIsReadable: parseFloat(out.ui?.cellSize || '0') >= 11,
  ariaLabelsPresent: /次提交/.test(out.ui?.ariaSample || ''),

  /*
   * 点阵铺满内容区宽度。
   *
   * 早期实现按 53 列 × 固定 12px 排版，总宽约 800px；
   * 面板普遍在 1200px 以上，两侧各留一大片空白，点阵挤在中间。
   * 现在列宽用 minmax(0, 1fr) 平分容器，允许 3% 的取整误差。
   */
  gridFillsWidth: (out.ui?.gridW || 0) >= (out.ui?.bodyW || 0) * 0.97,

  /* D. 悬停明细 */
  tipShown: out.tip?.hidden === false,
  tipHasDetail: /次提交/.test(out.tip?.text || ''),

  /* 周环比文案 */
  deltaShown: /本周/.test(out.ui?.delta || ''),
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
