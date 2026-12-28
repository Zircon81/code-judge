/**
 * 并发判题不能丢提交记录，也不能把机器打爆。
 *
 *   ① 12 个用户各发一次判题，全部返回 200
 *   ② 12 条提交都落库（逐个用户查自己的历史求和）
 *   ③ 判题期间没有出现 "EBUSY/EMFILE/ENOENT" 之类的进程错误
 *
 * 为什么不是「同一个用户发 12 个」：判题闸门按用户限流（perKey=2），
 * 同一用户第 3 个请求会直接拿 429。那是防止一个人占满队列的设计行为，
 * 不是丢失提交。并发落库要验的是「不同人的请求同时进来」。
 *
 * 用法：node tools/check-concurrency.js
 */
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5381);
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'test-admin-pass';
const USERS = 12;
const sleep = ms => new Promise(r => setTimeout(r, ms));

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
  for (let i = 0; i < 100; i++) { await sleep(300); if (/机考训练/.test(log)) break; }
  await sleep(700);

  const stamp = Date.now().toString(36);
  const users = [];
  for (let i = 0; i < USERS; i++) {
    const res = await fetch(BASE + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: `cc_${stamp}_${i}`, password: 'pass1234' }),
    });
    const data = await res.json().catch(() => ({}));
    users.push({ token: data.token || '', status: res.status });
  }
  out.registered = users.every(u => Boolean(u.token));

  const started = Date.now();
  const results = await Promise.all(users.map(u => fetch(BASE + '/api/judge', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(u.token ? { Authorization: 'Bearer ' + u.token } : {}),
    },
    body: JSON.stringify({ questionId: 'b01', code: 'a, b = map(int, input().split())\nprint(a + b)' }),
  }).then(r => r.status).catch(e => 'ERR ' + e.message)));
  const elapsed = Date.now() - started;

  out.requests = {
    count: results.length,
    statuses: [...new Set(results)],
    allOk: results.every(s => s === 200),
    elapsedMs: elapsed,
  };

  // 判题接口返回时已经 await 过写入，这里只留一点余量。
  await sleep(600);

  const counts = [];
  for (const u of users) {
    const res = await fetch(BASE + '/api/submissions?limit=5', {
      headers: u.token ? { Authorization: 'Bearer ' + u.token } : {},
    });
    const list = await res.json().catch(() => null);
    counts.push(Array.isArray(list) ? list.length : -1);
  }
  const saved = counts.reduce((n, x) => n + (x > 0 ? x : 0), 0);

  out.submissions = {
    perUser: counts,
    saved,
    expected: USERS,
    noLoss: saved === USERS && counts.every(n => n === 1),
  };

  // 进程级错误
  out.logErrors = log.split('\n')
    .filter(l => /EMFILE|ENOENT|EBUSY|EAGAIN|Error: spawn/.test(l))
    .slice(0, 4);
} catch (e) {
  out.fatal = e.message;
} finally {
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

out.verdict = {
  registered: out.registered === true,
  requestsAllOk: out.requests?.allOk === true,
  noLoss: out.submissions?.noLoss === true,
  noProcessErrors: (out.logErrors || []).length === 0,
  noFatal: !out.fatal,
};
out.verdict.allPass = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allPass) process.exitCode = 1;
