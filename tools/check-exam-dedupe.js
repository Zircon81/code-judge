/**
 * 考试题单必须去重：同一道题在 questionIds 里出现两次，总分会被算成两倍。
 *   ① 创建时传重复 id → 存下来的题单已去重
 *   ② 成绩总分按去重后的题数算，不翻倍
 *   ③ 手动往 exams.json 塞重复 id（模拟旧数据）→ 成绩仍只算一次
 *   ④ 修改考试时传重复 id → 已去重
 * 用法：node tools/check-exam-dedupe.js
 */
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { rm, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5301);
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));

function client() {
  // 服务端已不再用 Cookie 认证，只认 Authorization 头；
  // 登录返回的 token 要自己存下来带着走。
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

  // b01 与 b02 各 10 分；故意把 b01 传三次
  const created = await admin('/api/exam/start', {
    method: 'POST',
    body: { title: '去重测试', durationMs: 20 * 60 * 1000, questionIds: ['b01', 'b01', 'b02', 'b01'] },
  });
  const examId = created.data?.exam?.id;
  out.created = {
    status: created.status,
    questionIds: created.data?.exam?.questionIds,
    count: (created.data?.exam?.questionIds || []).length,
    deduped: (created.data?.exam?.questionIds || []).length === 2,
  };

  // 判一题然后交卷，看总分
  await stu('/api/judge', {
    method: 'POST',
    body: { questionId: 'b01', code: 'a, b = map(int, input().split())\nprint(a + b)' },
  });
  const finished = await stu('/api/exam/finish', { method: 'POST' });
  const summary = finished.data?.summary;
  out.summary = {
    status: finished.status,
    total: summary?.total,
    score: summary?.score,
    detailCount: summary?.detail?.length,
    // 10 + 10 = 20，不能是 30 或 40
    totalCorrect: summary?.total === 20,
  };

  // ③ 模拟旧数据：直接往文件里塞重复 id
  const file = path.join(DATA_TEST, 'exams.json');
  const list = JSON.parse(await readFile(file, 'utf8'));
  const target = list.find(e => e.id === examId);
  if (target) {
    target.questionIds = ['b01', 'b01', 'b02'];
    await writeFile(file, JSON.stringify(list, null, 2), 'utf8');
  }

  const after = await stu('/api/exam/result?examId=' + examId);
  out.legacyDup = {
    status: after.status,
    total: after.data?.summary?.total,
    detailCount: after.data?.summary?.detail?.length,
    // 旧数据也不该翻倍
    stillCorrect: after.data?.summary?.total === 20,
  };

  // ④ 修改时传重复
  const patched = await admin('/api/admin/exams/' + examId, {
    method: 'PATCH',
    body: { questionIds: ['b02', 'b02', 'b02'] },
  });
  out.patched = {
    status: patched.status,
    questionIds: patched.data?.questionIds,
    deduped: (patched.data?.questionIds || []).length === 1,
  };
} catch (e) {
  out.fatal = e.message;
} finally {
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

out.verdict = {
  createDeduped: out.created?.status === 200 && out.created?.deduped === true && out.created?.count === 2,
  totalNotDoubled: out.summary?.status === 200 && out.summary?.totalCorrect === true,
  legacyNotDoubled: out.legacyDup?.status === 200 && out.legacyDup?.stillCorrect === true,
  /*
   * 考试进行中改题单会被服务端拒绝（exam.js 的守卫：只能改名称）。
   * 这里断言的是「拒绝改题单」，不是「去重后接受」—— 后者会绕过正在考试的人的题单。
   */
  patchBlockedWhileActive: out.patched?.status === 409,
  noFatal: !out.fatal,
};
out.verdict.allPass = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allPass) process.exitCode = 1;
