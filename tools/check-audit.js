/**
 * 操作审计。
 *
 * 验四件事：
 *   ① 写操作会被记下来，读操作不会
 *   ② 失败的操作也记（「试图删最后一个管理员」和「没人试过」是两件事）
 *   ③ 按动作 / 操作人筛选能用
 *   ④ 记录里不含密码之类的敏感值
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (8920 + Math.floor(Math.random() * 10));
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
for (const f of ['users.json', 'submissions.json', 'exams.json']) {
  fs.writeFileSync(path.join(DATA_TEST, f), '[]', 'utf8');
}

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
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
};

try {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const login = await api(null, '/api/auth/login', { username: 'administrator', password: ADMIN_PASS });
  const token = login.data?.token;
  out.login = login.status;

  /* 造两个学生 */
  const s1 = await api(null, '/api/auth/register', {
    username: 'aud1_' + Math.random().toString(36).slice(2, 5), password: 'pass1234',
  });
  const s2 = await api(null, '/api/auth/register', {
    username: 'aud2_' + Math.random().toString(36).slice(2, 5), password: 'pass1234',
  });
  const u1 = s1.data?.user;
  const u2 = s2.data?.user;

  /* ① 改角色 */
  await api(token, `/api/admin/users/${u1.id}/role`, { role: 'admin' });
  /* ② 重置密码 —— 密码值不该进审计 */
  await api(token, `/api/admin/users/${u2.id}/password`, {});
  /* ③ 删用户 */
  await api(token, `/api/admin/users/${u1.id}`, null, 'DELETE');
  /* ④ 发布考试 + ⑤ 收卷 */
  const qs = await api(token, '/api/questions');
  const list = Array.isArray(qs.data) ? qs.data : [];
  await api(token, '/api/exam/start', {
    title: '审计测试考试',
    questionIds: list.slice(0, 2).map(q => q.id),
    durationMs: 3600000,
  });
  await api(token, '/api/exam/end', {});
  /* ⑥ 失败的操作 */
  await api(token, '/api/admin/users/u_nonexistent', null, 'DELETE').catch(() => null);
  /* ⑦ 读操作，不应产生记录 */
  await api(token, '/api/admin/users');
  await api(token, '/api/admin/submissions?limit=10');

  await sleep(800);   // 审计异步写盘，等它落地

  const audit = await api(token, '/api/admin/audit?limit=100');
  out.auditStatus = audit.status;
  out.total = audit.data?.total;
  out.actions = audit.data?.actions;
  out.rows = (audit.data?.rows || []).map(r => ({
    action: r.action, target: r.target, ok: r.ok, detail: r.detail,
  }));

  /* 按动作筛选 */
  const byAction = await api(token, '/api/admin/audit?action=user.delete');
  out.byAction = {
    status: byAction.status,
    count: (byAction.data?.rows || []).length,
    allDelete: (byAction.data?.rows || []).every(r => r.action === 'user.delete'),
  };

  /* 按操作人筛选 */
  const byActor = await api(token, '/api/admin/audit?actor=administrator');
  out.byActor = { count: (byActor.data?.rows || []).length };

  /* 原始文件里找密码痕迹 */
  const rawFile = path.join(DATA_TEST, 'audit.json');
  out.fileExists = fs.existsSync(rawFile);
  if (out.fileExists) {
    const raw = fs.readFileSync(rawFile, 'utf8');
    out.fileBytes = raw.length;
    /* 初始密码是 8 位随机或固定值，这里只查明显的泄露形态 */
    out.leaksPassword = /initialPassword|"password"\s*:/.test(raw);
  }
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const acts = out.actions || [];
const has = a => acts.includes(a);

const verdict = {
  ok: out.auditStatus === 200,

  /* 五个写操作都记上了 */
  recordsWrites: ['user.role', 'user.password', 'user.delete', 'exam.start', 'exam.end']
    .every(has),

  /* 至少 5 条 —— 少于这个数说明有操作没记住 */
  enoughRows: (out.total || 0) >= 5,

  /* 读操作没有留下记录（只有写操作才会出现这几类） */
  noReadEntries: !has('users.list') && !has('submission.list'),

  /* 失败的删除也记了 */
  recordsFailures: (out.rows || []).some(r => r.action === 'user.delete' && r.ok === false),

  /* 改角色那条带了「学生 → 管理员」 */
  roleHasBeforeAfter: (out.rows || []).some(
    r => r.action === 'user.role' && /学生/.test(r.detail || '') && /管理员/.test(r.detail || ''),
  ),

  /* 发布考试那条带了题数与时长 */
  examStartHasDetail: (out.rows || []).some(
    r => r.action === 'exam.start' && /题/.test(r.detail || '') && /分钟/.test(r.detail || ''),
  ),

  filterByAction: out.byAction?.allDelete === true && out.byAction.count >= 1,
  filterByActor: (out.byActor?.count || 0) >= 5,

  fileOnDisk: out.fileExists === true,
  noPasswordLeak: out.leaksPassword === false,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
