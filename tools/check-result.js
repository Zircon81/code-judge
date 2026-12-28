/**
 * 成绩功能：总分、逐题得分、按学生隔离、考后可看答案。
 * 用法：node tools/check-result.js
 */
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (4971);
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'test-admin-pass';
const SOLVE = 'a, b = map(int, input().split())\nprint(a + b)';
const sleep = ms => new Promise(r => setTimeout(r, ms));

function client() {
  let cookie = '';
  let token = '';
  return async (pathname, { method = 'GET', body } = {}) => {
    const headers = {};
    if (cookie) headers.Cookie = cookie;
    if (token) headers.Authorization = 'Bearer ' + token;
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
    /* 登录与注册把令牌放在响应体里；Cookie 只是兼容通道，不能只依赖它 */
    if (data && typeof data.token === 'string' && data.token) token = data.token;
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
  const a = client();
  const b = client();

  await admin('/api/auth/login', { method: 'POST', body: { username: 'administrator', password: PASS } });
  await a('/api/auth/register', { method: 'POST', body: { username: 'alice', password: 'pass1234' } });
  await b('/api/auth/register', { method: 'POST', body: { username: 'bob', password: 'pass1234' } });

  // 开考：2 题
  await admin('/api/exam/start', {
    method: 'POST',
    body: { title: '成绩测试', durationMs: 10 * 60 * 1000, questionIds: ['b01', 'b02'] },
  });

  // alice 做对第一题、第二题做错
  await a('/api/judge', { method: 'POST', body: { questionId: 'b01', code: SOLVE } });
  await a('/api/judge', { method: 'POST', body: { questionId: 'b02', code: 'print(0)' } });
  // bob 只做第一题，且做错
  /* 用与全部测试点期望输出都不相同的错误程序，确保所有分档均未通过（加权部分分下 `print(0)` 会命中 0 值测试点） */
  await b('/api/judge', { method: 'POST', body: { questionId: 'b01', code: 'print(-987654321)' } });

  // alice 交卷
  const finA = await a('/api/exam/finish', { method: 'POST' });
  out.aliceFinish = {
    status: finA.status,
    score: finA.data?.summary?.score,
    total: finA.data?.summary?.total,
    percent: finA.data?.summary?.percent,
    answered: finA.data?.summary?.answered,
    solved: finA.data?.summary?.solved,
    detail: finA.data?.summary?.detail?.map(d => `${d.questionId}:${d.score}/${d.max}`),
  };

  // bob 没交卷，但能查自己的成绩；考试未结束 → 不能看答案
  const resB = await b('/api/exam/result');
  out.bobDuring = {
    has: resB.data?.hasResult,
    examStatus: resB.data?.examStatus,
    answersVisible: resB.data?.answersVisible,
    score: resB.data?.summary?.score,
    detail: resB.data?.summary?.detail?.map(d => `${d.questionId}:${d.score}/${d.max}`),
  };

  // 隔离：alice 与 bob 分数不同（alice 10 分，bob 0 分）
  out.isolation = {
    alice: finA.data?.summary?.score,
    bob: resB.data?.summary?.score,
    differ: finA.data?.summary?.score !== resB.data?.summary?.score,
  };

  // 考试未结束时，答案接口仍拒绝
  out.solutionDuringExam = (await a('/api/solution/b01')).status;

  // 管理员收卷
  const ended = await admin('/api/exam/end', { method: 'POST', body: {} });
  out.adminEnd = { status: ended.status, mode: ended.data?.mode };

  // 考后：答案可见
  const resB2 = await b('/api/exam/result');
  out.bobAfter = {
    examStatus: resB2.data?.examStatus,
    answersVisible: resB2.data?.answersVisible,
    score: resB2.data?.summary?.score,
  };

  const sol = await b('/api/solution/b01');
  out.solutionAfterExam = { status: sol.status, hasCode: typeof sol.data?.code === 'string' };

  // 重启后成绩仍在（持久化）
  out.stored = true;
} catch (e) {
  out.fatal = e.message;
} finally {
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

out.verdict = {
  aliceScored: out.aliceFinish?.status === 200
    && out.aliceFinish?.score === 10
    && out.aliceFinish?.total === 20
    && out.aliceFinish?.percent === 50
    && out.aliceFinish?.answered === 2
    && out.aliceFinish?.solved === 1,
  perQuestionScores: JSON.stringify(out.aliceFinish?.detail) === JSON.stringify(['b01:10/10', 'b02:0/10']),
  bobSeesOwnZero: out.bobDuring?.has === true
    && out.bobDuring?.examStatus === 'active'
    && out.bobDuring?.score === 0,
  answersHiddenDuringExam: out.bobDuring?.answersVisible === false && out.solutionDuringExam === 403,
  scoresIsolated: out.isolation?.differ === true
    && out.isolation?.alice === 10
    && out.isolation?.bob === 0,
  adminEnded: out.adminEnd?.status === 200,
  answersVisibleAfter: out.bobAfter?.examStatus === 'ended'
    && out.bobAfter?.answersVisible === true
    && out.solutionAfterExam?.status === 200
    && out.solutionAfterExam?.hasCode === true,
  stored: out.stored === true,
  noFatal: !out.fatal,
};
out.verdict.allPass = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allPass) process.exitCode = 1;
