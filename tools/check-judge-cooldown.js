/**
 * 判题冷却：同一道题 5 秒内只判一次。
 *
 * 防的是「反复提交探数据」——结果里带着每个测试点的耗时，
 * 学生能靠大量样本反推数据规模。卡住频率后这条路走不通。
 *
 * 验四件事：
 *   ① 连着交同一题 → 第二次被拒
 *   ② 被拒的响应里**不带任何结果信息**（耗时、通过数都没有）
 *   ③ 换一道题不受影响
 *   ④ 等够 5 秒之后又能交
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (6900 + Math.floor(Math.random() * 40));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'solutions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
  const alt = path.join(ROOT, 'data', f);
  const from = fs.existsSync(src) ? src : alt;
  if (fs.existsSync(from)) fs.copyFileSync(from, path.join(DATA_TEST, f));
}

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

try {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const token = (await api(null, '/api/auth/register', {
    username: 'cool_' + Math.random().toString(36).slice(2, 6),
    password: 'pass1234',
  })).data?.token;

  const sol = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'solutions.json'), 'utf8'));
  const code = sol.b01.python.code;
  const code2 = sol.b02.python.code;

  /* ① 并发两个同题请求：第二个必须被拦 */
  const [first, second] = await Promise.all([
    api(token, '/api/judge', { questionId: 'b01', code, language: 'python' }),
    sleep(60).then(() => api(token, '/api/judge', { questionId: 'b01', code, language: 'python' })),
  ]);

  out.first = { status: first.status, hasMs: Array.isArray(first.data?.cases) && first.data.cases.some(c => c.ms > 0) };
  out.second = {
    status: second.status,
    error: second.data?.error,
    hint: second.data?.hint,
    /* 最关键：被拒时不能夹带任何结果字段 */
    leaked: ['cases', 'passed', 'total', 'score', 'all', 'ms']
      .filter(k => second.data && second.data[k] !== undefined),
  };

  /* ③ 换一道题：不该被拦 */
  const other = await api(token, '/api/judge', { questionId: 'b02', code: code2, language: 'python' });
  out.otherQuestion = { status: other.status };

  /* ④ 等过冷却期 */
  await sleep(5200);
  const again = await api(token, '/api/judge', { questionId: 'b01', code, language: 'python' });
  out.afterWait = { status: again.status };

  out.verdict = {
    firstOk: out.first.status === 200,
    secondBlocked: out.second.status === 429 && /提交过于频繁/.test(out.second.error || ''),
    /* 被拒时不泄露任何判题信息 */
    noLeak: out.second.leaked.length === 0,
    otherQuestionFree: out.otherQuestion.status === 200,
    recoversAfterWait: out.afterWait.status === 200,
  };
  out.verdict.allOk = Object.values(out.verdict).every(Boolean);
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

console.log(JSON.stringify(out, null, 1));
if (!out.verdict?.allOk) process.exitCode = 1;
