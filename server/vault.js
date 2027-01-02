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
import { createCipheriv, createDecipheriv, randomBytes, hkdfSync, scryptSync } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile, rename, chmod } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
import { DATA_DIR, VAULT } from './config.js';

const KEY_FILE = path.join(DATA_DIR, 'vault.key');
const KEYRING_FILE = path.join(DATA_DIR, 'vault.keyring.json');

/** 密文前缀。带它才走解密，否则按明文原样返回。 */
const PREFIX = 'enc:v1:';

let key = null;
/** 轮换后保留的旧密钥（仅用于解密历史密文与旧备份；新写入一律使用当前 key） */
let previousKeys = [];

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

/** 主口令信封参数（仅封装 vault.key 本身，与数据加密的 enc:v1 格式隔离） */
const VAULT_ENVELOPE_ALG = 'scrypt-aes-256-gcm';
const VAULT_ENVELOPE_AAD = Buffer.from('code-judge:vault-key:v1', 'utf8');
const SCRYPT_PARAMS = Object.freeze({ N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });

/**
 * 用主口令包裹 vault.key 的 64 位十六进制内容。
 * 导出用于测试与离线密钥轮换工具；调用方必须自行保证口令强度。
 */
export function wrapVaultKeyWithPassphrase(hexKey, passphrase) {
  const pass = String(passphrase || '');
  if (!pass) throw new Error('缺少主口令');
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const derived = scryptSync(pass, salt, 32, SCRYPT_PARAMS);
  const cipher = createCipheriv('aes-256-gcm', derived, iv);
  cipher.setAAD(VAULT_ENVELOPE_AAD);
  const ct = Buffer.concat([cipher.update(String(hexKey), 'utf8'), cipher.final()]);
  return {
    alg: VAULT_ENVELOPE_ALG,
    kdf: { name: 'scrypt', N: SCRYPT_PARAMS.N, r: SCRYPT_PARAMS.r, p: SCRYPT_PARAMS.p, salt: salt.toString('base64') },
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    ct: ct.toString('base64'),
  };
}

/** 用主口令解开 vault.key 信封，返回 64 位十六进制；口令错误或数据被改时抛错。 */
export function unwrapVaultKeyWithPassphrase(envelope, passphrase) {
  try {
    if (!envelope || envelope.alg !== VAULT_ENVELOPE_ALG) throw new Error('unsupported');
    const pass = String(passphrase || '');
    if (!pass) throw new Error('missing passphrase');
    const kdf = envelope.kdf || {};
    const salt = Buffer.from(String(kdf.salt || ''), 'base64');
    const derived = scryptSync(pass, salt, 32, {
      N: Number(kdf.N) || SCRYPT_PARAMS.N,
      r: Number(kdf.r) || SCRYPT_PARAMS.r,
      p: Number(kdf.p) || SCRYPT_PARAMS.p,
      maxmem: SCRYPT_PARAMS.maxmem,
    });
    const decipher = createDecipheriv('aes-256-gcm', derived, Buffer.from(String(envelope.iv || ''), 'base64'));
    decipher.setAAD(VAULT_ENVELOPE_AAD);
    decipher.setAuthTag(Buffer.from(String(envelope.tag || ''), 'base64'));
    const text = Buffer.concat([
      decipher.update(Buffer.from(String(envelope.ct || ''), 'base64')),
      decipher.final(),
    ]).toString('utf8');
    if (!/^[0-9a-fA-F]{64}$/.test(text)) throw new Error('bad key');
    return text;
  } catch {
    throw new Error('主口令不正确，或 vault.key 已损坏');
  }
}

async function loadPreviousKeys() {
  try {
    const raw = JSON.parse(await readFile(KEYRING_FILE, 'utf8'));
    const list = Array.isArray(raw) ? raw : (Array.isArray(raw?.keys) ? raw.keys : []);
    previousKeys = list
      .map(item => String(item || '').trim())
      .filter(item => /^[0-9a-fA-F]{64}$/.test(item))
      .map(item => Buffer.from(item, 'hex'));
  } catch {
    previousKeys = [];
  }
}

async function writePreviousKeys() {
  const payload = previousKeys.map(item => item.toString('hex'));
  await mkdir(DATA_DIR, { recursive: true });
  const tmp = KEYRING_FILE + '.' + randomBytes(4).toString('hex') + '.tmp';
  await writeFile(tmp, JSON.stringify({ updatedAt: Date.now(), keys: payload }, null, 2), { encoding: 'utf8', mode: 0o600 });
  await rename(tmp, KEYRING_FILE);
  await restrictKeyFile(KEYRING_FILE);
}

async function writeVaultKeyFile(text) {
  await mkdir(DATA_DIR, { recursive: true });
  const tmp = KEY_FILE + '.' + randomBytes(6).toString('hex') + '.tmp';
  await writeFile(tmp, text, { encoding: 'utf8', mode: 0o600 });
  await rename(tmp, KEY_FILE);
  await restrictKeyFile(KEY_FILE);
}

