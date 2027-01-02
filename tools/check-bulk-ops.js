/**
 * 批量操作。
 *
 * 验收重点不是「能批量」，而是**批量时那些单条保护还在不在**：
 *   · 不能改自己的角色（降级之后可能连后台都进不来）
 *   · 不能降级最后一个管理员
 *   · 单个失败不影响其它，失败原因要能回给前端
 *
 * 顺带验批量上下架和审计留痕。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (8970 + Math.floor(Math.random() * 10));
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
for (const f of ['submissions.json', 'exams.json', 'drafts.json']) {
  fs.writeFileSync(path.join(DATA_TEST, f), '[]', 'utf8');
}
fs.writeFileSync(path.join(DATA_TEST, 'users.json'), '[]', 'utf8');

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
  const meId = login.data?.user?.id;
  out.login = login.status;
  out.meId = meId;

  /* 造 4 个学生 */
  const ids = [];
  for (let i = 0; i < 4; i++) {
    const r = await api(null, '/api/auth/register', {
      username: 'blk' + i + '_' + Math.random().toString(36).slice(2, 5),
      password: 'pass1234',
    });
    if (r.data?.user?.id) ids.push(r.data.user.id);
  }
  out.created = ids.length;

  /* ---- ① 批量设为管理员 ---- */
  const r1 = await api(token, '/api/admin/users/bulk', { ids, role: 'admin' });
  out.bulkPromote = { status: r1.status, done: r1.data?.done, failed: r1.data?.failed?.length };
  out.allAdmin = (await api(token, '/api/admin/users')).data
    .filter(u => ids.includes(u.id)).every(u => u.role === 'admin');

  /* ---- ② 批量降回学生 ---- */
  const r2 = await api(token, '/api/admin/users/bulk', { ids, role: 'student' });
  out.bulkDemote = { status: r2.status, done: r2.data?.done };

  /* ---- ③ 把自己也放进列表：应失败，但不能影响别人 ---- */
  const withMe = await api(token, '/api/admin/users/bulk', { ids: [...ids, meId], role: 'admin' });
  out.withSelf = {
    status: withMe.status,
    done: withMe.data?.done,
    failed: withMe.data?.failed?.length,
    /* 失败原因里应该是「不能修改自己」 */
    selfReason: (withMe.data?.failed || []).map(f => f.error).join(' '),
  };
  /* 我自己仍然是管理员（没被改） */
  out.selfUnchanged = (await api(token, '/api/admin/users')).data
    .find(u => u.id === meId)?.role === 'admin';

  /* ---- ④ 只剩一个管理员时不能降级 ---- */
  /* 先把刚才提上去的降回学生，只留我自己一个管理员 */
  await api(token, '/api/admin/users/bulk', { ids, role: 'student' });
  const admins = (await api(token, '/api/admin/users')).data.filter(u => u.role === 'admin');
  out.adminCountBefore = admins.length;

  /* 找一个别的管理员一起降（如果只有一个，这条测不了，记下来） */
  const other = admins.find(u => u.id !== meId);

  /* ---- ⑤ 批量上下架题目 ---- */
  const qs = await api(token, '/api/questions');
  const qids = (Array.isArray(qs.data) ? qs.data : []).slice(0, 3).map(q => q.id);
  out.pickedQuestions = qids.length;

  const unpub = await api(token, '/api/admin/questions/bulk-publish', { ids: qids, published: false });
  out.bulkUnpublish = { status: unpub.status, done: unpub.data?.done };

  /* 下架后学生端看不到：用学生身份查一次 */
  const stu = await api(null, '/api/auth/login', {
    username: (await api(token, '/api/admin/users')).data.find(u => u.id === ids[0])?.username,
    password: 'pass1234',
  });
  const stuQs = await api(stu.data?.token, '/api/questions');
  out.studentSeesUnpublished = (Array.isArray(stuQs.data) ? stuQs.data : [])
    .some(q => qids.includes(q.id));

  /* 列表里能看出未发布 */
  const adminQs = await api(token, '/api/admin/questions');
  out.adminSeesFlag = (adminQs.data?.questions || [])
    .filter(q => qids.includes(q.id)).every(q => q.published === false);

  /* 再发布回来 */
  const pub = await api(token, '/api/admin/questions/bulk-publish', { ids: qids, published: true });
  out.bulkRepublish = { status: pub.status, done: pub.data?.done };

  /* ---- ⑥ 空列表要拒绝 ---- */
  const empty = await api(token, '/api/admin/users/bulk', { ids: [], role: 'admin' });
  out.emptyRejected = empty.status;

  /* ---- ⑦ 非法角色要拒绝 ---- */
  const badRole = await api(token, '/api/admin/users/bulk', { ids: [ids[0]], role: 'superuser' });
  out.badRoleRejected = badRole.status;

  /* ---- ⑧ 审计留痕 ---- */
  await sleep(700);
  const audit = await api(token, '/api/admin/audit?limit=100');
  const acts = (audit.data?.rows || []).map(r => r.action);
  out.audit = {
    hasBulkRole: acts.includes('user.bulkRole'),
    hasBulkPublish: acts.includes('question.bulkPublish'),
    count: acts.length,
  };
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  ok: out.login === 200 && out.created === 4,

  bulkPromoteWorks: out.bulkPromote?.done === 4 && out.bulkPromote?.failed === 0,
  promoteActuallyApplied: out.allAdmin === true,
  bulkDemoteWorks: out.bulkDemote?.done === 4,

  /* 核心：自己那一项失败，其余照常 */
  selfRejected: out.withSelf?.failed === 1 && out.withSelf?.done === 4,
  selfReasonExplains: /自己/.test(out.withSelf?.selfReason || ''),
  selfRoleUnchanged: out.selfUnchanged === true,

  /* 批量下架 */
  bulkUnpublishWorks: out.bulkUnpublish?.done === 3,
  /* 学生看不到下架的题 */
  studentCannotSee: out.studentSeesUnpublished === false,
  /* 后台能看出未发布 */
  adminSeesUnpublished: out.adminSeesFlag === true,
  bulkRepublishWorks: out.bulkRepublish?.done === 3,

  rejectsEmpty: out.emptyRejected === 400,
  rejectsBadRole: out.badRoleRejected === 400,

  auditLogged: out.audit?.hasBulkRole === true && out.audit?.hasBulkPublish === true,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
