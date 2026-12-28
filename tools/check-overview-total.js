/**
 * 后台概览的统计口径必须是全量。
 *
 * 之前「提交总数 / 通过次数 / 今日 / 通过率」都是从「最近 200 条」算的，
 * 提交一多，面板上的数字就停住不动 —— 看起来像页面不刷新，
 * 实际是被 `listSubmissions(200)` 截断了。
 *
 * 这里直接造 250 条提交，一眼就能看出是 250 还是 200。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (8860 + Math.floor(Math.random() * 10));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const ADMIN_PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}
fs.writeFileSync(path.join(DATA_TEST, 'exams.json'), '[]', 'utf8');
fs.writeFileSync(path.join(DATA_TEST, 'users.json'), '[]', 'utf8');

/*
 * 造 250 条提交：300 条里前 100 条通过（all: true），后 150 条不通过。
 * 全量通过次数应是 100；如果面板显示 80（200 条里的比例）就说明还在截断。
 */
const TOTAL = 250;
const PASS = 100;
const now = Date.now();

const subs = [];
for (let i = 0; i < TOTAL; i++) {
  const passed = i < PASS;
  subs.push({
    id: 's' + i.toString(36),
    ts: now - i * 60 * 1000,          // 每条隔一分钟
    userId: 'u' + (i % 3),
    questionId: 'b0' + (i % 5),
    passed: passed ? 4 : 1,
    total: 4,
    score: passed ? 100 : 20,
    all: passed,
    ms: 200,
    codeLength: 10,
    scope: 'practice',
    runs: 1,
  });
}
fs.writeFileSync(path.join(DATA_TEST, 'submissions.json'), JSON.stringify(subs, null, 2), 'utf8');

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: ADMIN_PASS,
    PYEXAM_DATA_DIR: DATA_TEST,
    PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});

const out = {};

try {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const login = await fetch(BASE + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'administrator', password: ADMIN_PASS }),
  }).then(r => r.json()).catch(() => null);

  const r = await fetch(BASE + '/api/admin/overview', {
    headers: { Authorization: 'Bearer ' + login?.token },
  });
  const d = await r.json().catch(() => null);

  out.status = r.status;
  out.seeded = { total: TOTAL, pass: PASS };

  out.overview = {
    submissionCount: d?.submissionCount,
    solvedCount: d?.solvedCount,
    solvedQuestionCount: d?.solvedQuestionCount,
    todayCount: d?.todayCount,
    weekCount: d?.weekCount,
    activeUsers: d?.activeUsers,
    passRate: d?.passRate,
  };
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  ok: out.status === 200,

  /*
   * 核心：250 条全算进来了。
   *
   * 判定依据是「大于 200」而不是「等于 250」——
   * 万一以后上限调整，这条仍然能抓住「被截断」这个错误。
   */
  countsAllSubmissions: (out.overview?.submissionCount ?? 0) > 200,

  /* 通过次数也是全量：100 次，不是 200 条里的那部分 */
  countsAllPasses: out.overview?.solvedCount === PASS,

  /* 通过率 = 100 / 250 = 40% */
  passRateIsTotal: out.overview?.passRate === Math.round((PASS / TOTAL) * 100),

  /* 3 个不同 userId 在 7 天内都有提交 */
  activeUsersIsThree: out.overview?.activeUsers === 3,

  /* 250 条都在最近 7 天内（每条隔 1 分钟，共约 4 小时） */
  weekCountIsAll: out.overview?.weekCount === TOTAL,

  todayCountIsAll: out.overview?.todayCount === TOTAL,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
