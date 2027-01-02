/**
 * 日志与审计文本脱敏。
 *
 * 错误信息里经常夹带请求体片段、URL、令牌或密钥，一旦原样进控制台/审计详情，
 * 等于把敏感数据换了个地方落盘。这里做两件事：
 *   1. 字符串层面按模式打码：Bearer 令牌、JWT、PEM 私钥块、常见 query 参数
 *      （token / key / password / secret / wrapped）以及 sk- 开头的 API Key；
 *   2. 对象层面按键名打码，用于打印调试对象。
 *
 * 只做「尽可能不把秘密写出去」，不追求可逆或完整解析。
 */

const PATTERNS = [
  /* Authorization: Bearer xxx */
  [/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[REDACTED]'],
  /* PEM 私钥/证书块 */
  [/(-----BEGIN [A-Z ]*(?:PRIVATE KEY|CERTIFICATE)[A-Z ]*-----)[\s\S]*?(-----END [A-Z ]+-----)/g, '$1[REDACTED]$2'],
  /* 敏感查询参数 / 键值 */
  [/\b(token|access_token|password|passwd|secret|api[_-]?key|apikey|wrapped|authorization)(\s*[=:]\s*)([^&\s,;"'}]+)/gi, '$1$2[REDACTED]'],
  /* 常见密钥前缀（OpenAI / 高德 / 腾讯位置服务等） */
  [/\b(sk-[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|[A-F0-9]{32}-[A-Z0-9]{16,})\b/g, '[REDACTED_KEY]'],
];

/** 对一段文本打码；非字符串原样返回。 */
export function redactText(value) {
  if (typeof value !== 'string' || !value) return value;
  let out = value;
  for (const [re, rep] of PATTERNS) out = out.replace(re, rep);
  return out;
}

const SENSITIVE_KEY = /pass(word|wd)?|token|secret|key|authorization|cookie|credential|signature/i;

/** 递归打码对象中的敏感字段（返回新对象，不修改原值；限制深度避免循环引用）。 */
export function redactObject(value, depth = 0) {
  if (depth > 6) return '[DEPTH]';
  if (typeof value === 'string') return redactText(value);
  if (Array.isArray(value)) return value.map(item => redactObject(item, depth + 1));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      if (SENSITIVE_KEY.test(key)) out[key] = '[REDACTED]';
      else out[key] = redactObject(item, depth + 1);
    }
    return out;
  }
  return value;
}
