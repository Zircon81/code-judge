/**
 * 班级，以及它在作业上的作用。
 *
 * 核心是一条**动态展开**的语义：作业存的是班级 id，不是当时的名单快照。
 * 所以「学期中间转进来的学生能不能看到已经布置的作业」这件事，
 * 完全取决于读的时候有没有重新展开成员。
 *
 * 快照实现也能让所有断言在「发布时」看起来正确 ——
 * 只有「之后再加人」那条会挂。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9360 + Math.floor(Math.random() * 10));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const ADMIN_PASS = 'test-admin-pass';
const DAY = 864e5;
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, 'public', 'data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}
for (const f of ['users.json', 'submissions.json', 'exams.json', 'drafts.json', 'classes.json']) {
  fs.writeFileSync(path.join(DATA_TEST, f), '[]', 'utf8');
}

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: ADMIN_PASS, PYEXAM_DATA_DIR: DATA_TEST, PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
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

  /* 四个学生：前三个进 1 班，第四个先进 2 班 */
  const mk = async (name) => {
    const r = await api(null, '/api/auth/register', { username: name, password: 'pass1234' });
    return { id: r.data?.user?.id, token: r.data?.token, name };
  };
  const s1 = await mk('cls_a_' + Math.random().toString(36).slice(2, 5));
  const s2 = await mk('cls_b_' + Math.random().toString(36).slice(2, 5));
  const s3 = await mk('cls_c_' + Math.random().toString(36).slice(2, 5));
  const s4 = await mk('cls_d_' + Math.random().toString(36).slice(2, 5));

  /* ---------- 班级 CRUD ---------- */

  const c1 = await api(token, '/api/admin/classes', { name: '软件1班', note: '周三下午' });
  out.createClass = c1.status;
  out.c1 = c1.data?.id;

  out.rejectEmptyName = (await api(token, '/api/admin/classes', { name: '   ' })).status;
  out.rejectDuplicate = (await api(token, '/api/admin/classes', { name: '软件1班' })).status;

  const c2 = await api(token, '/api/admin/classes', { name: '软件2班' });
  out.c2 = c2.data?.id;

  /* 加人 */
  const add1 = await api(token, `/api/admin/classes/${out.c1}/members`,
    { ids: [s1.id, s2.id, s3.id], mode: 'add' });
  out.addMembers = add1.status;
  out.c1Count = add1.data?.class?.memberCount;

  await api(token, `/api/admin/classes/${out.c2}/members`, { ids: [s4.id], mode: 'add' });

  /* 重复加同一个人不该让计数涨 */
  const again = await api(token, `/api/admin/classes/${out.c1}/members`,
    { ids: [s1.id], mode: 'add' });
  out.idempotentAdd = again.data?.changed === 0 && again.data?.class?.memberCount === 3;

  /* 管理员不能被加进班级 */
  const adminId = login.data?.user?.id;
  const addAdmin = await api(token, `/api/admin/classes/${out.c1}/members`,
    { ids: [adminId], mode: 'add' });
  out.rejectsAdmin = addAdmin.status === 400;

  /* ---------- 按班级布置作业 ---------- */

  const asg = await api(token, '/api/admin/assignments', {
    title: '1班专属作业',
    questionIds: ['b01'],
    dueAt: Date.now() + DAY,
    classIds: [out.c1],
  });
  out.createAsg = asg.status;
  out.asgId = asg.data?.id;
  out.asgClassIds = asg.data?.classIds;

  /* 1 班的人看得到 */
  const l1 = await api(s1.token, '/api/assignments');
  out.c1MemberSees = Array.isArray(l1.data) && l1.data.some(a => a.title === '1班专属作业');

  /* 2 班的人看不到 */
  const l4 = await api(s4.token, '/api/assignments');
  out.otherClassBlind = Array.isArray(l4.data) && !l4.data.some(a => a.title === '1班专属作业');

  /* ---------- 动态展开：新入班的人自动获得 ---------- */

  const s5 = await mk('cls_e_' + Math.random().toString(36).slice(2, 5));

  const before5 = await api(s5.token, '/api/assignments');
  out.newStudentBlindBefore = Array.isArray(before5.data)
    && !before5.data.some(a => a.title === '1班专属作业');

  await api(token, `/api/admin/classes/${out.c1}/members`, { ids: [s5.id], mode: 'add' });

  const after5 = await api(s5.token, '/api/assignments');
  out.newStudentSeesAfter = Array.isArray(after5.data)
    && after5.data.some(a => a.title === '1班专属作业');

  /* 移出班级后应该看不到 */
  await api(token, `/api/admin/classes/${out.c1}/members`, { ids: [s5.id], mode: 'remove' });
  const gone5 = await api(s5.token, '/api/assignments');
  out.removedStudentBlind = Array.isArray(gone5.data)
    && !gone5.data.some(a => a.title === '1班专属作业');

  /* ---------- 老师看到的人数 ---------- */

  const adminList = await api(token, '/api/admin/assignments');
  const row = (adminList.data || []).find(a => a.id === out.asgId);
  /* 1 班里现在剩 3 个人 */
  out.assigneeCount = row?.assigneeCount;

  const detail = await api(token, `/api/admin/assignments/${out.asgId}`);
  out.progressRows = (detail.data?.rows || []).length;

  /* ---------- 删用户后班级人数要降 ---------- */

  await api(token, `/api/admin/users/${s3.id}`, null, 'DELETE');
  await sleep(300);

  const clsAfter = await api(token, '/api/admin/classes');
  const c1After = (clsAfter.data || []).find(c => c.id === out.c1);
  out.countAfterDelete = c1After?.memberCount;

  /* ---------- 班级被删后，作业不该变成「全体」 ---------- */

  await api(token, `/api/admin/classes/${out.c2}`, null, 'DELETE');
  const orphan = await api(token, '/api/admin/assignments', {
    title: '指向已删班级',
    questionIds: ['b01'],
    classIds: [out.c2],
  });
  out.rejectOrphanClass = orphan.status;
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  createsClass: out.createClass === 200,
  rejectsEmptyName: out.rejectEmptyName === 400,
  rejectsDuplicateName: out.rejectDuplicate === 409,

  addsMembers: out.addMembers === 200 && out.c1Count === 3,
  /* 重复加同一个人不该让计数涨 */
  idempotentAdd: out.idempotentAdd === true,
  /* 管理员不该被塞进班级 */
  rejectsAdmin: out.rejectsAdmin === true,

  createsAssignmentWithClass: out.createAsg === 200,
  assignmentStoresClassIds: Array.isArray(out.asgClassIds) && out.asgClassIds.length === 1,

  /* 班级成员看得到，别班看不到 */
  memberSeesAssignment: out.c1MemberSees === true,
  otherClassIsBlind: out.otherClassBlind === true,

  /* 核心：动态展开 —— 后来入班的人自动获得 */
  newStudentBlindBeforeJoin: out.newStudentBlindBefore === true,
  newStudentSeesAfterJoin: out.newStudentSeesAfter === true,
  removedStudentGoesBlind: out.removedStudentBlind === true,

  /* 老师视角的人数按展开后算 */
  assigneeCountIsExpanded: out.assigneeCount === 3,
  progressCoversClass: out.progressRows === 3,

  /* 删用户 → 班级人数跟着降 */
  memberCountDropsAfterUserDelete: out.countAfterDelete === 2,

  /* 指向已删班级 → 400，而不是静默退回「全体」 */
  rejectsOrphanClass: out.rejectOrphanClass === 400,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
