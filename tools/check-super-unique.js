/**
 * 超级管理员有且仅有一个。
 *
 * super 的唯一来源是 builtin（注册/改角色都造不出第二个），
 * 所以「多个」只可能来自手动编辑 users.json。
 * 这里伪造一个多 super 的数据文件，验证启动时的归一化：
 * 保留内置账号，其余摘掉标记（账号不删）。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9440 + Math.floor(Math.random() * 10));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const ADMIN_PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, 'public', 'data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}

/** 起一次服务。 */
const start = () => spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: ADMIN_PASS, PYEXAM_DATA_DIR: DATA_TEST, PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});

const waitUp = async () => {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) return true; } catch { /* 等 */ }
  }
  return false;
};

const out = {};
let child = start();

try {
  /* 先让它建好内置管理员 */
  if (!await waitUp()) throw new Error('服务没起来');

  /* 第一轮：确认初始状态只有一个超管 */
  const login1 = await fetch(BASE + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'administrator', password: ADMIN_PASS }),
  }).then(r => r.json());

  const users1 = await fetch(BASE + '/api/admin/users', {
    headers: { Authorization: 'Bearer ' + login1.token },
  }).then(r => r.json());
  out.initialSuper = users1.filter(u => u.super).length;

  /* 另一个普通管理员升上来 */
  const reg = await fetch(BASE + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'dupe_adm', password: 'pass1234' }),
  }).then(r => r.json());

  /* 升为管理员 —— 这样伪造的第二个 super 是「降为普通管理员」而不是学生 */
  await fetch(BASE + `/api/admin/users/${reg.user?.id}/role`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json', Authorization: 'Bearer ' + login1.token,
      'X-Admin-Confirm': 'ROLE', 'X-Admin-Reason': encodeURIComponent('super-unique regression'),
      'X-Admin-Password': ADMIN_PASS,
    },
    body: JSON.stringify({ role: 'admin' }),
  });

  /* 停服务，手动把 dupe_adm 改成 builtin —— 模拟「手动编辑数据文件造出第二个 super」 */
  child.kill('SIGKILL');
  await sleep(700);

  const usersFile = path.join(DATA_TEST, 'users.json');
  const raw = JSON.parse(fs.readFileSync(usersFile, 'utf8'));
  const dupe = raw.find(u => u.username === 'dupe_adm');
  dupe.builtin = true;
  fs.writeFileSync(usersFile, JSON.stringify(raw, null, 2), 'utf8');

  /* 第二轮：重启，归一化应把多余的超管摘掉 */
  child = start();
  if (!await waitUp()) throw new Error('第二次没起来');

  const login2 = await fetch(BASE + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'administrator', password: ADMIN_PASS }),
  }).then(r => r.json());

  const users2 = await fetch(BASE + '/api/admin/users', {
    headers: { Authorization: 'Bearer ' + login2.token },
  }).then(r => r.json());

  out.afterSuper = users2.filter(u => u.super).length;
  out.dupeStillThere = users2.some(u => u.username === 'dupe_adm');
  out.dupeRole = users2.find(u => u.username === 'dupe_adm')?.role;
  /* 被摘标记的账号保留管理员身份（只是不再是超管） */
  out.dupeDemotedNotDeleted = out.dupeStillThere && out.dupeRole === 'admin';
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  startsWithOne: out.initialSuper === 1,
  normalizedToOne: out.afterSuper === 1,
  dupeAccountSurvives: out.dupeDemotedNotDeleted === true,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
