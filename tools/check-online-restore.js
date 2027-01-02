/**
 * 不停服恢复。
 *
 * 验收路径：
 *   ① 造一份快照（一个班 + 一个学生）
 *   ② 恢复前改数据：删班级、注册新学生
 *   ③ 直接调 POST /api/admin/restore/apply —— 服务全程不重启
 *   ④ 恢复后：班级回来了、新学生没了、原学生还能登录、判题照常
 *   ⑤ 进程没重启（uptime 连续增长，没有归零）
 *   ⑥ 现有数据已归档，可手工退回
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const DIR = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9960 + Math.floor(Math.random() * 8));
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

/* 危险操作二次确认头（见 server/admin-guard.js）：测试以管理员身份操作时自动补齐 */
const adminDangerHeaders = (p, method, body) => {
  const m = (method || (body ? 'POST' : 'GET')).toUpperCase();
  if (!String(p).startsWith('/api/admin/')) return {};
  const path = String(p).split('?')[0];
  const reason = encodeURIComponent('regression test');
  const full = word => ({ 'X-Admin-Confirm': word, 'X-Admin-Reason': reason, 'X-Admin-Password': ADMIN_PASS });
  if (m === 'POST' && (/^\/api\/admin\/users\/[^/]+\/role$/.test(path) || path === '/api/admin/users/bulk')) return full('ROLE');
  if (m === 'POST' && /^\/api\/admin\/users\/[^/]+\/password$/.test(path)) return full('RESET');
  if (m === 'DELETE' && (/^\/api\/admin\/users\/[^/]+$/.test(path) || path === '/api/admin/users/bulk-delete')) return full('DELETE');
  if (m === 'POST' && path === '/api/admin/users/bulk-delete') return full('DELETE');
  if (m === 'POST' && path === '/api/admin/restore/apply') return full('RESTORE');
  if (m === 'POST' && path === '/api/admin/integrity/resign') return full('RESIGN');
  if (m === 'POST' && path === '/api/admin/security' && String(body?.action || '') === 'set-policy') return full('POLICY');
  if (m === 'DELETE' && /^\/api\/admin\/(classes|exams)\/[^/]+$/.test(path)) return { 'X-Admin-Confirm': 'DELETE', 'X-Admin-Reason': reason };
  return {};
};

