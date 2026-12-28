/**
 * 数据文件的读写健壮性。
 *
 * 三条：
 *   ① 正常写入后重启，数据还在
 *   ② 文件损坏时备份留档，且**不把空数据写回去**（这是最要命的）
 *   ③ 临时文件不会残留成正式文件
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (8800 + Math.floor(Math.random() * 10));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const sleep = ms => new Promise(r => setTimeout(r, ms));

const prepare = () => {
  fs.rmSync(DATA_TEST, { recursive: true, force: true });
  fs.mkdirSync(DATA_TEST, { recursive: true });
  for (const f of ['questions.json', 'topics.json']) {
    const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
  }
  for (const f of ['users.json', 'submissions.json', 'exams.json']) {
    fs.writeFileSync(path.join(DATA_TEST, f), '[]', 'utf8');
  }
};

const start = () => spawn(process.execPath, ['server/index.js'], {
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

const up = async () => {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) return true; } catch { /* 等 */ }
  }
  return false;
};

const out = {};
let child = null;

try {
  /* ---------- ① 正常写入 → 重启 → 还在 ---------- */
  prepare();
  child = start();
  await up();

  const reg = await fetch(BASE + '/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'di_' + Math.random().toString(36).slice(2, 6), password: 'pass1234' }),
  }).then(r => r.json()).catch(() => null);

  out.registered = !!reg?.token;

  child.kill('SIGKILL');
  await sleep(500);

  const usersAfterKill = JSON.parse(fs.readFileSync(path.join(DATA_TEST, 'users.json'), 'utf8'));
  out.persistedAfterKill = Array.isArray(usersAfterKill) && usersAfterKill.length > 0;

  child = start();
  await up();

  /* ---------- ② 文件损坏 → 备份且不覆盖 ---------- */
  const before = usersAfterKill.length;

  /*
   * 塞一段非法 JSON，模拟「写到一半被杀」。
   *
   * 必须**重启之后**再读 —— `usersCache` 是进程内缓存，
   * 不重启的话读的还是缓存里的旧表，损坏的文件根本没被碰到，
   * 测出来就会是「一切正常」的假象。
   */
  fs.writeFileSync(path.join(DATA_TEST, 'users.json'), '{"broken": [', 'utf8');

  child.kill('SIGKILL');
  await sleep(600);
  child = start();
  await up();

  /*
   * 触发一次读盘：登录会走 listUsers。
   * 期望结果是 500 之类的失败，**而不是「登录成功但用户表被清空」**。
   */
  const broken = await fetch(BASE + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'nobody', password: 'x' }),
  }).then(r => ({ status: r.status })).catch(e => ({ status: 0, error: e.message }));

  out.brokenRead = broken;

  /* 读盘失败不能把损坏的文件覆盖掉 */
  const rawStillBroken = fs.readFileSync(path.join(DATA_TEST, 'users.json'), 'utf8');
  out.didNotOverwrite = rawStillBroken === '{"broken": [';

  /* 是否留下了 .corrupt-* 备份 */
  const backups = fs.readdirSync(DATA_TEST).filter(f => f.includes('.corrupt'));
  out.corruptBackups = backups.length;

  /* ---------- ③ 没有残留的 .tmp ---------- */
  const tmps = fs.readdirSync(DATA_TEST).filter(f => f.endsWith('.tmp'));
  out.leftoverTmp = tmps;
} catch (e) {
  out.fatal = e.message;
} finally {
  try { if (child) child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  registers: out.registered === true,
  survivesRestart: out.persistedAfterKill === true,

  /*
   * 损坏时读盘要失败（4xx/5xx），不能静默当成空表。
   *
   * 这是最关键的一条：静默当成空表之后，下一次写入就会用
   * 「空数组 + 一个用户」覆盖磁盘，原有账号全部消失，
   * 而且日志里没有任何痕迹 —— 那才是「重启后代码丢了」的典型成因。
   */
  corruptFailsLoudly: out.brokenRead?.status >= 400,

  /* 损坏的原文件必须still在（没被覆盖成合法的空数组） */
  corruptNotOverwritten: out.didNotOverwrite === true,

  /* 留了备份，能人工恢复 */
  corruptBackedUp: (out.corruptBackups ?? 0) > 0,

  /* 没有半截的 .tmp 文件 */
  noLeftoverTmp: (out.leftoverTmp || []).length === 0,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
