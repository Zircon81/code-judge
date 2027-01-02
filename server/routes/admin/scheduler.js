/**
 * 后台 · 考试模板与定时任务。
 *
 *   GET    /api/admin/templates        模板列表
 *   POST   /api/admin/templates        新建 / 更新模板
 *   DELETE /api/admin/templates/:id    删除模板
 *   GET    /api/admin/tasks            定时任务列表（含历史与统计）
 *   POST   /api/admin/tasks            新建定时发布 / 定时收卷
 *   DELETE /api/admin/tasks/:id        取消尚未执行的任务
 */
import { listTemplates, saveTemplate, removeTemplate } from '../../exam-templates.js';
import { listTasks, createTask, cancelTask } from '../../exam-scheduler.js';
import { recordAdminEvent } from '../../admin-events.js';

export function createAdminSchedulerRoutes($ctx) {
  const { sendJson, readBody, audit } = $ctx;
  return async function adminSchedulerRoutes(req, res, url, parts, route, method, action) {
    if (action === 'templates') {
      if (method === 'GET') {
        return sendJson(res, 200, { items: await listTemplates() });
      }
      if (method === 'POST' && !parts[2]) {
        const body = await readBody(req);
        const template = await saveTemplate(body, req.user.nickname || req.user.username || '');
        audit(req, 'template.save', template.name, `${(template.questionIds || []).length} 题 · ${Math.round(template.durationMs / 60000)} 分钟`);
        return sendJson(res, body?.id ? 200 : 201, { template, items: await listTemplates() });
      }
      if (method === 'DELETE' && parts[2]) {
        const gone = await removeTemplate(parts[2]);
        audit(req, 'template.delete', gone.name || parts[2], `${(gone.questionIds || []).length} 题`);
        return sendJson(res, 200, { ok: true, id: parts[2], items: await listTemplates() });
      }
      return sendJson(res, 405, { error: 'Method Not Allowed' });
    }

    if (action === 'tasks') {
      if (method === 'GET') {
        const data = await listTasks({ limit: url.searchParams.get('limit') || 100 });
        return sendJson(res, 200, data);
      }
      if (method === 'POST' && !parts[2]) {
        const body = await readBody(req);
        const task = await createTask(body, req.user.nickname || req.user.username || '');
        const what = task.kind === 'publish' ? '定时发布考试' : '定时收卷';
        audit(req, 'task.create', task.payload?.title || task.payload?.examId || task.id,
          `${what} · ${new Date(task.at).toLocaleString('zh-CN', { hour12: false })}`);
        recordAdminEvent({
          type: 'task.scheduled', level: 'info',
          title: `已排定${what}`,
          detail: `${task.payload?.title || task.payload?.examId || task.id} · ${new Date(task.at).toLocaleString('zh-CN', { hour12: false })}`,
          scope: 'exams', view: 'scheduler',
        }).catch(() => null);
        return sendJson(res, 201, { task, ...(await listTasks({ limit: 100 })) });
      }
      if (method === 'DELETE' && parts[2]) {
        const task = await cancelTask(parts[2], req.user.nickname || req.user.username || '');
        audit(req, 'task.cancel', task.payload?.title || task.payload?.examId || task.id, '取消定时任务');
        return sendJson(res, 200, { ok: true, task, ...(await listTasks({ limit: 100 })) });
      }
      return sendJson(res, 405, { error: 'Method Not Allowed' });
    }
  };
}
