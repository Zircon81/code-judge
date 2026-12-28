/**
 * 班级学情聚合。
 *
 *  ① 管理员能拿到班级报告：人数、专题掌握度、学生进度
 *  ② 数据与提交记录一致：通过的人计入、未通过的人不计
 *  ③ 学生访问返回 403
 *  ④ 空班级不崩
 *
 * 用法：node tools/check-class-analytics.js
 */
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5535);
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'test-admin-pass';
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
  const alice = client();
  const bob = client();
  await admin('/api/auth/login', { method: 'POST', body: { username: 'administrator', password: PASS } });
  const a = await alice('/api/auth/register', { method: 'POST', body: { username: 'stu_ca_alice', password: 'pass1234' } });
  const b = await bob('/api/auth/register', { method: 'POST', body: { username: 'stu_ca_bob', password: 'pass1234' } });

  const cls = await admin('/api/admin/classes', {
    method: 'POST',
    body: { name: '学情测试班', members: [a.data?.user?.id, b.data?.user?.id] },
  });
  out.classCreate = { status: cls.status, id: cls.data?.id };

  await alice('/api/judge', {
    method: 'POST',
    body: { questionId: 'b01', code: 'a, b = map(int, input().split())\nprint(a + b)' },
  });
  await bob('/api/judge', {
    method: 'POST',
    body: { questionId: 'b01', code: 'print(0)' },
  });

  const report = await admin('/api/admin/classes/' + cls.data?.id + '/analytics');
  const basics = (report.data?.topics || []).find(topic => topic.topic === 'basics');
  const aliceRow = (report.data?.students || []).find(row => row.username === 'stu_ca_alice');
  const bobRow = (report.data?.students || []).find(row => row.username === 'stu_ca_bob');

  out.report = {
    status: report.status,
    members: report.data?.summary?.members,
    total: report.data?.summary?.total,
    topicCount: (report.data?.topics || []).length,
    basics: basics && { percent: basics.percent, questions: basics.questions, members: basics.members },
    alice: aliceRow && { passed: aliceRow.passed, unsolved: aliceRow.unsolved },
    bob: bobRow && { passed: bobRow.passed, unsolved: bobRow.unsolved },
    firstRow: report.data?.students?.[0]?.username,
  };

  out.studentDenied = (await alice('/api/admin/classes/' + cls.data?.id + '/analytics')).status;

  const empty = await admin('/api/admin/classes', {
    method: 'POST',
    body: { name: '空班', members: [] },
  });
  const emptyReport = await admin('/api/admin/classes/' + empty.data?.id + '/analytics');
  out.emptyClass = {
    status: emptyReport.status,
    members: emptyReport.data?.summary?.members,
    students: emptyReport.data?.students?.length,
    allZero: (emptyReport.data?.topics || []).every(topic => topic.percent === 0),
  };
} catch (e) {
  out.fatal = e.message;
} finally {
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_DIR, { recursive: true, force: true });
}

out.verdict = {
  classCreated: out.classCreate?.status === 200 && Boolean(out.classCreate?.id),
  reportOk: out.report?.status === 200 && out.report?.members === 2,
  bankCovered: (out.report?.topicCount || 0) >= 1 && (out.report?.total || 0) >= 190,
  topicAggregated: Boolean(out.report?.basics)
    && out.report.basics.questions > 0
    && out.report.basics.percent > 0
    && out.report.basics.percent < 100,
  studentsAggregated: out.report?.alice?.passed >= 1
    && out.report?.bob?.passed === 0
    && out.report?.alice?.unsolved < out.report?.bob?.unsolved,
  sortedByUnsolved: out.report?.firstRow === 'stu_ca_bob',
  studentDenied: out.studentDenied === 403,
  emptyClassSafe: out.emptyClass?.status === 200
    && out.emptyClass?.members === 0
    && out.emptyClass?.students === 0
    && out.emptyClass?.allZero === true,
  noFatal: !out.fatal,
};
out.verdict.allPass = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allPass) process.exitCode = 1;
