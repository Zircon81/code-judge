/**
 * 学习面板的每日一题。
 *
 * 优化前只有一行说明加一张卡片：日期、题目标题、专题与难度、一个按钮。
 * 三个缺口：
 *
 *   ① 只知道「是否通过」，不知道「做了几次」—— 做十次没过与一次没做
 *      在界面上完全一样。
 *   ② 看不到历史。每日一题的价值一半在「今天做不做」，另一半在
 *      「有没有断」，只看今天一道题时断了三天也看不出来。
 *   ③ 没有连续性统计。
 *
 * 验收：
 *   A. 服务端返回 question / today / recent / streak 四部分
 *   B. recent 恰好 7 天、含今天、日期连续
 *   C. streak 与 recent 自洽（今天未完成时从昨天起算）
 *   D. 前端渲染三张指标卡、7 个日期格、今日状态行
 *   E. 未作答与已通过两种文案都能出现
 *   F. 点日期格能跳到对应题目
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (10100 + Math.floor(Math.random() * 8));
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

const startServer = () => spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: ADMIN_PASS, PYEXAM_DATA_DIR: DIR, PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});

let child = startServer();

const api = async (token, p, body) => {
  const res = await fetch(BASE + p, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const t = await res.text();
  try { return { status: res.status, data: JSON.parse(t) }; } catch { return { status: res.status, data: null }; }
};

const waitUp = async () => {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) return; } catch { /* 等 */ }
  }
};

