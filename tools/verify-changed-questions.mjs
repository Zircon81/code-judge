/**
 * 体检改了题库之后，确认受影响题目的答案仍然能 AC。
 *
 * 动过的地方：30 个测试点的 input 补空串、adv02 换样例、sx09 补模板。
 * 前两项可能影响判题结果，必须重跑。
 */
import { spawn } from 'node:child_process';
import { randomInt, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = 8660 + randomInt(10);
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = path.join(ROOT, 'data-test');
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* 受影响的题：补过 input 的第一道、改了样例的、补了模板的，再加 5 道新题 */
const IDS = ['s01', 'l01', 'd01', 'adv02', 'sx09', 'sz16', 'sz17', 'sz18', 'sz19', 'sz20'];

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}
const realSol = path.join(ROOT, 'data', 'solutions.json');
if (fs.existsSync(realSol)) fs.copyFileSync(realSol, path.join(DATA_TEST, 'solutions.json'));

for (const f of ['users.json', 'submissions.json', 'exams.json']) {
  fs.writeFileSync(path.join(DATA_TEST, f), '[]', 'utf8');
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

const out = [];

try {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const reg = await api(null, '/api/auth/register', {
    username: 'vc_' + randomBytes(2).toString('hex'),
    password: 'pass1234',
  });
  const token = reg.data?.token;

  const sols = JSON.parse(fs.readFileSync(path.join(DATA_TEST, 'solutions.json'), 'utf8'));

  for (const id of IDS) {
    const code = sols[id]?.python?.code;
    if (!code) { out.push({ id, error: '没有 Python 答案' }); continue; }

    const r = await api(token, '/api/judge', { questionId: id, language: 'python', code });
    out.push({
      id,
      status: r.status,
      all: r.data?.all,
      passed: r.data?.passed,
      total: r.data?.total,
      error: r.data?.error || '',
    });
  }
} catch (e) {
  out.push({ fatal: e.message });
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

console.log(JSON.stringify(out, null, 1));

const ok = out.every(r => r.all === true || (r.passed > 0 && r.passed === r.total));
console.log(ok ? '\n  全部 AC' : '\n  [FAIL] 有题目未通过');
if (!ok) process.exitCode = 1;
