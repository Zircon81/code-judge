/**
 * 新增题的端到端判题。
 *
 * 前面所有验证都是在本地直接跑参考解，
 * 但真正要证明的是「提交到判题接口能 AC」——
 * 中间还隔着参数解析、超时、输出比对、语言识别。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = 8640 + Math.floor(Math.random() * 10);
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = path.join(ROOT, 'data-test');
const sleep = ms => new Promise(r => setTimeout(r, ms));

const IDS = ['sz16', 'sz17', 'sz18', 'sz19', 'sz20'];

/* 准备隔离数据目录：题库与答案从真实目录复制 */
fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'solutions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}
/* 答案在 data/ 下，也复制一份 */
const realSol = path.join(ROOT, 'data', 'solutions.json');
if (fs.existsSync(realSol)) {
  fs.copyFileSync(realSol, path.join(DATA_TEST, 'solutions.json'));
}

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
    username: 'nq_' + Math.random().toString(36).slice(2, 6),
    password: 'pass1234',
  });
  const token = reg.data?.token;

  /* 题库里能查到这 5 道题，且字段完整 */
  const qs = await api(token, '/api/questions');
  const list = Array.isArray(qs.data) ? qs.data : [];
  out.listed = IDS.map(id => {
    const q = list.find(x => x.id === id);
    return {
      id,
      found: !!q,
      /* 前端渲染题面需要的字段 */
      hasBody: !!(q?.description && q?.inputFormat && q?.outputFormat),
      testCount: q?.tests?.length ?? 0,
      /* 练习模式应该有 expected（离线判题要用） */
      hasExpected: Array.isArray(q?.tests) && q.tests.every(t => t.expected !== undefined),
    };
  });

  /* 逐题提交参考答案 */
  const sols = JSON.parse(fs.readFileSync(path.join(DATA_TEST, 'solutions.json'), 'utf8'));

  out.judge = [];
  for (const id of IDS) {
    const code = sols[id]?.python?.code;
    if (!code) {
      out.judge.push({ id, error: '没有 Python 答案' });
      continue;
    }

    const r = await api(token, '/api/judge', {
      questionId: id,
      language: 'python',
      code,
    });

    out.judge.push({
      id,
      status: r.status,
      /* 判题结果里通常有 all / passed / total */
      all: r.data?.all,
      passed: r.data?.passed,
      total: r.data?.total,
      error: r.data?.error || '',
    });
  }
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  allListed: out.listed?.every(x => x.found) === true,
  allHaveBody: out.listed?.every(x => x.hasBody) === true,
  /* 练习模式下应当带 expected，否则浏览器内兜底判题失效 */
  allExposeExpected: out.listed?.every(x => x.hasExpected) === true,
  /* 5 道题的参考答案都要 AC */
  allAccepted: Array.isArray(out.judge) && out.judge.length === IDS.length
    && out.judge.every(j => j.all === true || (j.passed > 0 && j.passed === j.total)),
};

console.log(JSON.stringify({ ...out, verdict }, null, 1));
if (!Object.values(verdict).every(Boolean)) process.exitCode = 1;
