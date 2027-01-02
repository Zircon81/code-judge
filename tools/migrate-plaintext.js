/**
 * 一次性运维脚本：把历史遗留的明文敏感数据原地迁移为密文（幂等）。
 *
 * 正常启动服务时也会自动执行；此脚本用于停止服务后手动提前完成迁移/核对结果。
 * 用法：node tools/migrate-plaintext.js
 */
import { initVault } from '../server/vault.js';
import { initSeal } from '../server/seal.js';
import { migratePlaintextAtRest } from '../server/plaintext-migration.js';

const state = await initVault();
if (!state?.ready) {
  console.error('vault 密钥不可用，未执行迁移');
  process.exit(1);
}
/* initSeal 会把旧格式的明文 RSA 私钥包裹后重写（seal-key.json） */
await initSeal();
const report = await migratePlaintextAtRest();
console.log(JSON.stringify({ ok: true, report }, null, 2));
