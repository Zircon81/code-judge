/**
 * 应用层信封加密。
 *
 * 目的不是替代 HTTPS，而是在它之上再包一层：即使 TLS 被中间人解开
 * （抓包工具装根证书就是这么干的），请求和响应体仍然是密文。
 *
 * 密钥协商（不属于上文的 TLS）：
 *
 *   启动时生成一对 RSA-2048，私钥留在服务端（data/seal-key.json，权限 600）
 *   浏览器 GET /api/crypto/pubkey 拿到公钥（JWK）
 *   浏览器生成一个随机的 AES-256 会话密钥，用公钥 RSA-OAEP 包起来发回
 *   服务端用私钥解开，把这个密钥存在内存里，发一个随机 sessionId 回去
 *
 * 之后每个请求体/响应体都是 `{ iv, ct, aad? }`，用那个会话密钥 AES-256-GCM 加解密。
 *
 * 加固（v2.85）：
 *   - AAD 绑定：AAD = 方向 + 方法 + 原始 URL + 会话 id。截获的请求密文不能
 *     被改路径/改方法重放，响应密文也不能被搬到别的接口上；
 *   - 随机 nonce：客户端每次加密都埋一个 `__seal_nonce`，服务端在会话维度
 *     去重，同一份密文重放第二次直接被拒（窗口内时间戳限制之外的补强）；
 *   - 严格模式（PYEXAM_SEAL_STRICT=1）：写请求必须带完整信封（AAD + 时间戳 +
 *     nonce），缺任何一项或解密失败直接拒绝，不再退回明文。
 *
 * 明确的边界：这套机制防的是**网络窃听**和**磁盘被拷走**。
 * 它防不了「用户自己打开 DevTools 看自己浏览器内存里的密钥」——
 * 那是 Web 架构的固有限制（密钥必须在客户端可用），任何纯前端方案都一样。
 */
import {
  createCipheriv, createDecipheriv, randomBytes, publicEncrypt, privateDecrypt,
  constants, generateKeyPairSync, createHash, createHmac,
} from 'node:crypto';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deriveMacKey, restrictKeyFile, sealText, openText, vaultReady } from './vault.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
import { DATA_DIR, SEAL } from './config.js';

const KEY_FILE = path.join(DATA_DIR, 'seal-key.json');

/** 会话密钥在内存里的存活时间。超过就要求重新握手。 */
const SESSION_TTL_MS = SEAL.sessionTtlMs;

/** 最多允许的活跃会话数，防止握手接口被刷爆内存。 */
const MAX_SESSIONS = SEAL.maxSessions;

/** 严格模式与 nonce 去重配置。 */
const STRICT = SEAL.strict;
const NONCE_TTL_MS = Math.max(SEAL.nonceTtlMs, SEAL.replayWindowMs);

/* ---------------- 密钥对 ---------------- */

let keyPair = null;
/** sessionId → { key: Buffer, userId, exp } */
const sessions = new Map();
/** `${sid}:${nonce}` → 过期时间（防重放） */
const seenNonces = new Map();

async function writeKeyFile(payload) {
  await mkdir(DATA_DIR, { recursive: true });
  const tmp = KEY_FILE + '.' + randomBytes(6).toString('hex') + '.tmp';
  await writeFile(tmp, JSON.stringify(payload), { encoding: 'utf8', mode: 0o600 });
  await rename(tmp, KEY_FILE);
  await restrictKeyFile(KEY_FILE);
}

