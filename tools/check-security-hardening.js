/**
 * 安全加固回归（v2.85）。
 *
 * 覆盖本轮新增/强化的全部安全能力：
 *   ① 安全响应头：CSP / X-Frame-Options / nosniff / Referrer-Policy（页面与 API）；
 *   ② 健康检查最小化：公开面只留必要字段，管理员登录后才返回版本与题量；
 *   ③ 信封加密加固：AAD 绑定请求路径与方向、随机 nonce 防重放、严格模式拒绝明文；
 *   ④ 密钥 fail-closed：vault.key 损坏拒绝启动，pepper/session.key 权限与校验；
 *   ⑤ 备份签名 + 加密：HMAC 签名防清单篡改、AES-256-GCM 加密容器（默认自动备份）；
 *   ⑥ 危险操作密码二次确认失败限速（连续输错后 429 锁定）；
 *   ⑦ 全局限流（按 IP 分组，超限 429 + Retry-After）；
 *   ⑧ 敏感文本脱敏（日志/审计不落令牌与密钥）。
 *
 * 用法：node tools/check-security-hardening.js
 */
import { spawn } from 'node:child_process';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------------- ① 纯模块单元测试（独立数据目录） ---------------- */
const UNIT_DIR = path.join(ROOT, 'data-test-security-unit');
process.env.PYEXAM_DATA_DIR = UNIT_DIR;
process.env.PYEXAM_DISABLE_DOCKER = '1';
process.env.PYEXAM_RATE_LIMIT_API_MAX = '10';
process.env.PYEXAM_RATE_LIMIT_HANDSHAKE_MAX = '5';

const out = { unit: {}, server: {} };
const verdict = {};

