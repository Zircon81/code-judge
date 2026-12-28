/**
 * 静态存储加密。
 *
 * 加密的是**磁盘上的敏感字段**（学生作答的源码），不是整个文件 ——
 * 整文件加密会让所有读写路径都要跟着改，风险和收益不成比例；
 * 而源码是这些 JSON 里唯一「被拷走就等于泄露隐私」的东西。
 *
 * 密钥：`data/vault.key`（32 字节，权限 600）。
 * 首次启动生成，之后每次加载。**丢了就解不开已存的数据**，
 * 所以部署时应该把它和备份一起保存。
 *
 * 兼容老数据：加密后的值带 `enc:v1:` 前缀，没有前缀的按明文读 ——
 * 升级过程中历史提交不会被读坏。
 */
import { createCipheriv, createDecipheriv, randomBytes, hkdfSync } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, chmod } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = process.env.PYEXAM_DATA_DIR
  ? path.resolve(process.env.PYEXAM_DATA_DIR)
  : path.join(ROOT, 'data');

const KEY_FILE = path.join(DATA_DIR, 'vault.key');

/** 密文前缀。带它才走解密，否则按明文原样返回。 */
const PREFIX = 'enc:v1:';

let key = null;

/** 启动时调用一次。失败时保持 key=null，读写按明文处理（不阻断服务）。 */
export async function initVault() {
  try {
    const raw = await readFile(KEY_FILE);
    /* 文件里存 hex，32 字节 = 64 个字符 */
    if (raw.length >= 64) {
      key = Buffer.from(raw.toString('utf8').trim().slice(0, 64), 'hex');
      if (key.length === 32) return { ready: true };
    }
  } catch { /* 不存在，生成 */ }

  const fresh = randomBytes(32);
  await mkdir(DATA_DIR, { recursive: true });
  const tmp = KEY_FILE + '.tmp';
  await writeFile(tmp, fresh.toString('hex'), 'utf8');
  await rename(tmp, KEY_FILE);
  await chmod(KEY_FILE, 0o600).catch(() => null);

  key = fresh;
  return { ready: true, created: true };
}

/** 加密一段文本。没有密钥时返回原文（降级，不丢数据）。 */
export function sealText(text) {
  if (typeof text !== 'string' || !text) return text;
  if (!key) return text;

  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  const tag = c.getAuthTag();

  return PREFIX + [
    iv.toString('base64'),
    tag.toString('base64'),
    data.toString('base64'),
  ].join('.');
}

/** 解密。不是密文（老数据）或解不开时返回原值。 */
export function openText(value) {
  if (typeof value !== 'string' || !value.startsWith(PREFIX)) return value;
  if (!key) return '';

  try {
    const [ivB64, tagB64, dataB64] = value.slice(PREFIX.length).split('.');
    const d = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
    d.setAuthTag(Buffer.from(tagB64, 'base64'));
    return Buffer.concat([d.update(Buffer.from(dataB64, 'base64')), d.final()]).toString('utf8');
  } catch {
    /* 密钥换了或密文被改：返回空而不是抛错，免得一条坏记录让整个列表 500 */
    return '';
  }
}

/** 这段值是否已经是密文。 */
export function isSealed(value) {
  return typeof value === 'string' && value.startsWith(PREFIX);
}

export function vaultReady() {
  return !!key;
}

/**
 * 从主密钥派生一个用途隔离的子密钥。
 *
 * 主密钥（vault.key）直接用于 AES-GCM 加密源码，**不应该再拿它去算 HMAC** ——
 * 同一个密钥既加密又签名，等于把两个用途的攻破面绑在一起。
 *
 * 所以签名/校验类（审计链、完整性清单）各自派生一把子密钥：
 * HKDF-SHA256 保证子密钥之间、和主密钥之间都不可互相推回。
 *
 * 主密钥没初始化（vault 失败、按明文降级）时返回 null ——
 * 调用方退回「无密钥」的实现（比如纯 sha256 哈希链），功能不瘫。
 *
 * @param {string} scope 用途名，隔离不同子密钥
 * @returns {Buffer|null} 32 字节子密钥
 */
export function deriveMacKey(scope) {
  if (!key) return null;
  return hkdfSync(
    'sha256',
    key,
    Buffer.from('code-judge:' + scope, 'utf8'),
    '',
    32,
  );
}
