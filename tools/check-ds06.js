/** ds06 端到端判题：走 /api/judge，确认新期望能 AC。 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (8670 + Math.floor(Math.random() * 10));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}
fs.copyFileSync(path.join(ROOT, 'data', 'solutions.json'), path.join(DATA_TEST, 'solutions.json'));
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

const out = {};

try {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const reg = await api(null, '/api/auth/register', {
    username: 'd6_' + Math.random().toString(36).slice(2, 6),
    password: 'pass1234',
  });
  const token = reg.data?.token;

  const sols = JSON.parse(fs.readFileSync(path.join(DATA_TEST, 'solutions.json'), 'utf8'));
  const code = sols.ds06?.python?.code || '';

  const r = await api(token, '/api/judge', { questionId: 'ds06', language: 'python', code });

  out.judge = {
    status: r.status,
    all: r.data?.all,
    passed: r.data?.passed,
    total: r.data?.total,
    error: r.data?.error || '',
  };

  /* 题面里不该再有「空串 / 空行」这种说法 */
  const qs = await api(token, '/api/questions');
  const q = (Array.isArray(qs.data) ? qs.data : []).find(x => x.id === 'ds06');
  out.face = {
    hasSentinel: /输出一个短横线/.test(q?.description || '')
      || /输出 `-`/.test(q?.outputFormat || ''),
    noEmptyMention: !/输出空串|输出一个空行/.test(
      (q?.description || '') + (q?.outputFormat || ''),
    ),
  };
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  judgedAll: out.judge?.all === true && out.judge?.passed === out.judge?.total,
  faceUpdated: out.face?.hasSentinel === true && out.face?.noEmptyMention === true,
};

console.log(JSON.stringify({ ...out, verdict }, null, 1));
if (!Object.values(verdict).every(Boolean)) process.exitCode = 1;
