/**
 * 用户签名密钥 + 提交签名。
 *
 * ① 每个用户注册时生成一对 ECDSA P-256 密钥（公钥明文、私钥加密存盘）
 * ② 私钥不出现在任何对外接口（publicUser / listUsers）
 * ③ 提交代码带 signedAt（时间戳）+ signature（数字签名）
 * ④ 验证：正确的代码验签通过，篡改代码或时间戳都验不过
 * ⑤ 老用户（没有 signKey）启动回填
 *
 * 前半是纯单元（直接 import），后半走 HTTP 验证提交→验签全链路。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
process.env.PYEXAM_DATA_DIR = DATA_TEST;
process.env.PYEXAM_DISABLE_DOCKER = '1';

const out = {};

try {
  fs.rmSync(DATA_TEST, { recursive: true, force: true });
  fs.mkdirSync(DATA_TEST, { recursive: true });
  for (const f of ['questions.json', 'topics.json']) {
    const src = path.join(ROOT, 'public', 'data', f);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
  }

  const vault = await import('../server/vault.js');
  const signing = await import('../server/signing.js');
  const auth = await import('../server/auth.js');

  await vault.initVault();

  /* ---------- ① 密钥对 ---------- */

  const kp = signing.generateUserKeyPair();
  out.hasPublic = typeof kp.publicKey === 'string' && kp.publicKey.startsWith('-----BEGIN PUBLIC KEY-----');
  out.hasPrivate = typeof kp.privateKey === 'string' && kp.privateKey.startsWith('-----BEGIN PRIVATE KEY-----');

  /* ---------- ② 签名/验证（纯函数） ---------- */

  const code = 'print(1)';
  const ts = 1700000000000;
  const sig = signing.signCode(kp.privateKey, 'u1', code, ts);
  out.signs = !!sig;
  out.verifies = signing.verifyCode(kp.publicKey, 'u1', code, ts, sig);
  out.rejectsTamperedCode = !signing.verifyCode(kp.publicKey, 'u1', 'print(2)', ts, sig);
  out.rejectsTamperedTs = !signing.verifyCode(kp.publicKey, 'u1', code, ts + 1, sig);
  out.rejectsWrongUser = !signing.verifyCode(kp.publicKey, 'u2', code, ts, sig);

  /* ---------- ③ 私钥加密存储 ---------- */

  const sealed = signing.sealPrivateKey(kp.privateKey);
  out.sealedHasPrefix = typeof sealed === 'string' && sealed.startsWith('enc:v1:');
  out.sealedNotRaw = sealed !== kp.privateKey;
  out.openRoundtrip = signing.openPrivateKey(sealed) === kp.privateKey;

  /* ---------- ⑤ 老用户回填（先于注册，保证 usersCache 未初始化） ---------- */

  const usersFile = path.join(DATA_TEST, 'users.json');
  fs.writeFileSync(usersFile, JSON.stringify([{
    id: 'u_legacy', username: 'legacy_user', nickname: 'legacy_user',
    role: 'student', createdAt: 1, lastLoginAt: null,
    salt: 'x', hash: 'y',
  }], null, 2), 'utf8');

  await auth.ensureUserKeys();
  const legacyFull = await auth.findUserById('u_legacy');
  out.legacyBackfilled = !!(legacyFull?.signKey?.public && legacyFull?.signKey?.private);

  /* ---------- ④ 注册生成密钥 + 不泄露 ---------- */

  const r = await auth.register({ username: 'sign_u', password: 'pass1234' });
  out.registerOk = !!r.token;

  /* publicUser（register 返回的 user）不含 signKey */
  out.publicUserLeaksNoKey = !('signKey' in (r.user || {}));

  /* 完整用户对象（findUserById）里有加密的 signKey */
  const full = await auth.findUserById(r.user.id);
  out.userHasKey = !!(full?.signKey?.public && full?.signKey?.private);
  out.userPrivateSealed = typeof full?.signKey?.private === 'string'
    && full.signKey.private.startsWith('enc:v1:');

} catch (e) {
  out.fatal = e.message + '\n' + (e.stack || '').split('\n').slice(0, 3).join('\n');
}

