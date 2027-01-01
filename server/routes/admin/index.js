/**
 * 管理后台路由分发：鉴权后按原语句顺序调用各管理子域。
 * 子域匹配成功（写出响应）即停止；全部未匹配返回「未知的管理接口」。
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

export function createAdminRoutes($ctx) {
  const { sendJson } = $ctx;
  const handlers = [
    createAdminJudgeRoutes($ctx),
    createAdminUsersRoutes($ctx),
    createAdminSystemRoutes($ctx),
    createAdminSecurityRoutes($ctx),
    createAdminLocationRoutes($ctx),
    createAdminClassesRoutes($ctx),
    createAdminAssignmentsRoutes($ctx),
    createAdminOperationsRoutes($ctx),
    createAdminQuestionsRoutes($ctx),
    createAdminExamRoutes($ctx),
    createAdminLeaderboardRoutes($ctx),
  ];
  return async function adminRoutes(req, res, url, parts, route, method) {
    if (route !== 'admin') return;
    if (req.user.role !== 'admin') return sendJson(res, 403, { error: '需要管理员权限' });
    const action = parts[1];
    for (const handler of handlers) {
      const result = await handler(req, res, url, parts, route, method, action);
      if (result !== undefined || res.writableEnded) return result;
    }
    return sendJson(res, 404, { error: '未知的管理接口' });
  };
}
