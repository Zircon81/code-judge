/**
 * 作业作答的隔离。
 *
 * 核心：作业的完成度**不看练习记录**。
 *
 *   练习模式下 AC 过这道题      → 不算作业完成
 *   带 assignmentId 判题        → 写进作业，且不写 submissions
 *
 * 这是有意做的隔离。不隔离的话，「作业做完了」和「这题我以前做过」
 * 分不开，老师看到的完成率会虚高。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9270 + Math.floor(Math.random() * 10));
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
for (const f of ['users.json', 'submissions.json', 'exams.json', 'drafts.json']) {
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

/* b01 的标程，直接拿来当「正确代码」 */
const GOOD_CODE = 'a, b = map(int, input().split())\nprint(a + b)\n';

try {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const login = await api(null, '/api/auth/login', { username: 'administrator', password: ADMIN_PASS });
  const token = login.data?.token;

  const stu = await api(null, '/api/auth/register', {
    username: 'iso_' + Math.random().toString(36).slice(2, 6), password: 'pass1234',
  });
  const stuToken = stu.data?.token;
  const stuId = stu.data?.user?.id;

  const asg = await api(token, '/api/admin/assignments', {
    title: '隔离测试作业',
    questionIds: ['b01', 'b02'],
    dueAt: Date.now() + 24 * 3600e3,
  });
  const asgId = asg.data?.id;
  out.created = asg.status;
  out.asgId = asgId || '(空)';

  /* ---------------- ① 练习模式判题：不该算进作业 ---------------- */
  const plain = await api(stuToken, '/api/judge', {
    code: GOOD_CODE, questionId: 'b01', language: 'python',
  });
  out.plainJudgeStatus = plain.status;
  out.plainJudgeAll = plain.data?.all === true;

  const afterPlain = await api(stuToken, '/api/assignments/' + asgId);
  out.afterPlainSolved = afterPlain.data?.progress?.solved;
  out.afterPlainTotal = afterPlain.data?.progress?.total;

  /* 练习记录里应该有一条 */
  const subs1 = JSON.parse(fs.readFileSync(path.join(DATA_TEST, 'submissions.json'), 'utf8'));
  out.subsAfterPlain = subs1.filter(s => s.userId === stuId).length;

  /* ---------------- ② 带 assignmentId 判题：写作业，不写练习 ---------------- */
  const withAsg = await api(stuToken, '/api/judge', {
    code: GOOD_CODE, questionId: 'b01', language: 'python', assignmentId: asgId,
  });
  out.asgJudgeStatus = withAsg.status;
  out.asgJudgeAll = withAsg.data?.all === true;
  out.asgJudgeError = withAsg.data?.error || '';
  out.asgProgressEcho = withAsg.data?.assignment
    ? { solved: withAsg.data.assignment.solved, total: withAsg.data.assignment.total }
    : null;

  const afterAsg = await api(stuToken, '/api/assignments/' + asgId);
  out.afterAsgSolved = afterAsg.data?.progress?.solved;
  out.afterAsgMissing = afterAsg.data?.progress?.missing;

  /* 练习记录不该增加 —— 这是「隔离」的直接证据 */
  const subs2 = JSON.parse(fs.readFileSync(path.join(DATA_TEST, 'submissions.json'), 'utf8'));
  out.subsAfterAsg = subs2.filter(s => s.userId === stuId).length;

  /* 作业文件里应该有 answers */
  const asgFile = JSON.parse(fs.readFileSync(path.join(DATA_TEST, 'assignments.json'), 'utf8'));
  const saved = asgFile.find(a => a.id === asgId);
  out.answerStored = !!saved?.answers?.[stuId]?.b01;
  out.answerIsAC = saved?.answers?.[stuId]?.b01?.all === true;

  /* ---------------- ③ 不带 assignmentId 的题：仍走练习 ---------------- */
  const other = await api(stuToken, '/api/judge', {
    code: 'print(1)\n', questionId: 'b02', language: 'python',
  });
  out.otherJudgeStatus = other.status;

  /* ---------------- ④ 已截止的作业不再接受作答 ---------------- */

  /*
   * 等过判题冷却再发。
   *
   * 上面刚对 b02 判过一次，服务端对「同一人 + 同一题」有 5 秒冷却，
   * 不等的话这里会拿到 429，看起来像「截止后判题失败了」。
   */
  await sleep(5600);

  await api(token, '/api/admin/assignments/' + asgId, { dueAt: Date.now() - 1000 }, 'PATCH');
  const late = await api(stuToken, '/api/judge', {
    code: GOOD_CODE, questionId: 'b02', language: 'python', assignmentId: asgId,
  });
  /*
   * 截止后 `assignmentId` 会被服务端忽略、退回普通练习 ——
   * 而不是报错。学生看到的应该是「正常判题」，只是不计入作业。
   */
  out.lateJudgeStatus = late.status;
  /*
   * 截止后走的是普通练习分支，返回里**没有** assignment 字段（不是 null）——
   * 所以判据是「假值」而不是「严格等于 null」。
   */
  out.lateNotCounted = !late.data?.assignment;

  const asyncAfterLate = await api(stuToken, '/api/assignments/' + asgId);
  out.lateStillOne = asyncAfterLate.data?.progress?.solved === 1;
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  createsAssignment: out.created === 200,

  /* 练习判题本身是通的 */
  plainJudgeWorks: out.plainJudgeStatus === 200 && out.plainJudgeAll === true,
  /* 但它不算作业完成 —— 核心断言 */
  plainNotCounted: out.afterPlainSolved === 0 && out.afterPlainTotal === 2,
  plainWroteSubmission: out.subsAfterPlain === 1,

  /* 带 assignmentId 才计入 */
  asgJudgeWorks: out.asgJudgeStatus === 200 && out.asgJudgeAll === true,
  asgEchoesProgress: out.asgProgressEcho?.solved === 1,
  asgCounted: out.afterAsgSolved === 1,
  asgMissingB02: JSON.stringify(out.afterAsgMissing) === JSON.stringify(['b02']),

  /* 隔离的直接证据：练习记录没多 */
  asgDidNotWriteSubmission: out.subsAfterAsg === out.subsAfterPlain,

  /* 作业自己的存储 */
  answerStored: out.answerStored === true,
  answerIsAC: out.answerIsAC === true,

  /* 截止后退回普通练习，不报错 */
  lateStillJudges: out.lateJudgeStatus === 200,
  lateNotCounted: out.lateNotCounted === true,
  lateProgressUnchanged: out.lateStillOne === true,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