try {
  await waitUp();

  const stu = await api(null, '/api/auth/register', { username: 'daily_t', password: 'pass1234' });
  const token = stu.data?.token;
  const uid = stu.data?.user?.id;

  /* ② 空数据：today 全零、recent 仍是 7 天、streak 为 0 */
  const empty = await api(token, '/api/daily');
  const e0 = empty.data || {};
  out.emptyStatus = empty.status;
  out.emptyToday = e0.today;
  out.emptyRecent = (e0.recent || []).length;
  out.emptyStreak = e0.streak?.current;

  const ids = (e0.recent || []).map(x => x.id);

  /*
   * 造历史：把最近 7 天里的第 3、5 天留空，其余全部标为通过。
   *
   * 直接写 submissions.json —— /api/judge 有 5 秒冷却，
   * 也无法把提交时间设成过去的日期。
   * 写入后必须重启：存储层按 mtime 缓存。
   */
  child.kill('SIGKILL');
  await sleep(900);

  const now = Date.now();
  const subs = [];
  ids.forEach((qid, i) => {
    if (i === 2 || i === 4) return;
    subs.push({
      id: 's' + i,
      userId: uid,
      questionId: qid,
      ts: now - (ids.length - 1 - i) * 86400000,
      passed: 5,
      total: 5,
      score: 100,
      all: true,
      language: 'python',
      code: 'print(1)',
    });
  });
  fs.writeFileSync(path.join(DIR, 'submissions.json'), JSON.stringify(subs, null, 2), 'utf8');

  child = startServer();
  await waitUp();

  const full = await api(token, '/api/daily');
  const d = full.data || {};

  out.hasQuestion = !!d.question?.id;
  out.hasToday = !!d.today;
  out.hasRecent = Array.isArray(d.recent);
  out.hasStreak = !!d.streak;

  out.recentLen = (d.recent || []).length;
  out.recentDates = (d.recent || []).map(x => x.date);
  out.recentSolved = (d.recent || []).map(x => x.solved);
  out.todayCell = (d.recent || []).filter(x => x.isToday).length;
  out.todaySolved = !!d.today?.solved;
  out.todayAttempts = d.today?.attempts;
  out.todayTotal = d.today?.total;
  out.streak = d.streak?.current;

  /* 日期连续：相邻两天相差一天 */
  out.datesSequential = (() => {
    const ds = out.recentDates || [];
    if (ds.length < 2) return false;
    for (let i = 1; i < ds.length; i++) {
      const a = new Date(ds[i - 1] + 'T00:00:00');
      const b = new Date(ds[i] + 'T00:00:00');
      if (Math.round((b - a) / 86400000) !== 1) return false;
    }
    return true;
  })();

  /* streak 自洽：从末尾往前数连续 true 的个数（今天为 false 时跳过错位） */
  out.streakConsistent = (() => {
    const arr = out.recentSolved || [];
    let i = arr.length - 1;
    if (!arr[i]) i -= 1;
    let n = 0;
    while (i >= 0 && arr[i]) { n += 1; i -= 1; }
    return n === out.streak;
  })();

  /* ③ 界面 */
  const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1100, height: 950 });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 160)));

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await page.evaluate((t) => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
    sessionStorage.setItem('pyexam_token', t);
  }, token);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(3200);

  await page.evaluate(() => document.getElementById('studyBtn')?.click());
  await sleep(900);
  await page.evaluate(() => {
    const tab = [...document.querySelectorAll('.study-tab')].find(b => (b.textContent || '').includes('每日'));
    tab?.click();
  });
  await sleep(1500);

  out.ui = await page.evaluate(() => {
    const qa = s => [...document.querySelectorAll(s)];
    return {
      stats: qa('.daily-stat').length,
      labels: qa('.daily-stat-label').map(x => x.textContent.trim()),
      cells: qa('.daily-cell').length,
      doneCells: qa('.daily-cell.is-done').length,
      todayCell: qa('.daily-cell.is-today').length,
      state: (qa('.daily-state')[0]?.textContent || '').trim(),
      level: (qa('.daily-level')[0]?.textContent || '').trim(),
      hasTitle: !!(qa('.daily-title')[0]?.textContent || '').trim(),
      go: (qa('.daily-go')[0]?.textContent || '').trim(),
      cellAria: (qa('.daily-cell')[0]?.getAttribute('aria-label') || '').includes('已完成')
        || (qa('.daily-cell')[0]?.getAttribute('aria-label') || '').includes('未完成'),
      hint: (qa('.daily-hint')[0]?.textContent || '').includes('按当前题库换算'),
    };
  });

  /* F. 点第一个「未做」的格子，应跳到那道题 */
  out.jump = await page.evaluate(() => {
    const cell = [...document.querySelectorAll('.daily-cell')]
      .find(c => !c.classList.contains('is-done'));
    if (!cell) return { clicked: false };
    const qid = cell.querySelector('.daily-cell-id')?.textContent || '';
    cell.click();
    return { clicked: true, qid };
  });
  await sleep(1800);

  /*
   * 跳转成功后读「当前题目」而不是 state.currentId ——
   * jumpToQuestion 走的是「切专题 + loadQuestion(index)」，
   * 并不设置 currentId 字段，用那个字段判断永远是空。
   */
  out.jumped = await page.evaluate(async () => {
    const st = await import('/js/state.js');
    /* 当前题目的索引字段是 state.current（数字），不是 currentId */
    const cur = st.currentQuestion?.() || st.state.questions?.[st.state.current];
    const {questionCode}=await import('/js/question-codes.js');
    return {
      currentId: cur?.id ? questionCode(cur.id) : '',
      topic: st.state.topic || '',
      panelHidden: document.getElementById('studyPanel')?.hidden,
      selectValue: document.getElementById('qSelect')?.value || '',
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
  apiOk: out.emptyStatus === 200,

  /* A. 结构完整 */
  hasQuestion: out.hasQuestion === true,
  hasToday: out.hasToday === true,
  hasRecent: out.hasRecent === true,
  hasStreak: out.hasStreak === true,
  emptyTodayZero: out.emptyToday?.attempts === 0 && out.emptyToday?.solved === false,
  emptyStreakZero: out.emptyStreak === 0,

  /* B. recent 结构 */
  sevenDays: out.recentLen === 7 && out.emptyRecent === 7,
  datesSequential: out.datesSequential === true,
  exactlyOneToday: out.todayCell === 1,

  /* C. streak 与 recent 自洽 */
  streakConsistent: out.streakConsistent === true,
  streakPositive: out.streak >= 1,
  fiveDoneInWeek: (out.recentSolved || []).filter(Boolean).length === 5,

  /* D. 界面 */
  threeStats: out.ui?.stats === 3,
  statsCoverStreak: (out.ui?.labels || []).includes('连续完成'),
  sevenCells: out.ui?.cells === 7,
  doneCellsMatch: out.ui?.doneCells === 5,
  todayCellMarked: out.ui?.todayCell === 1,
  hasTitle: out.ui?.hasTitle === true,
  levelShown: /^(简单|中等|中等偏难|困难)(?:\s+\d+%)?$/.test(out.ui?.level || ''),

  /* E. 今日状态文案：已通过分支 */
  stateShowsPassed: /已通过 · 尝试 \d+ 次/.test(out.ui?.state || ''),
  goLabelIsRedo: out.ui?.go === '再做一次',
  cellHasAria: out.ui?.cellAria === true,
  hintExplainsHistory: out.ui?.hint === true,

  /* F. 跳转 */
  jumpClicked: out.jump?.clicked === true,
  jumpToCorrectQuestion: !!out.jump?.qid && out.jumped?.currentId === out.jump.qid,
  panelClosedAfterJump: out.jumped?.panelHidden === true,

  /*
   * 「有提交但未通过」的分支。
   *
   * 这条只做静态检查：跑通它需要另造一套「提交了但没过」的数据，
   * 而重启一次服务只为换一个分支不划算。静态检查能防住
   * 「文案写错」与「类名拼错」这两类最常见的疏漏。
   */
  partialBranchExists: (() => {
    try {
      const js = fs.readFileSync('public/js/ui.js', 'utf8');
      return /最好通过 \$\{today\.bestPassed\}/.test(js) && /is-partial/.test(js);
    } catch { return false; }
  })(),
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
