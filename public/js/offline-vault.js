/**
 * 离线工作台本地数据加密（离线口令 → PBKDF2 → AES-256-GCM）。
 *
 * 设计：
 *   · 首次使用需设置「离线口令」（至少 8 位）；之后每次打开离线工作台都要输入口令解锁。
 *   · 口令经 PBKDF2-SHA256（随机 16 字节盐、310000 次迭代）派生 256 位密钥；
 *     密文使用 AES-GCM，并把「存储键名」作为附加认证数据（AAD），防止密文跨键调换。
 *   · 受保护键（草稿、自测、记忆卡、同步基线、冲突记录等）在 localStorage 中只存密文
 *     `cjenc1:<iv>.<ct>`；解锁后明文仅保留在内存 Map 中，写入时异步加密回盘。
 *   · 旧版明文数据会在首次设置口令或首次解锁时自动迁移为密文。
 *   · 口令只保存在内存派生密钥中，不落盘；忘记口令无法恢复，只能清空本地离线数据重设。
 */

export const VAULT_META_KEY = 'code-judge:offline-vault';
export const ENC_PREFIX = 'cjenc1:';
export const PROTECTED_KEYS = Object.freeze([
  'code-judge:offline-drafts',
  'code-judge:offline-drafts:corrupt',
  'code-judge:offline-draft',
  'code-judge:offline-quiz',
  'code-judge:offline-cards',
  'code-judge:offline-sync-base',
  'code-judge:offline-conflicts',
]);
export const MIN_PASSPHRASE = 8;
export const PBKDF2_ITERATIONS = 310000;

let key = null;
let unlocked = false;
let pendingWrites = Promise.resolve();
const memory = new Map();

const storage = () => {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
};
const cryptoApi = () => {
  try { return globalThis.crypto; } catch { return null; }
};
const textEncoder = () => new TextEncoder();
const textDecoder = () => new TextDecoder();

