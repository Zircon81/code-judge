/**
 * 题目版本与历史成绩可复核。
 *
 *  ① 题库每道题都带 8 位版本号
 *  ② 判题结果与提交记录带 questionVersion
 *  ③ 改测试点后版本变化，旧提交仍保留旧版本
 *  ④ 考试快照保留开考时的版本（改题不影响正在进行的考试）
 *
 * 用法：node tools/check-question-version.js
 */
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5533);
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'test-admin-pass';
const VERSION_RE = /^[0-9a-f]{8}$/;
const sleep = ms => new Promise(r => setTimeout(r, ms));

await rm(DATA_DIR, { recursive: true, force: true });
const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1', ADMIN_PASSWORD: PASS, PYEXAM_DATA_DIR: DATA_DIR },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

function client() {
  let token = '';
  return async (pathname, { method = 'GET', body } = {}) => {
    const res = await fetch(BASE + pathname, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    if (data?.token) token = data.token;
    return { status: res.status, data };
  };
}

const out = {};
try {
  for (let i = 0; i < 120; i++) { await sleep(250); if (/机考训练/.test(log)) break; }
  await sleep(800);

  const admin = client();
  const stu = client();
  out.adminLogin = (await admin('/api/auth/login', { method: 'POST', body: { username: 'administrator', password: PASS } })).status;
  out.register = (await stu('/api/auth/register', { method: 'POST', body: { username: 'stu_ver', password: 'pass1234' } })).status;

  const bank = await stu('/api/questions');
  const b01 = (bank.data || []).find(q => q.id === 'b01');
  /* 学生拿到的题面不含 tests，改题要拿管理员视图 */
  const adminBank = await admin('/api/questions');
  const b01Full = (adminBank.data || []).find(q => q.id === 'b01');
  out.bank = {
    status: bank.status,
    total: (bank.data || []).length,
    allVersioned: (bank.data || []).every(q => VERSION_RE.test(q.version || '')),
    b01Version: b01?.version || '',
  };

  const judged = await stu('/api/judge', {
    method: 'POST',
    body: { questionId: 'b01', code: 'a, b = map(int, input().split())\nprint(a + b)' },
  });
  out.judge = {
    status: judged.status,
    all: judged.data?.all,
    questionVersion: judged.data?.questionVersion,
  };

  const history = await stu('/api/submissions?limit=5');
  const record = Array.isArray(history.data) ? history.data[0] : null;
  out.record = {
    id: record?.id,
    questionVersion: record?.questionVersion,
  };

  const exam = await admin('/api/exam/start', {
    method: 'POST',
    body: { title: '版本快照测试', durationMs: 20 * 60 * 1000, questionIds: ['b01'] },
  });
  const examId = exam.data?.exam?.id;
  const examDetail = await admin('/api/admin/exams/' + examId);
  out.snapshot = {
    status: examDetail.status,
    version: examDetail.data?.questions?.[0]?.version,
    matchesCurrent: examDetail.data?.questions?.[0]?.version === b01?.version,
  };

  /* 改测试点：版本必须变，旧提交的版本必须不变 */
  const oldTests = b01Full?.tests || [];
  const edited = await admin('/api/admin/questions/b01', {
    method: 'PUT',
    body: { tests: [...oldTests, { input: '9 9', expected: '18' }] },
  });
  const afterBank = await admin('/api/questions');
  const b01After = (afterBank.data || []).find(q => q.id === 'b01');
  out.edit = {
    status: edited.status,
    oldVersion: b01?.version || '',
    newVersion: b01After?.version || '',
    changed: Boolean(b01?.version) && b01After?.version !== b01?.version,
  };

  /* 学生此时在考试中，提交历史接口按设计返回 403；用管理员读这条记录 */
  const oldRecord = await admin('/api/submissions/' + record?.id);
  out.oldRecord = {
    status: oldRecord.status,
    questionVersion: oldRecord.data?.questionVersion,
    codeHasMark: /map\(int/.test(oldRecord.data?.code || ''),
  };

  const examBank = await stu('/api/questions?examId=' + examId);
  const examB01 = (examBank.data || []).find(q => q.id === 'b01');
  out.examSnapshotAfterEdit = {
    status: examBank.status,
    version: examB01?.version,
    keptOldVersion: examB01?.version === b01?.version,
    testsHidden: Array.isArray(examB01?.tests) && examB01.tests.length === 0,
  };
} catch (e) {
  out.fatal = e.message;
} finally {
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_DIR, { recursive: true, force: true });
}

out.verdict = {
  loggedIn: out.adminLogin === 200 && out.register === 200,
  bankVersioned: out.bank?.status === 200
    && out.bank?.total > 0
    && out.bank?.allVersioned === true
    && VERSION_RE.test(out.bank?.b01Version || ''),
  judgeStamped: out.judge?.status === 200
    && out.judge?.all === true
    && out.judge?.questionVersion === out.bank?.b01Version,
  recordStamped: out.record?.questionVersion === out.bank?.b01Version,
  snapshotFrozen: out.snapshot?.status === 200 && out.snapshot?.matchesCurrent === true,
  versionChangesOnEdit: out.edit?.status === 200 && out.edit?.changed === true,
  oldRecordKeepsVersion: out.oldRecord?.status === 200
    && out.oldRecord?.questionVersion === out.bank?.b01Version
    && out.oldRecord?.codeHasMark === true,
  examKeepsOldVersion: out.examSnapshotAfterEdit?.status === 200
    && out.examSnapshotAfterEdit?.keptOldVersion === true
    && out.examSnapshotAfterEdit?.testsHidden === true,
  noFatal: !out.fatal,
};
out.verdict.allPass = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allPass) process.exitCode = 1;