const api = async (token, p, body, method) => {
  const res = await fetch(BASE + p, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...adminDangerHeaders(p, method, body) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  return { status: res.status, data, text };
};

const names = rows => (Array.isArray(rows) ? rows : []).map(r => r.name || r.username || '');

try {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const admin = await api(null, '/api/auth/login', { username: 'administrator', password: ADMIN_PASS });
  const adminToken = admin.data?.token;

  /* 进程身份：startedAt 与 pid 不变，才算「没重启」（uptime 在 /api/admin/system 里） */
  const sys0 = await api(adminToken, '/api/admin/system');
  out.uptimeBefore = sys0.data?.run?.uptimeMs || 0;
  out.startedAt = sys0.data?.run?.startedAt || 0;
  out.pidBefore = sys0.data?.run?.pid || 0;

  const a = await api(null, '/api/auth/register', { username: 'or_a', password: 'pass1234' });
  const cls = await api(adminToken, '/api/admin/classes', { name: '恢复前班级' });
  await api(adminToken, `/api/admin/classes/${cls.data?.id}/members`, {
    ids: [a.data?.user?.id], mode: 'add',
  });

  /* ① 造快照 */
  const snapRes = await fetch(BASE + '/api/admin/backup?mode=full&encrypted=0', {
    headers: { Authorization: 'Bearer ' + adminToken },
  });
  const snapshot = JSON.parse(await snapRes.text());
  out.snapshotFiles = Object.keys(snapshot.files || {}).length;

  /* ② 破坏现状：删班级、加一个新学生 */
  await api(adminToken, `/api/admin/classes/${cls.data?.id}`, null, 'DELETE');
  const b = await api(null, '/api/auth/register', { username: 'or_b', password: 'pass1234' });
  out.newUserRegistered = b.status === 200;

  const beforeUsers = names((await api(adminToken, '/api/admin/users')).data);
  out.hasBAfterChange = beforeUsers.includes('or_b');
  const beforeClasses = names((await api(adminToken, '/api/admin/classes')).data);
  out.classGoneAfterDelete = !beforeClasses.includes('恢复前班级');

  /* ③ 不停服恢复 */
  const t0 = Date.now();
  const applied = await api(adminToken, '/api/admin/restore/apply', { snapshot });
  out.applyMs = Date.now() - t0;
  out.applyStatus = applied.status;
  out.applyOk = applied.data?.ok === true;
  out.written = applied.data?.written || [];
  out.archive = applied.data?.archive || '';
  out.hasWrittenUsers = out.written.includes('users.json');
  out.hasWrittenClasses = out.written.includes('classes.json');
  out.drainMs = applied.data?.drainMs;

  /* ④ 数据回到快照状态 */
  const afterUsers = names((await api(adminToken, '/api/admin/users')).data);
  out.bGoneAfterRestore = !afterUsers.includes('or_b');
  out.aStillThere = afterUsers.includes('or_a');

  const afterClasses = names((await api(adminToken, '/api/admin/classes')).data);
  out.classRestored = afterClasses.includes('恢复前班级');

  /* 原学生还能登录 —— 口令哈希也在快照里 */
  const aLogin = await api(null, '/api/auth/login', { username: 'or_a', password: 'pass1234' });
  out.aCanLogin = aLogin.status === 200;

  /* 新学生登不上 —— 它的账号已随恢复消失 */
  const bLogin = await api(null, '/api/auth/login', { username: 'or_b', password: 'pass1234' });
  out.bCannotLogin = bLogin.status !== 200;

  /* ⑤ 进程没重启 */
  const sys1 = await api(adminToken, '/api/admin/system');
  out.uptimeAfter = sys1.data?.run?.uptimeMs || 0;
  out.pidAfter = sys1.data?.run?.pid || 0;
  out.sameProcess = !!out.startedAt
    && sys1.data?.run?.startedAt === out.startedAt
    && sys1.data?.run?.pid === out.pidBefore;
  out.uptimeGrew = out.uptimeAfter > out.uptimeBefore;

  /* ⑥ 服务仍可用：判题照常 */
  const st = await api(null, '/api/auth/register', { username: 'or_c', password: 'pass1234' });
  const judge = await api(st.data?.token, '/api/judge', {
    code: 'a,b=map(int,input().split())\nprint(a+b)', questionId: 'b01', language: 'python',
  });
  out.judgeStillWorks = judge.status === 200;

  /* 状态端点 */
  const status = await api(adminToken, '/api/admin/restore/status');
  out.statusPhase = status.data?.phase;
  out.statusLastOk = status.data?.last?.ok;
  out.backToIdle = out.statusPhase === 'idle';

  /* 归档目录真的存在 */
  const archivePath = out.archive ? path.join(DIR, out.archive) : '';
  out.archiveExists = archivePath ? fs.existsSync(archivePath) : false;
  out.archiveHasUsers = archivePath
    ? fs.existsSync(path.join(archivePath, 'users.json'))
    : false;

  /* 恢复后题库缓存已失效：题目数量仍正确 */
  const qs = await api(adminToken, '/api/questions');
  out.questionsAfter = (Array.isArray(qs.data) ? qs.data : qs.data?.questions || []).length;

  /* 非法快照被拒，且不做任何改动 */
  const bad = await api(adminToken, '/api/admin/restore/apply', { snapshot: { files: {} } });
  out.badStatus = bad.status;

} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  noFatal: !out.fatal,

  /* 前提：恢复前确实被改坏了 */
  newUserRegistered: out.newUserRegistered === true,
  hasBAfterChange: out.hasBAfterChange === true,
  classGoneAfterDelete: out.classGoneAfterDelete === true,

  /* 恢复本身 */
  applyAccepted: out.applyStatus === 200,
  applyOk: out.applyOk === true,
  wroteFiles: (out.written || []).length >= 5,
  wroteUsers: out.hasWrittenUsers === true,
  wroteClasses: out.hasWrittenClasses === true,

  /* 数据回到快照状态 */
  newUserRemoved: out.bGoneAfterRestore === true,
  originalUserKept: out.aStillThere === true,
  classRestored: out.classRestored === true,
  originalCanLogin: out.aCanLogin === true,
  newUserCannotLogin: out.bCannotLogin === true,

  /* 不停服 */
  sameProcess: out.sameProcess === true,
  uptimeGrew: out.uptimeGrew === true,
  judgeStillWorks: out.judgeStillWorks === true,

  /* 收尾状态 */
  backToIdle: out.backToIdle === true,
  lastResultOk: out.statusLastOk === true,
  archiveKept: out.archiveExists === true && out.archiveHasUsers === true,
  questionsIntact: out.questionsAfter === 190,

  /* 非法快照被拒 */
  badRejected: out.badStatus === 409 || out.badStatus === 400,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
