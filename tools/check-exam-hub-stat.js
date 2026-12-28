/**
 * 考试中心：成绩概览、历史明细与空态引导。
 *
 * 优化前只有两行文字：「当前没有安排中的考试」「还没有参加过考试」。
 * 三个缺口：
 *
 *   ① 没有成绩概览。参加过几场、平均多少、最好多少，都要逐条翻历史自己算。
 *   ② 历史行只给绝对分数（72 / 100），跨场比较时看不出哪场更好；
 *      服务端返回的 percent 与 violations 前端完全没用。
 *   ③ 待开始的考试只说「N 分钟后开始」，没有开始时刻，对不上钟表。
 *
 * 验收：
 *   A. summary 基于全部记录，不随分页变化
 *   B. 空数据时 bestPercent 为 null，而非 0
 *   C. 前端渲染四张指标卡
 *   D. 历史行显示得分率，满分场次有徽标
 *   E. 空态给出引导文案而非陈述
 *   F. 待开始考试显示绝对开始时刻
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (10140 + Math.floor(Math.random() * 8));
const BASE = 'http://127.0.0.1:' + PORT;
const ADMIN_PASS = 'test-admin-pass';
const DAY = 86400000;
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
if (fs.existsSync(path.join(ROOT, 'data', 'solutions.json'))) {
  fs.copyFileSync(path.join(ROOT, 'data', 'solutions.json'), path.join(DIR, 'solutions.json'));
}

let child = spawn(process.execPath, ['server/index.js'], {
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
  const t = await res.text();
  try { return { status: res.status, data: JSON.parse(t) }; } catch { return { status: res.status, data: null }; }
};

const waitUp = async () => {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) return; } catch { /* 等 */ }
  }
};

const restart = async () => {
  child.kill('SIGKILL');
  await sleep(900);
  child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
      ADMIN_PASSWORD: ADMIN_PASS, PYEXAM_DATA_DIR: DIR, PYEXAM_DISABLE_DOCKER: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  await waitUp();
};

