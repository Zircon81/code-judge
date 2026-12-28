/**
 * 题库缓存要能感知文件变化。
 *
 * 之前 loadQuestions 只判「缓存存在吗」，等于读过一次永不重读 ——
 * 运维改了题库、不重启服务，前端永远拉不到新题。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (7440 + Math.floor(Math.random() * 40));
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

async function api(token, pathname) {
  const res = await fetch(BASE + pathname, {
    headers: token ? { Authorization: 'Bearer ' + token } : {},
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

  const token = (await (await fetch(BASE + '/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: 'cache_' + Math.random().toString(36).slice(2, 6),
      password: 'pass1234',
    }),
  })).json())?.token;

  /* ① 第一次读，记录条数 */
  const first = await api(token, '/api/questions');
  out.before = Array.isArray(first.data) ? first.data.length : -1;

  /*
   * ② 模拟运维改题库：往测试副本里塞一道假题。
   * 直接改文件，不重启服务 —— 这正是真实场景。
   */
  const file = path.join(DATA_TEST, 'questions.json');
  const list = JSON.parse(fs.readFileSync(file, 'utf8'));
  const fake = JSON.parse(JSON.stringify(list[list.length - 1]));
  fake.id = 'zz99';
  fake.title = '缓存探针题';
  list.push(fake);
  fs.writeFileSync(file, JSON.stringify(list, null, 2), 'utf8');

  /* 文件系统 mtime 精度可能只有 1 秒，等一下再请求 */
  await sleep(1200);

  const second = await api(token, '/api/questions');
  out.after = Array.isArray(second.data) ? second.data.length : -1;
  out.hasFake = Array.isArray(second.data) && second.data.some(q => q.id === 'zz99');

  out.verdict = {
    /* 改了文件、不重启，接口条数应该跟着变 */
    picksUpChange: out.before > 0 && out.after === out.before + 1,
    seesNewQuestion: out.hasFake === true,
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