/* ================= HTTP 全链路 ================= */

const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9710 + Math.floor(Math.random() * 10));
const BASE = 'http://127.0.0.1:' + PORT;
const ADMIN_PASS = 'test-admin-pass';
const sleep = ms => new Promise(res => setTimeout(res, ms));

let child = null;
const HTTP_DATA = DATA_TEST + '-http-' + Date.now().toString(36);
try {
  fs.rmSync(HTTP_DATA, { recursive: true, force: true });
  fs.mkdirSync(HTTP_DATA, { recursive: true });
  for (const f of ['questions.json', 'topics.json']) {
    const src = path.join(ROOT, 'public', 'data', f);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(HTTP_DATA, f));
  }
  for (const f of ['users.json', 'submissions.json', 'exams.json', 'drafts.json', 'classes.json']) {
    fs.writeFileSync(path.join(HTTP_DATA, f), '[]', 'utf8');
  }

  child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1', ADMIN_PASSWORD: ADMIN_PASS, PYEXAM_DATA_DIR: HTTP_DATA, PYEXAM_DISABLE_DOCKER: '1' },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });

  let stderr = '';
  child.stderr.on('data', d => { stderr += d.toString(); });

  let ready = false;
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) { ready = true; break; } } catch { /* 等 */ }
  }
  out.httpReady = ready;
  if (!ready) out.httpStderr = stderr.split('\n').filter(x => x.trim()).slice(0, 6).join(' | ');

  const login = await fetch(BASE + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'administrator', password: ADMIN_PASS }),
  }).then(r => r.json());
  const H = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + login.token };

  const stu = await fetch(BASE + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'http_sign', password: 'pass1234' }),
  }).then(r => r.json());

  const judge = await fetch(BASE + '/api/judge', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + stu.token },
    body: JSON.stringify({ code: 'a=int(input())\nb=int(input())\nprint(a+b)', questionId: 'b01', language: 'python' }),
  }).then(r => r.json()).catch(() => null);

  out.judgeReached = !!judge;

  const subs = await fetch(BASE + '/api/admin/submissions?limit=20', { headers: H }).then(r => r.json()).catch(() => []);
  const mine = (Array.isArray(subs) ? subs : []).find(s => s.userId === stu.user?.id);
  out.submissionSigned = !!(mine?.signature && typeof mine?.signedAt === 'number');

  if (mine?.id) {
    const v = await fetch(BASE + `/api/admin/submissions/${mine.id}/verify`, { headers: H }).then(r => r.json()).catch(() => null);
    out.singleVerifyOk = v?.ok === true;
    out.singleVerifyReason = v?.reason || '';

    const b = await fetch(BASE + '/api/admin/submissions/verify?limit=10', { headers: H }).then(r => r.json()).catch(() => null);
    out.batchVerifyWorks = !!b && typeof b.total === 'number' && typeof b.badCount === 'number';
  }

} catch (e) {
  out.httpFatal = e.message;
} finally {
  if (child) { try { child.kill('SIGKILL'); } catch { /* 忽略 */ } }
  await sleep(300);
  try { fs.rmSync(HTTP_DATA, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  hasPublic: out.hasPublic === true,
  hasPrivate: out.hasPrivate === true,
  signs: out.signs === true,
  verifies: out.verifies === true,
  rejectsTamperedCode: out.rejectsTamperedCode === true,
  rejectsTamperedTs: out.rejectsTamperedTs === true,
  rejectsWrongUser: out.rejectsWrongUser === true,

  sealedHasPrefix: out.sealedHasPrefix === true,
  sealedNotRaw: out.sealedNotRaw === true,
  openRoundtrip: out.openRoundtrip === true,

  legacyBackfilled: out.legacyBackfilled === true,

  registerOk: out.registerOk === true,
  publicUserLeaksNoKey: out.publicUserLeaksNoKey === true,
  userHasKey: out.userHasKey === true,
  userPrivateSealed: out.userPrivateSealed === true,

  judgeReached: out.judgeReached === true,
  submissionSigned: out.submissionSigned === true,
  singleVerifyOk: out.singleVerifyOk === true,
  batchVerifyWorks: out.batchVerifyWorks === true,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
