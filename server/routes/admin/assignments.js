/**
 * 由 server/index.js 的 handleApi 按领域拆分而来。
 * 路由匹配顺序、错误文案、状态码与响应封装保持与拆分前一致；共享依赖经 $ctx 注入。
 */
export function createAdminAssignmentsRoutes($ctx) {
  const { loadQuestions, listAssignments, getAssignment, createAssignment, updateAssignment, removeAssignment, markSubmitted, progressOf, isOverdue, settleAssignment, settlementOf, assigneesOf, listClasses, toCsv, listUsers, sendJson, sendCsv, readBody, classMemberMap, audit } = $ctx;
  /* 文件名日期按服务器本地时区取：toISOString 是 UTC，凌晨导出会差一天 */
  const localStamp = (d = new Date()) => {
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  };
  return async function adminAssignmentsRoutes(req, res, url, parts, route, method, action) {
    {

    /*
     * 作业（管理端）。
     *
     *   GET    /api/admin/assignments           全部作业
     *   POST   /api/admin/assignments           发布
     *   GET    /api/admin/assignments/:id       详情 + 全班完成情况
     *   PATCH  /api/admin/assignments/:id       改标题/题单/截止/名单
     *   DELETE /api/admin/assignments/:id       删除
     */
    if (action === 'assignments') {
      const all = await listUsers();
      const students = all.filter(u => u.role === 'student');
      const cm = await classMemberMap();

      if (method === 'GET' && !parts[2]) {
        const list = await listAssignments({
          userId: req.user.id, role: 'admin', students, classMembers: cm,
        });
        return sendJson(res, 200, list.map(a => ({
          ...a,
          overdue: isOverdue(a),
          /* 按班级布置的，这里给的是展开后的总人数，不是班级数 */
          assigneeCount: assigneesOf(a, students, cm).length,
        })));
      }

      /* 注意：详情分支要排除 parts[3]，否则 export-classes 会被当成一次详情查询 */
      if (method === 'GET' && parts[2] && !parts[3]) {
        const a = await getAssignment(parts[2]);
        if (!a) return sendJson(res, 404, { error: '作业不存在' });

        /*
         * 不再读 submissions —— 作业有自己的作答记录（`assignment.answers`）。
         * 练习模式下 AC 过的题不算这份作业的完成度。
         */
        const p = progressOf(a, students, cm);

        return sendJson(res, 200, { ...a, overdue: isOverdue(a), ...p });
      }

      /* 按班级导出作业成绩 */
      /* 结算：把当前的应交名单、题单与完成情况冻结成一份快照 */
      if (method === 'POST' && parts[2] && parts[3] === 'settle') {
        try {
          const snapshot = await settleAssignment(parts[2], req.user.username, {
            students, classMembers: cm, classes: await listClasses(),
          });
          audit(req, 'assignment.settle', snapshot.title,
            `${snapshot.memberCount} 人 · ${snapshot.questionIds.length} 题`);
          return sendJson(res, 200, { ok: true, settlement: snapshot });
        } catch (err) {
          return sendJson(res, err.status || 400, { error: err.message });
        }
      }

      if (method === 'GET' && parts[2] && parts[3] === 'export-classes') {
        const a = await getAssignment(parts[2]);
        if (!a) return sendJson(res, 404, { error: '作业不存在' });

        const cls = await listClasses();
        const userById = new Map(all.map(u => [u.id, u]));
        const ids = (a.questionIds || []).length;
        const header = ['班级', '用户名', '姓名', '完成', '总题数', '完成率', '交作业时间'];

        /*
         * `?settlement=latest` 或 `?settlement=<id>` 按冻结快照导出。
         *
         * 不指定时按当前数据实时计算 —— 适合截止前查看进度；
         * 留档与事后复核必须用快照，否则调整班级或题单后
         * 同一份作业会导出不同的应交人数与完成率。
         */
        const settlementQ = url.searchParams.get('settlement') || '';
        const snapshot = settlementQ
          ? settlementOf(a, settlementQ === 'latest' ? '' : settlementQ)
          : null;

        if (settlementQ && !snapshot) {
          return sendJson(res, 404, { error: '找不到这份结算记录' });
        }

        const rows = [];

        if (snapshot) {
          const byClass = new Map();
          for (const m of snapshot.members || []) {
            const names = (m.classNames && m.classNames.length) ? m.classNames : ['（未分班）'];
            for (const name of names) {
              if (!byClass.has(name)) byClass.set(name, []);
              byClass.get(name).push(m);
            }
          }

          for (const [name, members] of byClass) {
            rows.push(['', '', '', '', '', '', name]);
            for (const m of members) {
              const u = userById.get(m.userId);
              rows.push([
                '', u?.username || m.userId, u?.nickname || u?.username || '',
                String(m.solved), String(m.total),
                m.total ? Math.round((m.solved / m.total) * 100) + '%' : '-',
                m.submittedAt ? new Date(m.submittedAt).toLocaleString() : '',
              ]);
            }
            if (!members.length) rows.push(['', '（该班无人应做）', '', '', '', '', '']);
          }

          rows.push([]);
          rows.push(['合计', `${snapshot.memberCount} 人`, '',
            `${snapshot.solvedTotal} / ${(snapshot.memberCount || 0) * (snapshot.questionIds?.length || 0)}`,
            '', '', `结算于 ${new Date(snapshot.at).toLocaleString()}`]);
        } else {
          const assigned = new Set(assigneesOf(a, students, cm));

          for (const c of cls) {
            /* 这个班在不在作业的布置范围内 */
            const members = (c.members || [])
              .map(id => userById.get(id))
              .filter(u => u && assigned.has(u.id));

            rows.push(['', '', '', '', '', '', c.name]);

            for (const m of members) {
              const mine = a.answers?.[m.id] || {};
              const solved = (a.questionIds || []).filter(qid => mine[qid]?.all).length;
              const submittedAt = a.submitted?.[m.id] || 0;
              rows.push([
                '', m.username, m.nickname || m.username,
                String(solved), String(ids),
                ids ? Math.round((solved / ids) * 100) + '%' : '-',
                submittedAt ? new Date(submittedAt).toLocaleString() : '',
              ]);
            }
            if (!members.length) rows.push(['', '（该班无人应做）', '', '', '', '', '']);
          }
        }

        const d = new Date();
        const p2 = n => String(n).padStart(2, '0');
        const stamp = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}`;
        const suffix = snapshot ? `_结算${localStamp(new Date(snapshot.at))}` : '';

        return sendCsv(res, `成绩_按班级_${a.title}${suffix}_${stamp}.csv`, toCsv(header, rows));
      }

      if (method === 'POST' && !parts[2]) {
        const body = await readBody(req);
        try {
          /*
           * 按专题布置。
           *
           * 前端可以只传 `topics`（专题 key 数组），由这里展开成题号 ——
           * 在浏览器里展开的话得把整个题库下发给后台页面，
           * 而题库里带测试点，一份 900 KB 上下，没必要为了选几道题传一遍。
           */
          let questionIds = Array.isArray(body.questionIds) ? body.questionIds : [];

          if (!questionIds.length && Array.isArray(body.topics) && body.topics.length) {
            const keys = new Set(body.topics.map(String));
            const all = await loadQuestions();
            questionIds = all
              .filter(q => keys.has(q.topic) && q.published !== false)
              .map(q => q.id);

            if (!questionIds.length) {
              return sendJson(res, 400, { error: '选中的专题里没有可用题目' });
            }
          }

          /*
           * 校验「布置给谁」。
           *
           * 前端传的是学生 id 数组，但 id 可能来自一个已经过期的页面 ——
           * 名单里有人在这期间被删了，作业就会布置给不存在的账号：
           * 学生端看不见，老师却以为发出去了。
           *
           * 这里按当前名单过滤一遍，并把无效 id 回给前端。
           */
          let assignees = Array.isArray(body.assignees) ? body.assignees.map(String).filter(Boolean) : [];
          let classIds = Array.isArray(body.classIds) ? body.classIds.map(String).filter(Boolean) : [];
          let dropped = [];

          if (assignees.length) {
            const all = await listUsers();
            const studentIds = new Set(all.filter(u => u.role === 'student').map(u => u.id));
            dropped = assignees.filter(id => !studentIds.has(id));
            assignees = assignees.filter(id => studentIds.has(id));
          }

          /* 班级 id 也可能过期（刚被删除），过滤掉 */
          if (classIds.length) {
            const alive = new Set((await listClasses()).map(c => c.id));
            const gone = classIds.filter(id => !alive.has(id));
            classIds = classIds.filter(id => alive.has(id));
            dropped = [...dropped, ...gone];
          }

          /*
           * 名单、班级都没指定 = 全体学生。
           * 但如果用户明确选了班、结果那个班的成员全被删了，
           * 退回「全体」会让作业发给所有人 —— 这不是他的意图，要拦住。
           */
          if (!assignees.length && !classIds.length && (body.assignees?.length || body.classIds?.length)) {
            return sendJson(res, 400, {
              error: '选中的人或班级都不存在了（可能刚被删除），请刷新后重选',
            });
          }

          const a = await createAssignment({
            ...body, questionIds, assignees, classIds, createdBy: req.user.id,
          });

          const cm = await classMemberMap();
          const total = assigneesOf(a, (await listUsers()).filter(u => u.role === 'student'), cm).length;

          audit(req, 'assignment.create', a.title,
            `${a.questionIds.length} 题 · `
            + (a.classIds.length ? `${a.classIds.length} 个班 / ` : '')
            + `${total} 人`
            + (dropped.length ? `（忽略 ${dropped.length} 个无效项）` : ''));

          return sendJson(res, 200, { ...a, droppedAssignees: dropped });
        } catch (err) {
          return sendJson(res, err.status || 400, { error: err.message });
        }
      }

      if (method === 'POST' && parts[2] && parts[3] === 'submit') {
        /* 管理员也能标记 —— 帮学生补记时用得上 */
        const body = await readBody(req);
        const target = String(body.userId || req.user.id);
        try {
          const a = await markSubmitted(parts[2], target);
          audit(req, 'assignment.submit', a.title || parts[2], target === req.user.id ? '' : target);
          return sendJson(res, 200, { ok: true });
        } catch (err) {
          return sendJson(res, err.status || 400, { error: err.message });
        }
      }

      if (method === 'PATCH' && parts[2]) {
        const body = await readBody(req);
        try {
          /*
           * 改名单（assignees / classIds）时与发布同一套校验：
           * 过滤掉已删除的账号或班级。全部失效时不能静默落成空数组 ——
           * 空 assignees + 空 classIds 在展开时等于「布置给全体」，
           * 会把原本限定给一个班的作业悄悄发给全校。
           */
          const patch = { ...body };
          if (Array.isArray(body.assignees)) {
            const students = (await listUsers()).filter(u => u.role === 'student');
            const alive = new Set(students.map(u => u.id));
            patch.assignees = body.assignees.map(String).filter(Boolean).filter(id => alive.has(id));
            if (body.assignees.length && !patch.assignees.length) {
              return sendJson(res, 400, {
                error: '选中的人或班级都不存在了（可能刚被删除），请刷新后重选',
              });
            }
          }
          if (Array.isArray(body.classIds)) {
            const alive = new Set((await listClasses()).map(c => c.id));
            patch.classIds = body.classIds.map(String).filter(Boolean).filter(id => alive.has(id));
            if (body.classIds.length && !patch.classIds.length) {
              return sendJson(res, 400, {
                error: '选中的人或班级都不存在了（可能刚被删除），请刷新后重选',
              });
            }
          }

          const a = await updateAssignment(parts[2], patch);
          audit(req, 'assignment.update', a.title || parts[2],
            `字段：${Object.keys(body || {}).join(', ') || '无'}`);
          return sendJson(res, 200, a);
        } catch (err) {
          return sendJson(res, err.status || 400, { error: err.message });
        }
      }

      if (method === 'DELETE' && parts[2]) {
        try {
          const gone = await removeAssignment(parts[2]);
          audit(req, 'assignment.delete', gone?.title || parts[2], '');
          return sendJson(res, 200, { ok: true, id: parts[2] });
        } catch (err) {
          return sendJson(res, err.status || 400, { error: err.message });
        }
      }
    }
    }
  };
}
