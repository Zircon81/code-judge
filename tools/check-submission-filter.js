/**
 * 提交列表筛选。
 *
 * 核心不是「能筛」，而是**筛的范围是全量**：
 * 列表只取最近 50 条，如果先截断再筛，
 * 「最近 50 条之外的那条」永远筛不出来 —— 而那恰恰是最需要找的。
 *
 * 所以造 120 条提交，把目标记录埋在最早的第 5 条。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (8960 + Math.floor(Math.random() * 10));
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
for (const f of ['exams.json', 'drafts.json']) {
  fs.writeFileSync(path.join(DATA_TEST, f), '[]', 'utf8');
}

/* 3 个用户，120 条提交；只有最早那条是 b99 且通过 */
const now = Date.now();
const users = [
  { id: 'u_a', username: 'alice', nickname: '爱丽丝', role: 'student', pw: 'x' },
  { id: 'u_b', username: 'bob', nickname: '鲍勃', role: 'student', pw: 'x' },
  { id: 'u_c', username: 'carol', nickname: '卡罗尔', role: 'student', pw: 'x' },
];
fs.writeFileSync(path.join(DATA_TEST, 'users.json'), JSON.stringify(users, null, 2), 'utf8');

const subs = [];
for (let i = 0; i < 120; i++) {
  const target = (i === 119);   // 最后生成 = 时间最早
  subs.push({
    id: 's' + i,
    ts: now - i * 60 * 1000,
    /* 目标记录属于 alice，题号 b99，通过 */
    userId: target ? 'u_a' : users[i % 3].id,
    questionId: target ? 'b99' : 'b0' + (i % 5),
    passed: target ? 4 : 1,
    total: 4,
    score: target ? 100 : 20,
    all: target,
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
const api = async (token, p) => {
  const res = await fetch(BASE + p, {
    headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}) },
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
};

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
  const token = login?.token;

  /* ① 无筛选：默认 50 条 */
  const plain = await api(token, '/api/admin/submissions?limit=50');
  out.plain = { status: plain.status, count: (plain.data || []).length };

  /* ② 按题号 b99 —— 它在第 120 条，不在最近 50 条里 */
  const byQ = await api(token, '/api/admin/submissions?limit=50&questionId=b99');
  out.byQuestion = {
    count: (byQ.data || []).length,
    ids: (byQ.data || []).map(x => x.questionId),
  };

  /* ③ 按结果：仅未通过（119 条，取前 50） */
  const byFail = await api(token, '/api/admin/submissions?limit=50&result=fail');
  out.byFail = {
    count: (byFail.data || []).length,
    allFailed: (byFail.data || []).every(x => !x.all),
  };

  /* ④ 仅通过：只有那一条 */
  const byPass = await api(token, '/api/admin/submissions?limit=50&result=all');
  out.byPass = {
    count: (byPass.data || []).length,
    allPassed: (byPass.data || []).every(x => x.all),
  };

  /* ⑤ 按人（昵称）：爱丽丝只有 1 条目标记录 + 若干普通记录 */
  const byNick = await api(token, '/api/admin/submissions?limit=200&user=' + encodeURIComponent('爱丽丝'));
  out.byNickname = {
    count: (byNick.data || []).length,
    allAlice: (byNick.data || []).every(x => x.userId === 'u_a'),
    includesB99: (byNick.data || []).some(x => x.questionId === 'b99'),
  };

  /* ⑥ 按账号 */
  const byAcct = await api(token, '/api/admin/submissions?limit=200&user=bob');
  out.byAccount = {
    count: (byAcct.data || []).length,
    allBob: (byAcct.data || []).every(x => x.userId === 'u_b'),
  };

  /* ⑦ 组合：alice + b99 + 通过 */
  const combo = await api(token,
    '/api/admin/submissions?limit=50&user=alice&questionId=b99&result=all');
  out.combo = { count: (combo.data || []).length };

  /* ⑧ 筛不到 → 空数组而不是报错 */
  const none = await api(token, '/api/admin/submissions?limit=50&user=不存在的名字');
  out.none = { status: none.status, count: (none.data || []).length };
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  ok: out.plain?.status === 200,

  /* 默认只返回 50 条 —— 这正是不在客户端筛的理由 */
  plainCappedAt50: out.plain?.count === 50,

  /* 核心：b99 埋在 120 条里的最早位置，仍能被筛出来 */
  findsBeyondWindow: out.byQuestion?.count === 1,
  filtersByQuestionId: out.byQuestion?.ids?.[0] === 'b99',

  filtersByResult: out.byFail?.allFailed === true && out.byFail?.count === 50,
  filtersByPass: out.byPass?.count === 1 && out.byPass?.allPassed === true,

  filtersByNickname: out.byNickname?.allAlice === true,
  nicknameHitsTarget: out.byNickname?.includesB99 === true,
  filtersByAccount: out.byAccount?.allBob === true,

  comboNarrows: out.combo?.count === 1,

  emptyIsArray: out.none?.status === 200 && out.none?.count === 0,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
