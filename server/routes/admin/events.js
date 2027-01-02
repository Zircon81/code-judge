/**
 * 后台 · 事件中心。
 *
 *   GET  /api/admin/events?limit=&unread=1&level=&scope=
 *        列出管理事件（新的在前）、未读数与 Webhook 配置摘要
 *   POST /api/admin/events/read   { ids?: string[] }  标记已读（不传 ids 表示全部）
 *   POST /api/admin/events/clear                     清空（仅管理员）
 *
 * 已读状态属于个人阅读操作：受限角色只读也能标记；清空仅管理员。
 */
import { listAdminEvents, markAdminEventsRead, clearAdminEvents, recordAdminEvent } from '../../admin-events.js';
import { requireDanger } from '../../admin-guard.js';

export function createAdminEventsRoutes($ctx) {
  const { sendJson, readBody, audit } = $ctx;
  return async function adminEventsRoutes(req, res, url, parts, route, method, action) {
    if (action !== 'events') return;

    if (method === 'GET' && !parts[2]) {
      const limit = Number(url.searchParams.get('limit') || 50);
      const unreadOnly = ['1', 'true', 'yes'].includes(String(url.searchParams.get('unread') || '').toLowerCase());
      const level = String(url.searchParams.get('level') || '');
      const scope = String(url.searchParams.get('scope') || '');
      return sendJson(res, 200, await listAdminEvents({ limit, unreadOnly, level, scope }));
    }

    if (method === 'POST' && parts[2] === 'read') {
      const body = await readBody(req);
      const ids = Array.isArray(body?.ids) ? body.ids.map(String) : null;
      return sendJson(res, 200, { ok: true, ...(await markAdminEventsRead(ids)) });
    }

    if (method === 'POST' && parts[2] === 'clear') {
      if (req.user.role !== 'admin') return sendJson(res, 403, { error: '只有管理员可以清空事件中心' });
      await requireDanger(req, 'events.clear');
      const result = await clearAdminEvents();
      audit(req, 'events.clear', '', `清空 ${result.removed} 条事件` + (req.adminReason ? ` · 原因：${req.adminReason}` : ''));
      recordAdminEvent({
        type: 'events.clear', level: 'warn', title: '事件中心已清空',
        detail: `${req.user.nickname || req.user.username} 清空了 ${result.removed} 条事件`, scope: 'security', view: 'events',
      }).catch(() => null);
      return sendJson(res, 200, { ok: true, ...result });
    }

    return sendJson(res, 405, { error: 'Method Not Allowed' });
  };
}
