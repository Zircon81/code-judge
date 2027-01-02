/**
 * 静态存储加密 + 审计哈希链。
 *
 * ① 磁盘上的学生源码必须是密文（`enc:v1:` 前缀），接口读出来是明文
 * ② 审计日志每条带 prev/hash，改动任意一条后校验能发现问题
 *
 * 第 ① 条的判据要直接读文件 —— 只看接口返回明文的话，
 * 一个「明文存储、接口也返回明文」的实现同样能通过。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9460 + Math.floor(Math.random() * 10));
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
for (const f of ['users.json', 'submissions.json', 'exams.json', 'drafts.json', 'classes.json']) {
  fs.writeFileSync(path.join(DATA_TEST, f), '[]', 'utf8');
}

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

/* 危险操作二次确认头（见 server/admin-guard.js）：测试以管理员身份操作时自动补齐 */
const adminDangerHeaders = (p, method, body) => {
  const m = (method || (body ? 'POST' : 'GET')).toUpperCase();
  if (!String(p).startsWith('/api/admin/')) return {};
  const path = String(p).split('?')[0];
  const reason = encodeURIComponent('regression test');
  const full = word => ({ 'X-Admin-Confirm': word, 'X-Admin-Reason': reason, 'X-Admin-Password': ADMIN_PASS });
  if (m === 'POST' && (/^\/api\/admin\/users\/[^/]+\/role$/.test(path) || path === '/api/admin/users/bulk')) return full('ROLE');
  if (m === 'POST' && /^\/api\/admin\/users\/[^/]+\/password$/.test(path)) return full('RESET');
  if (m === 'DELETE' && (/^\/api\/admin\/users\/[^/]+$/.test(path) || path === '/api/admin/users/bulk-delete')) return full('DELETE');
  if (m === 'POST' && path === '/api/admin/users/bulk-delete') return full('DELETE');
  if (m === 'POST' && path === '/api/admin/restore/apply') return full('RESTORE');
  if (m === 'POST' && path === '/api/admin/integrity/resign') return full('RESIGN');
  if (m === 'POST' && path === '/api/admin/security' && String(body?.action || '') === 'set-policy') return full('POLICY');
  if (m === 'DELETE' && /^\/api\/admin\/(classes|exams)\/[^/]+$/.test(path)) return { 'X-Admin-Confirm': 'DELETE', 'X-Admin-Reason': reason };
  return {};
};

const api = async (token, p, body, method) => {
  const res = await fetch(BASE + p, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...adminDangerHeaders(p, method, body) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
};

try {
  if (!await waitUp()) throw new Error('服务没起来');

  const login = await api(null, '/api/auth/login', { username: 'administrator', password: ADMIN_PASS });
  const token = login.data?.token;

  const stu = await api(null, '/api/auth/register', {
    username: 'vault_' + Math.random().toString(36).slice(2, 5), password: 'pass1234',
  });
  const stuToken = stu.data?.token;

  /* ---------- ① 判题产生一条提交记录 ---------- */
  const judged = await api(stuToken, '/api/judge', {
    code: 'print("VAULT_SECRET_MARKER")\n',
    questionId: 'b01',
    language: 'python',
  });
  out.judgeStatus = judged.status;

  /* 等落盘 */
  await sleep(600);

  const subsFile = path.join(DATA_TEST, 'submissions.json');
  const subsRaw = fs.readFileSync(subsFile, 'utf8');
  const subs = JSON.parse(subsRaw);

  out.recordCount = subs.length;
  /* 磁盘上是密文 */
  out.diskIsCipher = subs.some(s => typeof s.code === 'string' && s.code.startsWith('enc:v1:'));
  out.diskHasNoPlaintext = !subsRaw.includes('VAULT_SECRET_MARKER');
  out.fileHasKey = fs.existsSync(path.join(DATA_TEST, 'vault.key'));

  /* 接口读出来是明文 */
  const detail = await api(stuToken, '/api/submissions/' + subs[0]?.id);
  out.apiReturnsPlaintext = typeof detail.data?.code === 'string'
    && detail.data.code.includes('VAULT_SECRET_MARKER');

  /* ---------- ② 审计哈希链 ---------- */
  /* 制造几条审计（改角色会记） */
  const target = await api(null, '/api/auth/register', {
    username: 'chain_' + Math.random().toString(36).slice(2, 5), password: 'pass1234',
  });
  await api(token, `/api/admin/users/${target.data?.user?.id}/role`, { role: 'admin' }, 'POST');
  await api(token, `/api/admin/users/${target.data?.user?.id}/role`, { role: 'student' }, 'POST');

  const auditFile = path.join(DATA_TEST, 'audit.json');
  const audit = JSON.parse(fs.readFileSync(auditFile, 'utf8'));
  out.auditCount = audit.length;
  out.auditHasHash = audit.every(e => typeof e.hash === 'string' && e.hash.length === 64);
  out.auditHasPrev = audit.some(e => typeof e.prev === 'string');

  const verified = await api(token, '/api/admin/audit/verify');
  out.verifyOk = verified.data?.ok === true;
  out.verifyCount = verified.data?.verified;

  /* ---------- ③ 篡改一条，校验应失败 ---------- */
  child.kill('SIGKILL');
  await sleep(700);

  const tampered = JSON.parse(fs.readFileSync(auditFile, 'utf8'));
  /* 改中间那条的 target —— 内容变了但 hash 没跟着变 */
  const mid = Math.floor(tampered.length / 2);
  tampered[mid].target = 'TAMPERED_TARGET';
  fs.writeFileSync(auditFile, JSON.stringify(tampered, null, 2), 'utf8');

  child = start();
  if (!await waitUp()) throw new Error('第二次没起来');

  const login2 = await api(null, '/api/auth/login', { username: 'administrator', password: ADMIN_PASS });
  const broken = await api(login2.data?.token, '/api/admin/audit/verify');
  out.tamperDetected = broken.data?.ok === false;
  out.brokenAtTarget = broken.data?.brokenAt?.target;
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  judgeRan: out.judgeStatus === 200,
  submissionSaved: (out.recordCount || 0) >= 1,

  /* 磁盘上是密文 */
  diskStoredEncrypted: out.diskIsCipher === true,
  diskHasNoPlaintext: out.diskHasNoPlaintext === true,
  vaultKeyCreated: out.fileHasKey === true,

  /* 接口读出来是明文（加密对上层透明） */
  apiDecrypts: out.apiReturnsPlaintext === true,

  /* 哈希链 */
  auditChained: out.auditHasHash === true && out.auditHasPrev === true,
  chainVerifies: out.verifyOk === true,
  /* 至少有一条带 hash 的记录被验过 —— 数量取决于本轮造了几条审计 */
  chainCounted: (out.verifyCount || 0) >= 1,

  /* 篡改可检测 */
  tamperDetected: out.tamperDetected === true,
  pointsAtTamperedRecord: out.brokenAtTarget === 'TAMPERED_TARGET',
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
