/**
 * 题目在线编辑：管理员改标题/分值/测试点，学生无权修改。
 * 用法：node tools/check-edit.js
 */
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (4941);
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'test-admin-pass';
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

for (const f of ['users.json', 'submissions.json', 'exams.json', 'pepper.key']) {
  await rm(path.join(ROOT, 'data-test', f), { force: true });
}

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PYEXAM_DATA_DIR: (process.env.PYEXAM_TEST_DIR ? path.resolve(process.env.PYEXAM_TEST_DIR) : path.join(ROOT, 'data-test')), PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1', ADMIN_PASSWORD: PASS },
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
  await stu('/api/auth/register', { method: 'POST', body: { username: 'bob', password: 'pass1234' } });

  const before = await admin('/api/questions/b01');
  out.before = { title: before.data?.title, score: before.data?.score, tests: before.data?.tests?.length };

  // 学生无权改
  out.studentEdit = (await stu('/api/admin/questions/b01', {
    method: 'PUT', body: { title: '被学生改了' },
  })).status;

  // 管理员改标题与分值
  const saved = await admin('/api/admin/questions/b01', {
    method: 'PUT', body: { title: '两数之和（在线编辑）', score: 15 },
  });
  out.adminEdit = { status: saved.status, applied: saved.data?.applied };

  const after = await admin('/api/questions/b01');
  out.after = { title: after.data?.title, score: after.data?.score };

  // 改测试点（同时刷新样例）
  const tests = [{ input: '7 8', expected: '15' }];
  const saved2 = await admin('/api/admin/questions/b01', {
    method: 'PUT', body: { tests },
  });
  const after2 = await admin('/api/questions/b01');
  out.tests = {
    status: saved2.status,
    count: after2.data?.tests?.length,
    sampleInput: after2.data?.sampleInput,
    sampleOutput: after2.data?.sampleOutput,
  };

  // 非法输入
  out.badScore = (await admin('/api/admin/questions/b01', { method: 'PUT', body: { score: 0 } })).status;
  out.badTests = (await admin('/api/admin/questions/b01', { method: 'PUT', body: { tests: [] } })).status;

  // 答案编辑
  const solSave = await admin('/api/admin/solutions/b01', {
    method: 'PUT', body: { code: 'a, b = map(int, input().split())\nprint(a + b)', complexity: 'O(1)', idea: '在线编辑' },
  });
  out.solutionEdit = { status: solSave.status, codeLen: solSave.data?.code?.length };

  // 改完用新测试点判一次，确认真的生效
  const judge = await admin('/api/judge', {
    method: 'POST', body: { questionId: 'b01', code: 'a, b = map(int, input().split())\nprint(a + b)' },
  });
  out.judgeAfterEdit = { status: judge.status, all: judge.data?.all, total: judge.data?.total };
} catch (e) {
  out.fatal = e.message;
} finally {
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  for (const f of ['users.json', 'submissions.json', 'exams.json', 'pepper.key']) {
    await rm(path.join(ROOT, 'data-test', f), { force: true });
  }
}

console.log(JSON.stringify(out, null, 1));
