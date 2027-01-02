/**
 * 前端信封加密。
 *
 * 握手流程（只在页面加载时跑一次）：
 *
 *   1. GET /api/crypto/pubkey 拿 RSA-2048 公钥（PEM）
 *   2. 本地生成一个 AES-256 会话密钥（不可导出到网络，只导给 RSA 包一层）
 *   3. 用公钥 RSA-OAEP-SHA256 包住它，POST /api/crypto/handshake
 *   4. 服务端回一个 sessionId，之后所有请求带 X-Seal-Id
 *
 * 之后请求体是 `{ seal: { iv, ct } }`，响应是 `{ sealed: { iv, ct } }`
 * 且带 `X-Sealed: 1`。
 *
 * 为什么这么折腾：HTTPS 只在链路上加密，抓包工具装了根证书就能解开。
 * 这里会话密钥是用服务端公钥包的，只有服务端私钥能解 ——
 * 中间人即使解开 TLS，拿到的也只是 RSA 密文。
 *
 * 边界：密钥必须存在于浏览器内存里（否则没法加解密），
 * 所以这套机制挡不住「用户自己开 DevTools 看自己的密钥」。
 * 它挡的是网络窃听和磁盘拷贝。
 */

import { CONFIG } from './config.js';

const SESSION_KEY = 'pyexam:seal:sid';

/** { id, key: CryptoKey } */
let state = null;
/** 握手 Promise，避免并发请求各建一次会话 */
let pending = null;

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64(bytes) {
  let bin = '';
  const arr = new Uint8Array(bytes);
  /* 分块转，避免大数组一次展开爆栈 */
  for (let i = 0; i < arr.length; i += 0x8000) {
    bin += String.fromCharCode(...arr.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

/** PEM（SPKI）转 ArrayBuffer。 */
function pemToBuffer(pem) {
  const body = pem.replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '');
  return b64ToBytes(body);
}

async function doHandshake() {
  const meta = await fetch(CONFIG.apiBase + '/crypto/pubkey', {
    headers: { Accept: 'application/json' },
    credentials: 'same-origin',
  }).then(r => r.json());

  if (!meta?.pem) throw new Error('服务端未提供公钥');

  const rsaKey = await crypto.subtle.importKey(
    'spki',
    pemToBuffer(meta.pem),
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    false,
    ['encrypt'],
  );

  /* 会话密钥：AES-256-GCM，extractable 才能导出给 RSA 包 —— 只在内存里过一手 */
  const aesKey = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt'],
  );

  const raw = await crypto.subtle.exportKey('raw', aesKey);
  const wrapped = await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, rsaKey, raw);

  const res = await fetch(CONFIG.apiBase + '/crypto/handshake', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ wrapped: bytesToB64(wrapped) }),
  }).then(r => r.json());

  if (!res?.id) throw new Error(res?.error || '握手失败');

  /* 重新 import 一份不可导出的，日常加解密只用这个 */
  const usable = await crypto.subtle.importKey(
    'raw',
    raw,
    { name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt'],
  );

  state = { id: res.id, key: usable };
  try { sessionStorage.setItem(SESSION_KEY, res.id); } catch { /* 隐私模式 */ }

  return state;
}

/**
 * 拿到可用会话；没有就握手。
 *
 * 失败不抛给调用方 —— 返回 null，请求退回明文。
 * 「加密不可用」不该让整个应用瘫痪（比如浏览器太老没有 WebCrypto）。
 */
export async function ensureSession() {
  if (state) return state;
  if (pending) return pending;

  pending = doHandshake()
    .catch(() => null)
    .finally(() => { pending = null; });

  return pending;
}

/** 会话 id（放进 X-Seal-Id 头）。 */
export function sessionId() {
  return state?.id || '';
}

function nonceB64() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * 加密一个对象 → `{ iv, ct, aad? }`；没有会话返回 null。
 *
 * 加密前埋一个 `__seal_ts` 时间戳与 `__seal_nonce` 随机数 ——
 * 服务端据此拒绝重放/过期请求。用 `__` 前缀的字段名，避免和业务字段撞名。
 *
 * `aad` 为附加认证数据（方向 + 方法 + 路径 + 会话 id），由调用方传入；
 * 服务端会用同样的规则重建并比对，截获的密文无法被改路径或跨接口重放。
 */
export async function seal(payload, aad = '') {
  const s = state;
  if (!s) return null;

  /*
   * 数组要单独包一层。
   *
   * `{ ...payload }` 会把数组展开成 `{0:…,1:…}`，服务端拿到的就不是数组了 ——
   * 批量导入题目正好传的是数组，表现为「导入内容必须是非空数组」。
   * 包成 __seal_array，服务端按同样的约定还原。
   */
  const stamped = Array.isArray(payload)
    ? { __seal_array: payload, __seal_ts: Date.now(), __seal_nonce: nonceB64() }
    : { ...payload, __seal_ts: Date.now(), __seal_nonce: nonceB64() };
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new TextEncoder().encode(JSON.stringify(stamped));
  const params = { name: 'AES-GCM', iv };
  if (aad) params.additionalData = new TextEncoder().encode(String(aad));
  const ct = await crypto.subtle.encrypt(params, s.key, data);

  return {
    iv: bytesToB64(iv),
    ct: bytesToB64(ct),
    ...(aad ? { aad: String(aad) } : {}),
  };
}

/** 解开 `{ iv, ct, aad? }`；失败返回 null。 */
export async function unseal(envelope, aad = '') {
  const s = state;
  if (!s || !envelope?.iv || !envelope?.ct) return null;

  const carried = typeof envelope.aad === 'string' ? envelope.aad : '';
  if (aad && carried && carried !== aad) return null;

  try {
    const iv = b64ToBytes(envelope.iv);
    const ct = b64ToBytes(envelope.ct);
    const params = { name: 'AES-GCM', iv };
    if (carried) params.additionalData = new TextEncoder().encode(carried);
    const plain = await crypto.subtle.decrypt(params, s.key, ct);
    return JSON.parse(new TextDecoder().decode(plain));
  } catch {
    return null;
  }
}

/** 退出登录时作废（服务端内存里那份）。 */
export async function bye() {
  const id = state?.id;
  state = null;
  try { sessionStorage.removeItem(SESSION_KEY); } catch { /* 忽略 */ }
  if (!id) return;

  try {
    await fetch(CONFIG.apiBase + '/crypto/bye', {
      method: 'POST',
      headers: { 'X-Seal-Id': id },
      credentials: 'same-origin',
    });
  } catch { /* 忽略 */ }
}
