/**
 * TOTP（RFC 6238）与一次性恢复码（RFC 4648 Base32 + HMAC-SHA1，6 位 30 秒）。
 * 无第三方依赖；仅用于超级管理员登录的第二步验证。
 */
import { createHmac, randomBytes, timingSafeEqual, createHash } from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const B32 = Object.fromEntries([...ALPHABET].map((c, i) => [c, i]));

export function base32Encode(buf) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text) {
  const clean = String(text || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    if (!(ch in B32)) continue;
    value = (value << 5) | B32[ch];
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function normalizeTotpCode(input) {
  return String(input ?? '').replace(/[\s-]/g, '');
}

/** 生成 Base32 密钥（默认 160 位，符合 RFC 4226 推荐）。 */
export function generateTotpSecret(bytes = 20) {
  return base32Encode(randomBytes(bytes));
}

/** 计算指定时间片的 TOTP 码（毫秒时间戳）。 */
export function totpAt(secret, at = Date.now(), { step = 30, digits = 6 } = {}) {
  const key = base32Decode(secret);
  const counter = Math.floor(at / 1000 / step);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac('sha1', key).update(buf).digest();
  const offset = mac[mac.length - 1] & 0x0f;
  const binary = ((mac[offset] & 0x7f) << 24)
    | ((mac[offset + 1] & 0xff) << 16)
    | ((mac[offset + 2] & 0xff) << 8)
    | (mac[offset + 3] & 0xff);
  return String(binary % 10 ** digits).padStart(digits, '0');
}

/** 校验验证码，允许前后 window 个时间片的时钟偏差（默认 ±1）。 */
export function verifyTotp(secret, input, { at = Date.now(), window = 1, step = 30, digits = 6 } = {}) {
  const code = normalizeTotpCode(input);
  if (!/^\d{6}$/.test(code) || !secret) return false;
  for (let offset = -window; offset <= window; offset += 1) {
    const expect = totpAt(secret, at + offset * step * 1000, { step, digits });
    const a = Buffer.from(code);
    const b = Buffer.from(expect);
    if (a.length === b.length && timingSafeEqual(a, b)) return true;
  }
  return false;
}

/** 生成 otpauth:// 配置链接（用于二维码或手动添加）。 */
export function otpauthUri(secret, account, issuer = 'Code Judge') {
  const label = `${issuer}:${account || 'administrator'}`;
  const params = new URLSearchParams({ secret, issuer, algorithm: 'SHA1', digits: '6', period: '30' });
  return `otpauth://totp/${encodeURIComponent(label)}?${params.toString()}`;
}

/** 生成一次性恢复码（每组 10 位，默认 8 个）；只返回明文一次，落盘存哈希。 */
export function generateRecoveryCodes(count = 8) {
  const codes = [];
  for (let i = 0; i < count; i += 1) {
    const raw = randomBytes(5).toString('hex').toUpperCase();
    codes.push(raw.slice(0, 5) + '-' + raw.slice(5));
  }
  return codes;
}

export function normalizeRecoveryCode(value) {
  return String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** 恢复码哈希：使用服务端随机盐无法全局匹配，这里用固定域分隔的 SHA-256（恢复码本身 40bit 随机 + 一次性，够用）。 */
export function hashRecoveryCode(code) {
  return createHash('sha256').update('code-judge:totp-recovery:v1:' + normalizeRecoveryCode(code)).digest('hex');
}
