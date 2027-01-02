/**
 * 后台 · 安全中心。
 *
 *   GET  /api/admin/security   封禁 IP、锁定账号、白名单、近期安全事件与统计
 *   POST /api/admin/security   手动处置：ban-ip / unban-ip / whitelist-ip / unwhitelist-ip /
 *                              lock-user / unlock-user / clear-events
 */
import { requireDanger } from '../../admin-guard.js';
import { recordAdminEvent } from '../../admin-events.js';

export function createAdminSecurityRoutes($ctx) {
  const { listUsers, sendJson, readBody, audit } = $ctx;
  return async function adminSecurityRoutes(req, res, url, parts, route, method, action) {
    if (action !== 'security') return;

    const mod = await import('../../security.js');

    if (method === 'GET') {
      /* 精确地址/代理/网络类型查询：GET /api/admin/security/lookup?ip=... */
      if (parts[2] === 'lookup') {
        try {
          return sendJson(res, 200, await mod.lookupIpForAdmin(url.searchParams.get('ip') || ''));
        } catch (err) {
          return sendJson(res, err.status || 400, { error: err.message });
        }
      }
      return sendJson(res, 200, await mod.snapshot());
    }

    if (method === 'POST') {
      const body = await readBody(req);
      const act = String(body?.action || '');
      /* 改安全策略是高风险操作：确认词 + 原因 + 管理员密码 */
      if (act === 'set-policy') await requireDanger(req, 'security.policy');
      try {
        if (act === 'lock-user') {
          const users = await listUsers();
          const target = users.find(user => user.id === String(body?.userId || ''));
          if (!target) return sendJson(res, 404, { error: '用户不存在' });
          if (target.super) return sendJson(res, 403, { error: '超级管理员不可锁定' });
          if (target.id === req.user.id) return sendJson(res, 400, { error: '不能锁定当前登录账号' });
          body.username = target.username;
        }
        if (act === 'unlock-user') {
          const users = await listUsers();
          const target = users.find(user => user.id === String(body?.userId || ''));
          if (target) body.username = target.username;
        }
        const result = await mod.applyAction({ ...body, action: act });
        audit(req, 'security.' + result.action, result.target, result.detail, true);
        recordAdminEvent({
          type: 'security.' + (result.action || act), level: 'warn',
          title: `安全处置：${result.detail || result.action || act}`,
          detail: `${req.user.nickname || req.user.username} 操作 · 目标 ${result.target || '—'}`,
          scope: 'security', view: 'security',
        }).catch(() => null);
        return sendJson(res, 200, { ok: true, ...result, snapshot: await mod.snapshot() });
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
    }

    return sendJson(res, 405, { error: 'Method Not Allowed' });
  };
}
