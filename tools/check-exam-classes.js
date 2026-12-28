/**
 * 考试按班级 + 学生端「我属于哪个班」。
 *
 * 考试和作业在班级上走的是两条相反的语义：
 *   作业 → 动态展开，转班的人自动获得/失去
 *   考试 → 快照，开始时名单定死，转班不影响已开始的考试
 *
 * 所以这里要额外验「考试开始后转班，不影响这场考试的名单」。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9380 + Math.floor(Math.random() * 10));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const ADMIN_PASS = 'test-admin-pass';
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
const api = async (token, p, body, method) => {
  const res = await fetch(BASE + p, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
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

  const mk = async (name) => {
    const r = await api(null, '/api/auth/register', { username: name, password: 'pass1234' });
    return { id: r.data?.user?.id, token: r.data?.token, name };
  };
  const s1 = await mk('ec_a_' + Math.random().toString(36).slice(2, 5));
  const s2 = await mk('ec_b_' + Math.random().toString(36).slice(2, 5));
  const s3 = await mk('ec_c_' + Math.random().toString(36).slice(2, 5));

  const c1 = await api(token, '/api/admin/classes', { name: '考试1班' });
  const c1Id = c1.data?.id;
  await api(token, `/api/admin/classes/${c1Id}/members`, { ids: [s1.id, s2.id], mode: 'add' });

  /* 发布一场只给 1 班的考试 */
  const start = await api(token, '/api/exam/start', {
    title: '1班专场考试',
    questionIds: ['b01'],
    durationMs: 1800000,
    classIds: [c1Id],
  });
  out.startStatus = start.status;
  out.examId = start.data?.exam?.id;
  out.examClassIds = start.data?.exam?.classIds;
  out.examParticipants = start.data?.exam?.participants;

  /* 1 班的人看得到考试 */
  const mode1 = await api(s1.token, '/api/mode');
  out.memberInExam = mode1.data?.mode === 'exam';

  /* 别班的人看不到 */
  const mode3 = await api(s3.token, '/api/mode');
  out.otherBlind = mode3.data?.mode !== 'exam';

  /* 考试开始后，把 s3 加进班级 —— 不该影响这场已经开始的考试 */
  await api(token, `/api/admin/classes/${c1Id}/members`, { ids: [s3.id], mode: 'add' });
  const mode3After = await api(s3.token, '/api/mode');
  out.lateJoinStillBlind = mode3After.data?.mode !== 'exam';

  /* ---------- 学生端「我属于哪个班」 ---------- */

  const me1 = await api(s1.token, '/api/auth/me');
  out.meHasClasses = Array.isArray(me1.data?.user?.classes);
  out.meClassName = me1.data?.user?.classes?.[0]?.name;

  /* 管理员的 classes 应为空数组 */
  const meAdmin = await api(token, '/api/auth/me');
  out.adminClassesEmpty = Array.isArray(meAdmin.data?.user?.classes)
    && meAdmin.data?.user?.classes.length === 0;

  /* 收卷，避免污染别的测试 */
  await api(token, '/api/exam/end', { examId: out.examId });
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  startsExam: out.startStatus === 200,
  storesClassIds: Array.isArray(out.examClassIds) && out.examClassIds.length === 1,
  /* 名单展开成 2 个学生 */
  expandsToParticipants: Array.isArray(out.examParticipants) && out.examParticipants.length === 2,

  /* 班级成员进考试，别班进不来 */
  memberInExam: out.memberInExam === true,
  otherClassBlind: out.otherBlind === true,

  /* 核心：考试是快照，开始后转班不影响 */
  lateJoinStillBlind: out.lateJoinStillBlind === true,

  /* 学生端「我属于哪个班」 */
  meHasClasses: out.meHasClasses === true,
  meClassNameMatches: out.meClassName === '考试1班',
  adminClassesEmpty: out.adminClassesEmpty === true,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
