/**
 * 题目发布状态：
 *   ① 管理员可以把题改成未发布
 *   ② 学生列表里看不到这道题
 *   ③ 学生直接判这道题 → 403（只藏列表挡不住知道题号的人）
 *   ④ 管理员仍然看得到（否则没法再编辑回来）
 *   ⑤ 改回已发布 → 学生又能看到
 * 用法：node tools/check-publish-state.js
 */
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { rm, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5331);
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));

function client() {
  let token = '';
  return async (pathname, { method = 'GET', body } = {}) => {
    const headers = {};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(BASE + pathname, {
      method, headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    if (data && data.token) token = data.token;
    return { status: res.status, data };
  };
}

await rm(DATA_TEST, { recursive: true, force: true });

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: PASS, PYEXAM_DATA_DIR: DATA_TEST,
  },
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
  await stu('/api/auth/register', { method: 'POST', body: { username: 'alice', password: 'pass1234' } });

  const count = async c => (await c('/api/questions')).data?.length ?? -1;
  out.before = { student: await count(stu), admin: await count(admin) };

  // 管理员把 b01 下架
  const saved = await admin('/api/admin/questions/b01', { method: 'PUT', body: { published: false } });
  out.unpublish = { status: saved.status, applied: saved.data?.applied, published: saved.data?.question?.published };

  out.afterUnpublish = {
    student: await count(stu),
    admin: await count(admin),
    studentHasB01: (await stu('/api/questions/b01')).status,
    adminHasB01: (await admin('/api/questions/b01')).status,
  };

  // 学生硬判这道题
  const judged = await stu('/api/judge', {
    method: 'POST',
    body: { questionId: 'b01', code: 'a, b = map(int, input().split())\nprint(a + b)' },
  });
  out.studentJudge = { status: judged.status, error: judged.data?.error };

  // 管理员仍可判（要能自己验证题目数据）
  const adminJudge = await admin('/api/judge', {
    method: 'POST',
    body: { questionId: 'b01', code: 'a, b = map(int, input().split())\nprint(a + b)' },
  });
  out.adminJudge = { status: adminJudge.status, all: adminJudge.data?.all };

  // 重新发布
  await admin('/api/admin/questions/b01', { method: 'PUT', body: { published: true } });
  out.republished = {
    student: await count(stu),
    judgeStatus: (await stu('/api/judge', {
      method: 'POST',
      body: { questionId: 'b01', code: 'a, b = map(int, input().split())\nprint(a + b)' },
    })).status,
  };
} catch (e) {
  out.fatal = e.message;
} finally {
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

out.verdict = {
  unpublishedApplied: out.unpublish?.status === 200 && out.unpublish?.published === false,
  studentCountDropped: out.afterUnpublish?.student === (out.before?.student ?? -2) - 1,
  adminStillSees: out.afterUnpublish?.admin === out.before?.admin,
  studentCannotFetch: out.afterUnpublish?.studentHasB01 === 404,
  adminCanFetch: out.afterUnpublish?.adminHasB01 === 200,
  studentCannotJudge: out.studentJudge?.status === 403,
  adminCanJudge: out.adminJudge?.status === 200 && out.adminJudge?.all === true,
  republishedRestores: out.republished?.student === out.before?.student
    && out.republished?.judgeStatus === 200,
  noFatal: !out.fatal,
};
out.verdict.allPass = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allPass) process.exitCode = 1;
