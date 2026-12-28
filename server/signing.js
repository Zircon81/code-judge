/**
 * 提交代码的数字签名。
 *
 * 每个用户一对 ECDSA P-256 密钥（`users.json` 里 `signKey` 字段）：
 *   公钥明文存，私钥用 vault 加密（`enc:v1:…`）存。
 *
 * 每份提交落盘前，用该用户的私钥对
 *
 *     code-judge:submission:v1
 *     {userId}
 *     {sha256(code)}
 *     {ts}
 *
 * 做 ECDSA-SHA256 签名，和 `signedAt`（时间戳）一起写进提交记录。
 * 之后用公钥即可验证「这份代码确实出自这个账号，且内容与时间戳未被篡改」。
 *
 * 明确的边界（和信封加密同一套道理）：
 *
 *   私钥在服务端、由服务端代签 —— 这防的是**外部篡改**（改 submissions.json、
 *   伪造一条别人的提交），不防「用户否认自己提交过」。后者需要私钥只在
 *   用户浏览器里，而浏览器持私钥又回到了「挡不住用户看自己内存」的循环。
 *
 *   在这个单机教学系统里，服务端是可信中心，由它签发密钥对（类似 CA 发证书）
 *   是成立的；真正能伪造签名的前提是同时拿到 users.json 和 vault.key。
 */
import { generateKeyPairSync, createSign, createVerify, createHash } from 'node:crypto';
import { sealText, openText } from './vault.js';

const CURVE = 'prime256v1';   // 即 P-256

/** 签名载荷的版本前缀，将来换算法/格式时靠它区分。 */
const PAYLOAD_PREFIX = 'code-judge:submission:v1';

/** 生成一对用户签名密钥（PEM）。 */
export function generateUserKeyPair() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', {
    namedCurve: CURVE,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return { publicKey, privateKey };
}

/** 私钥落盘前加密。 */
export function sealPrivateKey(pem) {
  return sealText(pem);
}

/** 私钥读出来解密。不是密文（老数据/降级）时原样返回。 */
export function openPrivateKey(value) {
  return openText(value);
}

/** 签名载荷：内容 + 时间戳 + 用户，三样绑死。 */
function payload(userId, code, ts) {
  return [
    PAYLOAD_PREFIX,
    String(userId || ''),
    createHash('sha256').update(String(code || '')).digest('hex'),
    String(ts || 0),
  ].join('\n');
}

/**
 * 用用户私钥对 (userId, code, ts) 签名。
 *
 * @param {string} privateKeyPem
 * @returns {string} base64 签名；私钥无效时返回空串
 */
export function signCode(privateKeyPem, userId, code, ts) {
  try {
    const sign = createSign('SHA256');
    sign.update(payload(userId, code, ts));
    sign.end();
    return sign.sign(privateKeyPem).toString('base64');
  } catch {
    return '';
  }
}

/**
 * 用用户公钥验证签名。
 *
 * @param {string} publicKeyPem
 * @param {string} signature base64
 * @returns {boolean}
 */
export function verifyCode(publicKeyPem, userId, code, ts, signature) {
  if (!publicKeyPem || !signature) return false;
  try {
    const verify = createVerify('SHA256');
    verify.update(payload(userId, code, ts));
    verify.end();
    return verify.verify(publicKeyPem, Buffer.from(signature, 'base64'));
  } catch {
    return false;
  }
}