function bytesToB64(bytes) {
  let binary = '';
  const view = new Uint8Array(bytes);
  for (let i = 0; i < view.length; i += 1) binary += String.fromCharCode(view[i]);
  return btoa(binary);
}
function b64ToBytes(text) {
  const binary = atob(String(text || ''));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

export function isProtectedKey(name) {
  return PROTECTED_KEYS.includes(name);
}

async function deriveKey(passphrase, salt, iterations) {
  const api = cryptoApi();
  const material = await api.subtle.importKey('raw', textEncoder().encode(String(passphrase)), 'PBKDF2', false, ['deriveKey']);
  return api.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function encryptText(aesKey, plaintext, aad) {
  const api = cryptoApi();
  const iv = api.getRandomValues(new Uint8Array(12));
  const params = { name: 'AES-GCM', iv };
  if (aad) params.additionalData = textEncoder().encode(aad);
  const ct = await api.subtle.encrypt(params, aesKey, textEncoder().encode(plaintext));
  return ENC_PREFIX + bytesToB64(iv) + '.' + bytesToB64(ct);
}

async function decryptText(aesKey, raw, aad) {
  const api = cryptoApi();
  if (typeof raw !== 'string' || !raw.startsWith(ENC_PREFIX)) throw new Error('密文格式无效');
  const body = raw.slice(ENC_PREFIX.length);
  const dot = body.indexOf('.');
  if (dot <= 0) throw new Error('密文格式无效');
  const iv = b64ToBytes(body.slice(0, dot));
  const ct = b64ToBytes(body.slice(dot + 1));
  const params = { name: 'AES-GCM', iv };
  if (aad) params.additionalData = textEncoder().encode(aad);
  const plain = await api.subtle.decrypt(params, aesKey, ct);
  return textDecoder().decode(plain);
}

function readMeta() {
  const store = storage();
  if (!store) return null;
  try {
    const raw = store.getItem(VAULT_META_KEY);
    if (!raw) return null;
    const meta = JSON.parse(raw);
    if (!meta || meta.v !== 1 || typeof meta.salt !== 'string' || !Number.isInteger(meta.iterations) || !meta.verifier) return null;
    return meta;
  } catch { return null; }
}

/** 当前本地保险库状态（用于启动界面判断首次设置 / 解锁）。 */
export function vaultState() {
  const store = storage();
  const meta = readMeta();
  let hasPlaintext = false;
  let hasCiphertext = false;
  if (store) {
    for (const name of PROTECTED_KEYS) {
      let value = null;
      try { value = store.getItem(name); } catch { value = null; }
      if (!value) continue;
      if (value.startsWith(ENC_PREFIX)) hasCiphertext = true;
      else hasPlaintext = true;
    }
  }
  return {
    initialized: !!meta,
    unlocked,
    hasPlaintext,
    hasCiphertext,
    iterations: meta?.iterations || PBKDF2_ITERATIONS,
  };
}

export function isVaultUnlocked() { return unlocked; }

function queuePersist(name, rawValue) {
  if (!key) return Promise.resolve();
  pendingWrites = pendingWrites.then(async () => {
    const store = storage();
    if (!store) return;
    if (rawValue === null || rawValue === undefined) {
      try { store.removeItem(name); } catch { /* 忽略 */ }
      return;
    }
    if (isProtectedKey(name)) {
      const encrypted = await encryptText(key, rawValue, 'offline:' + name);
      try { store.setItem(name, encrypted); } catch { /* 存储配额满时保留内存态 */ }
    } else {
      try { store.setItem(name, rawValue); } catch { /* 忽略 */ }
    }
  }).catch(() => {});
  return pendingWrites;
}

/** 等待所有待落盘的加密写入完成（测试或页面卸载前使用）。 */
export function flushOfflineVault() { return pendingWrites; }

/** 读取存储原文（受保护键返回内存明文）。 */
export function readRaw(name) {
  if (isProtectedKey(name)) {
    if (!unlocked) return null;
    return memory.has(name) ? memory.get(name) : null;
  }
  const store = storage();
  if (!store) return null;
  try { return store.getItem(name); } catch { return null; }
}

/** 写入存储原文（受保护键先写内存再异步加密落盘）。 */
export function writeRaw(name, rawValue) {
  if (isProtectedKey(name)) {
    if (!unlocked) return false;
    memory.set(name, String(rawValue));
    queuePersist(name, String(rawValue));
    return true;
  }
  const store = storage();
  if (!store) return false;
  try { store.setItem(name, String(rawValue)); return true; } catch { return false; }
}

export function removeRaw(name) {
  if (isProtectedKey(name)) {
    if (!unlocked) return false;
    memory.delete(name);
    queuePersist(name, null);
    return true;
  }
  const store = storage();
  if (!store) return false;
  try { store.removeItem(name); return true; } catch { return false; }
}

/** 列出受保护键的明文原文（导出/迁移/测试用）。 */
export function snapshotProtected() {
  const out = {};
  for (const name of PROTECTED_KEYS) {
    if (memory.has(name)) out[name] = memory.get(name);
  }
  return out;
}

async function loadProtectedKeys(meta, aesKey) {
  const store = storage();
  if (!store) return { migrated: 0, decrypted: 0 };
  const next = new Map();
  let migrated = 0;
  let decrypted = 0;
  for (const name of PROTECTED_KEYS) {
    let raw = null;
    try { raw = store.getItem(name); } catch { raw = null; }
    if (raw === null || raw === undefined || raw === '') continue;
    if (raw.startsWith(ENC_PREFIX)) {
      next.set(name, await decryptText(aesKey, raw, 'offline:' + name));
      decrypted += 1;
    } else {
      /* 旧版明文：解锁时原地转为密文 */
      next.set(name, raw);
      const encrypted = await encryptText(aesKey, raw, 'offline:' + name);
      store.setItem(name, encrypted);
      migrated += 1;
    }
  }
  memory.clear();
  for (const [name, value] of next) memory.set(name, value);
  return { migrated, decrypted };
}

/** 首次设置离线口令：创建凭据并把既有明文数据加密迁移。 */
export async function setupOfflineVault(passphrase) {
  const store = storage();
  const api = cryptoApi();
  if (!store || !api?.subtle) throw new Error('当前环境不支持本地加密');
  if (readMeta()) throw new Error('已设置离线口令，请直接解锁');
  const pass = String(passphrase || '');
  if (pass.length < MIN_PASSPHRASE) throw new Error(`离线口令至少 ${MIN_PASSPHRASE} 位`);
  const salt = api.getRandomValues(new Uint8Array(16));
  const iterations = PBKDF2_ITERATIONS;
  const aesKey = await deriveKey(pass, salt, iterations);
  const verifier = await encryptText(aesKey, 'code-judge-offline-vault:v1', 'offline-vault-meta');
  const meta = { v: 1, salt: bytesToB64(salt), iterations, verifier, createdAt: Date.now() };
  store.setItem(VAULT_META_KEY, JSON.stringify(meta));
  key = aesKey;
  unlocked = true;
  const result = await loadProtectedKeys(meta, aesKey).catch(error => {
    key = null; unlocked = false; memory.clear();
    throw error;
  });
  return { initialized: true, ...result };
}

/** 输入离线口令解锁；口令错误时抛出无需区分的统一提示。 */
export async function unlockOfflineVault(passphrase) {
  const meta = readMeta();
  if (!meta) throw new Error('尚未设置离线口令');
  const store = storage();
  const api = cryptoApi();
  if (!store || !api?.subtle) throw new Error('当前环境不支持本地加密');
  const salt = b64ToBytes(meta.salt);
  const aesKey = await deriveKey(String(passphrase || ''), salt, meta.iterations);
  let ok = false;
  try {
    const text = await decryptText(aesKey, meta.verifier, 'offline-vault-meta');
    ok = text === 'code-judge-offline-vault:v1';
  } catch { ok = false; }
  if (!ok) throw new Error('离线口令不正确');
  key = aesKey;
  unlocked = true;
  try {
    const result = await loadProtectedKeys(meta, aesKey);
    return { ...result };
  } catch (error) {
    key = null; unlocked = false; memory.clear();
    throw new Error('本地离线数据损坏或口令不匹配，无法解密');
  }
}

/** 锁定：清除内存中的密钥与明文。 */
export function lockOfflineVault() {
  key = null;
  unlocked = false;
  memory.clear();
}

/** 忘记口令：清空受保护数据与口令凭据（不可恢复），其余设置保留。 */
export function resetOfflineVault() {
  key = null;
  unlocked = false;
  memory.clear();
  const store = storage();
  if (!store) return;
  for (const name of PROTECTED_KEYS) {
    try { store.removeItem(name); } catch { /* 忽略 */ }
  }
  try { store.removeItem(VAULT_META_KEY); } catch { /* 忽略 */ }
}
