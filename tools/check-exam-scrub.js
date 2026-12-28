/** 检查练习样例、考试题库脱敏和静态题库兼容入口。 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (8200 + Math.floor(Math.random() * 20));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'solutions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}
fs.writeFileSync(path.join(DATA_TEST, 'users.json'), '[]', 'utf8');
fs.writeFileSync(path.join(DATA_TEST, 'submissions.json'), '[]', 'utf8');
fs.writeFileSync(path.join(DATA_TEST, 'exams.json'), '[]', 'utf8');

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: 'test-admin-pass',
    PYEXAM_DATA_DIR: DATA_TEST,
    PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});

async function api(token, pathname, body) {
  const res = await fetch(BASE + pathname, {
    method: body ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
}

const out = {};
const rnd = () => Math.random().toString(36).slice(2, 6);

try {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const reg = await api(null, '/api/auth/register', {
    username: 'scrub_' + rnd(),
    password: 'pass1234',
  });
  const token = reg.data?.token;

  /* ---- 练习模式：expected 和 hint 都应该在 ---- */
  const practice = await api(token, '/api/questions');
  const pList = Array.isArray(practice.data) ? practice.data : [];
  const pOne = pList.find(q => Array.isArray(q.tests) && q.tests.some(t => t.expected));

  out.practice = {
    status: practice.status,
    count: pList.length,
    hasExpected: !!pOne,
    hasHint: pList.some(q => q.hint),
    samplesOnly: pList.every(q => q.tests?.length <= 1 && q.tests.every(t => t.input === q.sampleInput && t.expected === q.sampleOutput)),
  };

  /* ---- 造一场进行中的考试 ---- */
  const bank = JSON.parse(fs.readFileSync(path.join(DATA_TEST, 'questions.json'), 'utf8'));
  const list = Array.isArray(bank) ? bank : bank.questions;
  const q0 = list[0];
  const now = Date.now();

  fs.writeFileSync(path.join(DATA_TEST, 'exams.json'), JSON.stringify([{
    id: 'exam_scrub',
    title: '脱敏测试考试',
    questionIds: [q0.id],
    startAt: now - 60000,
    endsAt: now + 3600000,
    durationMs: 3600000,
    createdBy: 'admin',
    createdAt: now - 120000,
    answers: {},
    submitted: {},
    violations: {},
  }], null, 2), 'utf8');

  await sleep(400);

  /* ---- 考试模式：expected 和 hint 都应该消失 ---- */
  const exam = await api(token, '/api/questions');
  const eList = Array.isArray(exam.data) ? exam.data : [];
  const leaks = eList.filter(q => Array.isArray(q.tests) && q.tests.some(t => 'expected' in t));

  out.exam = {
    status: exam.status,
    count: eList.length,
    leakedCount: leaks.length,
    leakedIds: leaks.slice(0, 3).map(q => q.id),
    anyHint: eList.some(q => q.hint || q.hints),
    /* 测试点条数要保留：前端靠它显示「测试点 6 组」 */
    keepsTestCount: eList.some(q => q.testCount > 0),
    testPayloadsHidden: eList.every(q => q.tests?.length === 0),
  };

  const legacy = await api(token, '/data/questions.json');
  out.legacyMatches = legacy.status === exam.status
    && JSON.stringify(legacy.data) === JSON.stringify(exam.data);

  /* 单题接口也要脱敏 */
  const single = await api(token, `/api/questions/${q0.id}`);
  out.single = {
    status: single.status,
    hasExpected: JSON.stringify(single.data || {}).includes('"expected"'),
    hasHint: !!single.data?.hint,
  };

  /* 参考答案接口：考试期间必须 403 */
  const sol = await api(token, `/api/solution/${q0.id}`);
  out.solution = { status: sol.status };
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

out.verdict = {
  /* 练习时该有的都在 */
  practiceKeepsExpected: out.practice?.hasExpected === true,
  practiceKeepsHint: out.practice?.hasHint === true,
  practiceSamplesOnly: out.practice?.samplesOnly === true,

  /* 考试时 expected 一点都不能漏 */
  examHidesExpected: (out.exam?.leakedCount ?? -1) === 0,
  examHidesHint: out.exam?.anyHint === false,
  /* 单题接口同样 */
  singleHidesExpected: out.single?.hasExpected === false,
  singleHidesHint: out.single?.hasHint === false,

  /* 题目保留测试点数量。 */
  examKeepsTestCount: out.exam?.keepsTestCount === true,
  examHidesTestPayloads: out.exam?.testPayloadsHidden === true,
  legacyMatches: out.legacyMatches === true,

  /* 参考答案接口 403 */
  solutionBlocked: out.solution?.status === 403,
};
out.verdict.allOk = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allOk) process.exitCode = 1;
