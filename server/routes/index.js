/**
 * API 路由装配（阶段 9.1 拆分）。
 *
 * 保持原 handleApi 的执行顺序：
 *   1. 归一化路径与题目代号；
 *   2. 公开 / 认证路由；
 *   3. 登录闸门；
 *   4. 受保护领域路由（管理、AI、考试、题库、判题、学习）；
 *   5. 统一 404。
 *
 * 领域模块通过 $ctx 接收 server/index.js 中的共享依赖与运行时状态，
 * 每个处理函数在写出响应（res.writableEnded）或返回值后即停止后续匹配。
 */
import { createSystemRoutes } from './system.js';
import { createAiRoutes } from './ai.js';
import { createExamRoutes } from './exam.js';
import { createQuestionRoutes } from './questions.js';
import { createJudgeRoutes } from './judge.js';
import { createLearningRoutes } from './learning.js';
import { createAdminRoutes } from './admin/index.js';

export function createApiRouter($ctx) {
  const { internalId, sendJson } = $ctx;
  const systemRoutes = createSystemRoutes($ctx);
  const protectedRoutes = [
    createAdminRoutes($ctx),
    createAiRoutes($ctx),
    createExamRoutes($ctx),
    createQuestionRoutes($ctx),
    createJudgeRoutes($ctx),
    createLearningRoutes($ctx),
  ];
  return async function handleApi(req, res, url) {
    const parts = url.pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
    const route = parts[0] || '';
    if (['questions','solution','notes','mistakes'].includes(route) && parts[1]) {
      parts[1] = internalId(parts[1]);
    }
    if (route === 'admin' && ['questions','solutions'].includes(parts[1]) && parts[2]) {
      parts[2] = internalId(parts[2]);
    }
    const method = req.method || 'GET';

    const first = await systemRoutes(req, res, url, parts, route, method);
    if (first !== undefined || res.writableEnded) return first;

    /* ---------------- 以下全部需要登录 ---------------- */
    if (!req.user) {
      return sendJson(res, 401, { error: '请先登录', needLogin: true });
    }

    for (const handler of protectedRoutes) {
      const result = await handler(req, res, url, parts, route, method);
      if (result !== undefined || res.writableEnded) return result;
    }

    return sendJson(res, 404, { error: '未知接口：' + url.pathname });
  };
}
