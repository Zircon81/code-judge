/**
 * 超级管理员 TOTP 双因子回归（server + 真实 HTTP）。
 * 覆盖：仅超管可用、绑定密钥/启用、8 个一次性恢复码、登录缺码 428、错误码拒绝、
 * 动态码与恢复码登录、恢复码一次性消费、自助关闭。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { totpAt } from '../server/totp.js';

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9720 + Math.floor(Math.random() * 25));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR ? path.resolve(process.env.PYEXAM_TEST_DIR) : path.join(ROOT, 'data-test');
const PASS = 'Totp-test-pass-1';
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const [src, dest] of [[path.join(ROOT, 'data', 'questions.json'), 'questions.json'], [path.join(ROOT, 'data', 'solutions.json'), 'solutions.json'], [path.join(ROOT, 'public', 'data', 'topics.json'), 'topics.json']]) {
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, dest));
}

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1', ADMIN_PASSWORD: PASS, PYEXAM_DATA_DIR: DATA_TEST, PYEXAM_DISABLE_DOCKER: '1' },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});

const out = {};
const api = async (token, p, body, method) => {
  const res = await fetch(BASE + p, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  return { status: res.status, data };
};
const login = (extra = {}) => api(null, '/api/auth/login', { username: 'administrator', password: PASS, ...extra });

try {
  let up = false;
  for (let i = 0; i < 100; i += 1) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) { up = true; break; } } catch { /* 等待 */ }
  }
  out.up = up;
  if (!up) throw new Error('服务未能启动');

  const first = await login();
  const token = first.data?.token || '';
  out.loginOk = first.status === 200 && typeof token === 'string';

  const status0 = await api(token, '/api/auth/totp');
  out.statusSuper = status0.status === 200 && status0.data?.superAdmin === true && status0.data?.enabled === false;

  const setup = await api(token, '/api/auth/totp', { action: 'setup' });
  out.setupOk = setup.status === 200 && /^[A-Z2-7]{16,}$/.test(setup.data?.secret || '') && String(setup.data?.uri || '').startsWith('otpauth://totp/');
  const secret = setup.data?.secret || '';

  const enable = await api(token, '/api/auth/totp', { action: 'enable', code: '000000' });
  out.enableRejectsWrong = enable.status === 400;

  const enabled = await api(token, '/api/auth/totp', { action: 'enable', code: totpAt(secret) });
  const recovery = enabled.data?.recoveryCodes || [];
  out.enableOk = enabled.status === 200 && recovery.length === 8;

  const noCode = await login();
  out.loginRequiresTotp = noCode.status === 428 && noCode.data?.code === 'TOTP_REQUIRED';
  const wrongCode = await login({ totpCode: '000000' });
  out.loginRejectsWrong = wrongCode.status === 428 && wrongCode.data?.code === 'TOTP_REQUIRED';

  const withCode = await login({ totpCode: totpAt(secret) });
  out.loginWithCode = withCode.status === 200 && typeof withCode.data?.token === 'string';
  const token2 = withCode.data?.token || '';

  const withRecovery = await login({ recoveryCode: recovery[0] });
  out.loginWithRecovery = withRecovery.status === 200 && typeof withRecovery.data?.token === 'string';
  const reuse = await login({ recoveryCode: recovery[0] });
  out.recoverySingleUse = reuse.status === 428;

  const status1 = await api(token2, '/api/auth/totp');
  out.recoveryDecremented = status1.data?.enabled === true && status1.data?.recoveryRemaining === 7;

  const student = await api(null, '/api/auth/register', { username: 'totp_stu', password: '12345678' });
  const stuSetup = await api(student.data?.token, '/api/auth/totp', { action: 'setup' });
  out.studentForbidden = stuSetup.status === 403;

  const disabled = await api(token2, '/api/auth/totp', { action: 'disable', code: totpAt(secret) });
  out.disableOk = disabled.status === 200 && disabled.data?.enabled === false;
  const afterDisable = await login();
  out.loginAfterDisable = afterDisable.status === 200;
} catch (err) {
  out.fatal = err.message + '\n' + (err.stack || '').split('\n').slice(0, 3).join('\n');
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {};
for (const [k, v] of Object.entries(out)) if (k !== 'fatal') verdict[k] = v === true;
const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
