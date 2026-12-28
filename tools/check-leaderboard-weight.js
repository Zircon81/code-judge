/**
 * 做题分的难度加权。
 *
 * 要验的核心：同样做对一道题，难点的那道应该更值钱。
 * 只验「分数是数字」没意义 —— 不加权也是数字。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { LEVEL_FACTOR } from '../server/leaderboard.js';

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (7800 + Math.floor(Math.random() * 40));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'solutions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}

const out = {};

/* ---- 先看题库里三种难度各有哪些题，挑原始分相同的来对比 ---- */
const bank = JSON.parse(fs.readFileSync(path.join(DATA_TEST, 'questions.json'), 'utf8'));
const list = Array.isArray(bank) ? bank : bank.questions;

const pick = level => list.find(q => q.level === level && (q.tests || []).length);

const easyQ = pick('简单');
const midQ = pick('中等');
const hardQ = pick('困难');

out.picked = {
  easy: easyQ ? { id: easyQ.id, score: easyQ.score, level: easyQ.level } : null,
  mid: midQ ? { id: midQ.id, score: midQ.score, level: midQ.level } : null,
  hard: hardQ ? { id: hardQ.id, score: hardQ.score, level: hardQ.level } : null,
};

/* ---- 造三个用户：各做对一道题，但难度不同 ---- */
const USERS = [
  { id: 'u_easy', username: 'easy_user', role: 'student' },
  { id: 'u_mid', username: 'mid_user', role: 'student' },
  { id: 'u_hard', username: 'hard_user', role: 'student' },
];

const now = Date.now();

const DAY = 86400000;

const subs = [
  /* 三人都拿满分，原始分等于题目分值 */
  { id: 's1', ts: now - 3000, userId: 'u_easy', questionId: easyQ.id, passed: 4, total: 4, score: Number(easyQ.score), all: true, scope: 'practice', tzOffset: -480 },
  { id: 's2', ts: now - 2000, userId: 'u_mid', questionId: midQ.id, passed: 4, total: 4, score: Number(midQ.score), all: true, scope: 'practice', tzOffset: -480 },
  { id: 's3', ts: now - 1000, userId: 'u_hard', questionId: hardQ.id, passed: 4, total: 4, score: Number(hardQ.score), all: true, scope: 'practice', tzOffset: -480 },

  /*
   * 两条超窗口的老提交。
   *
   * 同题、低分 —— 不会改变 bestByQuestion（取最高），
   * 只用来验「活跃天数是否只算最近 N 天」。
   */
  { id: 'old1', ts: now - 120 * DAY, userId: 'u_easy', questionId: easyQ.id, passed: 1, total: 4, score: 1, all: false, scope: 'practice', tzOffset: -480 },
  { id: 'old2', ts: now - 80 * DAY, userId: 'u_hard', questionId: hardQ.id, passed: 1, total: 4, score: 1, all: false, scope: 'practice', tzOffset: -480 },
];

fs.writeFileSync(path.join(DATA_TEST, 'users.json'), JSON.stringify(USERS, null, 2), 'utf8');
fs.writeFileSync(path.join(DATA_TEST, 'submissions.json'), JSON.stringify(subs, null, 2), 'utf8');
fs.writeFileSync(path.join(DATA_TEST, 'exams.json'), '[]', 'utf8');

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: 'test-admin-pass',
    PYEXAM_DATA_DIR: DATA_TEST,
    PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});

try {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  /* 排行榜要登录，随便注册一个看客 */
  const reg = await (await fetch(BASE + '/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: 'viewer_' + Math.random().toString(36).slice(2, 6),
      password: 'pass1234',
    }),
  })).json();

  const res = await fetch(BASE + '/api/leaderboard', {
    headers: { Authorization: 'Bearer ' + reg.token },
  });
  const data = await res.json();

  const rows = Array.isArray(data?.rows) ? data.rows : [];
  const byName = new Map(rows.map(r => [r.username, r]));

  const e = byName.get('easy_user');
  const m = byName.get('mid_user');
  const h = byName.get('hard_user');

  out.rows = [e, m, h].filter(Boolean).map(r => ({
    name: r.username,
    raw: r.practiceRaw,
    weighted: r.practiceScore,
    activeDays: r.activeDays,
    activeScore: r.activeScore,
    total: r.total,
    rank: r.rank,
  }));

  out.windowDays = data?.scoring?.activeWindowDays;

  out.factorEchoed = data?.scoring ? Object.keys(LEVEL_FACTOR).length : 0;

  /*
   * 关键对比：三人的原始分各不相同（10/25/45 之类），
   * 加权后差距应该**比原始分差距更大**。
   */
  const ratio = (a, b) => (a && b && b > 0 ? a / b : 0);

  out.ratios = {
    rawEasyToHard: ratio(e?.practiceRaw, h?.practiceRaw),
    weightedEasyToHard: ratio(e?.practiceScore, h?.practiceScore),
  };
} catch (err) {
  out.fatal = err.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const e = out.rows?.find(r => r.name === 'easy_user');
const m = out.rows?.find(r => r.name === 'mid_user');
const h = out.rows?.find(r => r.name === 'hard_user');

out.verdict = {
  /* 三个用户都在榜上 */
  allPresent: !!e && !!m && !!h,

  /*
   * 加权后分数高于原始分 —— 说明系数真的乘上去了。
   *
   * 注意：做题分现在**包含通过奖励（每通过一题 +5）**，
   * 所以简单题（系数 1）也会比原始分高 5，不再是相等关系。
   * 一开始我把断言写成 `weighted === raw`，合并后就失败了 ——
   * 是断言没跟上规则变化，不是代码错。
   */
  hardBoosted: !!h && h.weighted > h.raw,
  midBoosted: !!m && m.weighted > m.raw,
  easyGetsBonusOnly: !!e && e.weighted === e.raw + 5,

  /*
   * 加权后「简单 / 困难」的比值被**拉小**了。
   *
   * 注意方向：这个比值是「易 ÷ 难」，
   * 难题得分涨上去之后，比值应该下降 —— 一开始我写成 `>`，方向反了。
   *
   * 只验 hardBoosted 的话，把简单题也乘 1.5 同样能通过 ——
   * 那等于整体放大，没有体现「难度差异」。必须看比值变化。
   */
  gapWidened: out.ratios.weightedEasyToHard < out.ratios.rawEasyToHard,

  /* 难度系数表齐全：三档都有 */
  factorsComplete: Object.keys(LEVEL_FACTOR).length === 3
    && LEVEL_FACTOR['简单'] === 1
    && LEVEL_FACTOR['困难'] > LEVEL_FACTOR['中等'],

  /*
   * 打卡窗口。
   *
   * easy_user 有一条 120 天前的提交，hard_user 有一条 80 天前的 ——
   * 窗口是 50 天，两条都不该计入活跃天数，所以两人都应该是 1 天。
   *
   * 不加窗口限制的话，这里会是 2 天。
   */
  windowIsFiftyDays: out.windowDays === 50,
  oldSubmissionsIgnored: e?.activeDays === 1 && h?.activeDays === 1,
};
out.verdict.allOk = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allOk) process.exitCode = 1;
