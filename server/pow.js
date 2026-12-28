/**
 * 工作量证明（Proof-of-Work）。
 *
 * 用在审计哈希链上：每条记录除了「带上一条的 HMAC 哈希」，
 * 还要挖一个 nonce，使 `sha256(记录哈希 + nonce)` 的前若干位为 0。
 *
 * 为什么需要它：
 *
 *   HMAC 哈希链挡的是「没有密钥的人」—— 他重算不了整条链。
 *   但「有密钥的人」（拿到 vault.key）理论上可以改一条、把后面所有条
 *   全部重算，链照样对得上。PoW 让「重算每一条」本身就要付出算力：
 *   每条记录都得重新挖矿找到满足难度的 nonce，几千条加起来就是一笔
 *   天文数字的算力开销。
 *
 * 所以两层是互补的：
 *   HMAC  → 真实性（没密钥伪造不了）
 *   PoW   → 抗重写（有密钥重算也昂贵）
 *
 * 难度选 16 位（前 4 个 hex 为 0）：平均 65536 次 sha256，
 * 现代 CPU 上约几毫秒 —— 正常写一条审计几乎无感，
 * 但重算整条链（几千条）就是几十秒到几分钟的纯 CPU 时间。
 * 调高难度能进一步拉高重算成本，但也让正常写入变慢，16 是平衡点。
 */
import { createHash } from 'node:crypto';

/** 难度：前 16 位（4 个 hex）为 0。 */
export const POW_BITS = 16;

/** 挖矿上限，超过视为异常（16 位难度理论上远达不到）。 */
const MAX_ITERATIONS = 10_000_000;

/** 数 hex 串前导零 bit 数。 */
function leadingZeroBits(hex) {
  let bits = 0;
  for (const ch of hex) {
    const v = parseInt(ch, 16);
    if (v === 0) {
      bits += 4;
      continue;
    }
    /* v 非零，数它在 4 位窗口里的前导零 */
    bits += Math.clz32(v) - 28;
    break;
  }
  return bits;
}

/**
 * 挖矿：找 nonce 使 `sha256(data + ':' + nonce)` 前 bits 位为 0。
 *
 * @param {string} data
 * @param {number} [bits]
 * @returns {{ nonce:number, hash:string }}
 */
export function mine(data, bits = POW_BITS) {
  let nonce = 0;
  for (; nonce < MAX_ITERATIONS; nonce++) {
    const hash = createHash('sha256')
      .update(String(data) + ':' + nonce)
      .digest('hex');
    if (leadingZeroBits(hash) >= bits) return { nonce, hash };
  }
  throw new Error('工作量证明挖矿超时');
}

/**
 * 验证 nonce 是否让 `sha256(data + ':' + nonce)` 满足难度。
 *
 * @param {string} data
 * @param {number|string} nonce
 * @param {number} [bits]
 * @returns {boolean}
 */
export function verifyPow(data, nonce, bits = POW_BITS) {
  if (nonce === undefined || nonce === null || nonce === '') return false;
  const hash = createHash('sha256')
    .update(String(data) + ':' + String(nonce))
    .digest('hex');
  return leadingZeroBits(hash) >= bits;
}
