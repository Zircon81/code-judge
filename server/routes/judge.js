/**
 * 由 server/index.js 的 handleApi 按领域拆分而来。
 * 路由匹配顺序、错误文案、状态码与响应封装保持与拆分前一致；共享依赖经 $ctx 注入。
 */
import { analyzeOop, checkModeling, compactModeling, modelingApplies } from '../../public/js/oop-analyze.js';
import { BODY_LIMITS } from '../config.js';

/** 面向对象 / 类设计题：对提交代码做确定性建模自检，仅作参考，不影响判分。 */
function modelingFor(question, code, language) {
  if (!question || !modelingApplies(question)) return null;
  const result = checkModeling(code, language, {
    description: question.description || '',
    topic: question.topic || question.chapter || '',
    questionId: question.id || null,
  });
  return result && result.applicable ? compactModeling(result) : null;
}

export function createJudgeRoutes($ctx) {
  const { runPython, judge, LIMITS, judgeLimits, normalizeLanguage, prepare, summarizeVerdict, judgeProgress, queueJudge, findQuestion, addSubmission, listSubmissions, getSubmission, deleteSubmission, packCode, stats, getSolution, recordPerf, percentileOf, signSubmission, getAssignment, recordAssignmentAnswer, progressOfUser, isOverdue, getMode, recordAnswer, isExamActiveFor, questionsForExam, JUDGE_COOLDOWN_MS, judgeCooldown, pruneCooldown, sendJson, readBody, submissionFilters, pickCode } = $ctx;
  return async function judgeRoutes(req, res, url, parts, route, method, action) {
    {

  if (route === 'oop-analysis' && method === 'POST') {
    const body = await readBody(req);
    const code = pickCode(body);
    const langId = normalizeLanguage(body.language);
    let question = null;
    if (body.questionId) question = await findQuestion(String(body.questionId)).catch(() => null);
    if (!question && typeof body.description === 'string') {
      question = { description: body.description, topic: typeof body.topic === 'string' ? body.topic : '' };
    }
    const analysis = analyzeOop(code, langId);
    const modeling = question
      ? compactModeling(checkModeling(code, langId, {
        description: question.description || '', topic: question.topic || question.chapter || '',
        questionId: question.id || null,
      }))
      : null;
    return sendJson(res, 200, { language: langId, analysis, modeling });
  }

  if (route === 'run' && method === 'POST') {
    const body = await readBody(req);
    const code = pickCode(body);
    const stdin = typeof body.stdin === 'string' ? body.stdin : '';
    if (stdin.length > BODY_LIMITS.stdinBytes) {
      const mib = BODY_LIMITS.stdinBytes / (1024 * 1024);
      throw Object.assign(new Error('stdin 超过 ' + Number(mib.toFixed(1)) + ' MiB'), { status: 413 });
    }
    const langId = normalizeLanguage(body.language);
    const { exam } = await getMode(req.user.id);
    if (exam?.conduct?.[req.user.id]?.frozenUntil>Date.now()) return sendJson(res,423,{error:'作答暂时冻结，请等待解冻'});
    if (req.user.role !== 'admin' && exam?.submitted?.[req.user.id]) {
      return sendJson(res, 409, { error: '本场考试的答卷已提交' });
    }
    if (req.user.role !== 'admin' && exam?.language && exam.language !== langId) {
      return sendJson(res, 403, { error: '试运行必须使用本次考试限定的语言' });
    }
    const result = await queueJudge(req, res, async () => {
      if (langId === 'python') return runPython(code, stdin, { timeoutMs: LIMITS.timeoutMs });

      const prepared = await prepare(langId, code, { timeoutMs: LIMITS.timeoutMs });
      try {
        const r = await prepared.run(stdin);
        if (prepared.compileError) return { out: '', err: r.err, exit: 1, ms: r.ms, memKb: null };
        return r;
      } finally {
        await prepared.cleanup();
      }
    });
    return sendJson(res, 200, result);
  }


  if (route === 'judge' && parts[1] === 'progress' && method === 'GET') {
    const status = judgeProgress.get(req.user.id + ':' + parts[2]);
    return sendJson(res, status ? 200 : 404, status || { error: '判题任务不存在' });
  }


  if (route === 'judge' && method === 'POST') {
    // 语言：默认 Python。不认识的 id 会被 normalizeLanguage 退回 python
    const body = await readBody(req);
    const lang = normalizeLanguage(body.language);
    const code = pickCode(body);
    const { exam } = req.user.role === 'admin' ? {} : await getMode(req.user.id);
    const questionId = String(body.questionId || '');
    if (exam?.questionIds?.length && !exam.questionIds.includes(questionId)) {
      return sendJson(res, 403, { error: '这道题不在本次考试范围内' });
    }
    const snapshot = exam ? await questionsForExam(exam.id) : null;
    const question = snapshot ? snapshot.find(item => item.id === questionId) : await findQuestion(questionId);
    if (!question) return sendJson(res, 404, { error: '题目不存在' });
    if (!snapshot && req.user.role !== 'admin' && question.published === false) {
      return sendJson(res, 403, { error: '这道题尚未发布' });
    }

    const examByPaper = req.user.role !== 'admin' && !exam && body.examMode === true;
    const examLocked = Boolean(exam) || examByPaper;

    if (exam?.conduct?.[req.user.id]?.frozenUntil>Date.now()) return sendJson(res,423,{error:'作答暂时冻结，请等待解冻'});
    if (exam?.submitted?.[req.user.id]) {
      return sendJson(res, 409, { error: '本场考试的答卷已提交' });
    }
    if (exam?.language && lang !== exam.language) {
      return sendJson(res, 403, { error: '本次考试限定使用 ' + exam.language });
    }

    const started = Date.now();
    const progressKey = typeof body.progressId === 'string' && /^[0-9a-f]{32}$/.test(body.progressId)
      ? req.user.id + ':' + body.progressId : null;
    if (progressKey && judgeProgress.has(progressKey)) {
      return sendJson(res, 409, { error: '同一判题任务已提交' });
    }
    const report = status => {
      if (progressKey) judgeProgress.set(progressKey, status);
    };
    /*
     * 作业上下文。
     *
     * 前端从「学习 → 作业」点进某道题时会带上 `assignmentId`，
     * 判题结果写进 `assignments.json` 的 `answers`，**不写 submissions**。
     *
     * 这样作业的完成情况和练习记录是两份独立的数据：
     * 学生上周在练习里随手 AC 过这道题，不算这份作业做完了。
     *
     * 三个条件都不满足时当作普通练习：
     *   · 作业不存在 / 不属于他
     *   · 已过截止时间（写进去也没意义）
     *   · 这道题不在这份作业的题单里
     */
    const asgId = String(body.assignmentId || '').trim();
    let asg = null;

    if (asgId && req.user.role !== 'admin') {
      const found = await getAssignment(asgId);
      if (process.env.PYEXAM_ASG_DEBUG) {
        console.error('[asg] id=%s found=%s overdue=%s hasQ=%s role=%s',
          asgId, !!found, found ? isOverdue(found) : '-',
          found ? (found.questionIds || []).includes(question.id) : '-', req.user.role);
      }
      if (found && !isOverdue(found) && (found.questionIds || []).includes(question.id)) {
        asg = found;
      }
    }

    if (asg) {
      /*
       * 作业里的判题同样限流 —— 否则学生可以靠连点把同一道题刷十几次，
       * 虽然 `recordAssignmentAnswer` 只保留最好的一次，但机器扛不住。
       */
      const key = req.user.id + ':asg:' + question.id;
      const now = Date.now();
      const prev = judgeCooldown.get(key) || 0;
      const wait = JUDGE_COOLDOWN_MS - (now - prev);
      if (prev && wait > 0) {
        return sendJson(res, 429, { error: '这道题刚判过，请稍等几秒（作业）' });
      }
      judgeCooldown.set(key, now);
      pruneCooldown(now);

      const outcome = await judge(code, question.tests, {
        score: question.score,
        language: lang,
        ...judgeLimits(question, {}, lang),
        onProgress: report,
        /* 作业不隐瞒公开样例 —— 它不是考试，看到样例才能学 */
        publicSample: {
          input: question.sampleInput,
          expected: question.sampleOutput,
        },
      });

      const saved = await recordAssignmentAnswer(asg.id, req.user.id, question.id, outcome, code, lang)
        .catch(() => null);
      const p = saved ? progressOfUser(saved, req.user.id) : null;

      return sendJson(res, 200, {
        passed: outcome.passed,
        total: outcome.total,
        score: outcome.score,
        all: outcome.all,
        ms: Date.now() - started,
        cases: outcome.cases.map(c => ({
          index: c.index,
          passed: c.passed,
          status: c.status,
          ...(c.group ? { group: c.group, weight: c.weight } : {}),
          visible: true,
          input: question.sampleInput,
          expected: question.sampleOutput,
          actual: c.output,
        })),
        source: outcome.source,
        record: null,
        deduped: false,
        solution: null,
        /* 前端据此刷新作业进度条，不用再发一次请求 */
        assignment: p ? { id: asg.id, solved: p.solved, total: p.total, missing: p.missing } : null,
        /* 面向对象 / 类设计题附建模自检（仅练习与作业，考试不给，避免额外线索） */
        modeling: modelingFor(question, code, lang),
      });
    }

    // 考试模式：连公开样例也不给输入/期望/实际输出。
    // 练习模式里"公开样例可展开对比"是为了让人从错误中学习，
    // 但考试期间那等于把第一组用例的答案直接送出去。
    let outcome;
    report({ phase: 'waiting' });
    try {
      outcome = await queueJudge(req, res, async signal => {
        if (req.user.role !== 'admin') {
          const { exam: active } = await getMode(req.user.id);
          if (active?.conduct?.[req.user.id]?.frozenUntil > Date.now()) {
            throw Object.assign(new Error('作答暂时冻结，请等待解冻'), { status: 423 });
          }
          if (active?.id !== exam?.id || active?.submitted?.[req.user.id]) {
            throw Object.assign(new Error('考试状态已变更，请刷新后重新提交'), { status: 409 });
          }
          const key = req.user.id + ':' + question.id;
          const now = Date.now();
          const prev = judgeCooldown.get(key) || 0;
          const wait = JUDGE_COOLDOWN_MS - (now - prev);
          if (prev && wait > 0) {
            throw Object.assign(new Error('提交过于频繁，请稍后再试'), { status: 429 });
          }
          judgeCooldown.set(key, now);
          pruneCooldown(now);
        }
        return judge(code, question.tests, {
          score: question.score,
          language: lang,
          ...judgeLimits(question, { timeoutMs: exam?.grading?.timeoutMs, memKb: exam?.grading?.memKb }, lang),
          onProgress: report,
          signal,
          publicSample: req.user.role === 'admin' ? undefined : examLocked ? null : {
            input: question.sampleInput,
            expected: question.sampleOutput,
          },
        });
      }, ahead => report({ phase: 'queued', ahead }), exam ? 2 : 1);
    } finally {
      if (progressKey) judgeProgress.delete(progressKey);
    }

    if (req.user.role !== 'admin' && !exam && await isExamActiveFor(req.user.id)) {
      return sendJson(res, 409, { error: '考试已开始，请刷新后重新提交' });
    }

    if (examLocked) {
      /*
       * 两种「考试」的记录去处不同：
       *
       *   正式考试  → recordAnswer，存进 exams.json 的 answers 里，
       *               按考试会话隔离，交卷后随成绩下发
       *   卷子      → 服务端没有考试记录，recordAnswer 会因为
       *               「找不到进行中的考试」直接 return ——
       *               结果就是卷子期间做的题一点痕迹都不留，
       *               错题重练拿不到数据
       *
       * 所以卷子单独落一条带 scope: 'exam' 的提交记录。
       * 这样它不会混进练习历史，但也不会丢。
       */
      let paperRecord = null;

      if (examByPaper) {
        {
          const now = Date.now();
          paperRecord = await addSubmission({
            id: 's' + now.toString(36) + Math.random().toString(36).slice(2, 6),
            ts: now,
            userId: req.user.id,
            questionId: question.id,
            questionVersion: question.version || '',
            passed: outcome.passed,
            total: outcome.total,
            score: outcome.score,
            all: outcome.all,
            verdict: summarizeVerdict(outcome),
            ms: now - started,
            ...packCode(code),
            // practice / exam —— 前端据此把两段历史分开显示
            scope: 'exam',
            // 时区偏移同样要记，否则卷子期间的打卡会按服务器时区算
            tzOffset: Number(body.tzOffset) || 0,
            runs: 1,
            /* 时间戳 + 数字签名：ts 和 signedAt 同一个值 */
            ...(await signSubmission(req.user.id, code, now)),
          }).catch(() => null);
        }
      } else {
        await recordAnswer(exam.id, question.id, outcome, req.user.id, code, lang);
      }

      const cases = outcome.cases.map(c => ({
        index: c.index,
        passed: c.passed,
        status: c.status,
        ...(c.group ? { group: c.group, weight: c.weight } : {}),
        visible: false,
      }));
      return sendJson(res, 200, {
        passed: outcome.passed,
        total: outcome.total,
        score: outcome.score,
        all: outcome.all,
        cases,
        source: outcome.source,
        // 卷子有记录就回传（前端能据此刷历史），正式考试始终为 null
        record: paperRecord,
        deduped: false,
        solution: null,
      });
    }

    /*
     * 先算签名再拼记录 —— `ts` 和 `signedAt` 必须是同一个值，
     * 否则签名对的是「签名时刻」，记录写的是「另一个时刻」，
     * 验证时两个时间戳对不上会误判成「被篡改」。
     */
    const now = Date.now();
    const sig = await signSubmission(req.user.id, code, now);

    let record = {
      id: 's' + now.toString(36) + Math.random().toString(36).slice(2, 6),
      ts: now,
      userId: req.user.id,
      questionId: question.id,
      passed: outcome.passed,
      total: outcome.total,
      score: outcome.score,
      all: outcome.all,
      verdict: summarizeVerdict(outcome),
      ms: now - started,
      /*
       * 客户端时区偏移（分钟，和 Date#getTimezoneOffset 同向）。
       *
       * 「打卡一天」按哪个时区算，直接决定活跃天数的正确性。
       * 用服务器时区的话，UTC+8 的学生在凌晨 1 点做题会被算到前一天，
       * 23 点时又和第二天合并 —— 跨时区使用时天数明显偏少。
       *
       * 老记录没有这个字段，聚合时回退到服务器时区。
       */
      tzOffset: Number(body.tzOffset) || 0,
      // 判题时的题目版本：题库改动后可据此判断这份成绩是否还能与当前测试点对齐
      questionVersion: question.version || '',
      // 源码随记录保存，便于回看与回填；超长会被截断并标记
      ...packCode(code),
      // practice / exam —— 练习历史与考试历史分开统计、分开显示
      scope: 'practice',
      /* 时间戳 + 数字签名 */
      ...sig,
    };

    // 同一份代码在短时间内重复判题不新增记录，避免历史里出现两条一模一样的
    let deduped = false;
    try {
      const saved = await addSubmission(record);
      record = saved.record;
      deduped = !!saved.deduped;
    } catch (err) {
      console.error('[store] 写入提交记录失败：', err.message);
    }

    // 一次通过就顺手把参考答案带回去，省掉前端再发一次请求
    let solution = null;
    if (outcome.all) {
      solution = await getSolution(question.id).catch(() => null);
    }

    // 性能基线：把这次的耗时并进该题的历史样本，再算百分位
    if (outcome.all && outcome.cases && outcome.cases.length) {
      const totalMs = outcome.cases.reduce((n, c) => n + (Number(c.ms) || 0), 0);
      try {
        const samples = await recordPerf(question.id, totalMs, outcome.cases[0].memKb);
        outcome.perf = {
          totalMs,
          samples: samples.length,
          msPercentile: percentileOf(samples, totalMs),
        };
      } catch { /* 统计失败不影响判题结果 */ }
    }

    // 面向对象 / 类设计题的建模自检（确定性静态分析，仅作参考，不计入得分）
    const modeling = modelingFor(question, code, lang);

    return sendJson(res, 200, {
      ...outcome, record, deduped, solution, questionVersion: question.version || '',
      ...(modeling ? { modeling } : {}),
    });
  }


  if (route === 'submissions') {
    // 考试期间不给历史：里面有源码，翻出别人（或自己更早）的通过代码就能照抄。
    if ((await isExamActiveFor(req.user.id)) && req.user.role !== 'admin') {
      return sendJson(res, 403, { error: '考试进行中，不提供提交历史', hint: '交卷后恢复。' });
    }
    // 单条：GET 取完整记录（含源码），DELETE 删掉
    if (parts[1]) {
      const id = parts[1];
      const item = await getSubmission(id);
      // 非管理员只能读写自己的记录。先判归属再动作，避免"存在但无权"被当 404 误导。
      const own = item && (item.userId === req.user.id || req.user.role === 'admin');

      if (method === 'GET') {
        if (!item) return sendJson(res, 404, { error: '记录不存在' });
        if (!own) return sendJson(res, 403, { error: '无权访问他人的提交记录' });
        return sendJson(res, 200, item);
      }
      if (method === 'DELETE') {
        if (!item) return sendJson(res, 404, { error: '记录不存在' });
        if (!own) return sendJson(res, 403, { error: '无权删除他人的提交记录' });
        await deleteSubmission(id);
        return sendJson(res, 200, { ok: true, id });
      }
      return sendJson(res, 405, { error: '不支持的方法' });
    }
    if (method === 'GET') {
      const limit = Number(url.searchParams.get('limit') || 20);
      const withCode = url.searchParams.get('withCode') === '1';
      return sendJson(res, 200, await listSubmissions(limit, {
      ...submissionFilters(url),
      withCode,
      userId: req.user.id,
      // ?scope=practice|exam 分开取：不传就是全部（管理员视图用得上）
      scope: ['practice', 'exam'].includes(url.searchParams.get('scope'))
        ? url.searchParams.get('scope')
        : '',
    }));
    }
  }


  if (route === 'stats' && method === 'GET') {
    // 统计会暴露"哪些题已经做过"，考试期间不该给
    if ((await isExamActiveFor(req.user.id)) && req.user.role !== 'admin') {
      return sendJson(res, 200, { totalSubmissions: 0, solvedCount: 0, byQuestion: {}, examLocked: true });
    }
    return sendJson(res, 200, await stats(req.user.id));
  }
    }
  };
}
