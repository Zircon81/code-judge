/**
 * 后台 · 反作弊复核工作台。
 *
 *   GET  /api/admin/proctor-review?status=&kind=&examId=&q=&limit=
 *        跨考试聚合监考异常线索，附带每条线索的复核结论与汇总统计
 *   POST /api/admin/proctor-review
 *        { examId, uid, kind, at, status: 'confirmed'|'dismissed'|'pending', note }
 *        保存或撤销复核结论；确认/排除必须填写 1–200 字依据
 *
 * 权限域为 exams 写：管理员 / 教师 / 助教 / 监考员都可复核（监考员仅此写操作与 conduct）。
 */
import { buildReviewQueue, saveReview, clueId } from '../../proctor-review.js';

export function createAdminProctorReviewRoutes($ctx) {
  const { listExams, listUsers, sendJson, readBody, audit } = $ctx;

  return async function adminProctorReviewRoutes(req, res, url, parts, route, method, action) {
    if (action !== 'proctor-review') return;

    if (method === 'GET' && !parts[2]) {
      const [exams, users] = await Promise.all([listExams(), listUsers()]);
      const params = url.searchParams;
      return sendJson(res, 200, await buildReviewQueue({
        exams,
        users,
        status: String(params.get('status') || ''),
        kind: String(params.get('kind') || ''),
        examId: String(params.get('examId') || ''),
        q: String(params.get('q') || ''),
        limit: Number(params.get('limit') || 300),
      }));
    }

    if (method === 'POST' && !parts[2]) {
      const body = await readBody(req);
      const examId = String(body?.examId || '');
      const uid = String(body?.uid || '');
      const kind = String(body?.kind || '');
      const at = Number(body?.at || 0);
      const status = String(body?.status || '');
      const note = String(body?.note ?? '').trim();

      if (!['pending', 'confirmed', 'dismissed'].includes(status)) {
        return sendJson(res, 400, { error: '复核结论只能是 confirmed / dismissed / pending' });
      }
      if (!examId || !uid || !kind || !Number.isFinite(at) || at <= 0) {
        return sendJson(res, 400, { error: '缺少线索标识' });
      }

      /* 线索必须真实存在：避免为已删除/伪造的线索写入复核记录 */
      const exams = await listExams();
      const exam = exams.find(item => item.id === examId && !item.unlimited);
      if (!exam) return sendJson(res, 404, { error: '考试不存在（不限时自测卷不参与复核）' });
      const events = exam.violations?.[uid];
      const exists = Array.isArray(events) && events.some(event => event && event.kind === kind && Number(event.at) === at);
      if (!exists) return sendJson(res, 404, { error: '线索不存在，可能考试数据已更新，请刷新' });

      try {
        const saved = await saveReview({
          examId, uid, kind, at, status, note,
          actor: req.user.nickname || req.user.username || '',
        });
        const student = (await listUsers()).find(user => user.id === uid);
        audit(req, 'proctor.review', `${exam.title || examId} · ${student?.username || uid}`,
          `${kind} @${at} → ${status}${note ? ' · ' + note.slice(0, 120) : ''}`);
        return sendJson(res, 200, { ok: true, id: clueId(examId, uid, kind, at), status: saved.status, review: saved.review });
      } catch (error) {
        return sendJson(res, error.status || 400, { error: error.message || '保存复核结论失败' });
      }
    }

    return sendJson(res, 405, { error: 'Method Not Allowed' });
  };
}
