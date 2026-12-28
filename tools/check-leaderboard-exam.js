/**
 * 排行榜的两个新维度：考试分、时区口径。
 *
 * ① 考试分：只算已结束的考试、只算全过的题、打五折并封顶。
 * ② 时区：同一时刻在不同时区属于不同的「天」，打卡天数不能按服务器算。
 */
import { dayKey, SCORING } from '../server/leaderboard.js';

const out = {};

/* ---------------- ① 时区口径 ---------------- */

/*
 * 取一个确定的时刻来验。
 *
 * 2026-03-10T16:30:00Z 在 UTC+8 是 3 月 11 日 00:30，在 UTC-5 是 3 月 10 日 11:30。
 * 同一份提交，两边应该算成不同的日期 —— 这正是「按服务器时区算」会出错的地方。
 */
const TS = Date.UTC(2026, 2, 10, 16, 30, 0);

out.tz = {
  /* getTimezoneOffset() 的语义：UTC+8 返回 -480 */
  utc8: dayKey(TS, -480),    // 3 月 11 日
  utc0: dayKey(TS, 0),       // 3 月 10 日
  utc5: dayKey(TS, 300),     // 3 月 10 日
  utc12: dayKey(TS, -720),   // 3 月 11 日
};

/* 缺省（老记录没有 tzOffset）应回退到服务器时区，不报错 */
out.tz.missing = dayKey(TS);

/* 非法输入不能抛 */
out.tz.bad = (() => {
  try { return dayKey(NaN, 0); } catch { return 'THREW'; }
})();

out.tzVerdict = {
  /* 同一个时刻，UTC+8 和 UTC0 应该落在不同的天 */
  crossesDate: out.tz.utc8 !== out.tz.utc0,
  utc8IsNextDay: out.tz.utc8 === '2026-03-11',
  utc0IsSameDay: out.tz.utc0 === '2026-03-10',
  /* 更东的时区（UTC+12）同样是第二天 */
  utc12NextDay: out.tz.utc12 === '2026-03-11',
  /* 非法时间戳返回空串而不是抛异常 */
  badIsSafe: out.tz.bad === '',
};

/* ---------------- ② 计分常量 ---------------- */

out.scoring = {
  perSolved: SCORING.perSolved,
  perActiveDay: SCORING.perActiveDay,
  activeDayCap: SCORING.activeDayCap,
  examFactor: SCORING.examFactor,
  examCap: SCORING.examCap,
};

out.scoringVerdict = {
  /* 考试分必须打折且有上限，否则和做题分双重计分 */
  examDiscounted: SCORING.examFactor > 0 && SCORING.examFactor < 1,
  examCapped: SCORING.examCap > 0 && SCORING.examCap < 1000,
  activeCapped: SCORING.activeDayCap > 0,
};

/* ---------------- ③ 端到端：考试分真的加进去了 ---------------- */

/*
 * 走真实接口太慢（要建考、发布、交卷），这里直接调 buildLeaderboard，
 * 用测试数据目录 —— 能验证「读 exams.json 并计分」这段逻辑。
 */
const { spawn } = await import('node:child_process');
const { createRequire } = await import('node:module');
const fs = await import('node:fs');
const path = await import('node:path');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (7740 + Math.floor(Math.random() * 40));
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

try {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const reg = async () => (await api(null, '/api/auth/register', {
    username: 'tz_' + Math.random().toString(36).slice(2, 6),
    password: 'pass1234',
  }))?.data?.token;

  const u = await reg();

  /* 交了两次，但带上不同的时区偏移 —— 服务端要把它们记下来 */
  await api(u, '/api/judge', {
    questionId: 'b01',
    code: 'print(0)\n',
    language: 'python',
    tzOffset: -480,
  });

  const subs = await api(u, '/api/submissions');
  const rows = Array.isArray(subs.data) ? subs.data : (subs.data?.rows || []);

  out.endToEnd = {
    submissionCount: rows.length,
    /* 字段真的落到盘上了吗 */
    tzStored: rows.some(r => r.tzOffset === -480),
    boardOk: false,
  };

  const lb = await api(u, '/api/leaderboard');
  out.endToEnd.boardOk = lb.status === 200 && Array.isArray(lb.data?.rows);
  out.endToEnd.examFieldPresent = (lb.data?.rows || []).every(
    r => typeof r.examScore === 'number',
  );
  out.endToEnd.scoringEchoed = !!lb.data?.scoring?.examFactor;

  /*
   * 伪造一场「已结束、该用户全过」的考试，验考试分真的算进去了。
   *
   * 只验「字段是数字」没意义 —— 永远返回 0 也是数字。
   */
  const me = await api(u, '/api/auth/me');
  const myId = me.data?.user?.id || me.data?.id;

  if (myId) {
    /* b01 的分值从题库里取，避免写死 */
    const bank = JSON.parse(fs.readFileSync(path.join(DATA_TEST, 'questions.json'), 'utf8'));
    const list = Array.isArray(bank) ? bank : bank.questions;
    const b01 = list.find(q => q.id === 'b01');
    const b01Score = Number(b01?.score) || 0;

    const examFile = path.join(DATA_TEST, 'exams.json');
    const exams = [
      {
        id: 'exam_test_1',
        title: '测试考试',
        questionIds: ['b01'],
        startAt: Date.now() - 3600000,
        endsAt: Date.now() - 600000,
        durationMs: 3600000,
        createdBy: 'admin',
        createdAt: Date.now() - 4000000,
        /* all: true 表示这道题全过 */
        answers: { [myId]: { b01: { passed: 4, total: 4, all: true } } },
        submitted: { [myId]: Date.now() - 900000 },
        violations: {},
      },
        /* 进行中的考试不该计入：成绩还会变 */
      {
        id: 'exam_live',
        title: '进行中的考试',
        questionIds: ['b01'],
        startAt: Date.now() - 60000,
        endsAt: Date.now() + 3600000,
        durationMs: 3600000,
        createdBy: 'admin',
        createdAt: Date.now() - 120000,
        answers: { [myId]: { b01: { passed: 4, total: 4, all: true } } },
        submitted: {},
        violations: {},
      },
    ];
    fs.writeFileSync(examFile, JSON.stringify(exams, null, 2), 'utf8');

    const lb2 = await api(u, '/api/leaderboard');
    const mine = (lb2.data?.rows || []).find(r => r.username && r.username.startsWith('tz_'));

    out.examScoring = {
      b01Score,
      examRaw: mine?.examRaw,
      examScore: mine?.examScore,
      examCount: mine?.examCount,
      expected: Math.min(
        SCORING.examCap,
        Math.round(b01Score * SCORING.examFactor),
      ),
    };
  }
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

out.e2eVerdict = {
  tzPersisted: out.endToEnd?.tzStored === true,
  boardHasExamField: out.endToEnd?.examFieldPresent === true,
  scoringInResponse: out.endToEnd?.scoringEchoed === true,

  /*
   * 考试分真的算进去了。
   *
   * 三件事一起验：
   *   · examRaw 等于题目分值（说明读到了 exams.json 且认了 all: true）
   *   · examScore 等于打折后的值
   *   · examCount 是 1 —— 进行中那场**不该**被计入
   */
  examCounted: out.examScoring
    ? out.examScoring.examRaw === out.examScoring.b01Score
      && out.examScoring.examScore === out.examScoring.expected
      && out.examScoring.examCount === 1
    : false,
};

out.verdict = {
  ...out.tzVerdict,
  ...out.scoringVerdict,
  ...out.e2eVerdict,
};
out.verdict.allOk = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allOk) process.exitCode = 1;
