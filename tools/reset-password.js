/**
 * 重置某个账号的密码。请先停止服务，避免同时写入账号文件。
 *
 *   node tools/reset-password.js administrator 我的新密码
 *   node tools/reset-password.js alice            # 不给密码则随机生成并打印
 *
 * 说明：忘记密码时这是唯一不丢数据的办法。
 * 之前的做法是删 data/users.json 让服务重建，代价是所有账号一起消失。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const requireHere = createRequire(import.meta.url);

const [who, ...rest] = process.argv.slice(2);
const given = rest.join(' ').trim();

if (!who) {
  console.error('用法：node tools/reset-password.js <用户名> [新密码]');
  console.error('      不给密码则随机生成一个并打印。');
  process.exit(1);
}

/** 与 auth.js 保持一致：去掉易混字符的 18 位随机串。 */
function randomPassword(len = 18) {
  const alphabet = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const { randomBytes } = requireHere('node:crypto');
  const bytes = randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i++) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

const password = given || randomPassword();

try {
  const { setPassword } = await import('file://' + path.join(ROOT, 'server', 'auth.js').replace(/\\/g, '/'));
  const user = await setPassword(who, password);

  console.log('');
  console.log('  已重置密码');
  console.log('  ──────────────────────────────────');
  console.log('  用户名  ' + user.username + '（' + user.role + '）');
  console.log('  密码    ' + password);
  console.log('  ──────────────────────────────────');
  if (!given) console.log('  这个密码是随机生成的，请立刻记下。');
  console.log('  重新启动服务后即可使用新密码登录。');
  console.log('');
} catch (err) {
  console.error('');
  console.error('  重置失败：' + (err.message || err));
  console.error('');
  process.exit(1);
}


