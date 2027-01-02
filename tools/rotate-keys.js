/**
 * 停服密钥轮换 CLI。
 *
 * 用法（务必先停止服务，并备份 data/vault.key、data/pepper.key 与 data/ 目录）：
 *   node tools/rotate-keys.js --vault            # 轮换 vault.key 并批量重加密全部历史密文
 *   node tools/rotate-keys.js --pepper           # 轮换 pepper（旧 pepper 保留，登录成功自动重哈希）
 *   node tools/rotate-keys.js --vault --pepper   # 两者都做
 *   node tools/rotate-keys.js --vault --data-dir D:\path\to\data
 *
 * 不传 --vault/--pepper 时默认两者都轮换。
 */
import path from 'node:path';

const argv = process.argv.slice(2);
const argValue = (name, fallback = '') => {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
};
const dataDir = argValue('data-dir', '');
if (dataDir) process.env.PYEXAM_DATA_DIR = path.resolve(dataDir);

const wantVault = argv.includes('--vault') || !argv.includes('--pepper');
const wantPepper = argv.includes('--pepper') || !argv.includes('--vault');

const { initVault } = await import('../server/vault.js');
const state = await initVault().catch(err => {
  console.error('vault 初始化失败：' + err.message);
  process.exit(1);
});
if (!state?.ready) {
  console.error('vault 未就绪，终止轮换');
  process.exit(1);
}

const { rotateVaultKey, rotatePepper } = await import('../server/key-rotation.js');
const report = { ok: true };
try {
  if (wantVault) report.vault = await rotateVaultKey();
  if (wantPepper) report.pepper = await rotatePepper();
} catch (err) {
  console.error('轮换失败：' + err.message);
  process.exit(1);
}
console.log(JSON.stringify(report, null, 2));
console.log('轮换完成。请重启服务；旧密钥已保存在 vault.keyring.json / pepper.keyring.json（权限 600），确认不再需要解密旧外部备份后可离线移除。');
