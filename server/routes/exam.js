/**
 * 由 server/index.js 的 handleApi 按领域拆分而来。
 * 路由匹配顺序、错误文案、状态码与响应封装保持与拆分前一致；共享依赖经 $ctx 注入。
 */
import { SCREEN_BODY_LIMIT } from '../config.js';
import { clearExamGeo, observePresenceGeo } from '../exam-geo.js';
import { recordAdminEvent } from '../admin-events.js';
import { canAdmin, isStaffRole } from '../admin-permissions.js';

/** 读取投屏上传的二进制请求体（限大小），不走 JSON 解析。 */
function readRawBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error('投屏画面过大'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export function createExamRoutes($ctx) {
  const { loadQuestions, getMode, startExam, endExam, isExamActiveFor, listExams, addViolation, applyGeoEnforcement, examConduct, finishForUser, resultForUser, historyForUser, toCsv, sendJson, sendCsv, sendText, readBody, expandExamAudience, audit, activeExamFor, recordPresence, clearExamPresence, clearExamScreen, putScreen, clientIp } = $ctx;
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

    // 考试记录：后台员工（管理员 / 教师 / 助教 / 监考员）可读，学生不可
    if (action === 'list' && method === 'GET') {
      if (!isStaffRole(req.user.role)) return sendJson(res, 403, { error: '需要管理员权限' });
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

      recordAdminEvent({
        type: 'exam.start', level: 'info',
        title: `考试已发布：${exam?.title || body.title || '未命名考试'}`,
        detail: `${(exam?.questionIds || []).length} 题 · ${Math.round((exam?.durationMs || 0) / 60000)} 分钟`,
        scope: 'exams', view: 'exams',
      }).catch(() => null);

      return sendJson(res, 200, { exam, mode: exam.status === 'active' ? 'exam' : 'practice' });
    }

    // 管理员 / 具备考试写权限的教师与助教收卷（监考员不可）
    if (action === 'end' && method === 'POST') {
      const access = canAdmin(req.user, 'exams', 'POST', ['admin', 'exams', 'x', 'end']);
      if (!access.ok) {
        return sendJson(res, access.status || 403, {
          error: isStaffRole(req.user.role) ? access.error : '只有管理员可以收卷',
          ...(access.status === 403 ? { code: 'ADMIN_FORBIDDEN' } : {}),
        });
      }
      const body = await readBody(req);
      const exam = await endExam(body.examId);
      if (!exam) return sendJson(res, 409, { error: '没有进行中的考试' });
      clearExamPresence(exam.id);
      clearExamScreen(exam.id);
      clearExamGeo(exam.id);
      audit(req, 'exam.end', exam.title || body.examId, '提前收卷');
      recordAdminEvent({
        type: 'exam.end', level: 'warn', title: `考试已提前收卷：${exam.title || body.examId}`,
        detail: `${req.user.nickname || req.user.username} 手动结束本场考试`, scope: 'exams', view: 'exams',
      }).catch(() => null);
      return sendJson(res, 200, { exam, mode: 'practice' });
    }

    // 学生交卷：只标记自己已交卷，别人还在考
    if (action === 'finish' && method === 'POST') {
      const all = await loadQuestions();
      const summary = await finishForUser(req.user.id, all);
      if (!summary) return sendJson(res, 409, { error: '当前没有进行中的考试' });
      recordAdminEvent({
        type: 'exam.finish', level: 'info',
        title: `学生交卷：${req.user.nickname || req.user.username}`,
        detail: summary?.examId ? `考试 ${summary.examId}` : '已交卷，等待收卷',
        scope: 'exams', view: 'exams',
      }).catch(() => null);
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

    /*
     * 考生在线心跳。
     *
     * 只接收状态标识（是否进入、是否全屏、当前题、无操作时长），
     * 不接收代码或输入内容。返回当前生效监考规则下的计次、提醒与冻结状态，
     * 让监考端的「发送提醒 / 规则调整 / 冻结」能在下一次心跳（≤10 秒）到达考生，
     * 而不必等 15 秒一次的模式轮询。
     *
     * 同时检测同一账号多端/多窗口同时进入考试：同一时间窗内两个及以上已进入
     * 考试的会话，且来源地址或设备不同，记一次 multi-device（默认只记录，
     * 监考规则里勾选后才计入自动处罚）。
     */
    if (action === 'presence' && method === 'POST') {
      if (req.user.role !== 'student') return sendJson(res, 403, { error: '仅学生账号可参加考试' });
      const body = await readBody(req);
      const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : '';
      if (!/^[A-Za-z0-9_-]{8,64}$/.test(sessionId)) {
        return sendJson(res, 400, { error: '会话标识无效' });
      }
      const exam = await activeExamFor(req.user.id, typeof body?.examId === 'string' ? body.examId : '');
      if (!exam) return sendJson(res, 200, { examId: null });
      if (exam.submitted?.[req.user.id]) {
        /* 附带监考状态：超距自动交卷时前端能看到 geoAlert 并给出明确提示 */
        return sendJson(res, 200, { ...examConduct(exam, req.user.id), examId: exam.id, submitted: true, at: Date.now() });
      }
      const questionId = typeof body?.questionId === 'string' && (exam.questionIds || []).includes(body.questionId)
        ? body.questionId : '';
      const now = Date.now();
      const examQids = exam.questionIds || [];
      const minAt = Number.isFinite(Number(exam.startAt)) ? Math.max(0, Number(exam.startAt) - 60000) : 0;
      let timings;
      if (Array.isArray(body?.timings)) {
        timings = [];
        const seen = new Set();
        for (const item of body.timings.slice(0, 200)) {
          const id = typeof item?.id === 'string' && examQids.includes(item.id) ? item.id : '';
          if (!id || seen.has(id)) continue;
          const rawFirst = Math.floor(Number(item?.firstAt) || 0);
          const rawLast = Math.floor(Number(item?.lastAt) || 0);
          if (!Number.isFinite(rawFirst) || !Number.isFinite(rawLast) || rawFirst <= 0) continue;
          seen.add(id);
          const firstAt = Math.min(now + 5000, Math.max(minAt, rawFirst));
          const lastAt = Math.min(now + 5000, Math.max(firstAt, rawLast));
          timings.push({ id, firstAt, lastAt });
        }
      }
      const ip = clientIp(req);
      const info = recordPresence({
        examId: exam.id,
        uid: req.user.id,
        sessionId,
        questionId,
        entered: body?.entered === true,
        fullscreen: body?.fullscreen === true,
        hidden: body?.hidden === true,
        idleSec: body?.idleSec,
        ip,
        ua: String(req.headers['user-agent'] || ''),
        timings,
        minAt,
      });
      /*
       * 来源 IP 地理位置观察：异步解析（带缓存，不阻塞心跳），首次出现
       * 偏离校区 / 位置跨城变化时记录一条「地理位置异常」仅供监考复核；
       * 默认规则不含该类型，教师可在本场监考规则里勾选后才计入处罚。
       */
      const position = body?.position && typeof body.position === 'object'
        ? { lat: body.position.lat, lng: body.position.lng, accuracy: body.position.accuracy }
        : null;
      const sourceLabel = (enforcement) => (enforcement?.source === 'device' ? '设备定位' : 'IP 定位');
      void observePresenceGeo({ examId: exam.id, uid: req.user.id, ip, now, position })
        .then(async (result) => {
          if (!result) return null;
          if (result.newFlags?.length) {
            recordAdminEvent({
              type: 'exam.geo', level: 'warn',
              title: `地理位置异常：${req.user.nickname || req.user.username}`,
              detail: `考试 ${exam.title || exam.id} · ${result.newFlags.map(f => f.label || f.code).join(' / ')} · ${result.geo?.source === 'device' ? '设备定位' : 'IP 定位'}`,
              scope: 'exams', view: 'exams',
            }).catch(() => null);
            await addViolation(questionId, 'geo-anomaly', req.user.id, exam.id);
          }
          /* 超出校区警告 / 直接交卷阈值：按校区设置执行处置（冷却与落盘在 exam.js 内） */
          const enforcement = result.enforcement;
          if (!enforcement || enforcement.action === 'none') return null;
          const outcome = await applyGeoEnforcement({ examId: exam.id, uid: req.user.id, enforcement });
          if (!outcome?.changed) return null;
          if (outcome.action === 'submit') {
            recordAdminEvent({
              type: 'exam.geo-submit', level: 'critical',
              title: `超出校区范围自动交卷：${req.user.nickname || req.user.username}`,
              detail: `考试 ${exam.title || exam.id} · ${enforcement.message}（${sourceLabel(enforcement)}）`,
              scope: 'exams', view: 'exams',
            }).catch(() => null);
            audit(req, 'exam.geoSubmit', exam.title || exam.id, `${enforcement.message}（${sourceLabel(enforcement)}）`);
          } else {
            recordAdminEvent({
              type: 'exam.geo-warn', level: 'warn',
              title: `超出校区范围警告：${req.user.nickname || req.user.username}`,
              detail: `考试 ${exam.title || exam.id} · ${enforcement.message}（${sourceLabel(enforcement)}）`,
              scope: 'exams', view: 'exams',
            }).catch(() => null);
            audit(req, 'exam.geoWarn', exam.title || exam.id, `${enforcement.message}（${sourceLabel(enforcement)}）`);
          }
          return null;
        })
        .catch(() => null);
      const base = {
        examId: exam.id,
        at: info.at,
        conflict: info.conflict,
        sessions: info.sessions,
        questionId,
        ...examConduct(exam, req.user.id),
      };
      if (info.conflictNew) {
        const result = await addViolation(questionId, 'multi-device', req.user.id, exam.id);
        recordAdminEvent({
          type: 'exam.multi-device', level: 'warn',
          title: `多端同时进入：${req.user.nickname || req.user.username}`,
          detail: `考试 ${exam.title || exam.id} · 在线设备 ${info.sessions?.length || '?'} 个`,
          scope: 'exams', view: 'exams',
        }).catch(() => null);
        if (result.forced && !result.merged) {
          audit(req, 'exam.autoSubmit', exam.id, '监考计次达到上限（多端同时进入）');
        }
        if (result.examId) {
          return sendJson(res, 200, {
            ...result,
            conflict: true,
            sessions: info.sessions,
            questionId,
            at: info.at,
          });
        }
      }
      return sendJson(res, 200, base);
    }

    /*
     * 界面投屏帧上传：学生端约每 2 秒上传一帧压缩后的 JPEG（≤600 KiB）。
     * 仅保存在内存中，不落盘；考试结束后清空。只接受 JPEG 二进制，
     * 不经过 JSON 信封，避免大图反复加密/Base64 膨胀。
     */
    if (action === 'screen' && method === 'POST') {
      if (req.user.role !== 'student') return sendJson(res, 403, { error: '仅学生账号可参加考试' });
      const sessionId = url.searchParams.get('sessionId') || '';
      if (!/^[A-Za-z0-9_-]{8,64}$/.test(sessionId)) {
        req.resume();
        return sendJson(res, 400, { error: '会话标识无效' });
      }
      const exam = await activeExamFor(req.user.id, url.searchParams.get('examId') || '');
      if (!exam) { req.resume(); return sendJson(res, 409, { error: '当前不在考试中' }); }
      if (exam.submitted?.[req.user.id]) { req.resume(); return sendJson(res, 409, { error: '本场考试已交卷' }); }
      const mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      if (mime !== 'image/jpeg') { req.resume(); return sendJson(res, 415, { error: '只接受 JPEG 画面' }); }
      let buffer;
      try {
        buffer = await readRawBody(req, SCREEN_BODY_LIMIT);
      } catch (error) {
        if (!res.writableEnded) return sendJson(res, error.status || 400, { error: error.message });
        return;
      }
      if (!buffer.length) return sendJson(res, 413, { error: '投屏画面为空' });
      if (!(buffer[0] === 0xff && buffer[1] === 0xd8)) return sendJson(res, 400, { error: '画面不是有效 JPEG' });
      const meta = putScreen({
        examId: exam.id,
        uid: req.user.id,
        buffer,
        mime: 'image/jpeg',
        width: url.searchParams.get('w'),
        height: url.searchParams.get('h'),
      });
      return sendJson(res, 200, { ok: true, examId: exam.id, at: meta.at, size: meta.size });
    }

    // 记录违规（切屏、退出全屏、粘贴尝试等）
    if (action === 'violation' && method === 'POST') {
      const body = await readBody(req);
      if (req.user.role !== 'student') return sendJson(res,403,{error:'仅学生账号可参加考试'});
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
