/**
 * 统一安全响应头。
 *
 * 所有响应（静态页面、API、错误页、下载）都在入口处补上：
 *   - CSP：限制脚本/样式/连接来源，给 XSS 套一层兜底（页面有内联脚本与
 *     Pyodide 的 wasm/eval，因此显式允许 'unsafe-inline' / 'wasm-unsafe-eval'，
 *     但外部脚本源仍被限制在 'self'）；
 *   - X-Content-Type-Options / X-Frame-Options / Referrer-Policy /
 *     Permissions-Policy / COOP / CORP：阻止 MIME 嗅探、点击劫持、跨站引用与
 *     不必要的浏览器能力；
 *   - HSTS：仅在 HTTPS 下下发，避免本地降级到 HTTP 调试时被浏览器锁死。
 *
 * 通过配置 `PYEXAM_SECURITY_HEADERS=0` 可整体关闭，`PYEXAM_CSP_MODE=report-only`
 * 可先观察不拦截。
 */
import { SECURITY_HEADERS } from './config.js';

/** 把安全响应头写到 res 上。幂等：重复调用不会重复追加。 */
export function applySecurityHeaders(req, res, { https = false } = {}) {
  if (!SECURITY_HEADERS.enabled || res.__securityHeadersApplied) return;
  res.__securityHeadersApplied = true;

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(), microphone=(), payment=(), display-capture=(self)');

  if (https && SECURITY_HEADERS.hstsMaxAge > 0) {
    res.setHeader('Strict-Transport-Security', `max-age=${SECURITY_HEADERS.hstsMaxAge}; includeSubDomains`);
  }

  if (SECURITY_HEADERS.cspMode !== 'off') {
    const name = SECURITY_HEADERS.cspMode === 'report-only'
      ? 'Content-Security-Policy-Report-Only'
      : 'Content-Security-Policy';
    res.setHeader(name, SECURITY_HEADERS.csp);
  }
}

/** 供测试与文档引用：当前配置是否启用严格 CSP。 */
export function securityHeaderSummary() {
  return {
    enabled: SECURITY_HEADERS.enabled,
    cspMode: SECURITY_HEADERS.cspMode,
    hstsMaxAge: SECURITY_HEADERS.hstsMaxAge,
  };
}
