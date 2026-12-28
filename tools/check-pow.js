/**
 * 工作量证明（PoW）。
 *
 * ① mine 挖出的 nonce 让 `sha256(data + nonce)` 前 16 位为 0
 * ② verifyPow 对正确的 nonce 通过、对错的拒绝
 * ③ 审计链每条记录带 powNonce，verifyChain 通过
 * ④ 篡改 powNonce 后 verifyChain 报 broken（PoW 那层被破坏）
 *
 * 纯 Node 单元测试，不拉浏览器。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
process.env.PYEXAM_DATA_DIR = DATA_TEST;

const out = {};

try {
  fs.rmSync(DATA_TEST, { recursive: true, force: true });
  fs.mkdirSync(DATA_TEST, { recursive: true });

  const vault = await import('../server/vault.js');
  const pow = await import('../server/pow.js');
  const audit = await import('../server/audit.js');

  await vault.initVault();

  /* ---------- ① 挖矿 / 验证（纯函数） ---------- */

  const t0 = Date.now();
  const r = pow.mine('pow-test-data');
  out.mineMs = Date.now() - t0;

  out.mineSatisfiesDifficulty = pow.verifyPow('pow-test-data', r.nonce);
  out.mineHashStartsWithZero = /^0000/.test(r.hash);
  out.verifyRejectsBadNonce = !pow.verifyPow('pow-test-data', r.nonce + 1);
  out.verifyRejectsBadData = !pow.verifyPow('wrong-data', r.nonce);

  /* ---------- ② 审计链带 PoW ---------- */

  await audit.record({ actor: { id: 'u1', name: 'u1' }, action: 'pow.a', ok: true });
  await audit.record({ actor: { id: 'u1', name: 'u1' }, action: 'pow.b', ok: true });

  const auditFile = path.join(DATA_TEST, 'audit.json');
  const raw = JSON.parse(fs.readFileSync(auditFile, 'utf8'));
  out.recordsHavePowNonce = raw.every(e => typeof e.powNonce === 'number' && e.powBits === 16);

  const v1 = await audit.verifyChain();
  out.chainWithPowOk = v1.ok === true;

  // 模拟保留窗口左端已轮出，最旧记录的前驱不再位于当前文件。
  const recent = Array.from({length: 1999}, (_,i) => ({id:'legacy-'+i}));
  const retained = [...recent,raw[0]];
  fs.writeFileSync(auditFile, JSON.stringify(retained));
  const windowCheck = await audit.verifyChain();
  if (!windowCheck.ok || !windowCheck.rotated || windowCheck.verified !== 1) throw new Error('保留窗口校验异常');
  retained[1999] = {...raw[0],target:'modified'};
  fs.writeFileSync(auditFile, JSON.stringify(retained));
  if ((await audit.verifyChain()).ok) throw new Error('未识别窗口首条变动');

  /* ---------- ③ 篡改 powNonce → 链断裂 ---------- */

  raw[raw.length - 1].powNonce = 0;   // 最旧的一条
  fs.writeFileSync(auditFile, JSON.stringify(raw, null, 2), 'utf8');

  const v2 = await audit.verifyChain();
  out.powTamperDetected = v2.ok === false;
  out.powTamperPointsAt = !!v2.brokenAt;

} catch (e) {
  out.fatal = e.message + '\n' + (e.stack || '').split('\n').slice(0, 3).join('\n');
} finally {
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  mineSatisfiesDifficulty: out.mineSatisfiesDifficulty === true,
  mineHashStartsWithZero: out.mineHashStartsWithZero === true,
  verifyRejectsBadNonce: out.verifyRejectsBadNonce === true,
  verifyRejectsBadData: out.verifyRejectsBadData === true,

  recordsHavePowNonce: out.recordsHavePowNonce === true,
  chainWithPowOk: out.chainWithPowOk === true,
  powTamperDetected: out.powTamperDetected === true,
  powTamperPointsAt: out.powTamperPointsAt === true,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
