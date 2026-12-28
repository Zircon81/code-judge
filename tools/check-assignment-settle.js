/**
 * 作业结算与按留档导出。
 *
 * 验收路径：
 *   ① 作业布置给 1 班；截止前 2 班的学生转入 1 班，能收到这份作业（动态展开）
 *   ② 结算：冻结应交名单、题单与逐题完成情况
 *   ③ 结算后调整班级成员与题单，按结算记录导出的应交人数与完成率不变
 *   ④ 不指定结算时仍按实时数据导出（用于截止前查看进度）
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const DIR = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9900 + Math.floor(Math.random() * 10));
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

const api = async (token, p, body, method) => {
  const res = await fetch(BASE + p, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  return { status: res.status, data, text };
};

try {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const admin = await api(null, '/api/auth/login', { username: 'administrator', password: ADMIN_PASS });
  const adminToken = admin.data?.token;

  const mk = async name => api(null, '/api/auth/register', { username: name, password: 'pass1234' });
  const a = await mk('st_a');
  const b = await mk('st_b');
  const c = await mk('st_c');

  /* 两个班：1 班有 a，2 班有 c；b 稍后转入 1 班 */
  const c1 = await api(adminToken, '/api/admin/classes', { name: '结算1班' });
  const c2 = await api(adminToken, '/api/admin/classes', { name: '结算2班' });
  const c1Id = c1.data?.id;
  const c2Id = c2.data?.id;
  await api(adminToken, `/api/admin/classes/${c1Id}/members`, { ids: [a.data?.user?.id], mode: 'add' });
  await api(adminToken, `/api/admin/classes/${c2Id}/members`, { ids: [c.data?.user?.id], mode: 'add' });

  /* 作业：只布置给 1 班，两道题 */
  const asg = await api(adminToken, '/api/admin/assignments', {
    title: '结算作业', questionIds: ['b01', 'b02'], classIds: [c1Id], dueAt: Date.now() + 86400000,
  });
  out.createStatus = asg.status;
  const asgId = asg.data?.id;

  /* ① 截止前转入 1 班 —— 动态展开应让他收到这份作业 */
  await api(adminToken, `/api/admin/classes/${c1Id}/members`, { ids: [b.data?.user?.id], mode: 'add' });
  const bList = await api(b.data?.token, '/api/assignments');
  const bSees = (Array.isArray(bList.data) ? bList.data : []).some(x => x.id === asgId);
  out.transferStudentSees = bSees;

  /* a 完成一道题（从作业入口提交） */
  const judge = await api(a.data?.token, '/api/judge', {
    code: 'a,b=map(int,input().split())\nprint(a+b)', questionId: 'b01', language: 'python', assignmentId: asgId,
  });
  out.judgeStatus = judge.status;

  /* ② 结算 */
  const settle = await api(adminToken, `/api/admin/assignments/${asgId}/settle`, {});
  out.settleStatus = settle.status;
  const snap = settle.data?.settlement;
  out.memberCount = snap?.memberCount;
  out.questionCount = (snap?.questionIds || []).length;
  out.settledBy = snap?.by;
  out.solvedTotal = snap?.solvedTotal;
  out.hasClassNames = (snap?.members || []).every(m => Array.isArray(m.classNames));

  /* 结算时应有 2 人（a 与转入的 b），c 不在 1 班 */
  out.settledMembers = snap?.memberCount === 2;

  /* 按结算导出 */
  const csvSettled = await api(adminToken, `/api/admin/assignments/${asgId}/export-classes?settlement=latest`);
  out.settledCsvStatus = csvSettled.status;
  const settledLines = String(csvSettled.text || '').split('\n').filter(l => l.includes('st_'));
  out.settledRows = settledLines.length;
  const settledText = String(csvSettled.text || '');
  out.settledHasCount = settledText.includes(`${snap?.memberCount} 人`);

  /* ③ 结算后大改：a 与 b 都移出班级，题单改成 3 道 */
  await api(adminToken, `/api/admin/classes/${c1Id}/members`, {
    ids: [a.data?.user?.id, b.data?.user?.id], mode: 'remove',
  });
  await api(adminToken, `/api/admin/assignments/${asgId}`, {
    questionIds: ['b01', 'b02', 'b03'],
  }, 'PATCH');

  /* 按结算导出：数字不应变化 */
  const csvAfter = await api(adminToken, `/api/admin/assignments/${asgId}/export-classes?settlement=latest`);
  const afterText = String(csvAfter.text || '');
  out.exportStableAfterChanges = afterText === settledText;
  out.stillHasTwoRows = afterText.split('\n').filter(l => l.includes('st_')).length === out.settledRows;

  /* ④ 不指定结算：按实时数据导出，此时应已无人 */
  const csvLive = await api(adminToken, `/api/admin/assignments/${asgId}/export-classes`);
  const liveText = String(csvLive.text || '');
  out.liveExportDiffers = liveText !== afterText;
  out.liveHasNoStudents = !liveText.includes('st_a') && !liveText.includes('st_b');

  /* 结算记录会写进作业对象 */
  const detail = await api(adminToken, `/api/admin/assignments/${asgId}`);
  out.settlementStored = Array.isArray(detail.data?.settlements) && detail.data.settlements.length === 1;
  out.settledAtSet = !!detail.data?.settledAt;

  /* 找不到的结算 id → 404 */
  const badId = await api(adminToken, `/api/admin/assignments/${asgId}/export-classes?settlement=nope`);
  out.unknownSettlement404 = badId.status === 404;

} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  noFatal: !out.fatal,
  assignmentCreated: out.createStatus === 200,

  /* ① 动态名单 */
  transferStudentSees: out.transferStudentSees === true,
  judgeAccepted: out.judgeStatus === 200,

  /* ② 结算内容 */
  settleAccepted: out.settleStatus === 200,
  settledTwoMembers: out.settledMembers === true,
  settledQuestionCount: out.questionCount === 2,
  settledRecordsActor: out.settledBy === 'administrator',
  settledSolvedCount: out.solvedTotal === 1,
  settledKeepsClassNames: out.hasClassNames === true,

  /* ③ 留档稳定 */
  settledCsvOk: out.settledCsvStatus === 200,
  settledCsvHasRows: out.settledRows === 2,
  settledCsvHasHeadcount: out.settledHasCount === true,
  exportStableAfterChanges: out.exportStableAfterChanges === true,
  rowCountStable: out.stillHasTwoRows === true,

  /* ④ 实时导出仍随现状 */
  liveExportDiffers: out.liveExportDiffers === true,
  liveHasNoStudents: out.liveHasNoStudents === true,

  settlementPersisted: out.settlementStored === true,
  settledAtRecorded: out.settledAtSet === true,
  unknownSettlementRejected: out.unknownSettlement404 === true,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
