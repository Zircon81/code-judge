/**
 * 管理员只监考、不参加：
 *   ① 考试期间管理员判题不被脱敏、不被记入考试作答
 *   ② 管理员的 /api/solution、/api/submissions 不被锁
 *   ③ 全班成绩里没有 administrator
 *   ④ 学生仍然受限（对照组）
 * 用法：node tools/check-admin-role.js
 */
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5021);
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'test-admin-pass';
const SOLVE = 'a, b = map(int, input().split())\nprint(a + b)';
const sleep = ms => new Promise(r => setTimeout(r, ms));

function client() {
  let cookie = '';
  return async (pathname, { method = 'GET', body } = {}) => {
    const headers = {};
    if (cookie) headers.Cookie = cookie;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(BASE + pathname, {
      method, headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const c of sc) {
      const kv = c.split(';')[0];
      if (kv.startsWith('pyexam_session=')) cookie = kv;
    }
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    return { status: res.status, data };
  };
}

await rm(DATA_TEST, { recursive: true, force: true });

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: PASS, PYEXAM_DATA_DIR: DATA_TEST,
  },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

const out = {};
try {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    if (/机考训练/.test(log)) break;
    if (child.exitCode !== null) break;
  }
  await sleep(700);

  const admin = client();
  const stu = client();
  await admin('/api/auth/login', { method: 'POST', body: { username: 'administrator', password: PASS } });
  await stu('/api/auth/register', { method: 'POST', body: { username: 'alice', password: 'pass1234' } });

  const started = await admin('/api/exam/start', {
    method: 'POST',
    body: { title: '监考测试', durationMs: 5 * 60 * 1000, questionIds: ['b01'] },
  });
  const examId = started.data?.exam?.id;
  out.started = started.status;

  // ① 管理员判题：不脱敏
  const adminJudge = await admin('/api/judge', { method: 'POST', body: { questionId: 'b01', code: SOLVE } });
  const c0 = adminJudge.data?.cases?.[0] || {};
  out.adminJudge = {
    status: adminJudge.status,
    visible: c0.visible,
    hasInput: c0.input !== undefined,
    hasExpected: c0.expected !== undefined,
    recordIsNull: adminJudge.data?.record === null,
  };

  // ② 管理员的答案与历史不受限
  out.adminSolution = (await admin('/api/solution/b01')).status;
  out.adminSubmissions = (await admin('/api/submissions?limit=5')).status;
  out.adminStatsLocked = (await admin('/api/stats')).data?.examLocked === true;

  // ④ 学生对照组
  const stuJudge = await stu('/api/judge', { method: 'POST', body: { questionId: 'b01', code: SOLVE } });
  out.studentJudge = {
    visible: (stuJudge.data?.cases?.[0] || {}).visible,
    hasInput: (stuJudge.data?.cases?.[0] || {}).input !== undefined,
  };
  out.studentSolution = (await stu('/api/solution/b01')).status;
  out.studentSubmissions = (await stu('/api/submissions')).status;

  // ③ 全班成绩里不该有 administrator
  const results = await admin('/api/admin/exams/' + examId + '/results');
  out.results = {
    status: results.status,
    students: (results.data?.rows || []).map(r => r.username),
    hasAdmin: (results.data?.rows || []).some(r => r.username === 'administrator'),
    aliceScore: (results.data?.rows || []).find(r => r.username === 'alice')?.score,
  };

  // 管理员历史里也不该有这场
  out.adminHistory = (await admin('/api/exam/history')).data?.total;

  // 收卷
  out.end = (await admin('/api/exam/end', { method: 'POST', body: {} })).status;
} catch (e) {
  out.fatal = e.message;
} finally {
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

console.log(JSON.stringify(out, null, 1));
