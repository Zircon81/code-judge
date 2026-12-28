/**
 * 由 server/index.js 的 handleApi 按领域拆分而来。
 * 路由匹配顺序、错误文案、状态码与响应封装保持与拆分前一致；共享依赖经 $ctx 注入。
 */
export function createExamRoutes($ctx) {
  const { loadQuestions, getMode, startExam, endExam, isExamActiveFor, listExams, addViolation, examConduct, finishForUser, resultForUser, historyForUser, toCsv, sendJson, sendCsv, sendText, readBody, expandExamAudience, audit } = $ctx;
  return async function examRoutes(req, res, url, parts, route, method, action) {
    {

  /*
   * 当前模式。前端据此决定显示哪些面板，服务端据此决定肯给什么数据。
   *
   * 返回的 exam 要**按当前用户裁剪**：
   *
   *   · `mySubmittedAt` —— 这个人交了没有、什么时候交的
   *   · `submitted` / `answers` 不下发 —— 那是全班的作答记录，
   *     前端用不到，没有任何理由让它出现在响应里
   *
   * 加 `mySubmittedAt` 是为了修一个具体问题：交卷后刷新页面，
   * 服务端整场考试还没结束 → mode 仍是 exam → 前端又把人拉回
   * 考试界面，考试条重新出现、还能继续作答。前端原来**没有**
   * 任何字段能判断「我已经交了」。
   */
  if (route === 'mode' && method === 'GET') {
    /*
     * 传 userId：指定了应考人的考试，只对名单里的人生效。
     * 名单外的人拿到的是练习模式 —— 他不会看到倒计时和锁屏，
     * 也就不会遇到「进去了但一道题都做不了」。
     */
    const mode = await getMode(req.user.id);
    const exam = mode.exam;

    if (!exam) return sendJson(res, 200, mode);

    const { submitted, answers, violations, conduct, ...rest } = exam;

    return sendJson(res, 200, {
      ...mode,
      exam: {
        ...rest,
        myConduct: examConduct(exam,req.user.id), mySubmittedAt: submitted?.[req.user.id] || 0,
      },
    });
  }


  // 开考 / 交卷。单机单用户，不做账号鉴权，改为「考试期间拒绝一切新开考」。
  if (route === 'exam') {
    const action = parts[1];

    /*
     * 状态查询：学生与管理员都可用。
     *
     * 返回的 exam 要**按当前用户裁剪**：
     *
     *   · `mySubmittedAt` —— 这个人交了没有、什么时候交的
     *   · `submitted` / `answers` 不下发 —— 那是全班的作答记录，
     *     前端用不到，没有任何理由让它出现在响应里
     *
     * 加 `mySubmittedAt` 是为了修一个具体问题：交卷后刷新页面，
     * 服务端整场考试还没结束 → mode 仍是 exam → 前端又把人拉回
     * 考试界面，考试条重新出现、还能继续作答。前端原来**没有**
     * 任何字段能判断「我已经交了」。
     */
    if (action === 'current' && method === 'GET') {
      const mode = await getMode(req.user.role === 'admin' ? '' : req.user.id);
      const exam = mode.exam;

      if (!exam) return sendJson(res, 200, mode);

      const { submitted, answers, violations, conduct, ...rest } = exam;

      return sendJson(res, 200, {
        ...mode,
        exam: {
          ...rest,
          myConduct: examConduct(exam,req.user.id), mySubmittedAt: submitted?.[req.user.id] || 0,
        },
      });
    }

    // 考试记录：仅管理员
    if (action === 'list' && method === 'GET') {
      if (req.user.role !== 'admin') return sendJson(res, 403, { error: '需要管理员权限' });
      return sendJson(res, 200, await listExams());
    }

    if (action === 'start' && method === 'POST') {
      // 只有管理员能下发考试 —— 这是本轮的权限核心
      if (req.user.role !== 'admin') {
        return sendJson(res, 403, { error: '只有管理员可以下发考试' });
      }
      if ((await isExamActiveFor(req.user.id)) && req.user.role !== 'admin') {
        return sendJson(res, 409, { error: '已有一场考试正在进行，请先收卷或等待结束' });
      }

      const body = await readBody(req);
      if (body.questionIds !== undefined && !Array.isArray(body.questionIds)) {
        return sendJson(res, 400, { error: '考试题单必须是数组' });
      }
      /*
       * 按班级布置：把班级展开成名单。
       *
       * 和作业不同，考试这里用**快照** —— 考试是一瞬间的事，
       * 开始时名单就该定死。中途转班的人不该被卷进一场已经开始的考试，
       * 转出去的人也不该突然发现自己还在考。
       */
      let { participants, classIds } = await expandExamAudience(
        body.classIds, body.participants,
      ).catch(err => { throw err; });

      const exam = await startExam({
        title: body.title,
        questionIds: body.questionIds,
        startAt: body.startAt,
        durationMs: body.durationMs,
        createdBy: req.user.username,
        // 技术栈：不传表示不限，学生自己选
        language: body.language,
        /* 应考人：不传表示不指定，所有人都能参加 */
        participants: participants.length ? participants : body.participants,
        classIds,
      });
      /*
       * 发布考试是后台影响面最大的动作：一句「开始」，所有人的练习页就锁了。
       * 记下题数、时长、应考人 —— 事后回看时这三个最能说明当时发生了什么。
       */
      audit(req, 'exam.start', exam?.title || body.title || '',
        `${(exam?.questionIds || []).length} 题 · `
        + `${Math.round((exam?.durationMs || 0) / 60000)} 分钟 · `
        + `应考 ${Array.isArray(exam?.participants) && exam.participants.length
          ? exam.participants.length + ' 人' : '全体学生'}`);

      return sendJson(res, 200, { exam, mode: exam.status === 'active' ? 'exam' : 'practice' });
    }

    // 管理员收卷（提前结束整场）
    if (action === 'end' && method === 'POST') {
      if (req.user.role !== 'admin') return sendJson(res, 403, { error: '只有管理员可以收卷' });
      const body = await readBody(req);
      const exam = await endExam(body.examId);
      if (!exam) return sendJson(res, 409, { error: '没有进行中的考试' });
      audit(req, 'exam.end', exam.title || body.examId, '提前收卷');
      return sendJson(res, 200, { exam, mode: 'practice' });
    }

    // 学生交卷：只标记自己已交卷，别人还在考
    if (action === 'finish' && method === 'POST') {
      const all = await loadQuestions();
      const summary = await finishForUser(req.user.id, all);
      if (!summary) return sendJson(res, 409, { error: '当前没有进行中的考试' });
      return sendJson(res, 200, { summary, mode: 'practice' });
    }

    // 我的考试记录（只有我参加过的），分页
    if (action === 'history' && method === 'GET') {
      const all = await loadQuestions();
      const page = url.searchParams.get('page');
      const size = url.searchParams.get('size');
      return sendJson(res, 200, await historyForUser(req.user.id, all, { page, size }));
    }

    // 导出我某一场的成绩为 CSV
    if (action === 'export' && method === 'GET') {
      const all = await loadQuestions();
      const examId = url.searchParams.get('examId') || null;
      const result = await resultForUser(req.user.id, all, examId);
      if (!result) return sendText(res, 404, '没有这场考试的成绩');

      const s = result.summary;
      const header = ['题号', '标题', '得分', '满分', '通过测试点', '测试点总数', '是否通过', '作答次数'];
      const rows = s.detail.map(d => [
        d.questionId, d.title, d.score, d.max, d.passed, d.count,
        d.all ? '通过' : '未通过', d.attempts,
      ]);
      rows.push([]);
      rows.push(['合计', '', s.score, s.total, '', '', `${s.percent}%`, '']);
      return sendCsv(res, `成绩_${s.title}_${req.user.username}.csv`, toCsv(header, rows));
    }

    // 我的成绩与答题情况；带 examId 可查历史某一场
    if (action === 'result' && method === 'GET') {
      const all = await loadQuestions();
      const examId = url.searchParams.get('examId') || null;
      const result = await resultForUser(req.user.id, all, examId);
      if (!result) return sendJson(res, 200, { hasResult: false });
      if (req.user.role !== 'admin' && result.report && await isExamActiveFor(req.user.id)) {
        return sendJson(res, 403, { error: '正式考试期间不可查看以往的考后报告和作答' });
      }
      return sendJson(res, 200, { hasResult: true, ...result });
    }

    // 记录违规（切屏、退出全屏、粘贴尝试等）
    if (action === 'violation' && method === 'POST') {
      const body = await readBody(req);
      if (req.user.role === 'admin') return sendJson(res,403,{error:'管理员不参加考试'});
      const result = await addViolation(body.questionId, body.kind, req.user.id,body.examId);
      if (['deduct','freeze'].includes(result.penalty)) audit(req,'exam.review',result.examId,JSON.stringify({penalty:result.penalty,deduction:result.deduction,until:result.frozenUntil}));
      if (result.forced && !result.merged) audit(req,'exam.autoSubmit',result.examId,'监考计次达到上限');
      return sendJson(res, 200, result);
    }

    return sendJson(res, 404, { error: '未知操作：' + (action || '(空)') });
  }
    }
  };
}
