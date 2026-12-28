/**
 * 加密体系的第二轮加固。
 *
 * 在已有「信封加密 + 存储加密 + 哈希链」之上补三块：
 *
 *   ① 防重放 —— 请求体埋时间戳，过期的密文重放会被拒
 *   ② 审计链密钥化 —— 从纯 sha256 升级为 HMAC-SHA256（密钥参与），
 *      有磁盘权限但没密钥的人再也无法重算整条链
 *   ③ 数据文件完整性 —— questions.json 记 sha256 + HMAC 签名，
 *      绕过应用改盘会被启动/校验发现
 *
 * 纯 Node 单元测试（不拉浏览器）：直接 import 服务端模块，
 * 因为这些函数（openRequest / chainHash / checkIntegrity）不依赖 HTTP。
 */
import { publicEncrypt, constants, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');

/* 必须在 import 前设好，模块顶部会读它算 DATA_DIR */
process.env.PYEXAM_DATA_DIR = DATA_TEST;
process.env.PYEXAM_DISABLE_DOCKER = '1';

const out = {};

try {
  fs.rmSync(DATA_TEST, { recursive: true, force: true });
  fs.mkdirSync(DATA_TEST, { recursive: true });

  /* 放一份题库，完整性校验要跟踪它 */
  const questionsSrc = path.join(ROOT, 'public', 'data', 'questions.json');
  if (fs.existsSync(questionsSrc)) {
    fs.copyFileSync(questionsSrc, path.join(DATA_TEST, 'questions.json'));
  }

  const seal = await import('../server/seal.js');
  const vault = await import('../server/vault.js');
  const audit = await import('../server/audit.js');
  const integrity = await import('../server/integrity.js');

  await vault.initVault();
  await seal.initSeal();

  /* ---------- ① 防重放 ---------- */

  /* 用公钥包一个会话密钥，模拟浏览器握手 */
  const sessionKey = randomBytes(32);
  const wrapped = publicEncrypt(
    { key: seal.publicKeyPem(), padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
    sessionKey,
  ).toString('base64');

  const session = seal.establishSession(wrapped, 'u_test');
  out.handshakeOk = !!session?.id;

  const fakeReq = { headers: { 'x-seal-id': session.id } };

  /* 过期的密文（10 分钟前）→ 拒 */
  const stale = seal.sealEnvelope(sessionKey, { __seal_ts: Date.now() - 600000, code: 'x' });
  out.staleRejected = seal.openRequest(fakeReq, { seal: stale }) === null;

  /* 新鲜的密文 → 通过，且 __seal_ts 被剥离 */
  const fresh = seal.sealEnvelope(sessionKey, { __seal_ts: Date.now(), code: 'x' });
  const opened = seal.openRequest(fakeReq, { seal: fresh });
  out.freshAccepted = !!opened && opened.code === 'x';
  out.timestampStripped = !!opened && !('__seal_ts' in opened);

  /* 没有时间戳（老客户端）也能过 —— 向后兼容 */
  const legacy = seal.sealEnvelope(sessionKey, { code: 'x' });
  out.legacyAccepted = !!seal.openRequest(fakeReq, { seal: legacy });

  /* ---------- ② 审计链 HMAC ---------- */

  /* 确定性：同一输入同一输出 */
  const h1 = seal.chainHash('', { ts: 1, action: 'x' });
  const h2 = seal.chainHash('', { ts: 1, action: 'x' });
  out.chainDeterministic = h1 === h2;

  await audit.record({ actor: { id: 'u1', name: 'u1' }, action: 'test.a', ok: true });
  await audit.record({ actor: { id: 'u1', name: 'u1' }, action: 'test.b', ok: true });

  const v1 = await audit.verifyChain();
  out.chainVerifies = v1.ok === true;
  out.chainVerifiedAtLeastOne = (v1.verified || 0) >= 1;

  /* 篡改一条（直接改文件，绕开应用）→ 校验失败 */
  const auditFile = path.join(DATA_TEST, 'audit.json');
  const raw = JSON.parse(fs.readFileSync(auditFile, 'utf8'));
  raw[raw.length - 1].target = '被篡改的目标';   // 最旧的一条
  fs.writeFileSync(auditFile, JSON.stringify(raw, null, 2), 'utf8');

  const v2 = await audit.verifyChain();
  out.tamperDetected = v2.ok === false;

  /* ---------- ③ 数据文件完整性 ---------- */

  await integrity.updateManifest();
  const c1 = await integrity.checkIntegrity();
  out.integrityOk = c1.ok === true;
  out.manifestSigned = !!c1.sigValid;

  /* 改题库 → 报 changed */
  const qfile = path.join(DATA_TEST, 'questions.json');
  const qraw = fs.readFileSync(qfile, 'utf8');
  fs.writeFileSync(qfile, qraw + '\n/* tampered */', 'utf8');

  const c2 = await integrity.checkIntegrity();
  out.tamperReported = c2.ok === false;
  out.tamperStatus = c2.files?.[0]?.status === 'changed';

  /* 重新签名 → 恢复 ok（合法改动确认） */
  await integrity.updateManifest();
  const c3 = await integrity.checkIntegrity();
  out.resignRestores = c3.ok === true;

} catch (e) {
  out.fatal = e.message + '\n' + (e.stack || '').split('\n').slice(0, 3).join('\n');
} finally {
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  handshakeOk: out.handshakeOk === true,
  staleRejected: out.staleRejected === true,
  freshAccepted: out.freshAccepted === true,
  timestampStripped: out.timestampStripped === true,
  legacyAccepted: out.legacyAccepted === true,

  chainDeterministic: out.chainDeterministic === true,
  chainVerifies: out.chainVerifies === true,
  chainVerifiedAtLeastOne: out.chainVerifiedAtLeastOne === true,
  tamperDetected: out.tamperDetected === true,

  integrityOk: out.integrityOk === true,
  manifestSigned: out.manifestSigned === true,
  tamperReported: out.tamperReported === true,
  tamperStatus: out.tamperStatus === true,
  resignRestores: out.resignRestores === true,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
