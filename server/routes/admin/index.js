/**
 * 管理后台路由分发：鉴权后按原语句顺序调用各管理子域。
 * 子域匹配成功（写出响应）即停止；全部未匹配返回「未知的管理接口」。
 *
 * 权限：admin 全权；teacher/assistant/proctor 按 server/admin-permissions.js
 * 的角色矩阵分域授权。越权请求记审计（admin.forbidden）并返回 403。
 */
import { createAdminJudgeRoutes } from './judge.js';
import { createAdminUsersRoutes } from './users.js';
import { createAdminSystemRoutes } from './system.js';
import { createAdminClassesRoutes } from './classes.js';
import { createAdminAssignmentsRoutes } from './assignments.js';
import { createAdminOperationsRoutes } from './operations.js';
import { createAdminQuestionsRoutes } from './questions.js';
import { createAdminExamRoutes } from './exams.js';
import { createAdminLeaderboardRoutes } from './leaderboard.js';
import { createAdminSecurityRoutes } from './security.js';
import { createAdminLocationRoutes } from './location.js';
import { createAdminEventsRoutes } from './events.js';
import { createAdminInsightsRoutes } from './insights.js';
import { createAdminProctorReviewRoutes } from './proctor-review.js';
import { createAdminSchedulerRoutes } from './scheduler.js';
import { canAdmin, permissionsFor, roleLabelOf } from '../../admin-permissions.js';

export function createAdminRoutes($ctx) {
  const { sendJson, audit } = $ctx;
  const handlers = [
    createAdminJudgeRoutes($ctx),
    createAdminUsersRoutes($ctx),
    createAdminSystemRoutes($ctx),
    createAdminSecurityRoutes($ctx),
    createAdminLocationRoutes($ctx),
    createAdminClassesRoutes($ctx),
    createAdminAssignmentsRoutes($ctx),
    createAdminOperationsRoutes($ctx),
    createAdminEventsRoutes($ctx),
    createAdminInsightsRoutes($ctx),
    createAdminProctorReviewRoutes($ctx),
    createAdminSchedulerRoutes($ctx),
    createAdminQuestionsRoutes($ctx),
    createAdminExamRoutes($ctx),
    createAdminLeaderboardRoutes($ctx),
  ];
  return async function adminRoutes(req, res, url, parts, route, method) {
    if (route !== 'admin') return;
    const action = parts[1] || '';

    if (!req.user) return sendJson(res, 401, { error: '未登录' });

    /* 能力自述：后台前端据此隐藏无权限的导航与按钮（真正的拦截仍在下面）。 */
    if (action === 'permissions' && (method === 'GET' || method === 'HEAD')) {
      const perms = permissionsFor(req.user);
      if (!perms.staff) return sendJson(res, 403, { error: '需要管理员权限' });
      return sendJson(res, 200, perms);
    }

    const access = canAdmin(req.user, action, method, parts);
    if (!access.ok) {
      if (access.status === 403 && req.user.role !== 'student') {
        audit(req, 'admin.forbidden', action + (parts[2] ? '/' + parts[2] : ''),
          `${roleLabelOf(req.user.role)} 越权（${method}）`, false);
      }
      const body = { error: access.error };
      if (access.status === 403) body.code = 'ADMIN_FORBIDDEN';
      return sendJson(res, access.status, body);
    }

    for (const handler of handlers) {
      const result = await handler(req, res, url, parts, route, method, action);
      if (result !== undefined || res.writableEnded) return result;
    }
    return sendJson(res, 404, { error: '未知的管理接口' });
  };
}