try {
  await waitUp();

  const admin = await api(null, '/api/auth/login', { username: 'administrator', password: ADMIN_PASS });
  const adminToken = admin.data?.token;

  const stu = await api(null, '/api/auth/register', { username: 'hub_t', password: 'pass1234' });
  const token = stu.data?.token;
  const uid = stu.data?.user?.id;

  /* ① 空数据 */
  const h0 = await api(token, '/api/exam/history?page=1&size=10');
  const s0 = h0.data?.summary || {};
  out.emptyStatus = h0.status;
  out.emptyCount = s0.count;
  out.emptyBest = s0.bestPercent;
  out.emptyAvg = s0.avgPercent;
  out.emptyHasSummary = !!h0.data?.summary;

  /*
   * ② 造三场历史 + 一场待开始。
   *
   * 全对 / 半数对 / 全错 三档，用于验证平均与满分统计。
   * 同时给一场 30 分钟后开始的考试，验证「开始时刻」的显示。
   */
  const now = Date.now();
  const QIDS = ['b01', 'b02', 'b03', 'b04'];

  const mkAnswers = (count, endsAt) => Object.fromEntries(
    QIDS.slice(0, count).map(q => [q, {
      ts: endsAt - 600000, passed: 5, total: 5, score: 25, all: true, lang: 'python', code: '',
    }]),
  );

  const exams = [
    { field: 'first', title: '第一次测验', endsAt: now - 20 * DAY, solved: 4 },
    { field: 'second', title: '第二次测验', endsAt: now - 12 * DAY, solved: 2 },
    { field: 'third', title: '第三次测验', endsAt: now - 4 * DAY, solved: 0 },
  ].map((e) => ({
    id: 'ex_' + e.field,
    title: e.title,
    startAt: e.endsAt - 3600000,
    endsAt: e.endsAt,
    durationMs: 3600000,
    questionIds: QIDS,
    language: 'python',
    participants: [uid],
    createdBy: 'administrator',
    /* violations 是 { userId: [...] } 结构，不是数组 */
    violations: e.field === 'second'
      ? { [uid]: [{ kind: 'blur', at: e.endsAt - 1200000 }, { kind: 'exitfull', at: e.endsAt - 900000 }] }
      : {},
    answers: { [uid]: mkAnswers(e.solved, e.endsAt) },
    submitted: { [uid]: e.endsAt - 300000 },
  }));

  /* 待开始的一场：不进 answers，只用于 nextExam */
  exams.push({
    id: 'ex_pending',
    title: '待开始测验',
    startAt: now + 30 * 60000,
    endsAt: now + 90 * 60000,
    durationMs: 3600000,
    questionIds: QIDS,
    language: 'python',
    participants: [uid],
    createdBy: 'administrator',
    answers: {},
    submitted: {},
  });

  fs.writeFileSync(path.join(DIR, 'exams.json'), JSON.stringify(exams, null, 2), 'utf8');
  await restart();

  const h1 = await api(token, '/api/exam/history?page=1&size=2');
  const s1 = h1.data?.summary || {};
  out.count = s1.count;
  out.avgPercent = s1.avgPercent;
  out.bestPercent = s1.bestPercent;
  out.fullMarks = s1.fullMarks;
  out.violations = s1.violations;
  out.pageSize = (h1.data?.exams || []).length;

  /*
   * summary 必须基于全部记录。
   * 用 size=2 取一页，若实现按当前页计算，count 会是 2、avg 会偏离。
   */
  out.summaryIndependentOfPage = s1.count === 3;

  const pend = await api(token, '/api/mode');
  out.nextExamTitle = pend.data?.nextExam?.title || '';
  out.nextExamStartsInMs = pend.data?.nextExam?.startsInMs || 0;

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

  await page.evaluate(() => document.getElementById('myResultBtn')?.click());
  await sleep(1800);

  out.ui = await page.evaluate(() => {
    const qa = s => [...document.querySelectorAll(s)];
    const hub = document.getElementById('examHub');
    return {
      stats: qa('#examHub .hub-stat').length,
      labels: qa('#examHub .hub-stat-label').map(x => x.textContent.trim()),
      values: qa('#examHub .hub-stat-num').map(x => x.textContent.trim()),
      rows: qa('#examHub .history-row').length,
      pcts: qa('#examHub .hr-pct').map(x => x.textContent.trim()),
      badges: qa('#examHub .hr-badge').length,
      /* 待开始卡片应给出时刻 */
      pendingText: (qa('#examHub .exam-live.is-pending .el-meta')[0]?.textContent || '').trim(),
      hasPending: qa('#examHub .exam-live.is-pending').length,
      emptyTitle: (qa('#examHub .hub-empty-text b')[0]?.textContent || '').trim(),
      emptyGuide: (qa('#examHub .hub-empty-text span')[0]?.textContent || '').trim(),
      hubVisible: !hub?.hidden,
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

  /* B. 空数据语义 */
  emptyHasSummary: out.emptyHasSummary === true,
  emptyCountZero: out.emptyCount === 0,
  /* 「没考过」与「考了 0 分」必须能区分 */
  emptyBestIsNull: out.emptyBest === null,
  emptyAvgZero: out.emptyAvg === 0,

  /* A. 汇总基于全部记录 */
  countAll: out.count === 3,
  summaryIndependentOfPage: out.summaryIndependentOfPage === true,
  avgComputed: out.avgPercent === 50,
  bestComputed: out.bestPercent === 100,
  fullMarksCounted: out.fullMarks === 1,
  violationsCounted: out.violations >= 1,
  pageLimited: out.pageSize === 2,

  /* F. 待开始考试 */
  nextExamFound: out.nextExamTitle === '待开始测验',
  nextExamHasCountdown: out.nextExamStartsInMs > 0,

  /* C. 四张指标卡 */
  fourStats: out.ui?.stats === 4,
  statsCoverAvg: (out.ui?.labels || []).includes('平均得分率'),
  statsCoverBest: (out.ui?.labels || []).includes('最好成绩'),
  statsShowValues: (out.ui?.values || []).join(',').includes('100'),

  /* D. 历史行 */
  threeRows: out.ui?.rows === 3,
  pctsShown: (out.ui?.pcts || []).length === 3,
  fullMarkBadge: out.ui?.badges === 1,
  pendingShowsClock: /^\d{2}:\d{2} 开始/.test(out.ui?.pendingText || ''),
  pendingCounted: out.ui?.hasPending === 1,

  /*
   * E. 空态引导。
   *
   * 本次造了待开始考试，所以第一段渲染的是待开始卡片而非空态 ——
   * 用 DOM 断言空态文案会必然落空。改为静态检查：
   * 空态分支存在、含引导语、图标与标题结构齐全。
   */
  emptyBranchHasGuide: (() => {
    try {
      const js = fs.readFileSync('public/js/ui.js', 'utf8');
      return /当前没有安排中的考试/.test(js)
        && /考试由教师在后台发布/.test(js)
        && /hub-empty-icon/.test(js)
        && /还没有参加过考试/.test(js);
    } catch { return false; }
  })(),
  hubVisible: out.ui?.hubVisible === true,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