async function loadOrCreateKeyPair() {
  try {
    const raw = JSON.parse(await readFile(KEY_FILE, 'utf8'));
    let privateKey = '';
    if (typeof raw?.privateKeySealed === 'string' && raw.privateKeySealed) {
      /* 新格式：RSA 私钥由 vault.key 派生密钥加密后落盘，磁盘上不再有明文私钥 */
      privateKey = openText(raw.privateKeySealed);
    } else if (typeof raw?.privateKey === 'string' && raw.privateKey) {
      /* 旧格式：明文 PEM。vault 可用时立即包裹重写，完成迁移 */
      privateKey = raw.privateKey;
      if (vaultReady()) {
        await writeKeyFile({ publicKey: raw.publicKey, privateKeySealed: sealText(privateKey), v: 2 });
      }
    }
    if (raw?.publicKey && privateKey) {
      await restrictKeyFile(KEY_FILE);
      return { publicKey: raw.publicKey, privateKey };
    }
  } catch { /* 不存在或损坏，重建 */ }

  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  /* vault 未就绪（仅显式关闭严格模式时）退回明文 PEM，保持兼容 */
  if (vaultReady()) {
    await writeKeyFile({ publicKey, privateKeySealed: sealText(privateKey), v: 2 });
  } else {
    await writeKeyFile({ publicKey, privateKey });
  }

  return { publicKey, privateKey };
}

/**
 * 启动时准备密钥对。
 *
 * 幂等：已有文件就加载，没有才生成 —— 重启后旧会话失效（内存丢了），
 * 但至少公钥不变，前端不必因为服务重启而重新信任一个新公钥。
 */
export async function initSeal() {
  keyPair = await loadOrCreateKeyPair();
  return { ready: true };
}

/** 公钥（PEM，转成浏览器能 import 的 SPKI）。 */
export function publicKeyPem() {
  return keyPair?.publicKey || '';
}

/* ---------------- 会话 ---------------- */

function pruneSessions(now) {
  for (const [id, s] of sessions) {
    if (s.exp <= now) sessions.delete(id);
  }
  /* 超量时清掉最老的 —— Map 保持插入顺序 */
  while (sessions.size > MAX_SESSIONS) {
    const oldest = sessions.keys().next().value;
    sessions.delete(oldest);
  }
}

function pruneNonces(now) {
  for (const [key, exp] of seenNonces) {
    if (exp <= now) seenNonces.delete(key);
  }
  /* 极端情况兜底：Map 过大时清最老的一批 */
  while (seenNonces.size > 20000) {
    const oldest = seenNonces.keys().next().value;
    seenNonces.delete(oldest);
  }
}

/**
 * 用私钥解开浏览器送来的会话密钥。
 *
 * @param {string} wrappedBase64 RSA-OAEP 密文（base64）
 * @param {string} [userId]
 * @returns {{ id: string } | null}
 */