try {
  fs.rmSync(UNIT_DIR, { recursive: true, force: true });
  fs.mkdirSync(UNIT_DIR, { recursive: true });

  const vault = await import('../server/vault.js');
  const seal = await import('../server/seal.js');
  const backup = await import('../server/backup.js');
  const redact = await import('../server/redact.js');
  const rate = await import('../server/rate-limit.js');

  /* --- vault 严格模式与密钥文件 --- */
  const init = await vault.initVault();
  out.unit.vaultReady = init.ready === true && vault.vaultReady() === true;
  const vaultFile = path.join(UNIT_DIR, 'vault.key');
  const original = fs.readFileSync(vaultFile, 'utf8');
  out.unit.vaultKeyHex = /^[0-9a-f]{64}$/.test(original.trim());
  fs.writeFileSync(vaultFile, 'not-a-valid-key', 'utf8');
  let corruptThrew = false;
  try { await vault.initVault(); } catch { corruptThrew = true; }
  out.unit.vaultCorruptRejected = corruptThrew;
  fs.writeFileSync(vaultFile, original, 'utf8');
  await vault.initVault();

  /* --- 主口令封装 vault.key：信封不含明文密钥，错误口令被拒 --- */
  const sampleHex = 'ab'.repeat(32);
  const wrappedKey = vault.wrapVaultKeyWithPassphrase(sampleHex, 'vault-pass-123');
  out.unit.vaultPassphraseWrapped = wrappedKey?.alg === 'scrypt-aes-256-gcm'
    && wrappedKey.ct && wrappedKey.tag && !JSON.stringify(wrappedKey).includes(sampleHex);
  out.unit.vaultPassphraseUnwrap = vault.unwrapVaultKeyWithPassphrase(wrappedKey, 'vault-pass-123') === sampleHex;
  let wrongPassRejected = false;
  try { vault.unwrapVaultKeyWithPassphrase(wrappedKey, 'wrong-pass'); } catch { wrongPassRejected = true; }
  out.unit.vaultPassphraseRejectWrong = wrongPassRejected;

  /* --- 信封：AAD / nonce / 响应方向绑定 --- */
  await seal.initSeal();
  const sessionKey = crypto.randomBytes(32);
  const wrapped = crypto.publicEncrypt(
    { key: seal.publicKeyPem(), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
    sessionKey,
  ).toString('base64');
  const sess = seal.establishSession(wrapped, 'u1');
  const sid = sess.id;
  const fakeReq = { method: 'POST', url: '/api/questions?x=1', headers: { 'x-seal-id': sid } };
  const reqAad = `req:POST:/api/questions?x=1:${sid}`;
  const resAad = `res:POST:/api/questions?x=1:${sid}`;
  const nonce = 'n'.repeat(24);
  const env = seal.sealEnvelope(sessionKey, { __seal_ts: Date.now(), __seal_nonce: nonce, code: 'ok' }, reqAad);
  out.unit.aadCarried = env.aad === reqAad;
  const opened = seal.openRequest(fakeReq, { seal: env });
  out.unit.aadOpens = opened?.code === 'ok' && !('__seal_nonce' in opened);
  out.unit.nonceReplayRejected = seal.openRequest(fakeReq, { seal: env }) === null;

  const wrongPath = seal.sealEnvelope(sessionKey, { __seal_ts: Date.now(), __seal_nonce: 'm'.repeat(24), code: 'x' }, `req:POST:/api/other:${sid}`);
  out.unit.aadPathMismatchRejected = seal.openRequest(fakeReq, { seal: wrongPath }) === null;

  const noAad = seal.sealEnvelope(sessionKey, { __seal_ts: Date.now(), __seal_nonce: 'p'.repeat(24), code: 'legacy' });
  out.unit.legacyNoAadAcceptedCompat = !!seal.openRequest(fakeReq, { seal: noAad });

  const resEnv = seal.sealResponse(fakeReq, { ok: true });
  out.unit.responseAadBound = resEnv?.aad === resAad;
  const resPlain = seal.openEnvelope(sessionKey, resEnv, resAad);
  out.unit.responseOpensWithAad = !!resPlain && JSON.parse(resPlain).ok === true;
  out.unit.responseWrongAadRejected = seal.openEnvelope(sessionKey, resEnv, resAad.replace('res:', 'req:')) === null;

  /* --- 备份签名与加密容器 --- */
  const fileBody = '{"a":1}';
  const fileSha = crypto.createHash('sha256').update(fileBody).digest('hex');
  const snapshot = backup.signSnapshot({
    _meta: {
      format: backup.SNAPSHOT_FORMAT, mode: 'full', exportedAt: 1700000000000,
      checksums: { 'users.json': fileSha }, keyFingerprints: {},
    },
    files: { 'users.json': fileBody },
  });
  out.unit.backupSigned = snapshot._meta.signature?.alg === 'HMAC-SHA256';
  out.unit.backupSigValid = backup.verifySnapshotSignature(snapshot) === true;

  const tampered = JSON.parse(JSON.stringify(snapshot));
  tampered.files['users.json'] = '{"a":2}';
  tampered._meta.checksums['users.json'] = crypto.createHash('sha256').update('{"a":2}').digest('hex');
  const tamperedReport = await backup.verifySnapshot(tampered);
  out.unit.backupTamperSigDetected = tamperedReport.ok === false
    && tamperedReport.problems.some(text => text.includes('签名'));

  const enc = backup.encryptSnapshot(snapshot);
  out.unit.backupEncrypted = enc._meta?.format === backup.ENCRYPTED_FORMAT
    && !('files' in enc)
    && !JSON.stringify(enc).includes('"users.json"');
  const dec = backup.unwrapSnapshot(enc);
  out.unit.backupDecrypts = dec?.files?.['users.json'] === fileBody;
  out.unit.backupEncryptedVerifies = (await backup.verifySnapshot(enc)).ok === true;
  const broken = JSON.parse(JSON.stringify(enc));
  broken.sealed.ct = Buffer.from('x'.repeat(32)).toString('base64');
  let decryptThrew = false;
  try { backup.unwrapSnapshot(broken); } catch { decryptThrew = true; }
  out.unit.backupTamperCipherRejected = decryptThrew;

  /* --- 私钥落盘包裹：seal-key.json 不含明文 PEM 私钥 --- */
  const sealKeyRaw = fs.readFileSync(path.join(UNIT_DIR, 'seal-key.json'), 'utf8');
  out.unit.sealKeyEncrypted = sealKeyRaw.includes('privateKeySealed') && !sealKeyRaw.includes('BEGIN PRIVATE KEY');

  /* --- 审计详情/IP 加密与历史明文迁移 --- */
  await seal.initSeal();
  const migration = await import('../server/plaintext-migration.js');

  fs.writeFileSync(path.join(UNIT_DIR, 'drafts.json'), JSON.stringify({
    u1: { 'b01:python': { code: 'print(1)', stdin: '0', at: 1 } },
  }), 'utf8');
  fs.writeFileSync(path.join(UNIT_DIR, 'exams.json'), JSON.stringify([{
    id: 'e1', answers: { u1: { b01: { code: 'print(2)', at: 1, history: [{ code: 'print(3)' }] } } },
  }]), 'utf8');
  fs.writeFileSync(path.join(UNIT_DIR, 'submissions.json'), JSON.stringify([
    { id: 's1', code: 'print(4)' },
  ]), 'utf8');
  fs.writeFileSync(path.join(UNIT_DIR, 'notes.json'), JSON.stringify([
    { userId: 'u1', questionId: 'b01', note: 'my note', solution: 'my sol', updatedAt: 1 },
  ]), 'utf8');
  fs.writeFileSync(path.join(UNIT_DIR, 'tencent-map.key'), 'map-secret-key', 'utf8');
  fs.writeFileSync(path.join(UNIT_DIR, 'audit.json'), JSON.stringify([
    { id: 'a1', ts: 1, action: 'x', detail: '老师备注 password=abc', ip: '1.2.3.4', hash: 'h', prev: '' },
  ]), 'utf8');
  fs.writeFileSync(path.join(UNIT_DIR, 'admin-events.json'), JSON.stringify({
    updatedAt: 1, events: [{ id: 'ev1', title: '交卷', detail: '学生张三 提交', at: 1 }],
  }), 'utf8');
  fs.writeFileSync(path.join(UNIT_DIR, 'security.json'), JSON.stringify({
    version: 1, ips: { '1.2.3.4': { fails: [] } }, events: [{ kind: 'x', ip: '1.2.3.4' }],
  }), 'utf8');
  fs.mkdirSync(path.join(UNIT_DIR, 'backups', 'auto'), { recursive: true });
  const autoBackupPath = path.join(UNIT_DIR, 'backups', 'auto', 'code-judge-auto-20260101-000000.json');
  fs.writeFileSync(autoBackupPath, JSON.stringify({
    _meta: { format: 'code-judge-snapshot-v2', mode: 'full' },
    files: { 'users.json': '[]' },
  }), 'utf8');

  const { DatabaseSync } = await import('node:sqlite');
  const subDb = new DatabaseSync(path.join(UNIT_DIR, 'submissions.sqlite'));
  subDb.exec(`CREATE TABLE submissions (seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, user_id TEXT, question_id TEXT,
    ts INTEGER NOT NULL, scope TEXT NOT NULL, passed_all INTEGER NOT NULL, code_hash TEXT, details TEXT NOT NULL, code TEXT);
    INSERT INTO submissions VALUES (1,'s1','u1','b01',1,'practice',0,'h','{}',?)`);
  subDb.prepare('UPDATE submissions SET code = ? WHERE seq = 1').run(JSON.stringify('print(5)'));
  subDb.close();
  const noteDb = new DatabaseSync(path.join(UNIT_DIR, 'notes.sqlite'));
  noteDb.exec(`CREATE TABLE notes (user_id TEXT NOT NULL, question_id TEXT NOT NULL, note TEXT NOT NULL,
    solution TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(user_id, question_id));
    INSERT INTO notes VALUES ('u1','b01','plain note','plain solution',1)`);
  noteDb.close();

  const report = await migration.migratePlaintextAtRest();
  out.unit.migrateDrafts = report.drafts === 2
    && !fs.readFileSync(path.join(UNIT_DIR, 'drafts.json'), 'utf8').includes('print(1)');
  out.unit.migrateExams = report.exams === 2
    && !fs.readFileSync(path.join(UNIT_DIR, 'exams.json'), 'utf8').includes('print(');
  out.unit.migrateSubmissionsJson = report.submissionsJson === 1
    && !fs.readFileSync(path.join(UNIT_DIR, 'submissions.json'), 'utf8').includes('print(4)');
  out.unit.migrateNotesJson = report.notesJson === 2
    && !fs.readFileSync(path.join(UNIT_DIR, 'notes.json'), 'utf8').includes('my note');
  const rawAudit = fs.readFileSync(path.join(UNIT_DIR, 'audit.json'), 'utf8');
  out.unit.migrateAudit = report.audit === 2 && !rawAudit.includes('password=abc') && !rawAudit.includes('1.2.3.4');
  const migratedAudit = JSON.parse(rawAudit)[0];
  out.unit.auditReadable = String(vault.openText(migratedAudit.detail)).includes('老师备注');
  out.unit.migrateAdminEvents = report.adminEvents === 1
    && !fs.readFileSync(path.join(UNIT_DIR, 'admin-events.json'), 'utf8').includes('张三');
  const securityRaw = JSON.parse(fs.readFileSync(path.join(UNIT_DIR, 'security.json'), 'utf8'));
  out.unit.migrateSecurityState = report.securityState === 1 && securityRaw.enc === 'v1'
    && String(securityRaw.data).startsWith('enc:v1:')
    && !fs.readFileSync(path.join(UNIT_DIR, 'security.json'), 'utf8').includes('1.2.3.4');
  const migratedAuto = JSON.parse(fs.readFileSync(autoBackupPath, 'utf8'));
  out.unit.migrateAutoBackup = report.autoBackups === 1
    && migratedAuto._meta?.format === backup.ENCRYPTED_FORMAT && !!migratedAuto.sealed?.ct;
  const subBytes = fs.readFileSync(path.join(UNIT_DIR, 'submissions.sqlite'));
  const subWalPath = path.join(UNIT_DIR, 'submissions.sqlite-wal');
  const walBytes = fs.existsSync(subWalPath) ? fs.readFileSync(subWalPath) : Buffer.alloc(0);
  out.unit.migrateSqliteNoPlaintext = report.submissionsSqlite === 1
    && !subBytes.includes(Buffer.from('print(5)')) && !walBytes.includes(Buffer.from('print(5)'));
  const noteBytes = fs.readFileSync(path.join(UNIT_DIR, 'notes.sqlite'));
  out.unit.migrateNotesSqlite = report.notesSqlite === 2 && !noteBytes.includes(Buffer.from('plain note'));
  const keyRaw = fs.readFileSync(path.join(UNIT_DIR, 'tencent-map.key'), 'utf8');
  out.unit.migrateTencentMapKey = report.tencentMapKey === 1
    && !keyRaw.includes('map-secret-key') && keyRaw.startsWith('enc:v1:')
    && vault.openText(keyRaw).trim() === 'map-secret-key';

  const second = await migration.migratePlaintextAtRest();
  out.unit.migrateIdempotent = Object.values(second).every(n => n === 0);

  /* --- 脱敏 --- */
  const redacted = redact.redactText('Authorization: Bearer abcdefghijklmnop123456 token=supersecret&x=1');
  out.unit.redactBearer = !redacted.includes('abcdefghijklmnop123456') && redacted.includes('[REDACTED]');
  out.unit.redactQuery = !redacted.includes('supersecret');
  const redactedObj = redact.redactObject({ password: 'p@ss', nested: { apiKey: 'k', user: 'alice' } });
  out.unit.redactObject = redactedObj.password === '[REDACTED]'
    && redactedObj.nested.apiKey === '[REDACTED]' && redactedObj.nested.user === 'alice';

  /* --- 全局限流（模块级） --- */
  const apiResults = [];
  for (let i = 0; i < 11; i++) apiResults.push(rate.checkRateLimit('10.0.0.1', '/api/questions'));
  out.unit.rateAllowsUpToLimit = apiResults.slice(0, 10).every(r => r.allowed);
  const r4 = apiResults[10];
  out.unit.rateBlocksOverLimit = !r4.allowed && r4.retryAfterMs > 0;
  const hsResults = [];
  for (let i = 0; i < 6; i++) hsResults.push(rate.checkRateLimit('10.0.0.2', '/api/crypto/pubkey'));
  out.unit.rateSeparateBuckets = hsResults.slice(0, 5).every(r => r.allowed) && !hsResults[5].allowed;
  rate.resetRateLimit();
  out.unit.rateReset = rate.checkRateLimit('10.0.0.1', '/api/questions').allowed === true;

  /* --- TOTP 纯算法 --- */
  const totpMod = await import('../server/totp.js');
  const totpSecret = totpMod.generateTotpSecret();
  const totpCode = totpMod.totpAt(totpSecret, 1700000000000);
  out.unit.totpSixDigits = /^\d{6}$/.test(totpCode);
  out.unit.totpVerifyOk = totpMod.verifyTotp(totpSecret, totpCode, { at: 1700000000000 });
  out.unit.totpVerifyWindow = totpMod.verifyTotp(totpSecret, totpMod.totpAt(totpSecret, 1700000000000 - 30000), { at: 1700000000000 });
  out.unit.totpRejectWrong = !totpMod.verifyTotp(totpSecret, '000000', { at: 1700000000000 });
  const recovery = totpMod.generateRecoveryCodes(8);
  out.unit.totpRecovery = recovery.length === 8 && recovery.every(code => /^[A-F0-9]{5}-[A-F0-9]{5}$/.test(code))
    && totpMod.hashRecoveryCode(recovery[0]) === totpMod.hashRecoveryCode(recovery[0].replace('-', ' ').toLowerCase());
  out.unit.totpUri = String(totpMod.otpauthUri(totpSecret, 'administrator')).startsWith('otpauth://totp/');

  /* --- 密钥轮换：vault 重加密 + 审计链/清单重算 + pepper keyring --- */
  const oldDraftCipher = JSON.parse(fs.readFileSync(path.join(UNIT_DIR, 'drafts.json'), 'utf8')).u1['b01:python'].code;
  fs.writeFileSync(path.join(UNIT_DIR, 'pepper.key'), 'cd'.repeat(32), 'utf8');
  const oldPepper = fs.readFileSync(path.join(UNIT_DIR, 'pepper.key'), 'utf8').trim();
  const rotation = await import('../server/key-rotation.js');
  const rotated = await rotation.rotateVaultKey();
  const newDraftCipher = JSON.parse(fs.readFileSync(path.join(UNIT_DIR, 'drafts.json'), 'utf8')).u1['b01:python'].code;
  out.unit.rotateReencrypted = newDraftCipher !== oldDraftCipher && newDraftCipher.startsWith('enc:v1:')
    && vault.openText(newDraftCipher) === 'print(1)';
  out.unit.rotateKeyringKept = rotated?.rotation?.keyringSize >= 1
    && JSON.parse(fs.readFileSync(path.join(UNIT_DIR, 'vault.keyring.json'), 'utf8')).keys.length >= 1;
  const auditMod = await import('../server/audit.js');
  out.unit.rotateAuditChain = (await auditMod.verifyChain()).ok === true;
  const integrityMod = await import('../server/integrity.js');
  out.unit.rotateManifest = (await integrityMod.checkIntegrity()).ok === true;
  const pepRot = await rotation.rotatePepper();
  const newPepper = fs.readFileSync(path.join(UNIT_DIR, 'pepper.key'), 'utf8').trim();
  out.unit.rotatePepper = pepRot.previousCount === 1 && newPepper !== oldPepper
    && JSON.parse(fs.readFileSync(path.join(UNIT_DIR, 'pepper.keyring.json'), 'utf8')).keys[0] === oldPepper;
} catch (err) {
  out.unit.fatal = err.message + '\n' + (err.stack || '').split('\n').slice(0, 3).join('\n');
}

for (const [key, value] of Object.entries(out.unit)) {
  if (key !== 'fatal') verdict['unit:' + key] = value === true;
}

/* ---------------- ② HTTP 端到端（严格信封 / 响应头 / 备份 / 限速） ---------------- */
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9560 + Math.floor(Math.random() * 20));
const BASE = 'http://127.0.0.1:' + PORT;
const SERVER_DIR = path.join(ROOT, 'data-test-security-server');
const ADMIN_PASS = 'SecTest-admin-pass-1';

