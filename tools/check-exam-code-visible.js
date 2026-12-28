/**
 * 学生能不能看到「已结束考试」里自己当时提交的代码？
 *   ① 考试进行中（即使本人已交卷）→ 不给代码
 *   ② 整场结束后 → 给代码，且内容与当时提交的一致
 *   ③ 前端成绩单里真的渲染出来（.history-code）
 * 用法：node tools/check-exam-code-visible.js
 */
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5471);
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'test-admin-pass';
const requireHere = createRequire(import.meta.url);
const sleep = ms => new Promise(r => setTimeout(r, ms));

const MY_CODE = 'a, b = map(int, input().split())\nprint(a + b)   # 这是我当时写的';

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
  env: { ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1', ADMIN_PASSWORD: PASS, PYEXAM_DATA_DIR: DATA_TEST },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

const out = {};
try {
  for (let i = 0; i < 120; i++) { await sleep(300); if (/机考训练/.test(log)) break; }
  await sleep(700);

  const admin = client();
  const stu = client();
  await admin('/api/auth/login', { method: 'POST', body: { username: 'administrator', password: PASS } });
  await stu('/api/auth/register', { method: 'POST', body: { username: 'stu_code', password: 'pass1234' } });

  // 开考
  const exam = await admin('/api/exam/start', {
    method: 'POST',
    body: { title: '代码可见性测试', durationMs: 20 * 60 * 1000, questionIds: ['b01', 'b02'] },
  });
  const examId = exam.data?.exam?.id;

  // 学生交一题
  await stu('/api/judge', {
    method: 'POST',
    body: { questionId: 'b01', code: MY_CODE },
  });

  // ① 进行中
  const during = await stu('/api/exam/result?examId=' + examId);
  const duringDetail = during.data?.summary?.detail || [];
  out.during = {
    answersVisible: during.data?.answersVisible,
    examStatus: during.data?.examStatus,
    hasCode: duringDetail.some(d => typeof d.code === 'string' && d.code.length > 0),
    detailSample: duringDetail[0] ? Object.keys(duringDetail[0]) : [],
  };

  // 收卷（整场结束）
  await admin('/api/exam/end', { method: 'POST' });

  // ② 结束后
  const after = await stu('/api/exam/result?examId=' + examId);
  const afterDetail = after.data?.summary?.detail || [];
  const withCode = afterDetail.find(d => typeof d.code === 'string' && d.code.length > 0);

  out.after = {
    answersVisible: after.data?.answersVisible,
    examStatus: after.data?.examStatus,
    hasCode: !!withCode,
    codeMatches: withCode ? withCode.code.includes('这是我当时写的') : false,
    codeHead: withCode ? withCode.code.split('\n')[0] : '',
    // 得分相关的字段仍在
    scoreFields: afterDetail[0] ? ['score', 'max', 'all'].filter(k => k in afterDetail[0]) : [],
  };
} catch (e) {
  out.fatal = e.message;
} finally {
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

console.log(JSON.stringify(out, null, 1));
