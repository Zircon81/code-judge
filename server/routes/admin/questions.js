/**
 * 由 server/index.js 的 handleApi 按领域拆分而来。
 * 路由匹配顺序、错误文案、状态码与响应封装保持与拆分前一致；共享依赖经 $ctx 注入。
 */
export function createAdminQuestionsRoutes($ctx) {
  const { internalId, questionCode, loadQuestions, listSubmissions, getSolution, saveQuestion, saveSolution, importQuestions, listAssignments, getMode, listExams, listUsers, sendJson, readBody, audit } = $ctx;
  return async function adminQuestionsRoutes(req, res, url, parts, route, method, action) {
    {

    // 注意顺序：/questions/export 必须排在 /questions 前面。
    // 列表分支只看 method，不检查 parts[2]，放前面会把 export 吃掉，
    // 导出拿到的就是「只有摘要、没有 tests」的数据。
    if (action === 'questions' && parts[2] === 'export' && method === 'GET') {
      const list = await loadQuestions();

      const fields = [
        'id', 'questionCode', 'topic', 'chapter', 'title', 'description', 'level', 'difficulty', 'score',
        'timeLimitMs', 'pythonTimeLimitMs', 'memoryLimitMb', 'pythonMemoryLimitMb',
        'inputFormat', 'outputFormat', 'limits', 'hint', 'starter', 'tests', 'published',
      ];
      const out = list.map(q => {
        const one = {};
        for (const k of fields) if (q[k] !== undefined) one[k] = q[k];
        return one;
      });

      return sendJson(res, 200, { count: out.length, questions: out });
    }


    if (action === 'questions' && method === 'GET') {
      const list = await loadQuestions();
      const mode = await getMode();

      /*
       * 每题的作答统计。
       *
       * 题库表加「通过率」这一列，是为了回答一个老师真的会问的问题：
       * **哪道题太难了**。没有它就只能靠感觉，而感觉往往是错的 ——
       * 看起来绕的题可能全班都会，看起来简单的题可能卡住一半人。
       *
       * 一次读全量提交在内存里分桶，比按题各查一次快得多。
       * 只统计 `all === true`（通过）和总提交数，不算别的口径 ——
       * 「重试次数」「首次通过率」这些要另算，先用最直白的那个。
       */
      const statsById = new Map();
      try {
        const subs = await listSubmissions(50000, { withCode: false, userId: null });
        for (const s of subs) {
          const cur = statsById.get(s.questionId) || { attempts: 0, solved: 0 };
          cur.attempts += 1;
          if (s.all) cur.solved += 1;
          statsById.set(s.questionId, cur);
        }
      } catch { /* 统计失败不影响题库列表 */ }

      /*
       * 引用关系：这道题被哪些作业/考试用过。
       *
       * 下架或删除题目之前，老师需要知道会影响谁 ——
       * 「不下发就完了」在作业里不成立：已经布置下去的作业会缺一道题，
       * 学生看到的是「作业里少了一题」而不是「老师下架了」。
       */
      const refById = new Map();
      const addRef = (qid, kind, name) => {
        if (!refById.has(qid)) refById.set(qid, []);
        refById.get(qid).push({ kind, name });
      };

      try {
        const all = await listUsers();
        const students = all.filter(u => u.role === 'student');
        const asgs = await listAssignments({ role: 'admin', students });
        for (const a of asgs) {
          for (const qid of a.questionIds || []) addRef(qid, 'assignment', a.title);
        }
      } catch { /* 同上 */ }

      try {
        const exams = await listExams();
        for (const e of exams) {
          for (const qid of e.questionIds || []) addRef(qid, 'exam', e.title);
        }
      } catch { /* 同上 */ }

      const items = list.map(q => {
        const st = statsById.get(q.id) || { attempts: 0, solved: 0 };
        return {
          id: q.id,
          topic: q.topic,
          // 发布表单按专题分组显示，需要中文专题名
          chapter: q.chapter || q.topic,
          title: q.title,
          level: q.level,
          questionCode: questionCode(q.id),
          questionType: /^\*\*题型\*\*：([^\r\n]{1,60})/.exec(q.description || '')?.[1] || '',
          difficulty: q.difficulty,
          score: q.score,
          testCount: Array.isArray(q.tests) ? q.tests.length : 0,
          // 缺这个字段的话，题库表的「状态」列拿到的永远是 undefined，
          // 一律显示「已发布」，点了切换也看不出变化（其实已经写进去了）
          published: q.published !== false,

          /* 作答统计：没人做过时 attempts 为 0，前端显示「—」而不是 0% */
          attempts: st.attempts,
          solved: st.solved,
          /* 通过率按「通过次数 / 提交次数」，没提交过时给 null */
          passRate: st.attempts ? Math.round((st.solved / st.attempts) * 100) : null,

          /* 被哪些作业/考试引用 */
          refs: refById.get(q.id) || [],
        };
      });

      /*
       * 服务端分页与检索（paged=1 时启用）。
       * 默认仍返回完整数组以兼容既有的组卷、编辑与人名映射调用；
       * 题库列表页数据量大时走分页，避免每次拉全量 1260 题。
       */
      const paged = url.searchParams.get('paged') === '1' || url.searchParams.has('page');
      if (!paged) {
        return sendJson(res, 200, { examActive: mode.mode === 'exam', questions: items });
      }
      const qtext = (url.searchParams.get('q') || '').trim().toLowerCase();
      const topic = (url.searchParams.get('topic') || '').trim();
      const level = (url.searchParams.get('level') || '').trim();
      const status = (url.searchParams.get('status') || '').trim();
      const sort = (url.searchParams.get('sort') || 'code').trim();
      const pageSize = Math.max(1, Math.min(100, Math.trunc(Number(url.searchParams.get('pageSize')) || 20)));
      const page = Math.max(1, Math.trunc(Number(url.searchParams.get('page')) || 1));

      let filtered = items.filter(item => (
        (!topic || item.topic === topic)
        && (!level || item.level === level)
        && (!status || (status === 'published' ? item.published : !item.published))
        && (!qtext || `${item.questionCode} ${item.title} ${item.topic} ${item.chapter} ${item.questionType}`.toLowerCase().includes(qtext))
      ));
      const sorters = {
        code: (a, b) => String(a.questionCode).localeCompare(String(b.questionCode)),
        title: (a, b) => String(a.title).localeCompare(String(b.title), 'zh'),
        attempts: (a, b) => b.attempts - a.attempts || String(a.questionCode).localeCompare(String(b.questionCode)),
        passRate: (a, b) => (b.passRate ?? -1) - (a.passRate ?? -1),
        refs: (a, b) => (b.refs?.length || 0) - (a.refs?.length || 0),
        difficulty: (a, b) => (Number(a.difficulty) || 0) - (Number(b.difficulty) || 0),
      };
      filtered = filtered.slice().sort(sorters[sort] || sorters.code);
      const total = filtered.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const safePage = Math.min(page, totalPages);
      const slice = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);
      return sendJson(res, 200, {
        examActive: mode.mode === 'exam',
        questions: slice,
        total,
        page: safePage,
        pageSize,
        totalPages,
        summary: {
          total: items.length,
          published: items.filter(i => i.published).length,
          draft: items.filter(i => !i.published).length,
        },
        topics: [...new Set(items.map(i => i.topic).filter(Boolean))].sort(),
      });
    }


    // 批量导入题目：/api/admin/questions/import
    if (action === 'questions' && parts[2] === 'import' && method === 'POST') {
      const body = await readBody(req);
      const items = Array.isArray(body) ? body : body.questions;
      const result = await importQuestions(items);
      /*
       * 导入是批量写入，失败时也要记 —— 「导入了 50 题、挂了 3 题」
       * 这句话在第 N 次导入之后才知道当时到底进了多少。
       */
      audit(req, 'question.import', `${items?.length || 0} 条输入`,
        `成功 ${result?.imported ?? '?'} · 失败 ${result?.failed ?? 0}`,
        (result?.failed ?? 0) === 0);
      return sendJson(res, 200, result);
    }


    /*
     * 批量上下架：POST /api/admin/questions/bulk-publish { ids: [], published }
     *
     * 排在 `PUT /questions/:id` 之前不是必须的（方法不同），
     * 但放一起更好读 —— 两条都是「改题目状态」。
     *
     * 上下架是「学生能不能看到这道题」的开关，属于影响面较大的操作，
     * 所以逐个记失败原因，而不是只回一个总数。
     */
    if (action === 'questions' && parts[2] === 'bulk-publish' && method === 'POST') {
      const body = await readBody(req);
      const ids = Array.isArray(body.ids) ? body.ids.map(String).map(internalId) : [];
      const published = body.published !== false;

      if (!ids.length) return sendJson(res, 400, { error: '没有选中题目' });

      const done = [];
      const failed = [];

      for (const id of ids) {
        try {
          await saveQuestion(id, { published });
          done.push(id);
        } catch (err) {
          failed.push({ id, error: err.message });
        }
      }

      audit(req, 'question.bulkPublish',
        `${ids.length} 题 → ${published ? '已发布' : '未发布'}`,
        `成功 ${done.length} · 失败 ${failed.length}`,
        failed.length === 0);

      return sendJson(res, 200, { ok: true, done: done.length, failed });
    }


    // 在线编辑题目：/api/admin/questions/:id
    if (action === 'questions' && parts[2] && method === 'PUT') {
      const body = await readBody(req);
      /* 乐观锁：expectedVersion 是载入时的题目指纹，不写入题目字段 */
      const { expectedVersion, ...patch } = body || {};
      const saved = await saveQuestion(parts[2], patch, expectedVersion);
      /* 记改了哪些字段：题目内容可能很长，只留字段名 */
      audit(req, 'question.update', saved?.title || parts[2],
        `字段：${Object.keys(patch).join(', ') || '无'}`);
      return sendJson(res, 200, saved);
    }


    // 在线编辑参考答案：/api/admin/solutions/:id
    if (action === 'solutions' && parts[2]) {
      if (method === 'GET') {
        // 管理端不指定语言时返回「语言 → 答案」的整张表，
        // 前端据此知道哪些语言已经有答案、哪些还空着
        const lang = url.searchParams.get('language') || '';
        const sol = await getSolution(parts[2], lang || undefined);
        if (!sol) return sendJson(res, 404, { error: '该题暂无参考答案' });
        return sendJson(res, 200, { questionId: parts[2], language: lang || null, solution: sol, ...sol });
        }
        if (method === 'PUT') {
        const body = await readBody(req);
        const lang = body.language || url.searchParams.get('language') || 'python';
        const saved = await saveSolution(parts[2], body, lang);
        /* 参考答案是判分基准，谁在什么时候改过必须留痕 */
        audit(req, 'solution.save', `${parts[2]} · ${lang}`, '');
        return sendJson(res, 200, { questionId: parts[2], language: lang, solution: saved, ...saved });
        }
    }
    }
  };
}