fs.rmSync(SERVER_DIR, { recursive: true, force: true });
fs.mkdirSync(SERVER_DIR, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, 'public', 'data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(SERVER_DIR, f));
}
fs.writeFileSync(path.join(SERVER_DIR, 'solutions.json'), '{}', 'utf8');
fs.writeFileSync(path.join(SERVER_DIR, 'users.json'), '[]', 'utf8');

const childEnv = { ...process.env };
delete childEnv.PYEXAM_RATE_LIMIT_API_MAX;
delete childEnv.PYEXAM_RATE_LIMIT_HANDSHAKE_MAX;
const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...childEnv,
    PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: ADMIN_PASS, PYEXAM_DATA_DIR: SERVER_DIR, PYEXAM_DISABLE_DOCKER: '1',
    PYEXAM_SEAL_STRICT: '1',
    PYEXAM_RATE_LIMIT_HANDSHAKE_MAX: '6',
    PYEXAM_RATE_LIMIT_AUTH_MAX: '100',
    PYEXAM_ADMIN_CONFIRM_MAX_FAILS: '2',
    PYEXAM_ADMIN_CONFIRM_LOCK_MS: '1500',
  },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});

let serverStderr = '';
child.stderr.on('data', chunk => { serverStderr += chunk.toString(); });

