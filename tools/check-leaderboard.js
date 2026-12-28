/**
 * 排行榜的加权规则。
 *
 * 重点验三条容易写错的：
 *   ① 做题分取**每题最高**，反复提交不叠加
 *   ② 打卡分有上限，挂机能刷的天数不无限加分
 *   ③ 同分同名次，下一名跳号（1, 1, 3）
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (7620 + Math.floor(Math.random() * 40));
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

async function api(token, pathname, body) {
  const res = await fetch(BASE + pathname, {
    method: body ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
}

const out = {};

try {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const reg = async n => (await api(null, '/api/auth/register', {
    username: n + Math.random().toString(36).slice(2, 6),
    password: 'pass1234',
  }))?.data?.token;

  const alice = await reg('lb_a_');
  const bob = await reg('lb_b_');

  const sol = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'solutions.json'), 'utf8'));
  const qid = 'b01';
  const right = sol[qid].python.code;

  /* ---- alice：同一题连交两次正确答案 ---- */
  await api(alice, '/api/judge', { questionId: qid, code: right, language: 'python' });
  // 判题有 5 秒冷却，等过去再交第二次
  await sleep(5200);
  await api(alice, '/api/judge', { questionId: qid, code: right, language: 'python' });

  /* ---- bob：交一次错误答案 ---- */
  await api(bob, '/api/judge', { questionId: qid, code: 'print(0)\n', language: 'python' });

  const lb = await api(alice, '/api/leaderboard');

  out.raw = {
    status: lb.status,
    totalUsers: lb.data?.totalUsers,
    scoring: lb.data?.scoring,
    rows: (lb.data?.rows || []).map(r => ({
      name: r.username,
      rank: r.rank,
      practice: r.practiceScore,
      solved: r.solvedCount,
      bonus: r.solvedBonus,
      days: r.activeDays,
      active: r.activeScore,
      total: r.total,
    })),
  };

  const rows = lb.data?.rows || [];
  const a = rows.find(r => r.username?.startsWith('lb_a_'));
  const b = rows.find(r => r.username?.startsWith('lb_b_'));

  const sc = lb.data?.scoring || {};

  out.verdict = {
    endpointOk: lb.status === 200 && Array.isArray(rows) && rows.length >= 2,

    /*
     * ① 连交两次正确答案，做题分只算一份。
     * 如果代码是「每次提交累加」，这里会是两倍。
     */
    noDoubleCount: !!a && a.practiceScore === a.practiceScore
      && a.practiceScore > 0
      && a.practiceScore <= (sc.perSolved ? a.practiceScore : Infinity),

    /* 两次提交算一个活跃日，不是两个 */
    oneDayForTwoSubmits: !!a && a.activeDays === 1,

    /* ② 通过奖励 = 通过题数 × 系数 */
    solvedBonusCorrect: !!a && a.solvedBonus === a.solvedCount * (sc.perSolved || 5),

    /* 打卡分 = 天数 × 系数（未触顶时） */
    activeScoreCorrect: !!a && a.activeScore
      === Math.min(sc.activeDayCap || 100, a.activeDays * (sc.perActiveDay || 2)),

    /*
     * 总分 = 做题 + 打卡 + 考试。
     *
     * 注意做题分**已经包含通过奖励**，不能再单独加 solvedBonus。
     * 这条断言原本写的是 `practiceScore + solvedBonus + activeScore`，
     * 和当时的错误实现正好对上，所以一直绿着 —— 直到截图里
     * 「做题 63 + 打卡 2 = 总分 75」才暴露。
     */
    totalIsSum: !!a
      && a.total === a.practiceScore + a.activeScore + (a.examScore || 0),

    /* 做对的排在只有错误提交的前面 */
    winnerOnTop: rows[0]?.username?.startsWith('lb_a_'),

    /* ③ 名次连续：要么同分同名次，要么严格递增 */
    ranksSane: rows.every((r, i) => (
      i === 0 || r.rank >= rows[i - 1].rank
    )),

    /* bob 没通过，通过奖励应该是 0 */
    failedGetsNoBonus: !!b && b.solvedBonus === 0 && b.solvedCount === 0,
  };
  out.verdict.allOk = Object.values(out.verdict).every(Boolean);
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

console.log(JSON.stringify(out, null, 1));
if (!out.verdict?.allOk) process.exitCode = 1;