export function establishSession(wrappedBase64, userId = '') {
  if (!keyPair) return null;

  let key;
  try {
    const buf = Buffer.from(String(wrappedBase64 || ''), 'base64');
    /* 浏览器用的是 RSA-OAEP + SHA-256 */
    key = privateDecrypt(
      { key: keyPair.privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
      buf,
    );
  } catch {
    return null;
  }

  /* AES-256 要求 32 字节 */
  if (key.length !== 32) return null;

  const now = Date.now();
  pruneSessions(now);
  pruneNonces(now);

  const id = randomBytes(18).toString('base64url');
  sessions.set(id, { key, userId: String(userId || ''), exp: now + SESSION_TTL_MS });

  return { id };
}

/** 取会话密钥；过期或不存在返回 null。 */
function sessionKey(id) {
  const s = sessions.get(String(id || ''));
  if (!s) return null;
  if (s.exp <= Date.now()) {
    sessions.delete(String(id));
    return null;
  }
  return s.key;
}

/** 主动作废（退出登录时调）。 */
export function dropSession(id) {
  const sid = String(id || '');
  sessions.delete(sid);
  for (const key of [...seenNonces.keys()]) {
    if (key.startsWith(sid + ':')) seenNonces.delete(key);
  }
}

export function sessionCount() {
  return sessions.size;
}

/* ---------------- 加解密 ---------------- */

const IV_BYTES = 12;   // GCM 推荐 96 位

/** 请求方向 AAD：方法 + 原始 URL + 会话 id。 */
export function requestAad(req, sid) {
  return `req:${String(req?.method || 'POST').toUpperCase()}:${String(req?.url || '')}:${String(sid || '')}`;
}

/** 响应方向 AAD：与方法/路径绑定，防止响应密文被搬移到其它接口。 */
export function responseAad(req, sid) {
  return `res:${String(req?.method || 'POST').toUpperCase()}:${String(req?.url || '')}:${String(sid || '')}`;
}

/**
 * AES-256-GCM 加密。
 *
 * @param {Buffer} key 32 字节会话密钥
 * @param {string|object} plaintext
 * @param {string} [aad] 附加认证数据；提供时写入信封并参与认证
 * @returns {{ iv: string, ct: string, aad?: string } | null}
 */
export function sealEnvelope(key, plaintext, aad = '') {
  if (!key) return null;

  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  if (aad) cipher.setAAD(Buffer.from(String(aad), 'utf8'));
  const data = Buffer.concat([
    cipher.update(Buffer.from(typeof plaintext === 'string' ? plaintext : JSON.stringify(plaintext), 'utf8')),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();

  /* tag 附在密文尾部：GCM 的完整性校验必须跟着一起走 */
  return {
    iv: iv.toString('base64'),
    ct: Buffer.concat([data, tag]).toString('base64'),
    ...(aad ? { aad: String(aad) } : {}),
  };
}

/**
 * 解密。
 *
 * @param {Buffer} key
 * @param {{iv:string, ct:string, aad?:string}} envelope
 * @param {string} [expectedAad] 传入时要求信封的 AAD 与之完全一致（缺失也视为不一致）
 * @returns {string|null} 明文；密钥错、AAD 不符、密文被改、格式不对都返回 null
 */
export function openEnvelope(key, envelope, expectedAad = undefined) {
  if (!key || !envelope?.iv || !envelope?.ct) return null;
  const carried = typeof envelope.aad === 'string' ? envelope.aad : '';
  if (expectedAad !== undefined && carried !== expectedAad) return null;

  try {
    const iv = Buffer.from(String(envelope.iv), 'base64');
    const raw = Buffer.from(String(envelope.ct), 'base64');
    if (raw.length <= 16) return null;

    const data = raw.subarray(0, raw.length - 16);
    const tag = raw.subarray(raw.length - 16);

    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    const useAad = expectedAad !== undefined ? expectedAad : carried;
    if (useAad) decipher.setAAD(Buffer.from(String(useAad), 'utf8'));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/**
 * 请求时间戳的有效窗口。
 *
 * 前端加密时会在业务对象里埋一个 `__seal_ts`，这里校验它离当前时刻
 * 不超过这个窗口 —— 超过就判定为重放/过期请求，拒掉。
 *
 * 窗口给 5 分钟，同时容纳「两端的时钟偏差」和「一次正常的网络往返」。
 */
const REPLAY_WINDOW_MS = SEAL.replayWindowMs;

/**
 * 从请求里解出会话密钥并解开信封。
 *
 * @param {IncomingMessage} req
 * @param {object} body 已读的请求体
 * @returns {object|null} 解密后的业务对象；没有信封、解不开或重放过期返回 null
 */
export function openRequest(req, body) {
  if (!body || typeof body !== 'object' || !body.seal) return null;

  const id = req.headers['x-seal-id'] || body.sealId || '';
  const key = sessionKey(id);
  if (!key) return null;

  const envelope = body.seal;
  const expectedAad = requestAad(req, id);
  const carriedAad = typeof envelope?.aad === 'string' ? envelope.aad : '';

  /*
   * AAD 校验：
   *   严格模式 —— 必须携带且等于当前请求的绑定值；
   *   兼容模式 —— 携带了就必须匹配（防跨接口重放），没携带才按老客户端放行。
   */
  if (STRICT && !carriedAad) return null;
  if (carriedAad && carriedAad !== expectedAad) return null;

  const text = openEnvelope(key, envelope, carriedAad ? expectedAad : (STRICT ? expectedAad : undefined));
  if (!text) return null;

  let parsed;
  try {
    parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object') return null;
  } catch {
    return null;
  }

  /*
   * 防重放。
   *
   * AES-GCM 每次加密都用随机 IV，所以「同一个密文」只可能来自
   * 「截获后原样重发」—— 这正是重放攻击。时间戳让「过了窗口的密文」
   * 无法再被利用；随机 nonce 让窗口内的同一份密文也只能用一次。
   */
  const ts = parsed.__seal_ts;
  if (STRICT && typeof ts !== 'number') return null;
  if (typeof ts === 'number' && Math.abs(Date.now() - ts) > REPLAY_WINDOW_MS) {
    return null;
  }

  const nonce = parsed.__seal_nonce;
  if (STRICT && (typeof nonce !== 'string' || nonce.length < 16)) return null;
  if (typeof nonce === 'string' && nonce) {
    const now = Date.now();
    if (seenNonces.size > 5000) pruneNonces(now);
    const nk = `${id}:${nonce}`;
    const exp = seenNonces.get(nk);
    if (exp && exp > now) return null;   // 同一 nonce 再次出现 → 重放
    seenNonces.set(nk, now + NONCE_TTL_MS);
  }

  delete parsed.__seal_ts;
  delete parsed.__seal_nonce;

  /* 数组体由客户端包成 __seal_array（见 public/js/seal.js），这里还原 */
  if (Array.isArray(parsed.__seal_array)) return parsed.__seal_array;

  return parsed;
}

/** 给响应体套信封。要求请求里带过 X-Seal-Id。 */
export function sealResponse(req, payload) {
  const id = req.headers['x-seal-id'] || '';
  const key = sessionKey(id);
  if (!key) return null;
  return sealEnvelope(key, payload, responseAad(req, id));
}

/** 请求是否带了一个有效的会话（用于决定响应要不要加密）。 */
export function hasSession(req) {
  return !!sessionKey(req.headers['x-seal-id'] || '');
}

/** 当前是否处于严格信封模式（供入口路由判断是否拒绝明文写请求）。 */
export function sealStrict() {
  return STRICT;
}

/* ---------------- 哈希链（审计防篡改） ---------------- */

/**
 * 计算一条哈希链记录。
 *
 * 这是区块链里真正有用的那部分：每条记录带上一条的哈希，
 * 形成一条单向链。改动任意一条，它之后的所有哈希都对不上 ——
 * 比「只存一份 JSON」能多挡一层「事后偷偷改审计」。
 *
 * **为什么用 HMAC 而不是纯 sha256**：
 *
 * 纯 sha256 的链，有磁盘权限的人可以「改一条 + 把后面所有条重算一遍」，
 * 整条链照样能对得上 —— 哈希链只抬高了成本，没有密钥参与就拦不住
 * 一个知道算法的人。换成 HMAC-SHA256 之后，重算整条链需要那个密钥，
 * 而密钥在 `vault.key` 里（权限 600），「能改文件」和「能拿到密钥」
 * 就不再是同一件事了。
 *
 * 不做分布式共识：这是单机系统，没有多个互不信任的节点，
 * 引入共识层只是增加延迟。
 *
 * vault 没初始化时退回纯 sha256 —— 降级不瘫，但链就退回到
 * 「只挡手滑、不挡有密钥的人」这一档。
 */
export function chainHash(prevHash, record) {
  const payload = JSON.stringify({
    prev: prevHash || '',
    ts: record.ts || 0,
    actor: record.actorId || record.actor || '',
    action: record.action || '',
    target: record.target || '',
    ok: record.ok === false ? 0 : 1,
  });

  const macKey = deriveMacKey('audit-chain');
  if (macKey) {
    return createHmac('sha256', macKey).update(payload).digest('hex');
  }
  return createHash('sha256').update(payload).digest('hex');
}