/** 启动时调用一次。严格模式下密钥损坏或无法创建时抛错（拒绝以明文降级运行）。 */
export async function initVault() {
  const fail = (message, cause) => {
    if (VAULT.strict) throw Object.assign(new Error(message), { cause });
    key = null;
    return { ready: false, error: message };
  };
  const passphrase = VAULT.masterPassphrase;

  let raw = null;
  try {
    raw = await readFile(KEY_FILE);
  } catch (err) {
    if (err.code !== 'ENOENT') return fail('无法读取 vault.key：' + err.message, err);
  }

  if (raw) {
    const text = raw.toString('utf8').trim();
    let hex = '';
    if (text.startsWith('{')) {
      /* 主口令封装的密钥信封：必须提供正确口令才能解开 */
      let envelope;
      try { envelope = JSON.parse(text); } catch { return fail('vault.key 信封损坏，拒绝按明文降级运行'); }
      if (!passphrase) {
        return fail('vault.key 已使用主口令加密：请设置环境变量 PYEXAM_MASTER_PASSPHRASE 后启动');
      }
      try {
        hex = unwrapVaultKeyWithPassphrase(envelope, passphrase).toLowerCase();
      } catch (err) {
        return fail('vault.key 解锁失败：' + err.message, err);
      }
    } else if (/^[0-9a-fA-F]{64}$/.test(text)) {
      hex = text.toLowerCase();
      /* 首次启用主口令：把既有明文根密钥就地封装为密文信封 */
      if (passphrase) {
        try {
          const envelope = wrapVaultKeyWithPassphrase(hex, passphrase);
          await writeVaultKeyFile(JSON.stringify(envelope));
        } catch (err) {
          return fail('无法使用主口令封装 vault.key：' + err.message, err);
        }
      }
    } else {
      return fail('vault.key 损坏或格式无效（应为 64 位十六进制），拒绝按明文降级运行');
    }
    key = Buffer.from(hex, 'hex');
    await loadPreviousKeys();
    await restrictKeyFile(KEY_FILE);
    return { ready: true, protected: text.startsWith('{') || !!passphrase };
  }

  const fresh = randomBytes(32);
  try {
    const payload = passphrase
      ? JSON.stringify(wrapVaultKeyWithPassphrase(fresh.toString('hex'), passphrase))
      : fresh.toString('hex');
    await writeVaultKeyFile(payload);
  } catch (err) {
    return fail('无法创建 vault.key：' + err.message, err);
  }

  key = fresh;
  previousKeys = [];
  await writePreviousKeys();
  return { ready: true, created: true };
}

function decryptSealedText(value, useKey) {
  const [ivB64, tagB64, dataB64] = value.slice(PREFIX.length).split('.');
  const d = createDecipheriv('aes-256-gcm', useKey, Buffer.from(ivB64, 'base64'));
  d.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([d.update(Buffer.from(dataB64, 'base64')), d.final()]).toString('utf8');
}

/** 用当前密钥加密一段文本。没有密钥时返回原文（仅在显式关闭严格模式时可能发生）。 */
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

  /* 先试当前密钥，再试轮换保留的旧密钥（密钥轮换后的历史数据/旧备份） */
  for (const candidate of [key, ...previousKeys]) {
    try { return decryptSealedText(value, candidate); } catch { /* 尝试下一把 */ }
  }
  /* 密钥换了或密文被改：返回空而不是抛错，免得一条坏记录让整个列表 500 */
  return '';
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

/** 当前与历史密钥依次派生的候选子密钥（用于解密旧备份/旧签名）。 */
export function deriveKeyCandidates(scope) {
  if (!key) return [];
  return [key, ...previousKeys].map(material => hkdfSync(
    'sha256',
    material,
    Buffer.from('code-judge:' + scope, 'utf8'),
    '',
    32,
  ));
}

/**
 * 轮换当前 vault 主密钥：旧密钥进入 keyring 仅用于解密历史数据，新密钥成为唯一写入密钥。
 * 调用方（tools/rotate-keys.js）随后必须批量重加密历史数据并重签完整性清单/审计链。
 */
export async function rotateVaultKeyMaterial() {
  if (!key) throw new Error('vault 未初始化，无法轮换');
  const oldHex = key.toString('hex');
  if (!previousKeys.some(item => item.toString('hex') === oldHex)) {
    previousKeys.unshift(Buffer.from(oldHex, 'hex'));
  }
  /* 限制 keyring 长度，避免无限增长；旧密钥仍可通过离线备份文件恢复 */
  previousKeys = previousKeys.slice(0, 8);
  const newHex = randomBytes(32).toString('hex');
  const envelope = VAULT.masterPassphrase
    ? JSON.stringify(wrapVaultKeyWithPassphrase(newHex, VAULT.masterPassphrase))
    : newHex;
  await writeVaultKeyFile(envelope);
  key = Buffer.from(newHex, 'hex');
  await writePreviousKeys();
  return { oldKeyHex: oldHex, newKeyHex: newHex, keyringSize: previousKeys.length };
}

/** 兼容旧调用名：派生子密钥用于 HMAC / 链式校验。 */
export function deriveMacKey(scope) {
  return deriveKey(scope);
}
