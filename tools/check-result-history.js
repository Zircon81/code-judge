/**
 * 考试记录列表 + 答题代码快照：
 *   ① 历史列表返回该考生参加过的多场，按时间倒序
 *   ② 考试进行中不返回代码；整场结束后返回
 *   ③ 带 examId 可查历史某一场
 * 用法：node tools/check-result-history.js
 */
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (4991);
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'test-admin-pass';
const SOLVE = 'a, b = map(int, input().split())\nprint(a + b)';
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

  // ---- 第一场 ----
  await admin('/api/exam/start', {
    method: 'POST',
    body: { title: '第一场', durationMs: 5 * 60 * 1000, questionIds: ['b01'] },
  });
  await stu('/api/judge', { method: 'POST', body: { questionId: 'b01', code: SOLVE } });
  await stu('/api/exam/finish', { method: 'POST' });

  // 进行中：不给代码
  const during = await stu('/api/exam/result');
  out.duringExam = {
    answersVisible: during.data?.answersVisible,
    hasCode: !!(during.data?.summary?.detail?.[0]?.code),
  };

  await admin('/api/exam/end', { method: 'POST', body: {} });
  await sleep(150);

  // 结束后：给代码
  const after = await stu('/api/exam/result');
  out.afterExam = {
    answersVisible: after.data?.answersVisible,
    hasCode: !!(after.data?.summary?.detail?.[0]?.code),
    codeFirstLine: (after.data?.summary?.detail?.[0]?.code || '').split('\n')[0],
    score: after.data?.summary?.score,
  };

  // ---- 第二场（时间不重叠：先把第一场的 endsAt 拨到过去由 end 完成，已结束）----
  await sleep(200);
  const started2 = await admin('/api/exam/start', {
    method: 'POST',
    body: { title: '第二场', durationMs: 5 * 60 * 1000, questionIds: ['b02'] },
  });
  out.secondStart = started2.status;
  await stu('/api/judge', { method: 'POST', body: { questionId: 'b02', code: 'print(0)' } });
  await stu('/api/exam/finish', { method: 'POST' });
  await admin('/api/exam/end', { method: 'POST', body: {} });

  // ---- 历史列表 ----
  const hist = await stu('/api/exam/history');
  out.history = {
    status: hist.status,
    count: hist.data?.exams?.length,
    titles: hist.data?.exams?.map(e => e.title),
    firstScore: hist.data?.exams?.[0]?.score,
    firstTotal: hist.data?.exams?.[0]?.total,
    hasCodeInList: JSON.stringify(hist.data?.exams || []).includes('input()'),
  };

  // ---- 按 id 查历史某一场 ----
  const firstExamId = hist.data?.exams?.find(e => e.title === '第一场')?.id;
  const byId = await stu('/api/exam/result' + (firstExamId ? '?examId=' + firstExamId : ''));
  out.byExamId = {
    title: byId.data?.summary?.title,
    score: byId.data?.summary?.score,
    hasCode: !!(byId.data?.summary?.detail?.[0]?.code),
  };

  // ---- 隔离：另一个人看不到 alice 的记录 ----
  const bob = client();
  await bob('/api/auth/register', { method: 'POST', body: { username: 'bob', password: 'pass1234' } });
  const bobHist = await bob('/api/exam/history');
  out.bobHistory = { count: bobHist.data?.exams?.length };
} catch (e) {
  out.fatal = e.message;
} finally {
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

console.log(JSON.stringify(out, null, 1));
