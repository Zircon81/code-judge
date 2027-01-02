/**
 * 由 server/index.js 的 handleApi 按领域拆分而来。
 * 路由匹配顺序、错误文案、状态码与响应封装保持与拆分前一致；共享依赖经 $ctx 注入。
 */
import { questionRevision } from '../../question-version.js';

export function createAdminJudgeRoutes($ctx) {
  const { createHash, internalId, judge, judgeLimits, getJudgeJob, startJudgeJob, summarizeVerdict, validateQuestions, loadQuestions, findQuestion, buildQuestionEdit, saveQuestion, publishValidatedQuestions, verifyCode, startExam, updateExam, getExamDetail, prepareExamQuestions, planExamRejudge, applyExamRejudge, runMaintenanceJudge, requestedLanguages, sendJson, readBody, expandExamAudience, audit } = $ctx;
  return async function adminJudgeRoutes(req, res, url, parts, route, method, action) {
    {

    if(action==='judge-lab'&&method==='POST'){
      const body=await readBody(req);const lab=await import('../../judge-lab.js');
      const task=({differential:lab.differential,verify:lab.verifyCode,benchmark:lab.benchmark})[body.task];
      if(!task)return sendJson(res,400,{error:'未知实验任务'});
      return sendJson(res,202,startJudgeJob(req.user.id,body.task,progress=>task(body,progress,runMaintenanceJudge)));
    }

    if (action === 'judge-jobs' && parts[2] && method === 'GET') {
      const job = getJudgeJob(req.user.id, parts[2]);
      return sendJson(res, job ? 200 : 404, job || { error: '任务不存在' });
    }


    if (action === 'questions' && parts[2] === 'validate-bulk-publish' && method === 'POST') {
      const { ids } = await readBody(req);
      const selected = new Set(Array.isArray(ids) ? ids.map(internalId) : []);
      const questions = (await loadQuestions()).filter(question => selected.has(question.id));
      if (!selected.size || questions.length !== selected.size) {
        return sendJson(res, 400, { error: '请选择有效的题目' });
      }
      return sendJson(res, 202, startJudgeJob(req.user.id, 'validation', async progress => {
        const validation = await validateQuestions(questions, { run: runMaintenanceJudge, progress });
        if (!validation.ok) return validation;
        const done = await publishValidatedQuestions(questions);
        audit(req, 'question.bulkPublish', `${done} 道题`, '验收后上架');
        return { ...validation, done };
      }));
    }


    if (action === 'questions' && parts[2] && parts[3] === 'validate' && method === 'POST') {
      const body = await readBody(req);
      const languages = requestedLanguages(body.language);
      const question = await findQuestion(parts[2]);
      if (!question) return sendJson(res, 404, { error: '题目不存在' });
      /* 乐观锁：验收保存前先比对载入时的题目指纹，冲突直接 409 */
      if (body.expectedVersion !== undefined
        && body.expectedVersion !== questionRevision(question)
        && body.expectedVersion !== JSON.stringify(question)
        && body.expectedVersion !== question.version) {
        return sendJson(res, 409, { error: '题目已被他人修改，请重新载入后再保存', code: 'CONFLICT' });
      }
      const patch = body.save === true ? body.patch : null;
      if (body.save === true && (!patch || typeof patch !== 'object' || Array.isArray(patch))) {
        return sendJson(res, 400, { error: '缺少待保存的题目内容' });
      }
      const candidate = patch ? buildQuestionEdit(question, patch).question : question;
      return sendJson(res, 202, startJudgeJob(req.user.id, 'validation', async progress => {
        const validation = await validateQuestions([candidate], { languages, run: runMaintenanceJudge, progress });
        if (!validation.ok || !patch) return validation;
        const saved = await saveQuestion(question.id, patch, JSON.stringify(question));
        audit(req, 'question.update', question.id, '验收通过后保存：' + saved.applied.join('、'));
        return { ...validation, applied: saved.applied };
      }));
    }


    if (action === 'exams' && parts[2] === 'validate-publish' && method === 'POST') {
      const body = await readBody(req);
      if (body.questionIds !== undefined && !Array.isArray(body.questionIds)) {
        return sendJson(res, 400, { error: '考试题单必须是数组' });
      }
      const previous = body.examId ? await getExamDetail(body.examId) : null;
      if (body.examId && !previous) return sendJson(res, 404, { error: '考试不存在' });
      if (previous && previous.exam.status !== 'pending') {
        return sendJson(res, 409, { error: '只有未开始的考试可以修改题单' });
      }
      if (body.expectedUpdatedAt !== undefined
        && (previous?.exam?.updatedAt ?? null) !== body.expectedUpdatedAt) {
        return sendJson(res, 409, { error: '考试已发生变更，请重新载入后再保存', code: 'CONFLICT' });
      }
      const languages = requestedLanguages(body.language ?? previous?.exam.language);
      const snapshot = await prepareExamQuestions(body.questionIds ?? previous?.exam.questionIds, body.examId);
      const actor = req.user.username;
      return sendJson(res, 202, startJudgeJob(req.user.id, 'publish', async progress => {
        const validation = await validateQuestions(snapshot, {
          languages, grading: previous?.exam.grading, run: runMaintenanceJudge, progress,
        });
        if (!validation.ok) return { ok: false, validation };
        if (body.startAt && Number(body.startAt) <= Date.now()) {
          throw Object.assign(new Error('验收结束时计划开考时间已过，请重新选择时间'), { status: 409 });
        }
        /* 按班级布置也要展开成名单（和立即发布那条路径一致） */
        const { participants: expanded, classIds } = await expandExamAudience(
          body.classIds, body.participants,
        );

        const exam = previous
          ? await updateExam(previous.exam.id, {
            title: body.title, startAt: body.startAt, durationMs: body.durationMs,
            questionIds: snapshot.map(question => question.id), language: body.language,
          }, snapshot, previous.exam.updatedAt ?? null)
          : await startExam({
            title: body.title, startAt: body.startAt, durationMs: body.durationMs,
            questionIds: snapshot.map(question => question.id),
            participants: expanded.length ? expanded : body.participants,
            classIds,
            language: body.language, createdBy: actor, verifiedSnapshot: snapshot,
          });
        audit(req, previous ? 'exam.update' : 'exam.start', exam.title, `已验收 ${snapshot.length} 道题`);
        return { ok: true, exam, validation };
      }));
    }


    if (action === 'exams' && parts[2] && parts[3] === 'rejudge' && method === 'POST') {
      const examId = parts[2];
      const { questionId, reason, preview } = await readBody(req);
      const explanation = typeof reason === 'string' ? reason.trim() : '';
      if (typeof questionId !== 'string' || !questionId || !explanation || explanation.length > 300) {
        return sendJson(res, 400, { error: '请选择题目并填写重判原因（最多 300 字）' });
      }
      const plan = await planExamRejudge(examId, questionId);
      const current = await findQuestion(questionId);
      if (!current) return sendJson(res, 404, { error: '当前题库中没有这道题的修订用例' });
      const languages = [...new Set(plan.candidates.map(candidate => candidate.language))];
      const testVersion = createHash('sha256').update(JSON.stringify(current.tests || [])).digest('hex');
      /*
       * 判题对象是「每人每次提交」，按人汇总时取最佳。
       *
       * 修订用例后，原本失败的提交可能通过、原本通过的也可能失败；
       * 只重判最佳作答时，新用例下真正最优的那次提交从未被评价过。
       */
      const previewOnly = preview === true;

      return sendJson(res, 202, startJudgeJob(req.user.id, 'rejudge', async (progress, id) => {
        const validation = await validateQuestions([current], { languages, grading: plan.grading, run: runMaintenanceJudge, progress });
        if (!validation.ok) return { ok: false, validation };

        const results = [];
        const best = new Map();

        for (const candidate of plan.candidates) {
          progress({
            done: results.length,
            total: plan.candidates.length,
            label: questionId + ' · ' + (candidate.userId || '') + ' #' + (candidate.attempt + 1),
            phase: 'rejudge',
          });

          const outcome = await runMaintenanceJudge(() => judge(candidate.code, current.tests, {
            language: candidate.language, score: plan.score,
            ...judgeLimits(current, { timeoutMs: plan.grading?.timeoutMs, memKb: plan.grading?.memKb }, candidate.language), publicSample: null,
          }));

          if (outcome.cases.length && outcome.cases.every(test => test.exit === 126 || test.exit === 127)) {
            throw Object.assign(new Error('判题运行环境异常，成绩未更改'), { status: 503 });
          }

          results.push({ userId: candidate.userId, attempt: candidate.attempt, outcome });

          /* 取最佳：通过数高者优先；同通过数取分数高者（用例分数可能不等权） */
          const prev = best.get(candidate.userId);
          const better = !prev
            || (Number.isFinite(outcome.professionalScore)&&outcome.professionalScore>(prev.outcome.professionalScore||0))
            || ((!Number.isFinite(outcome.professionalScore)||outcome.professionalScore===(prev.outcome.professionalScore||0))&&outcome.passed > prev.outcome.passed)
            || ((!Number.isFinite(outcome.professionalScore)||outcome.professionalScore===(prev.outcome.professionalScore||0))&&outcome.passed === prev.outcome.passed
              && (Number(outcome.score) || 0) > (Number(prev.outcome.score) || 0));

          if (better) {
            best.set(candidate.userId, {
              userId: candidate.userId,
              outcome,
              attempt: candidate.attempt,
              at: candidate.at,
            });
          }
        }

        const winners = [...best.values()];

        /* 预览：只回报分数变化，不写盘 */
        if (previewOnly) {
          const describe = o => ({
            passed: o.outcome.passed,
            total: o.outcome.total,
            all: !!o.outcome.all,
            verdict: summarizeVerdict(o.outcome),
            score: o.outcome.all ? plan.score : o.outcome.professionalScore||0,
          });
          const changes = winners.map(w => ({
            userId: w.userId,
            attempt: w.attempt,
            before: plan.current?.[w.userId] || {
              passed: 0, total: 0, all: false, verdict: 'UNKNOWN', score: 0,
            },
            after: describe(w),
          }));
          return {
            ok: true,
            preview: true,
            userCount: plan.userCount,
            attemptCount: plan.attemptCount,
            scored: winners.length,
            changed: changes.filter(c => c.before.score !== c.after.score
              || c.before.passed !== c.after.passed).length,
            changes,
            skipped: plan.skipped,
          };
        }

        const event = await applyExamRejudge(examId, questionId, {
          id, reason: explanation, actor: req.user.username, revision: plan.revision,
          results: winners, skipped: plan.skipped, score: plan.score, testVersion,
        });
        audit(req, 'exam.rejudge', examId,
          `${questionId} · ${winners.length} 人 · ${plan.attemptCount} 份提交 · ${explanation}`);
        return { ok: true, event, attemptCount: plan.attemptCount };
      }));
    }
    }
  };
}
