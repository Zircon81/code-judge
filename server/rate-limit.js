/**
 * 全局限流（按 IP + 接口分组）。
 *
 * 登录接口已有账号/IP 维度的失败锁定，但「未登录也能打的其它接口」此前
 * 没有任何速率约束：握手、健康检查、公开配置、密码校验等都可能被刷。
 * 这里按固定窗口计数做一层通用限流，分组阈值在 config.js 中配置：
 *
 *   handshake  /api/crypto/*         握手/公钥/bye
 *   auth       /api/auth/*           登录/注册/找回
 *   api        其它 /api/*           普通业务接口
 *
 * 只影响 /api/；静态资源不计数，避免页面加载消耗额度。
 * 超过阈值返回 429 + Retry-After，并带 code=RATE_LIMITED。
 */
import { RATE_LIMIT } from './config.js';

/** key → { count, resetAt } */
const buckets = new Map();

function bucketName(pathname) {
  if (pathname.startsWith('/api/crypto/')) return 'handshake';
  if (pathname.startsWith('/api/auth/')) return 'auth';
  return 'api';
}

function limitFor(name) {
  if (name === 'handshake') return RATE_LIMIT.handshakeMax;
  if (name === 'auth') return RATE_LIMIT.authMax;
  return RATE_LIMIT.apiMax;
}

function prune(now) {
  for (const [key, item] of buckets) {
    if (item.resetAt <= now) buckets.delete(key);
  }
  while (buckets.size > RATE_LIMIT.maxEntries) {
    const oldest = buckets.keys().next().value;
    buckets.delete(oldest);
  }
}

/**
 * 记录一次请求并返回是否放行。
 *
 * @param {string} ip 客户端地址
 * @param {string} pathname 请求路径
 * @param {number} [now] 当前时间（测试注入用）
 * @returns {{ allowed: boolean, retryAfterMs: number, remaining: number, limit: number, bucket: string }}
 */
export function checkRateLimit(ip, pathname, now = Date.now()) {
  const bucket = bucketName(String(pathname || ''));
  const limit = limitFor(bucket);
  if (!RATE_LIMIT.enabled) return { allowed: true, retryAfterMs: 0, remaining: limit, limit, bucket };

  const key = `${bucket}:${ip || 'unknown'}`;
  let item = buckets.get(key);
  if (!item || item.resetAt <= now) {
    if (buckets.size >= RATE_LIMIT.maxEntries) prune(now);
    item = { count: 0, resetAt: now + RATE_LIMIT.windowMs };
    buckets.set(key, item);
  }
  item.count += 1;

  if (item.count > limit) {
    return { allowed: false, retryAfterMs: Math.max(0, item.resetAt - now), remaining: 0, limit, bucket };
  }
  return { allowed: true, retryAfterMs: 0, remaining: limit - item.count, limit, bucket };
}

/** 清空限流状态（测试收尾 / 配置热更）。 */
export function resetRateLimit() {
  buckets.clear();
}

/** 当前被计入的 key 数量。 */
export function rateLimitSize() {
  return buckets.size;
}
