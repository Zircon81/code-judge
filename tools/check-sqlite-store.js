/**
 * SQLite 提交后端的主链路。
 *
 * 生产 data/ 里存在 submissions.sqlite 时走 SQLite；而隔离测试目录里
 * 这个文件一开始不存在，绝大多数用例实际跑在 JSON 后端上。
 * 这里显式强制 sqlite，覆盖四条最容易出问题的路径：
 *   ① 判题落库
 *   ② 同题同码去重（60 秒窗口）
 *   ③ 源码加密落盘（磁盘上搜不到明文标记）
 *   ④ 分页与重启后仍在
 *
 * 用法：node tools/check-sqlite-store.js
 */
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { readFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5531);
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const MARK = 'SQLITE-PROBE-MARK';
const CODE_A = `# ${MARK}\na, b = map(int, input().split())\nprint(a + b)`;
const CODE_B = 'a, b = map(int, input().split())\nprint(a * b)';

await rm(DATA_DIR, { recursive: true, force: true });

async function launch() {
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT),
      HTTPS: '0',
      HOST: '127.0.0.1',
      ADMIN_PASSWORD: PASS,
      PYEXAM_DATA_DIR: DATA_DIR,
      PYEXAM_SUBMISSIONS_STORE: 'sqlite',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let log = '';
  child.stdout.on('data', d => { log += d; });
  child.stderr.on('data', d => { log += d; });
  // 横幅是逐行打印的，「机考训练」只是第一行；等到末行后再发请求，
  // 否则可能读到半截横幅（提交存储还没打印）并在启动探测未完成时抢跑。
  for (let i = 0; i < 120; i++) {
    await sleep(250);
    if (/停止：Ctrl/.test(log)) break;
    if (child.exitCode !== null) break;
  }
  await sleep(300);
  return { child, log: () => log };
}

function stop(inst) {
  try { execFileSync('taskkill', ['/PID', String(inst.child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
}

const out = {};
let inst = await launch();
try {
  const reg = await (await fetch(BASE + '/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'stu_sqlite', password: 'pass1234' }),
  })).json();
  const token = reg.token || '';
  const call = (pathname, body) => fetch(BASE + pathname, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then(async r => ({ status: r.status, data: await r.json().catch(() => null) }));

  out.mode = /提交存储\s+SQLite/.test(inst.log()) ? 'sqlite' : 'unknown';

  const first = await call('/api/judge', { questionId: 'b01', code: CODE_A });
  out.firstJudge = { status: first.status, all: first.data?.all };

  /* 同题同码的冷却为 5 秒；等过去之后再交一次，验证 60 秒窗口内合并 */
  await sleep(5400);
  const again = await call('/api/judge', { questionId: 'b01', code: CODE_A });
  out.dedupeJudge = { status: again.status, all: again.data?.all };

  const second = await call('/api/judge', { questionId: 'b02', code: CODE_B });
  out.secondJudge = { status: second.status, all: second.data?.all };

  const all = await call('/api/submissions?limit=10');
  const page0 = await call('/api/submissions?limit=1&offset=0');
  const page1 = await call('/api/submissions?limit=1&offset=1');
  const page2 = await call('/api/submissions?limit=1&offset=2');
  out.storage = {
    total: Array.isArray(all.data) ? all.data.length : -1,
    pageSizes: [page0.data, page1.data, page2.data].map(x => (Array.isArray(x) ? x.length : -1)),
  };

  let plaintextFound = false;
  for (const name of ['submissions.sqlite', 'submissions.sqlite-wal', 'submissions.sqlite-shm']) {
    try {
      const bytes = await readFile(path.join(DATA_DIR, name));
      if (bytes.includes(MARK) || bytes.includes('map(int')) plaintextFound = true;
    } catch { /* 文件不存在（shm 可能没有） */ }
  }
  out.encryptedAtRest = !plaintextFound;

  stop(inst);
  await sleep(600);
  inst = await launch();
  const afterRestart = await call('/api/submissions?limit=10');
  out.afterRestart = Array.isArray(afterRestart.data) ? afterRestart.data.length : -1;
} catch (e) {
  out.fatal = e.message;
} finally {
  stop(inst);
  await sleep(300);
  await rm(DATA_DIR, { recursive: true, force: true });
}

out.verdict = {
  sqliteMode: out.mode === 'sqlite',
  judged: out.firstJudge?.status === 200 && out.firstJudge?.all === true,
  deduped: out.storage?.total === 2,
  paginated: JSON.stringify(out.storage?.pageSizes) === JSON.stringify([1, 1, 0]),
  encryptedAtRest: out.encryptedAtRest === true,
  survivesRestart: out.afterRestart === 2,
  noFatal: !out.fatal,
};
out.verdict.allPass = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allPass) process.exitCode = 1;
