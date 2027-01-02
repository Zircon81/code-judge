/**
 * 由 server/index.js 的 handleApi 按领域拆分而来。
 * 路由匹配顺序、错误文案、状态码与响应封装保持与拆分前一致；共享依赖经 $ctx 注入。
 */
import { buildExamGeoMap } from '../../exam-geo.js';
import { requireDanger } from '../../admin-guard.js';
import { removeExamReviews } from '../../proctor-review.js';

export function createAdminExamRoutes($ctx) {
  const { loadQuestions, stats, abort, listExams, reviewConduct, buildSummary, resultsForExam, toCsv, removeExam, updateExam, getExamDetail, comparison, setPolicy, setKnownStudents, findSimilar, listUsers, sendJson, sendCsv, sendText, readBody, audit, getScreen } = $ctx;
  /* 文件名日期按服务器本地时区取：toISOString 是 UTC，凌晨导出会差一天 */
  const localStamp = (d = new Date()) => {
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  };
  return async function adminExamRoutes(req, res, url, parts, route, method, action) {
    {

    /*
     * 考试详情：/api/admin/exams/:id
     *
     * 必须排除 `export` —— 它和「某场考试的 id」形状完全一样
     * （`parts[2]` 有值、`parts[3]` 为空），这条分支在前面就会把它
     * 当成一个叫 export 的考试去查，返回 404「考试不存在」。
     * 表现是「点了导出没反应」，而日志里只有一句莫名其妙的 404。
     */
    if (action === 'exams' && parts[2] && parts[2] !== 'export'
      && !parts[3] && method === 'GET') {
      const all = await loadQuestions();
      const detail = await getExamDetail(parts[2], all);
      if (!detail) return sendJson(res, 404, { error: '考试不存在' });
      return sendJson(res, 200, detail);
    }


    // 修改考试：/api/admin/exams/:id
    if (action === 'exams' && parts[2] && !parts[3] && method === 'PATCH') {
      const body = await readBody(req);
      /* 乐观锁：expectedUpdatedAt 是载入时的 updatedAt，不写入考试字段 */
      const { expectedUpdatedAt, ...patch } = body || {};
      const exam = await updateExam(parts[2], patch, undefined, expectedUpdatedAt);
      /* 只记「改了哪些字段名」，不记具体值 —— 值可能很长（题单数组） */
      audit(req, 'exam.update', exam?.title || parts[2],
        `字段：${Object.keys(patch).join(', ') || '无'}`);
      return sendJson(res, 200, exam);
    }


    // 删除一场考试：/api/admin/exams/:id
    if (action === 'exams' && parts[2] && !parts[3] && method === 'DELETE') {
      /* 不可逆：要求确认词与原因（教师及以上可删，但必须说明原因） */
      await requireDanger(req, 'exams.delete');
      /*
       * 删考试是不可逆的：成绩、作答、违规记录一起没。
       * 先取名字，删完就查不到了。
       */
      const all = await loadQuestions();
      const info = await getExamDetail(parts[2], all).catch(() => null);
      await removeExam(parts[2]);
      await removeExamReviews(parts[2]).catch(() => null);
      audit(req, 'exam.delete', info?.exam?.title || parts[2],
        (info ? `${(info.rows || []).length} 人作答` : '') + (req.adminReason ? ` · 原因：${req.adminReason}` : ''));
      return sendJson(res, 200, { ok: true, id: parts[2] });
    }


    if (action==='exams' && parts[2] && parts[3]==='policy' && method==='POST') {
      const policy=await setPolicy(parts[2],await readBody(req),req.user.username);
      audit(req,'exam.review',parts[2],'规则调整 '+JSON.stringify(policy));
      return sendJson(res,200,policy);
    }

    if (action === 'exams' && parts[2] && parts[3] === 'conduct' && method === 'POST') {
      const {uid,decision,reason,pid} = await readBody(req);
      const result = await reviewConduct(parts[2],uid,decision,reason,req.user.username,pid);
      audit(req,'exam.review',parts[2],uid+' · '+decision+' · '+(pid||'')+' · '+reason);
      return sendJson(res,200,result);
    }

    // 查重：同一道题的提交两两比对
    if (action === 'exams' && parts[2] && parts[3] === 'comparison' && method === 'GET') {
      const rows = await comparison(parts[2], ...['qid','a','b','ta','tb'].map(k => url.searchParams.get(k)));
      return rows ? sendJson(res,200,rows) : sendJson(res,404,{error:'未找到对应作答'});
    }

    if (action === 'exams' && parts[2] && parts[3] === 'similarity' && method === 'GET') {
      const threshold = Math.max(0.5,Math.min(1,Number(url.searchParams.get('threshold')) || 0.85));
      const controller=new AbortController();
      res.once('close',()=>controller.abort());
      const flag=k=>url.searchParams.get(k)==='1';
      const data=await findSimilar(parts[2],threshold,flag('history'),flag('partial'),flag('semantic'),flag('cross'),controller.signal,url.searchParams.get('qid'));
      if (!data) return sendJson(res, 404, { error: '考试不存在' });

      const users = await listUsers();
      const nameOf = new Map(users.map(u => [u.id, u.username]));
      return sendJson(res, 200, {
        ...data,
        pairs: data.pairs.map(p => ({
          ...p,
          aName: nameOf.get(p.a) || '(已删除)',
          bName: nameOf.get(p.b) || '(已删除)',
        })),
      });
    }


    /*
     * 导出全部考试记录：/api/admin/exams/export
     *
     * 注意顺序：必须排在 `parts[2] === <某场 id>` 的分支**之前**。
     * 放后面的话 `export` 会被当成一个 id 去查，返回 404 ——
     * 表现是「点了导出没反应」，日志里什么也没有。
     *
     * 这里只导元信息与交卷统计，不含每人分数：
     * 逐场算成绩要加载题库、跑一遍 buildSummary，十几场就够慢了；
     * 分数明细由「成绩 → 导出 CSV」按场拿，那条路径本来就是全的。
     */
    if (action === 'exams' && parts[2] === 'export' && method === 'GET') {
      const list = await listExams();
      const users = await listUsers();
      const studentTotal = users.filter(u => u.role === 'student').length;

      const header = [
        '考试名称', '状态', '开始时间', '结束时间', '时长(分钟)',
        '题数', '应考人数', '已交卷', '交卷率', '答卷数',
      ];

      const statusText = s => (s === 'active' ? '进行中'
        : s === 'pending' ? '未开始'
          : s === 'ended' ? '已结束' : s || '');

      const rows = list.map(e => {
        const submittedCount = Object.keys(e.submitted || {}).length;
        /*
         * 应考人数的口径要和状态判定一致：
         * 不指定名单时，应考的就是全体学生。
         */
        const expected = Array.isArray(e.participants) && e.participants.length
          ? e.participants.length
          : studentTotal;
        const rate = expected > 0 ? Math.round((submittedCount / expected) * 100) : 0;

        return [
          e.title || '',
          statusText(e.status),
          new Date(e.startAt).toLocaleString(),
          new Date(e.endsAt).toLocaleString(),
          Math.round((e.durationMs || 0) / 60000),
          (e.questionIds || []).length,
          expected,
          submittedCount,
          `${rate}%`,
          Object.keys(e.answers || {}).length,
        ];
      });

      rows.push([]);
      rows.push([
        '合计', `${list.length} 场`,
        '', '', '', '',
        '', '',
        '', '',
      ]);

      return sendCsv(res, `考试记录_${localStamp()}.csv`,
        toCsv(header, rows));
    }


    // 某位考生的最近一帧界面投屏（管理员）；二进制 JPEG，不套 JSON 信封
    if (action === 'exams' && parts[2] && parts[3] === 'screen' && method === 'GET') {
      const frame = getScreen(parts[2], url.searchParams.get('uid') || '');
      if (!frame) return sendJson(res, 404, { error: '暂无投屏画面' });
      res.writeHead(200, {
        'Content-Type': frame.mime || 'image/jpeg',
        'Content-Length': frame.buffer.length,
        'Cache-Control': 'no-store',
      });
      res.end(frame.buffer);
      return;
    }

    // 某场考试的监考位置地图（管理员；服务端代理静态地图并缓存）
    if (action === 'exams' && parts[2] && parts[3] === 'geo-map' && method === 'GET') {
      const all = await loadQuestions();
      const users = await listUsers();
      setKnownStudents(users.filter(u => u.role === 'student').map(u => u.id));
      const nameOf = new Map(users.map(u => [u.id, u.nickname || u.username]));
      const data = await resultsForExam(parts[2], all, nameOf);
      if (!data) return sendJson(res, 404, { error: '考试不存在' });
      const geoMap = await buildExamGeoMap(data.monitoring, { refresh: url.searchParams.get('refresh') === '1' });
      return sendJson(res, 200, geoMap);
    }

    // 某场考试的全体成绩：/api/admin/exams/:id/results
    if (action === 'exams' && parts[2] && ['results', 'learning-report'].includes(parts[3]) && method === 'GET') {
      const all = await loadQuestions();
      const users = await listUsers();
      setKnownStudents(users.filter(u => u.role === 'student').map(u => u.id));
      /* 成绩单显示昵称；listUsers 已经做了「缺昵称回退用户名」 */
      const nameOf = new Map(users.map(u => [u.id, u.nickname || u.username]));
      const data = await resultsForExam(parts[2], all, nameOf);
      const accounts = new Map(users.map(u=>[u.id,u.username]));
      for (const m of data?.monitoring || []) m.username = accounts.get(m.uid) || m.uid;
      if (!data) return sendJson(res, 404, { error: '考试不存在' });
      if (parts[3] === 'learning-report') {
        const report = data.report;
        if (!report) return sendJson(res, 409, { error: '整场考试结束后才能导出学情报告' });
        const rows = report.questions.map(item => [
          item.questionId, item.title, item.topic, item.attempted, item.passed, item.unanswered,
          Object.entries(item.failures).map(([key, count]) => report.verdictLabels[key] + ' ' + count).join('、'),
        ]);
        rows.push([], ['专题', '通过', '总题次', '通过率']);
        rows.push(...report.topics.map(item => [item.title, item.passed, item.count, item.percent === null ? '' : item.percent + '%']));
        rows.push([], ['建议补练题号', '标题', '专题']);
        rows.push(...report.practice.map(item => [item.id, item.title, item.topic]));
        return sendCsv(res, '学情报告_' + data.exam.title + '.csv', toCsv(
          ['题号', '标题', '专题', '作答人数', '通过人数', '未答人数', '失败分类'], rows,
        ));
      }
      return sendJson(res, 200, data);
    }


    // 导出某场考试的全班成绩：/api/admin/exams/:id/export
    if (action === 'exams' && parts[2] && parts[3] === 'export' && method === 'GET') {
      const all = await loadQuestions();
      const users = await listUsers();
      const nameOf = new Map(users.map(u => [u.id, u.nickname || u.username]));
      const data = await resultsForExam(parts[2], all, nameOf);
      if (!data) return sendText(res, 404, '考试不存在');

      const qTitle = new Map(all.map(q => [q.id, q.title]));
      const qIds = data.exam.questionIds.length ? data.exam.questionIds : all.map(q => q.id);
      const header = [
        '考生', '总分', '满分', '百分比', '通过题数', '题数', '违规次数', '交卷时间',
        ...qIds.map(id => `${id} ${qTitle.get(id) || ''}`.trim()),
      ];
      const rows = data.rows.map(r => {
        const byId = new Map(r.detail.map(d => [d.questionId, d]));
        return [
          r.nickname, r.score, r.total, `${r.percent}%`, r.solved, r.questionCount, r.violations,
          r.submittedAt ? new Date(r.submittedAt).toLocaleString() : '未交卷',
          ...qIds.map(id => {
            const d = byId.get(id);
            return d ? `${d.score}/${d.max}` : '-';
          }),
        ];
      });
      rows.push([]);
      rows.push([
        '平均', data.stats.average, data.stats.maxTotal, '', '', '', '', '', ...qIds.map(() => ''),
      ]);
      return sendCsv(res, `成绩_${data.exam.title}.csv`, toCsv(header, rows));
    }
    }
  };
}
