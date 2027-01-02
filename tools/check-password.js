/**
 * 密码：管理员重置（免旧密码） + 用户自己改（要旧密码）。
 *
 * 两条路径最容易混淆：
 *   · 重置**不该**要求旧密码 —— 学生忘了密码才来找老师
 *   · 修改**必须**要求旧密码 —— 否则别人趁你离开电脑就能锁死你
 * 所以这里分别验「不给旧密码也能重置」和「旧密码错则改不了」。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (8160 + Math.floor(Math.random() * 20));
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
fs.writeFileSync(path.join(DATA_TEST, 'users.json'), '[]', 'utf8');
fs.writeFileSync(path.join(DATA_TEST, 'submissions.json'), '[]', 'utf8');
fs.writeFileSync(path.join(DATA_TEST, 'exams.json'), '[]', 'utf8');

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
  /* 重置密码属于危险操作：确认词 + 原因 + 当前管理员密码 */
  const extra = /^\/api\/admin\/users\/[^/]+\/password$/.test(pathname)
    ? { 'X-Admin-Confirm': 'RESET', 'X-Admin-Reason': encodeURIComponent('password regression test'), 'X-Admin-Password': 'test-admin-pass' }
    : {};
  const res = await fetch(BASE + pathname, {
    method: body ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...extra,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
}

const out = {};
const rnd = () => Math.random().toString(36).slice(2, 6);

try {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  /* 注册一个学生，初始密码 pass1234 */
  const uname = 'pw_' + rnd();
  const reg = await api(null, '/api/auth/register', {
    username: uname,
    password: 'pass1234',
  });
  const stuToken = reg.data?.token;
  const stuId = reg.data?.user?.id;

  /* 管理员登录 */
  const adminLogin = await api(null, '/api/auth/login', {
    username: 'administrator',
    password: 'test-admin-pass',
  });
  const adminToken = adminLogin.data?.token;

  /* ① 管理员重置密码：不提供旧密码 */
  const reset = await api(adminToken, `/api/admin/users/${stuId}/password`, {});
  out.reset = {
    status: reset.status,
    hasTemporaryPassword: typeof reset.data?.temporaryPassword === 'string' && reset.data.temporaryPassword.length >= 20,
    expiresSoon: reset.data?.expiresAt > Date.now() && reset.data.expiresAt <= Date.now() + 900000,
    /* 响应里不该回传用户 hash / salt */
    leaksHash: JSON.stringify(reset.data || {}).includes('hash'),
  };

  const temporaryPassword = reset.data?.temporaryPassword;
  const resetWithoutNew = await api(null, '/api/auth/login', { username: uname, password: temporaryPassword });
  out.resetRequiresNew = resetWithoutNew.status === 409 && resetWithoutNew.data?.code === 'PASSWORD_RESET_REQUIRED'
    && !resetWithoutNew.data?.token;
  out.revokedByReset = (await api(reg.data?.token, '/api/questions')).status;
  const loginAfterReset = await api(null, '/api/auth/login', {
    username: uname,
    password: temporaryPassword,
    newPassword: 'reset-completed-123',
  });
  out.loginAfterReset = { status: loginAfterReset.status, ok: !!loginAfterReset.data?.token };

  /* 旧密码应该失效 */
  const loginOld = await api(null, '/api/auth/login', {
    username: uname,
    password: 'pass1234',
  });
  out.loginOld = { status: loginOld.status };

  /* ② 学生自己改密码：先试错旧密码 */
  const newTok = loginAfterReset.data?.token;
  const wrongOld = await api(newTok, '/api/auth/password', {
    oldPassword: 'not-the-password',
    newPassword: 'brandnew123',
  });
  out.wrongOld = { status: wrongOld.status, error: wrongOld.data?.error || '' };

  /* 正确旧密码 */
  const rightOld = await api(newTok, '/api/auth/password', {
    oldPassword: 'reset-completed-123',
    newPassword: 'brandnew123',
  });
  out.rightOld = { status: rightOld.status };
  out.revokedByChange = (await api(newTok, '/api/questions')).status;
  out.rotatedSession = (await api(rightOld.data?.token, '/api/questions')).status;
  /* 改密重签的会话也要记下设备信息，否则「在线设备」显示成未知设备 */
  const rotatedSessions = await api(rightOld.data?.token, '/api/auth/sessions');
  const rotatedCurrent = (rotatedSessions.data?.rows || []).find(row => row.current);
  out.rotatedDevice = { status: rotatedSessions.status, ua: rotatedCurrent?.ua || '', ip: rotatedCurrent?.ip || '' };

  /* 新密码能登录，旧的不能 */
  const loginNew = await api(null, '/api/auth/login', {
    username: uname,
    password: 'brandnew123',
  });
  const loginResetPw = await api(null, '/api/auth/login', {
    username: uname,
    password: temporaryPassword,
  });
  out.loginNew = { ok: !!loginNew.data?.token };
  out.loginResetPw = { ok: !!loginResetPw.data?.token };

  /* ③ 太短的新密码要被拒 */
  const shortPw = await api(loginNew.data?.token, '/api/auth/password', {
    oldPassword: 'brandnew123',
    newPassword: 'short',
  });
  out.shortPw = { status: shortPw.status };

  /* ④ 学生无权调用重置接口 */
  const forbidden = await api(loginNew.data?.token, `/api/admin/users/${stuId}/password`, {});
  out.forbidden = { status: forbidden.status };
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

out.verdict = {
  /* ① 重置不需要旧密码，返回初始密码提示 */
  resetWorks: out.reset?.status === 200,
  resetIssuesExpiringCredential: out.reset?.hasTemporaryPassword && out.reset?.expiresSoon,
  resetRequiresNew: out.resetRequiresNew === true,
  resetRevokesSessions: out.revokedByReset === 401,
  changeRevokesSessions: out.revokedByChange === 401,
  newSessionWorks: out.rotatedSession === 200,
  changeKeepsDevice: out.rotatedDevice?.status === 200
    && (out.rotatedDevice?.ua || '').length > 0 && (out.rotatedDevice?.ip || '').length > 0,

  /* 重置后初始密码能登录 */
  canLoginWithReset: out.loginAfterReset?.ok === true,
  /* 旧密码失效 */
  oldPasswordDead: out.loginOld?.status === 401,

  /* ② 旧密码错 → 401，且提示明确 */
  wrongOldRejected: out.wrongOld?.status === 401
    && /旧密码/.test(out.wrongOld?.error || ''),
  /* 旧密码对 → 改成新密码 */
  changeWorks: out.rightOld?.status === 200,
  newPasswordWorks: out.loginNew?.ok === true,
  resetPasswordDead: out.loginResetPw?.ok === false,

  /* ③ 短密码被拒 */
  shortRejected: out.shortPw?.status === 400,

  /* ④ 学生不能自己「重置」——那是管理员权限 */
  studentCannotReset: out.forbidden?.status === 403,

  /* 响应里不能带 hash */
  noHashLeak: out.reset?.leaksHash === false,
};
out.verdict.allOk = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allOk) process.exitCode = 1;
