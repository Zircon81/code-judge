/**
 * 昵称：注册填写、每月一改、老数据回填、榜单显示。
 *
 * 重点验三件容易做错的事：
 *   ① 昵称留空要回退成用户名，不能是空字符串
 *   ② 一个月内第二次修改要被拒，且**不能把昵称改掉**
 *   ③ 排行榜返回的是昵称，不是用户名
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (7980 + Math.floor(Math.random() * 20));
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

/*
 * 预置一个「老用户」：没有 nickname 字段，模拟这次改动之前的数据。
 */
const legacy = {
  id: 'u_legacy',
  username: 'laoyonghu',
  role: 'student',
  createdAt: Date.now() - 90 * 86400000,
  lastLoginAt: null,
};
fs.writeFileSync(path.join(DATA_TEST, 'users.json'), JSON.stringify([legacy], null, 2), 'utf8');
fs.writeFileSync(path.join(DATA_TEST, 'submissions.json'), '[]', 'utf8');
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
const rnd = () => Math.random().toString(36).slice(2, 6);

try {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  /* ① 注册时带昵称 */
  const withNick = await api(null, '/api/auth/register', {
    username: 'nick_a_' + rnd(),
    password: 'pass1234',
    nickname: '小明',
  });
  out.registered = {
    status: withNick.status,
    nickname: withNick.data?.user?.nickname,
    username: withNick.data?.user?.username,
  };
  const tokenA = withNick.data?.token;

  /* ② 注册时留空：昵称应回退成用户名 */
  const userName = 'nick_b_' + rnd();
  const noNick = await api(null, '/api/auth/register', {
    username: userName,
    password: 'pass1234',
    nickname: '',
  });
  out.fallback = {
    status: noNick.status,
    nickname: noNick.data?.user?.nickname,
    username: noNick.data?.user?.username,
  };

  /* ③ 改昵称：第一次应该成功 */
  const first = await api(tokenA, '/api/auth/nickname', { nickname: '小明同学' });
  out.rename = {
    status: first.status,
    nickname: first.data?.user?.nickname,
  };

  /* ④ 立刻再改：应被拒（一个月一次），且昵称保持不变 */
  const second = await api(tokenA, '/api/auth/nickname', { nickname: '第三个名字' });
  const after = await api(tokenA, '/api/auth/me');
  out.cooldown = {
    status: second.status,
    error: second.data?.error || '',
    days: second.data?.days,
    /* 被拒后昵称必须还是上一次那个 */
    stays: after.data?.user?.nickname || after.data?.nickname,
  };

  /* ⑤ 非法昵称 */
  const bad = await api(tokenA, '/api/auth/nickname', { nickname: 'a'.repeat(30) });
  out.invalid = { status: bad.status };

  /* ⑤.5 昵称唯一性 */
  const dupTries = {};

  /* 注册时撞名 */
  const dupReg = await api(null, '/api/auth/register', {
    username: 'dup_a_' + rnd(),
    password: 'pass1234',
    nickname: '小明同学',
  });
  dupTries.registerDup = { status: dupReg.status, error: dupReg.data?.error || '' };

  /* 注册时撞「还没设过昵称、展示名等于用户名」的人 */
  const legacyName = 'laoyonghu';
  const dupReg2 = await api(null, '/api/auth/register', {
    username: 'dup_b_' + rnd(),
    password: 'pass1234',
    nickname: legacyName,
  });
  dupTries.registerDupLegacy = { status: dupReg2.status };

  /* 改昵称时撞别人 */
  const dupRen = await api(tokenA, '/api/auth/nickname', { nickname: 'laoyonghu' });
  dupTries.renameDup = { status: dupRen.status, error: dupRen.data?.error || '' };

  /* 改成自己的名字（大小写不同）不该被自己挡住 */
  const selfCase = await api(tokenA, '/api/auth/nickname', { nickname: '小明同学' });
  dupTries.selfSame = { status: selfCase.status };

  out.dup = dupTries;

  /* ⑥ 老用户：启动时应该被回填成用户名 */
  const usersFile = path.join(DATA_TEST, 'users.json');
  const saved = JSON.parse(fs.readFileSync(usersFile, 'utf8'));
  const legacySaved = (Array.isArray(saved) ? saved : saved.users || [])
    .find(u => u.id === 'u_legacy');

  out.backfill = {
    nickname: legacySaved?.nickname,
    username: legacySaved?.username,
  };

  /* ⑦ 排行榜显示昵称 */
  const lb = await api(tokenA, '/api/leaderboard');
  const rows = lb.data?.rows || [];
  const mine = rows.find(r => r.nickname === '小明同学');

  out.board = {
    status: lb.status,
    hasNicknameField: rows.every(r => typeof r.nickname === 'string'),
    mineShownAsNickname: !!mine,
    /* 用户名仍然返回，但不该出现在界面上 */
    usernameStillPresent: !!mine?.username,
  };

  /*
   * ⑦.5 成绩单也用昵称。
   *
   * 造一场已结束的考试，管理员拉 results 接口，
   * 确认考生列是 nickname 而不是 username。
   */
  const adminLogin = await api(null, '/api/auth/login', {
    username: 'administrator',
    password: 'test-admin-pass',
  });
  const adminToken = adminLogin.data?.token;

  if (adminToken) {
    const bank = JSON.parse(fs.readFileSync(path.join(DATA_TEST, 'questions.json'), 'utf8'));
    const qlist = Array.isArray(bank) ? bank : bank.questions;
    const q0 = qlist[0];

    /* 找出刚才注册的两个人的 id */
    const savedUsers = JSON.parse(fs.readFileSync(path.join(DATA_TEST, 'users.json'), 'utf8'));
    const allUsers = Array.isArray(savedUsers) ? savedUsers : savedUsers.users || [];
    const nickman = allUsers.find(u => u.nickname === '小明同学');

    const examFile = path.join(DATA_TEST, 'exams.json');
    fs.writeFileSync(examFile, JSON.stringify([{
      id: 'exam_nick',
      title: '昵称测试考试',
      questionIds: [q0.id],
      startAt: Date.now() - 3600000,
      endsAt: Date.now() - 600000,
      durationMs: 3600000,
      createdBy: 'admin',
      createdAt: Date.now() - 4000000,
      answers: nickman ? { [nickman.id]: { [q0.id]: { passed: 4, total: 4, all: true } } } : {},
      submitted: nickman ? { [nickman.id]: Date.now() - 900000 } : {},
      violations: {},
    }], null, 2), 'utf8');

    const res = await api(adminToken, '/api/admin/exams/exam_nick/results');
    const r0 = (res.data?.rows || [])[0];

    out.report = {
      status: res.status,
      hasNickname: typeof r0?.nickname === 'string',
      nicknameValue: r0?.nickname,
      /* 老字段不该再返回，否则调用方可能继续用错的那个 */
      hasUsernameField: Object.prototype.hasOwnProperty.call(r0 || {}, 'username'),
    };
  }
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

out.verdict = {
  /* 注册带昵称 */
  registerTakesNickname: out.registered?.status === 200
    && out.registered?.nickname === '小明'
    && out.registered?.username !== '小明',

  /* 留空回退用户名 */
  blankFallsBackToUsername: out.fallback?.nickname === out.fallback?.username
    && !!out.fallback?.nickname,

  /* 第一次改成功 */
  renameWorks: out.rename?.status === 200 && out.rename?.nickname === '小明同学',

  /* 一个月内第二次被拒，且昵称没被改掉 */
  cooldownBlocks: out.cooldown?.status === 429,
  cooldownKeepsOldName: out.cooldown?.stays === '小明同学',
  /* 拒绝时要告诉用户还剩几天，否则只会以为坏了 */
  cooldownReportsDays: Number(out.cooldown?.days) > 0,

  /* 超长昵称被拒 */
  invalidRejected: out.invalid?.status === 400,

  /* 老用户回填 */
  legacyBackfilled: out.backfill?.nickname === out.backfill?.username
    && !!out.backfill?.nickname,

  /* 榜单用昵称 */
  boardUsesNickname: out.board?.status === 200
    && out.board?.hasNicknameField === true
    && out.board?.mineShownAsNickname === true,

  /*
   * 昵称唯一。
   *
   * 三条一起验：注册撞名要拒、改昵称撞名要拒、
   * 但「改成自己现在的名字」不能被自己挡住。
   * 只验前两条的话，一个把自己也排除在外的错误实现照样能通过，
   * 表现是「每次改昵称都提示已占用」。
   */
  dupRejectedOnRegister: out.dup?.registerDup?.status === 409
    && /昵称/.test(out.dup?.registerDup?.error || ''),
  dupRejectedOnRename: out.dup?.renameDup?.status === 409,
  /* 撞的是「没设过昵称、展示名=用户名」的人，也要算 */
  dupChecksLegacyNames: out.dup?.registerDupLegacy?.status === 409,
  selfNotBlocked: out.dup?.selfSame?.status === 200,

  /*
   * 成绩单显示昵称。
   *
   * 只验「有 nickname 字段」不够 —— 同时验旧的 username 字段已经不再返回，
   * 否则调用方可能继续读那个错的字段，改了等于没改。
   */
  reportUsesNickname: out.report?.status === 200
    && out.report?.hasNickname === true
    && out.report?.nicknameValue === '小明同学'
    && out.report?.hasUsernameField === false,
};
out.verdict.allOk = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allOk) process.exitCode = 1;