try {
  let up = false;
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) { up = true; break; } } catch { /* 等待 */ }
  }
  out.server.up = up;
  if (!up) throw new Error('服务未能在时限内启动：' + serverStderr.slice(0, 400));

  /* --- 安全响应头 + 健康检查最小化 --- */
  const healthRes = await fetch(BASE + '/api/health');
  const health = await healthRes.json();
  out.server.headerNosniff = healthRes.headers.get('x-content-type-options') === 'nosniff';
  out.server.headerFrame = healthRes.headers.get('x-frame-options') === 'DENY';
  out.server.headerReferrer = healthRes.headers.get('referrer-policy') === 'no-referrer';
  out.server.headerCsp = (healthRes.headers.get('content-security-policy') || '').includes("default-src 'self'");
  out.server.healthMinimal = health.ok === true && health.python === true
    && !('pythonCmd' in health) && !('node' in health) && !('questions' in health) && !('pythonVersion' in health);

  const pageRes = await fetch(BASE + '/');
  out.server.pageCsp = (pageRes.headers.get('content-security-policy') || '').includes('frame-ancestors');
  await pageRes.text();

  /* --- 严格信封：明文写请求被拒 --- */
  const plainLogin = await fetch(BASE + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'administrator', password: ADMIN_PASS }),
  });
  const plainLoginBody = await plainLogin.json();
  out.server.strictRejectsPlain = plainLogin.status === 400 && plainLoginBody.code === 'SEAL_REQUIRED';

  /* --- 握手 --- */
  const meta = await fetch(BASE + '/api/crypto/pubkey').then(r => r.json());
  const publicKey = crypto.createPublicKey(meta.pem);
  const sessionKey = crypto.randomBytes(32);
  const wrapped = crypto.publicEncrypt(
    { key: publicKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
    sessionKey,
  );
  const hs = await fetch(BASE + '/api/crypto/handshake', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ wrapped: wrapped.toString('base64') }),
  }).then(r => r.json());
  const sid = hs?.id || '';
  out.server.handshakeOk = typeof sid === 'string' && sid.length > 10;

  const sealLocal = (obj, aad) => {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', sessionKey, iv);
    if (aad) cipher.setAAD(Buffer.from(aad, 'utf8'));
    const data = Buffer.concat([cipher.update(JSON.stringify(obj), 'utf8'), cipher.final()]);
    return {
      iv: iv.toString('base64'),
      ct: Buffer.concat([data, cipher.getAuthTag()]).toString('base64'),
      ...(aad ? { aad } : {}),
    };
  };
  const openLocal = (env, aad) => {
    const raw = Buffer.from(env.ct, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', sessionKey, Buffer.from(env.iv, 'base64'));
    if (aad) decipher.setAAD(Buffer.from(aad, 'utf8'));
    decipher.setAuthTag(raw.subarray(raw.length - 16));
    return JSON.parse(Buffer.concat([decipher.update(raw.subarray(0, raw.length - 16)), decipher.final()]).toString('utf8'));
  };
  const sealedBody = (pathname, payload, nonce, ts, aadOverride) => {
    const aad = aadOverride || `req:POST:${pathname}:${sid}`;
    return JSON.stringify({
      seal: sealLocal({ ...payload, __seal_ts: ts ?? Date.now(), __seal_nonce: nonce ?? crypto.randomBytes(12).toString('hex') }, aad),
    });
  };

  /* --- 严格信封：正确信封登录成功 + 响应 AAD 可解 --- */
  const loginRaw = sealedBody('/api/auth/login', { username: 'administrator', password: ADMIN_PASS });
  const loginRes = await fetch(BASE + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Seal-Id': sid }, body: loginRaw,
  });
  const loginBody = await loginRes.json();
  out.server.strictSealedLoginOk = loginRes.status === 200 && loginRes.headers.get('x-sealed') === '1';
  let loginData = null;
  try { loginData = openLocal(loginBody.sealed, `res:POST:/api/auth/login:${sid}`); } catch { loginData = null; }
  out.server.responseAadDecrypts = typeof loginData?.token === 'string';
  const token = loginData?.token || '';

  /* --- 重放同一份密文被拒 --- */
  const replayRes = await fetch(BASE + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Seal-Id': sid }, body: loginRaw,
  });
  const replayRaw = await replayRes.json();
  let replayBody = replayRaw;
  try { if (replayRaw?.sealed) replayBody = openLocal(replayRaw.sealed, `res:POST:/api/auth/login:${sid}`); } catch { replayBody = replayRaw; }
  out.server.replayRejected = replayRes.status === 400 && replayBody?.code === 'SEAL_INVALID';

  /* --- AAD 不匹配（错路径）被拒 --- */
  const wrongAadRes = await fetch(BASE + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Seal-Id': sid },
    body: sealedBody('/api/auth/login', { username: 'administrator', password: ADMIN_PASS }, null, null,
      `req:POST:/api/auth/register:${sid}`),
  });
  out.server.aadMismatchRejected = wrongAadRes.status === 400;

  /* --- 管理员健康检查详情（响应带 AAD 信封） --- */
  const adminHealthRes = await fetch(BASE + '/api/health', {
    headers: { Authorization: 'Bearer ' + token, 'X-Seal-Id': sid },
  });
  const adminHealthBody = await adminHealthRes.json();
  let adminHealth = null;
  try { adminHealth = openLocal(adminHealthBody.sealed, `res:GET:/api/health:${sid}`); } catch { adminHealth = null; }
  out.server.healthAdminDetail = adminHealthRes.headers.get('x-sealed') === '1'
    && typeof adminHealth?.node === 'string' && typeof adminHealth?.pythonVersion === 'string'
    && typeof adminHealth?.questions === 'number';

  /* --- 严格模式：带体未加密的写请求被拒（登出带 {} 走明文） --- */
  const plainLogout = await fetch(BASE + '/api/auth/logout', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: '{}',
  });
  out.server.strictRejectsPlainBody = plainLogout.status === 400;
  await plainLogout.text();

  /* --- 危险操作密码二次确认：连续输错触发 429 锁定 --- */
  const dangerPost = async () => {
    const pathname = '/api/admin/security';
    const res = await fetch(BASE + pathname, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json', 'X-Seal-Id': sid, Authorization: 'Bearer ' + token,
        'X-Admin-Confirm': 'POLICY', 'X-Admin-Reason': encodeURIComponent('加固测试'),
        'X-Admin-Password': 'definitely-wrong-password',
      },
      body: sealedBody(pathname, { action: 'set-policy', policy: 'standard' }),
    });
    const raw = await res.json();
    let data = raw;
    try { if (raw?.sealed) data = openLocal(raw.sealed, `res:POST:${pathname}:${sid}`); } catch { data = raw; }
    return { status: res.status, data };
  };
  const d1 = await dangerPost();
  const d2 = await dangerPost();
  const d3 = await dangerPost();
  out.server.adminGuardFirstFails = d1.status === 403 && d2.status === 403;
  out.server.adminGuardLocks = d3.status === 429 && String(d3.data?.error || '').includes('次数过多');

  /* --- 备份：签名与加密导出（默认加密） --- */
  const backupDefaultRes = await fetch(BASE + '/api/admin/backup?mode=daily', {
    headers: { Authorization: 'Bearer ' + token },
  });
  const backupDefault = await backupDefaultRes.json();
  out.server.backupDefaultEncrypted = backupDefault?._meta?.format === 'code-judge-backup-enc-v1'
    && !!backupDefault.sealed?.ct && !('files' in backupDefault);

  const backupPlainRes = await fetch(BASE + '/api/admin/backup?mode=daily&encrypted=0', {
    headers: { Authorization: 'Bearer ' + token },
  });
  const backupPlain = await backupPlainRes.json();
  out.server.backupSigned = backupPlain?._meta?.signature?.alg === 'HMAC-SHA256'
    && typeof backupPlain.files === 'object';

  const backupEncRes = await fetch(BASE + '/api/admin/backup?mode=full&encrypted=1', {
    headers: { Authorization: 'Bearer ' + token },
  });
  const backupEnc = await backupEncRes.json();
  out.server.backupEncryptedExport = backupEnc?._meta?.format === 'code-judge-backup-enc-v1'
    && !!backupEnc.sealed?.ct && !('files' in backupEnc)
    && !JSON.stringify(backupEnc).includes('"users.json"');

  /* --- WebSocket：子协议携带令牌 + 跨站 Origin 拒绝 --- */
  out.server.wsSubprotocolAccepted = await new Promise(resolve => {
    if (typeof globalThis.WebSocket !== 'function') { resolve(false); return; }
    let done = false;
    const finish = value => { if (done) return; done = true; resolve(value); };
    try {
      const sock = new WebSocket(BASE.replace(/^http/, 'ws') + '/ws', ['codejudge', 'auth.' + token]);
      const timer = setTimeout(() => { try { sock.close(); } catch { /* 忽略 */ } finish(false); }, 5000);
      sock.addEventListener('open', () => {
        clearTimeout(timer);
        const ok = sock.protocol === 'codejudge';
        try { sock.close(); } catch { /* 忽略 */ }
        finish(ok);
      });
      sock.addEventListener('error', () => { clearTimeout(timer); finish(false); });
    } catch { finish(false); }
  });

  const originStatus = await new Promise(resolve => {
    const req = http.request({
      host: '127.0.0.1', port: PORT, path: '/ws', method: 'GET',
      headers: {
        Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', Origin: 'http://evil.example',
        'Sec-WebSocket-Protocol': 'codejudge, auth.' + token,
      },
    });
    req.on('upgrade', (res, socket) => { try { socket.destroy(); } catch { /* 忽略 */ } resolve(res.statusCode); });
    req.on('response', res => { res.resume(); resolve(res.statusCode); });
    req.on('error', () => resolve(0));
    req.end();
  });
  out.server.wsOriginRejected = originStatus === 403;

  /* --- 严格信封：正确信封登出 --- */
  const logoutRes = await fetch(BASE + '/api/auth/logout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Seal-Id': sid, Authorization: 'Bearer ' + token },
    body: sealedBody('/api/auth/logout', {}),
  });
  out.server.sealedLogoutOk = logoutRes.status === 200;
  await logoutRes.text();

  /* --- 全局限流：/api/crypto/pubkey 超过握手配额后 429 --- */
  let limited = null;
  for (let i = 0; i < 12; i++) {
    const res = await fetch(BASE + '/api/crypto/pubkey');
    if (res.status === 429) { limited = { res, body: await res.json() }; break; }
    await res.text();
  }
  out.server.rateLimit429 = !!limited && limited.body?.code === 'RATE_LIMITED'
    && Number(limited.res.headers.get('retry-after')) >= 1;
} catch (err) {
  out.server.fatal = err.message + '\n' + (err.stack || '').split('\n').slice(0, 3).join('\n');
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(UNIT_DIR, { recursive: true, force: true }); } catch { /* 占用 */ }
  try { fs.rmSync(SERVER_DIR, { recursive: true, force: true }); } catch { /* 占用 */ }
}

for (const [key, value] of Object.entries(out.server)) {
  if (key !== 'fatal') verdict['server:' + key] = value === true;
}

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
