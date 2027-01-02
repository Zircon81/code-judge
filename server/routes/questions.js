/**
 * 由 server/index.js 的 handleApi 按领域拆分而来。
 * 路由匹配顺序、错误文案、状态码与响应封装保持与拆分前一致；共享依赖经 $ctx 注入。
 */
import { questionRevision } from '../question-version.js';

export function createQuestionRoutes($ctx) {
  const { internalId, listReviews, reviewReasons, saveReviewReason, listFavorites, toggleFavorite, loadQuestions, findQuestion, stats, getSolution, listMistakes, heatmapForUser, questionStats, fingerprint, embedWatermark, traceView, getMode, isExamActiveFor, questionsForExam, sendJson, readBody } = $ctx;
  return async function questionRoutes(req, res, url, parts, route, method, action) {
    {

  if (route === 'questions' && (method === 'GET' || method === 'HEAD')) {
    const isAdmin = req.user.role === 'admin';
    const { mode, exam } = await getMode(req.user.id);
    const examActive = mode === 'exam' && !isAdmin;
    const requestedExam = url.searchParams.get('examId');
    if (requestedExam && (!examActive || requestedExam !== exam.id)) {
      return sendJson(res, 409, { error: '考试状态已变更，请刷新后再试' });
    }
    const examIds = exam?.questionIds || [];
    const scope = new Set(examIds);
    const snapshot = examActive ? await questionsForExam(exam.id) : null;
    const all = snapshot || await loadQuestions();
    const list = all.filter(q => isAdmin || ((snapshot || q.published !== false)
      && (!examActive || scope.size === 0 || scope.has(q.id))));

    /*
     * 学生拿到的文本要嵌水印。
     *
     * 只嵌**纯文字**（题干、提示），不嵌样例输入输出 ——
     * 那两段要参与本地判题，多出零宽字符会让「输出和预期不一致」。
     */
    const wm = text => {
      if (typeof text === 'string') return embedWatermark(text, req.user.id);
      if (Array.isArray(text)) return text.map(wm);
      if (text && typeof text === 'object') return Object.fromEntries(Object.entries(text).map(([k,v]) => [k,wm(v)]));
      return text;
    };

    const screenCode = fingerprint('screen:'+req.user.id);
    const scrub = q => {
      if (isAdmin) return {...q,screenCode,revision:questionRevision(q)};

      const { tests, hint, hints, ...question } = q;
      const sample = typeof q.sampleInput === 'string' && typeof q.sampleOutput === 'string'
        ? [{ input: q.sampleInput, expected: q.sampleOutput }]
        : [];

      /* 三级提示整体嵌水印（考试期间本来就不下发） */
      const markedHints = examActive || !hints
        ? undefined
        : Object.fromEntries(Object.entries(hints).map(([k, v]) => [k, wm(v)]));

      return {
        ...question,
        screenCode,
        description: wm(question.description),
        testCount: tests?.length || 0,
        hint: examActive ? '' : wm(hint),
        ...(markedHints ? { hints: markedHints } : {}),
        tests: examActive ? [] : sample,
        offlineJudgeable: !examActive && sample.length > 0,
      };
    };

    if (parts[1]) {
      const one = list.find(q => q.id === parts[1]);
      /*
       * 不在题单里的题直接拒绝，和判题接口的口径保持一致 ——
       * 那边对超纲题目返回的也是「不在本次考试范围内」。
       */
      if (!one) {
        return sendJson(res, 404, {
          error: examActive && examIds.length
            ? '这道题不在本次考试范围内'
            : '题目不存在',
        });
      }

      /* 留痕不 await —— 记日志比返回题目次要，不该拖慢响应 */
      traceView({
        userId: req.user.id,
        username: req.user.username,
        kind: 'detail',
        target: one.id,
        meta: { exam: examActive },
      }).catch(() => null);

      return sendJson(res, 200, scrub(one));
    }

    traceView({
      userId: req.user.id,
      username: req.user.username,
      kind: 'list',
      meta: { count: list.length, exam: examActive },
    }).catch(() => null);

    return sendJson(res, 200, list.map(scrub));
  }


  // 参考答案。
  // 练习模式：随时可看——这是学习工具，卡着答案只会让人卡死在一道题上。
  // 考试模式：一律拒绝。真正的限制在模式这一层，不靠"有没有通过过"。
  if (route === 'solution' && method === 'GET') {
    const id = parts[1];
    if (!id) return sendJson(res, 400, { error: '缺少题号' });
    const question = await findQuestion(id);
    if (!question || (question.published === false && req.user.role !== 'admin')) return sendJson(res, 404, { error: '题目不存在' });

    if ((await isExamActiveFor(req.user.id)) && req.user.role !== 'admin') {
      return sendJson(res, 403, {
        error: '考试进行中，不提供参考答案',
        hint: '交卷后即可查看。',
      });
    }

    // 学生按「请求的语言」取答案；没指定就返回该题现有的全部语言，
    // 前端可以据此提示「C 版还没有」并自动退回 Python 版。
    const wantLang = url.searchParams.get('language') || '';
    const byLang = await getSolution(id);
    if (!byLang) return sendJson(res, 404, { error: '该题暂无参考答案' });

    if (wantLang) {
      const one = byLang[wantLang.toLowerCase()];
      if (!one) {
        return sendJson(res, 200, {
          questionId: id,
          language: wantLang,
          solution: null,
          available: Object.keys(byLang),
          hint: `这道题还没有 ${wantLang.toUpperCase()} 版的参考答案`,
        });
      }
      return sendJson(res, 200, { questionId: id, language: wantLang, solution: one, available: Object.keys(byLang), ...one });
    }

    // 不指定语言：优先 python，其次任意一个已存在的
    const first = byLang.python || byLang[Object.keys(byLang)[0]];
    return sendJson(res, 200, {
      questionId: id,
      language: byLang.python ? 'python' : Object.keys(byLang)[0],
      solution: first,
      available: Object.keys(byLang),
      all: byLang,
      ...first,
    });
  }


  /*
   * 打卡热力图：最近一年按天的提交次数与汇总指标。
   *
   * 返回 `{ days, summary }`。`summary` 含活跃天数、累计次数、
   * 当前与最长连续、单日最高、本周与本月次数 —— 这些口径都要用到
   * 时区与「当天是否已过完」的规则，放在服务端算唯一一次，
   * 前端只负责展示。
   */
  if (route === 'heatmap' && method === 'GET') {
    const data = await heatmapForUser(req.user.id, 365);
    return sendJson(res, 200, data);
  }


  /*
   * 每日一题：按日期取模，同一天所有人拿到同一题。
   *
   * 返回四部分：
   *
   *   question  今日题目
   *   today     我在这道题上的作答情况（是否通过、尝试次数、最好成绩）
   *   recent    最近 7 天各自的题目与完成情况
   *   streak    连续完成天数（最多回溯 30 天）
   *
   * recent 与 streak 都按「当前题库」现算，而不是记录历史。
   * 题库增删会让往前推算的题目发生变化，这是有意的取舍：
   * 记录历史需要为每天存一份快照，而每日一题的价值在「今天做不做」，
   * 不在「上个月 5 号是哪道题」。
   */
  if (route === 'daily' && method === 'GET') {
    const all = await loadQuestions();
    const pool = all.filter(q => q.published !== false);
    if (!pool.length) return sendJson(res, 200, { question: null });

    /* 用本地日期而不是 UTC：跨时区的用户在午夜前后拿到的题会对不上 */
    const now = new Date();
    const p2 = n => String(n).padStart(2, '0');
    const keyOf = d => d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
    const dateOf = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
    const pickOf = d => pool[keyOf(d) % pool.length];

    const q = pickOf(now);
    const date = dateOf(now);

    /* 一次提交汇总，拿到「我通过过哪些题」 */
    const totals = await stats(req.user.id);
    const byQuestion = totals.byQuestion || {};
    const isSolved = qid => !!byQuestion[qid]?.solved;

    const mine = byQuestion[q.id] || null;

    /* 最近 7 天（含今天），由早到晚 */
    const recent = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(d.getDate() - i);
      const one = pickOf(d);
      recent.push({
        date: dateOf(d),
        weekday: ['日', '一', '二', '三', '四', '五', '六'][d.getDay()],
        id: one.id,
        title: one.title,
        level: one.level,
        solved: isSolved(one.id),
        isToday: i === 0,
      });
    }

    /*
     * 连续完成天数：回溯 30 天。
     *
     * 今天尚未完成时从昨天起算 —— 当天还没过完，
     * 上午打开就显示「连续 0 天」会让人以为断了。
     */
    let cursor = new Date(now);
    if (!isSolved(pickOf(cursor).id)) cursor.setDate(cursor.getDate() - 1);

    let current = 0;
    for (let i = 0; i < 30; i++) {
      if (!isSolved(pickOf(cursor).id)) break;
      current += 1;
      cursor.setDate(cursor.getDate() - 1);
    }

    return sendJson(res, 200, {
      date,
      question: {
        id: q.id,
        topic: q.topic,
        chapter: q.chapter || q.topic,
        title: q.title,
        level: q.level,
        difficulty: q.difficulty,
        score: q.score,
        timeLimitMs: q.timeLimitMs,
        pythonTimeLimitMs: q.pythonTimeLimitMs,
        memoryLimitMb: q.memoryLimitMb,
        pythonMemoryLimitMb: q.pythonMemoryLimitMb,
        testCount: Array.isArray(q.tests) ? q.tests.length : 0,
      },
      today: {
        solved: !!mine?.solved,
        attempts: Number(mine?.attempts) || 0,
        bestPassed: Number(mine?.bestPassed) || 0,
        total: Array.isArray(q.tests) ? q.tests.length : 0,
        lastAt: Number(mine?.lastAt) || 0,
      },
      recent,
      streak: { current, windowDays: 30 },
      poolSize: pool.length,
    });
  }


  if (route === 'mistakes') {
    if (req.user.role !== 'admin' && await isExamActiveFor(req.user.id)) {
      return sendJson(res, 403, { error: '正式考试期间不可查看错题复习' });
    }
    if (!parts[1] && method === 'GET') {
      const [mistakes, reviews] = await Promise.all([listMistakes(req.user.id), listReviews(req.user.id)]);
      return sendJson(res, 200, { mistakes, reviews, reasons: reviewReasons });
    }
    if (parts[1] && method === 'PATCH') {
      const body = await readBody(req);
      return sendJson(res, 200, await saveReviewReason(req.user.id, parts[1], body.reason));
    }
  }


  // 单题统计：通过率、尝试次数。
  // 通过率按「人」算不按提交算 —— 一个人交 20 次终于过了，
  // 按提交算是 5%，按人算是 100%，后者才反映题目难度。
  if (route === 'question-stats' && method === 'GET') {
    const qid = internalId(url.searchParams.get('id'));
    if (!qid) return sendJson(res, 400, { error: '缺少 id' });
    const stats = await questionStats(qid, req.user.id);
    if (url.searchParams.get('view') === '1' && req.user.role !== 'admin' && await findQuestion(qid)) {
      traceView({userId:req.user.id,username:req.user.username,kind:'detail',target:qid,meta:{exam:false}}).catch(() => null);
    }
    return sendJson(res, 200, stats);
  }


  /*
   * 题目收藏。
   *
   *   GET  /favorites              收藏的题号列表
   *   POST /favorites              切换（带 questionId）
   *
   * 做成 toggle：前端只有一颗星，点一下就是「反过来」，
   * 不需要先查当前状态再决定发 add 还是 remove。
   */
  if (route === 'favorites') {
    if (method === 'GET') {
      return sendJson(res, 200, await listFavorites(req.user.id));
    }

    if (method === 'POST') {
      const body = await readBody(req);
      try {
        const r = await toggleFavorite(req.user.id, String(body.questionId || ''));
        return sendJson(res, 200, { ok: true, ...r });
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
    }

    return sendJson(res, 405, { error: '不支持的方法' });
  }
    }
  };
}
