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
 * 严格模式（默认开启，`PYEXAM_VAULT_STRICT=0` 可退回旧降级行为）：
 *   - 密钥文件存在但损坏/格式不对 → 抛错拒绝启动，不静默按明文读写；
 *   - 首次生成写入失败（只读目录/权限不足）→ 抛错，避免进程内临时密钥
 *     与落盘不一致导致重启后所有密文不可解；
 *   - 每次加载完成后收紧密钥文件权限（chmod 600；Windows 用 icacls 去继承）。
 *
 * 兼容老数据：加密后的值带 `enc:v1:` 前缀，没有前缀的按明文读 ——
 * 升级过程中历史提交不会被读坏。
 */
import { createCipheriv, createDecipheriv, randomBytes, hkdfSync } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile, rename, chmod } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
import { DATA_DIR, VAULT } from './config.js';

const KEY_FILE = path.join(DATA_DIR, 'vault.key');

/** 密文前缀。带它才走解密，否则按明文原样返回。 */
const PREFIX = 'enc:v1:';

let key = null;

/**
 * 收紧密钥文件权限：POSIX 下 chmod 600；Windows 下用 icacls 去掉继承并只授予当前用户。
 * 全部尽力而为 —— 权限收紧失败不应阻断主流程（真正的保护还有磁盘权限与文件 ACL）。
 */
export async function restrictKeyFile(file) {
  await chmod(file, 0o600).catch(() => null);
  if (process.platform !== 'win32') return;
  let user = process.env.USERNAME || '';
  if (!user) { try { user = os.userInfo().username; } catch { /* 忽略 */ } }
  if (!user) return;
  await new Promise(resolve => {
    try {
      execFile('icacls', [file, '/inheritance:r', '/grant:r', `${user}:F`],
        { windowsHide: true, timeout: 5000 }, () => resolve());
    } catch { resolve(); }
  });
}

/** 启动时调用一次。严格模式下密钥损坏或无法创建时抛错（拒绝以明文降级运行）。 */
export async function initVault() {
  const fail = (message, cause) => {
    if (VAULT.strict) throw Object.assign(new Error(message), { cause });
    key = null;
    return { ready: false, error: message };
  };

  let raw = null;
  try {
    raw = await readFile(KEY_FILE);
  } catch (err) {
    if (err.code !== 'ENOENT') return fail('无法读取 vault.key：' + err.message, err);
  }

  if (raw) {
    /* 文件里存 hex，32 字节 = 64 个字符 */
    const text = raw.toString('utf8').trim();
    if (!/^[0-9a-fA-F]{64}$/.test(text)) {
      return fail('vault.key 损坏或格式无效（应为 64 位十六进制），拒绝按明文降级运行');
    }
    key = Buffer.from(text, 'hex');
    await restrictKeyFile(KEY_FILE);
    return { ready: true };
  }

  const fresh = randomBytes(32);
  try {
    await mkdir(DATA_DIR, { recursive: true });
    const tmp = KEY_FILE + '.' + randomBytes(6).toString('hex') + '.tmp';
    await writeFile(tmp, fresh.toString('hex'), { encoding: 'utf8', mode: 0o600 });
    await rename(tmp, KEY_FILE);
    await restrictKeyFile(KEY_FILE);
  } catch (err) {
    return fail('无法创建 vault.key：' + err.message, err);
  }

  key = fresh;
  return { ready: true, created: true };
}

/** 加密一段文本。没有密钥时返回原文（仅在显式关闭严格模式时可能发生）。 */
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
 * 所以签名/校验/备份加密各自派生一把子密钥：
 * HKDF-SHA256 保证子密钥之间、和主密钥之间都不可互相推回。
 *
 * 主密钥没初始化（仅非严格降级时）返回 null —— 调用方退回兼容实现。
 *
 * @param {string} scope 用途名，隔离不同子密钥
 * @returns {Buffer|null} 32 字节子密钥
 */
export function deriveKey(scope) {
  if (!key) return null;
  return hkdfSync(
    'sha256',
    key,
    Buffer.from('code-judge:' + scope, 'utf8'),
    '',
    32,
  );
}

/** 兼容旧调用名：派生子密钥用于 HMAC / 链式校验。 */
export function deriveMacKey(scope) {
  return deriveKey(scope);
}
