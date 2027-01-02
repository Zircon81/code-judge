/**
 * 由 server/index.js 的 handleApi 按领域拆分而来。
 * 路由匹配顺序、错误文案、状态码与响应封装保持与拆分前一致；共享依赖经 $ctx 注入。
 */
export function createLearningRoutes($ctx) {
  const { internalId, judge, judgeLimits, normalizeLanguage, buildPaper, buildMockPaper, buildRetryPaper, replaceQuestion, listPapers, savePaper, deletePaper, getNote, listNotes, saveNote, buildLeaderboard, queueJudge, loadQuestions, findQuestion, listSubmissions, stats, loadDrafts, saveDraft, getNotifyPref, saveNotifyPref, getUserSettings, saveUserSettings, listAssignments, getAssignment, markSubmitted, progressOfUser, isOverdue, visibleTo, listClasses, classesOfUser, isExamActiveFor, listUsers, marksForUser, markReminded, sendJson, readBody, classMemberMap, audit, pickCode, server } = $ctx;
  return async function learningRoutes(req, res, url, parts, route, method, action) {
    {

  /*
   * 离线工作台云同步：每个用户一份加密快照，客户端合并，服务端做版本校验。
   * GET 读取；POST action=pull|push。冲突以 409 返回当前云端快照，供客户端重新合并。
   */
  if (route === 'offline-sync' && (method === 'GET' || method === 'POST')) {
    const sync = await import('../offline-sync.js');
    try {
      if (method === 'GET') return sendJson(res, 200, await sync.pullSync(req.user));
      const body = await readBody(req);
      const syncAction = String(body?.action || 'pull');
      if (syncAction === 'pull') return sendJson(res, 200, await sync.pullSync(req.user));
      if (syncAction === 'push') {
        const [status, result] = await sync.pushSync(req.user, body);
        if (status === 200) {
          audit(req, 'offline.sync.push', req.user.id, `r${result.revision} · ${Math.round((result.chars || 0) / 1024)} KB`, true);
        }
        return sendJson(res, status, result);
      }
      return sendJson(res, 400, { error: '未知的同步操作' });
    } catch (error) {
      return sendJson(res, error?.status || 400, { error: error.message || '同步失败' });
    }
  }

  /*
   * 服务端草稿。
   *
   * 前端主存 localStorage，但那是按 origin 隔离的 —— 重启后地址一变
   * （localhost ↔ 127.0.0.1、端口改动、局域网 IP 变化），
   * 浏览器就当成另一个站点，草稿全看不见，用户以为代码丢了。
   *
   * 这两条是兜底：本地没有时从这里恢复；本地有时照样写一份过来。
   *
   * 注意用 route 而不是 action —— /api/drafts 只有一段路径，
   * parts[1] 是 undefined，写成 action 会永远不匹配（返回 404）。
   */
  if (route === 'drafts' && method === 'GET') {
    const mine = await loadDrafts(req.user.id);
    return sendJson(res, 200, mine);
  }


  if (route === 'drafts' && (method === 'POST' || method === 'PUT')) {
    const body = await readBody(req);
    const questionId = String(body.questionId || '').trim();
    const lang = String(body.lang || '').trim();

    /* key 由服务端拼，不接受前端传任意字符串当键 */
    if (!questionId || !lang) {
      return sendJson(res, 400, { error: '缺少 questionId 或 lang' });
    }

    const ok = await saveDraft(req.user.id, `${questionId}:${lang}`, {
      code: body.code,
      stdin: body.stdin,
    });

    return sendJson(res, ok ? 200 : 400, { ok });
  }


  /*
   * 自测卷 / 真题卷 / 错题重练：练习之后随时发起，不限时、不锁屏。
   *
   * 三种模式共用这个接口，靠 body.mode 区分：
   *   auto  40% 做过 + 60% 新题、难度 3:4:3、抽完打散（默认）
   *   mock  固定难度梯度、由易到难排列、不打散
   *   retry 只出错题，按「错得多 → 最近错」排序
   *
   * 返回题目清单而不是落库成一门考试 —— 这些卷子不该影响全局考试模式，
   * 否则一个人开了卷子，别人的练习页也会被锁上。
   */
  /*
   * 笔记与题解。
   *
   *   GET  /notes              我所有的记录（按题号索引，一次拉全）
   *   GET  /notes/:questionId  单题
   *   POST /notes              保存（缺省字段保持不变）
   *
   * 一次拉全而不是逐题请求：题量两百道、每人只写几条，
   * 整份数据也就几 KB，比切一题发一次请求划算得多。
   */
  /*
   * 作业。
   *
   *   GET  /api/assignments            列表（按角色裁剪）
   *   GET  /api/assignments/:id        详情 + 我的完成情况
   *   POST /api/assignments/:id/submit 标记「我交了」
   *
   * 判题仍然走 `/api/judge`，作业只是**统计口径** ——
   * 不需要为它单独做一套提交接口，那会让「做题」这件事有两个入口。
   */
  if (route === 'assignments') {
    const all = await listUsers();
    const students = all.filter(u => u.role === 'student');
    const cm = await classMemberMap();

    if (method === 'GET' && !parts[1]) {
      const list = await listAssignments({
        userId: req.user.id, role: req.user.role, students, classMembers: cm,
      });

      /*
       * 列表里带上「我做了几道」—— 学生端要用它显示进度条，
       * 不带的话前端还得为每份作业各发一次请求去算。
       *
       * 数据来自作业自己的 `answers`，不看练习提交记录。
       */
      const reminded = await marksForUser(req.user.id).catch(() => ({}));
      return sendJson(res, 200, list.map(a => {
        const p = progressOfUser(a, req.user.id);
        return {
          id: a.id,
          title: a.title,
          note: a.note || '',
          questionIds: a.questionIds,
          dueAt: a.dueAt || 0,
          createdAt: a.createdAt || 0,
          overdue: isOverdue(a),
          /*
           * 已收到过哪些档位的提醒（服务端推送或前端补发回写的）。
           * 前端据此跳过已提醒过的档位，避免刷新/换设备后重复弹同一条。
           */
          reminded: reminded[a.id] || {},
          /*
           * solvedAt 一起返回：列表页要显示「什么时候做完的」。
           *
           * 每份作业的题数有限（上限 60），这点体积换来的是
           * 学生不必逐份点开才能看到完成时间。
           */
          progress: {
            solved: p.solved,
            total: p.total,
            missing: p.missing,
            solvedAt: p.solvedAt,
          },
          submittedAt: p.submittedAt,
        };
      }));
    }

    if (method === 'GET' && parts[1]) {
      const a = await getAssignment(parts[1]);
      if (!a) return sendJson(res, 404, { error: '作业不存在' });
      if (!visibleTo(a, req.user.id, req.user.role, students, cm)) {
        return sendJson(res, 403, { error: '这份作业没有布置给你' });
      }

      const p = progressOfUser(a, req.user.id);

      return sendJson(res, 200, {
        ...a,
        overdue: isOverdue(a),
        progress: p,
      });
    }

    if (method === 'POST' && parts[1] && parts[2] === 'submit') {
      try {
        const a = await markSubmitted(parts[1], req.user.id);
        audit(req, 'assignment.submit', a.title || parts[1], '');
        return sendJson(res, 200, { ok: true, submittedAt: a.submitted?.[req.user.id] || Date.now() });
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
    }

    /*
     * 前端补发提醒后回写标记（与定时推送共用 reminders.json）。
     *
     * 否则定时扫描（每分钟一轮）会在同一档位再推一次 WebSocket，
     * 学生就会收到两条一模一样的作业截止提醒。
     */
    if (method === 'POST' && parts[1] && parts[2] === 'reminded') {
      const body = await readBody(req).catch(() => ({}));
      const stage = String(body?.stage || '');
      if (stage !== '1d' && stage !== '1h') {
        return sendJson(res, 400, { error: '未知的提醒档位' });
      }
      const a = await getAssignment(parts[1]);
      if (!a) return sendJson(res, 404, { error: '作业不存在' });
      if (!visibleTo(a, req.user.id, req.user.role, students, cm)) {
        return sendJson(res, 403, { error: '这份作业没有布置给你' });
      }
      const fresh = await markReminded(a.id, req.user.id, stage);
      return sendJson(res, 200, { ok: true, fresh });
    }
  }


  /*
   * 用户设置（跟账号走）。
   *
   *   GET  /api/user/settings   取当前用户的全部设置
   *   POST /api/user/settings   合并保存（body: { patch }）
   *
   * 主题、字号、分栏比例这类东西以前只存 localStorage，换设备就没了、
   * 同一台机器换账号还会串味。现在服务端按 userId 存权威副本。
   */
  if (route === 'user' && parts[1] === 'settings') {
    if (method === 'GET') {
      return sendJson(res, 200, { settings: await getUserSettings(req.user.id) });
    }

    if (method === 'POST') {
      const body = await readBody(req);
      const saved = await saveUserSettings(req.user.id, body?.patch || {});
      return sendJson(res, 200, { settings: saved });
    }
  }


  /*
   * 通知偏好。
   *
   *   GET  /api/notify/pref   取当前用户的偏好（没有记录时 pref 为 null）
   *   POST /api/notify/pref   保存
   *
   * 服务端存的是权威副本：localStorage 按 origin 隔离，服务器重启后
   * 地址一变（localhost ↔ 127.0.0.1、端口改动、局域网 IP 变化），
   * 浏览器会当成另一个站点，本地那份读不到 —— 静默开关就是这么丢的。
   */
  if (route === 'notify' && parts[1] === 'pref') {
    if (method === 'GET') {
      const pref = await getNotifyPref(req.user.id);
      return sendJson(res, 200, { pref });
    }

    if (method === 'POST') {
      const body = await readBody(req);
      const saved = await saveNotifyPref(req.user.id, body?.pref || {});
      return sendJson(res, 200, { pref: saved });
    }
  }


  if (route === 'notes') {
    if (method === 'GET') {
      const qid = parts[1];
      if (qid) {
        const one = await getNote(req.user.id, qid);
        return sendJson(res, 200, one || { note: '', solution: '', updatedAt: 0 });
      }
      return sendJson(res, 200, await listNotes(req.user.id));
    }

    if (method === 'POST') {
      const body = await readBody(req);
      try {
        const saved = await saveNote({
          userId: req.user.id,
          questionId: String(body.questionId || ''),
          note: body.note,
          solution: body.solution,
        });
        return sendJson(res, 200, { ok: true, ...saved });
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
    }

    return sendJson(res, 405, { error: '不支持的方法' });
  }


  /*
   * 排行榜。
   *
   * 总分 = 做题分 + 通过奖励 + 打卡分，三维加权。
   * 各项的系数与防刷手段见 server/leaderboard.js 顶部注释。
   *
   * 所有人共享同一份榜单 —— 这是「比一比」的功能，
   * 按人裁剪反而没意义。考试期间也照常返回：
   * 它只含历史累计分，不暴露任何进行中考试的实时作答。
   */
  if (route === 'leaderboard' && method === 'GET') {
    try {
      const limit = Number(url.searchParams.get('limit')) || 50;
      const classId = String(url.searchParams.get('classId') || '').trim();

      /*
       * 班级榜的权限校验。
       *
       * 学生只能看自己所在的班 —— 不校验的话，改一下 URL 参数
       * 就能翻遍所有班级的名次，班级榜等于没有边界。
       * 管理员（含超管）不受限，他们本来就要看全局。
       */
      if (classId && req.user.role !== 'admin') {
        const mine = await classesOfUser(req.user.id).catch(() => []);
        if (!mine.some(c => c.id === classId)) {
          return sendJson(res, 403, { error: '只能查看自己所在班级的排行榜' });
        }
      }

      const data = await buildLeaderboard({ limit, classId });

      /*
       * 班级榜的标题信息：返回班名和「可看的班级列表」。
       *
       * 可看列表 = 自己所在的班；管理员能看到全部班，方便逐班查看。
       * 前端据此画 tab。
       */
      let visibleClasses = [];
      if (req.user.role === 'admin') {
        visibleClasses = (await listClasses().catch(() => []))
          .map(c => ({ id: c.id, name: c.name, memberCount: c.memberCount }));
      } else {
        visibleClasses = (await classesOfUser(req.user.id).catch(() => []))
          .map(c => ({ id: c.id, name: c.name, memberCount: (c.members || []).length }));
      }

      return sendJson(res, 200, { ...data, visibleClasses, usedClassId: classId });
    } catch (err) {
      return sendJson(res, 500, { error: '排行榜计算失败：' + (err.message || '未知错误') });
    }
  }


  if (route === 'practice') {
    const action = parts[1];

    if (action === 'paper' && method === 'POST') {
      /*
       * 考试期间不组卷。
       *
       * 前端那三个组卷入口已经禁用了，但接口是公开的 ——
       * 直接 POST 一份照样能拿到题号列表。
       *
       * 光靠题号泄露不了题面（/api/questions 已经收窄到题单），
       * 但组卷会读提交记录算「薄弱专题」，那等于把「最近做过什么」
       * 变成一个可查询的接口。考试期间不该有这种东西。
       */
      if ((await isExamActiveFor(req.user.id)) && req.user.role !== 'admin') {
        return sendJson(res, 403, {
          error: '正式考试期间不能组卷',
          hint: '交卷后即可继续自测。',
        });
      }

      const body = await readBody(req);
      const mode = ['mock', 'retry'].includes(String(body.mode || '')) ? String(body.mode) : 'auto';
      let rules=null;
      if(body.rules!==undefined){
        const value=body.rules;
        if(mode!=='auto'||!value||!Array.isArray(value.difficulty)||value.difficulty.length!==3||!value.difficulty.every(n=>Number.isInteger(n)&&n>=0&&n<=100)||value.difficulty.reduce((a,b)=>a+b,0)!==100||!Number.isInteger(value.seen)||value.seen<0||value.seen>100)return sendJson(res,400,{error:'自定义规则需为自测卷，三档难度比例之和为 100%，已练比例为 0～100%'});
        rules={difficulty:value.difficulty,seen:value.seen};
      }
      const defaultSize = mode === 'mock' ? 6 : 10;
      const size = Math.max(3, Math.min(30, Number(body.size) || defaultSize));

      /*
       * 难度范围。空数组表示「三档都要」。
       *
       * 只接受这三个值：拼错的一律过滤掉，避免前端传了 'hard' 这种
       * 英文词以后，候选池被滤成空、组出一张空卷子还查不出原因。
       */
      const LEVEL_WHITELIST = ['简单', '中等', '困难'];
      const levels = Array.isArray(body.levels)
        ? [...new Set(body.levels.map(String))].filter(l => LEVEL_WHITELIST.includes(l))
        : [];

      // 该学生做过的题：最近 200 条提交里出现过的题号
      const mine = await listSubmissions(200, { userId: req.user.id });
      const seenIds = new Set(mine.map(x => x.questionId).filter(Boolean));

      /*
       * 「最近做过的题」——只取最近 10 条。
       *
       * 和 seenIds 的区别：seenIds 是「历史上做过」，可能几个月前；
       * 这里只关心刚做完的。组卷时把它们排到候选末尾，
       * 避免「刚做完这道，下一套又抽到它」。
       *
       * 只取 10 条是因为再往前就不算「刚做完」了，
       * 而且取多了会让候选池明显变小。
       */
      const newestFirst = [...mine].sort((a, b) => (Number(b.ts) || 0) - (Number(a.ts) || 0));
      const recentIds = new Set(newestFirst.slice(0, 10).map(x => x.questionId).filter(Boolean));

      /*
       * 每个专题的「薄弱程度」。
       *
       * attempts 做过几次、failed 其中几次没全过、lastTs 最后一次碰是什么时候。
       * 组卷时据此加权：错得多、久没练的专题会多出题；
       * 全对且刚练过的专题权重低，不再反复出。
       *
       * 这是「自适应」的核心 —— 卷子不是均匀撒题，
       * 而是往学生真正的弱项倾斜。
       */
      const allQuestions = await loadQuestions();
      if(Array.isArray(body.topics)&&body.topics.some(id=>typeof id!=='string'||!allQuestions.some(q=>q.published!==false&&q.topic===id)))return sendJson(res,400,{error:'存在无效专题'});
      if(rules&&levels.length&&rules.difficulty.some((weight,i)=>weight>0&&!levels.includes(LEVEL_WHITELIST[i])))return sendJson(res,400,{error:'难度范围与自定义比例冲突'});
      const topicStats = {};
      {
        const byId = new Map(allQuestions.map(q => [q.id, q]));
        for (const s of mine) {
          const q = byId.get(s.questionId);
          if (!q) continue;
          const t = q.topic;
          if (!topicStats[t]) topicStats[t] = { attempts: 0, failed: 0, lastTs: 0 };
          topicStats[t].attempts += 1;
          if (!s.all) topicStats[t].failed += 1;
          const ts = Number(s.ts) || 0;
          if (ts > topicStats[t].lastTs) topicStats[t].lastTs = ts;
        }
      }

      /*
       * 算错题清单。
       *
       * 「错题」的定义不是「曾经错过」—— 错过一次后来又做对，
       * 说明已经会了，再练是浪费时间。所以按题号取**最后一次**提交：
       * 最后一次仍然没全过，才算错题。
       *
       * 优先级：错得次数多的在前；次数相同则最近错的在前。
       * 这样一张卷子里先出现的是「反复卡住」的题。
       */
      const wrongList = [];
      if (mode === 'retry') {
        const lastByQ = new Map();
        const failCount = new Map();

        for (const s of mine) {
          const qid = s.questionId;
          if (!qid) continue;
          const prev = lastByQ.get(qid);
          /* 按时间戳取最新一次，不依赖提交列表的返回顺序（数据恢复/归档后顺序可能变化） */
          if (!prev || (Number(s.ts) || 0) > (Number(prev.ts) || 0)) lastByQ.set(qid, s);
          if (!s.all) failCount.set(qid, (failCount.get(qid) || 0) + 1);
        }

        for (const [qid, last] of lastByQ) {
          if (last.all) continue;   // 最后一次已通过，不算错题
          wrongList.push({
            id: qid,
            wrongCount: failCount.get(qid) || 1,
            lastTs: Number(last.ts) || 0,
          });
        }

        wrongList.sort((a, b) => (b.wrongCount - a.wrongCount) || (b.lastTs - a.lastTs));
      }

      let intelligentInfo=null;
      if(body.intelligent===true&&mode!=='retry'){
        const {mastery}=await import('../p1.js');
        const [status,profile]=await mastery(req.user.id).catch(()=>[503,null]);
        if(status===200){
          const observed=profile.rows.filter(row=>row.count&&Number.isFinite(row.probability));
          for(const row of observed)if(topicStats[row.topic])topicStats[row.topic].masteryProbability=row.probability;
          intelligentInfo={method:profile.method,topics:observed.length,focus:observed.slice(0,4).map(row=>row.title)};
        }else intelligentInfo={method:'个人提交记录加权',topics:0,focus:[],fallback:true};
      }
      const result = mode === 'mock'
        ? buildMockPaper({
          questions: allQuestions,
          seenIds,
          size,
          topics: Array.isArray(body.topics) ? body.topics : null,
          // 真题卷也避开刚做过的题 —— 两套引擎的抽题质量保持一致
          recentIds,
          // 薄弱专题多出题，两套引擎共用同一套权重
          topicStats,
          levels,
          seed: Date.now(),
        })
        : mode === 'retry'
          ? buildRetryPaper({ questions: allQuestions, wrongList, size, seenIds, levels })
          : buildPaper({
            questions: allQuestions,
            seenIds,
            size,
            topics: Array.isArray(body.topics) ? body.topics : null,
            recentIds,
            // 弱项优先：错得多、久没练的专题多出题
            topicStats,
            levels,
            // random（默认打散）/ gradient（由易到难）/ wave（难的在中间）
            rules,
            curve: ['gradient', 'wave'].includes(String(body.curve || ''))
              ? String(body.curve)
              : 'random',
            seed: Date.now(),
          });

      // 前端要题目详情才能渲染，这里直接带上（不含测试点与答案）
      const byId = new Map(allQuestions.map(q => [q.id, q]));
      const items = result.questionIds
        .map(id => byId.get(id))
        .filter(Boolean)
        .map(q => ({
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
          description: q.description,
          inputFormat: q.inputFormat,
          outputFormat: q.outputFormat,
          limits: q.limits,
          sampleInput: q.sampleInput,
          sampleOutput: q.sampleOutput,
          starter: q.starter,
          testCount: Array.isArray(q.tests) ? q.tests.length : 0,
        }));

      return sendJson(res, 200, {
        ok: true,
        questions: items,
        stats: {...result.stats,...(intelligentInfo?{intelligent:intelligentInfo}:{})},
        warnings: result.warnings,
      });
    }

    /*
     * 换掉卷子里的一道题。
     *
     * 学生觉得某道太难、太简单、或者已经会了。保持同专题同难度优先，
     * 换了之后卷子的结构和考点都不变。
     *
     * 只换一道而不是重抽整套 —— 重抽会把他已经做过的题也换掉，
     * 之前的结果就白费了。
     */
    if (action === 'replace' && method === 'POST') {
      const body = await readBody(req);
      const currentIds = Array.isArray(body.ids)
        ? body.ids.map(String).map(internalId).filter(Boolean).slice(0, 50)
        : [];
      const targetId = internalId(String(body.targetId || ''));

      if (!currentIds.length || !targetId) {
        return sendJson(res, 400, { error: '缺少卷子题号或要替换的题' });
      }

      const allQuestions = await loadQuestions();
      const r = replaceQuestion({ questions: allQuestions, currentIds, targetId });

      if (!r.replaced) {
        return sendJson(res, 409, { error: r.warnings[0] || '没有可替换的题了' });
      }

      const q = r.replaced.question;
      return sendJson(res, 200, {
        ok: true,
        questionIds: r.questionIds,
        from: r.replaced.from,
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
          description: q.description,
          inputFormat: q.inputFormat,
          outputFormat: q.outputFormat,
          limits: q.limits,
          sampleInput: q.sampleInput,
          sampleOutput: q.sampleOutput,
          starter: q.starter,
          testCount: Array.isArray(q.tests) ? q.tests.length : 0,
        },
      });
    }

    /*
     * 性能画像：同一份代码在不同数据规模下的耗时。
     *
     * 学生看到「TLE」时最想知道的是「我这是 O(n²) 还是 O(n log n)」——
     * 光给一个毫秒数说明不了。跑完所有测试点、按输入规模排序画条曲线，
     * 规模翻 10 倍耗时翻 100 倍，平方复杂度自己就跳出来了。
     *
     * 只用现有的测试点，不额外生成数据：题库里每组用例的规模本来
     * 就是递增的，够看出趋势。
     */
    if (action === 'profile' && method === 'POST') {
      if (req.user.role !== 'admin' && await isExamActiveFor(req.user.id)) {
        return sendJson(res, 403, { error: '正式考试期间不能运行性能分析' });
      }
      const body = await readBody(req);
      const question = await findQuestion(String(body.questionId || ''));
      if (!question || (question.published === false && req.user.role !== 'admin')) return sendJson(res, 404, { error: '题目不存在' });

      const tests = Array.isArray(question.tests) ? question.tests : [];
      if (tests.length < 2) {
        return sendJson(res, 409, { error: '这道题的测试点太少，画不出趋势' });
      }

      const lang = normalizeLanguage(body.language);
      const code = pickCode(body);

      let outcome;
      try {
        outcome = await queueJudge(req, res, signal => judge(code, tests, {
          signal,
          score: question.score,
          ...judgeLimits(question, {}, lang),
          language: lang,
        }));
      } catch (err) {
        if (err.status) throw err;
        return sendJson(res, 400, { error: '运行失败：' + (err.message || '未知错误') });
      }

      if (outcome.compileError) {
        return sendJson(res, 400, { error: '编译失败，无法画像' });
      }

      /*
       * 规模用输入字节数衡量，而不是「第几个测试点」——
       * 学生看到的是「数据量 12 → 1200 字节」，能和自己的算法对上号。
       */
      const points = outcome.cases.map((c, i) => ({
        size: String(tests[i] && tests[i].input || '').length,
        ms: Number(c.ms) || 0,
        exit: c.exit,
        status: c.status,
      })).sort((a, b) => a.size - b.size);

      return sendJson(res, 200, {
        ok: true,
        language: lang,
        points,
        /* 全是 0 毫秒说明数据太小，曲线没有参考价值 */
        meaningful: points.some(p => p.ms > 0),
      });
    }

    /*
     * 卷子存档。
     *
     *   GET    /practice/saved        列出我的卷子
     *   POST   /practice/save         保存（带 id 则更新）
     *   DELETE /practice/save?id=xxx  删掉一套
     *
     * 存的是题号数组，不是题目内容 —— 题库更新后卷子跟着变，
     * 而不是留着一份可能已经过期的快照。
     */
    if (action === 'saved' && method === 'GET') {
      const papers = await listPapers(req.user.id);

      /*
       * 每套卷子已通过几道。
       *
       * 一次查完所有提交再逐个比对，不要「每套卷子查一次」——
       * 20 套卷子就是 20 次文件读取。
       *
       * 「通过」的口径和前端 state.solved 保持一致：曾经全过就算，
       * 不要求最后一次是通过。一次做对和改到对，掌握程度没区别。
       *
       * 只取最近 200 条提交：更早的记录基本不可能还在待办卷子里，
       * 而且 submissions 本身有 500 条上限。
       */
      const mine = await listSubmissions(200, { userId: req.user.id });
      const passedSet = new Set(
        mine.filter(s => s.all && s.questionId).map(s => s.questionId),
      );

      const withProgress = papers.map(p => {
        const ids = Array.isArray(p.ids) ? p.ids : [];
        return {
          ...p,
          total: ids.length,
          passedCount: ids.filter(id => passedSet.has(id)).length,
        };
      });

      return sendJson(res, 200, withProgress);
    }

    if (action === 'save' && method === 'POST') {
      const body = await readBody(req);
      try {
        const paper = await savePaper({
          userId: req.user.id,
          id: String(body.id || ''),
          name: String(body.name || ''),
          ids: Array.isArray(body.ids) ? body.ids.map(internalId) : body.ids,
          mode: String(body.mode || 'auto'),
        });
        return sendJson(res, 200, { ok: true, paper });
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
    }

    if (action === 'save' && method === 'DELETE') {
      const id = url.searchParams.get('id') || '';
      try {
        await deletePaper({ userId: req.user.id, id });
        return sendJson(res, 200, { ok: true });
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
    }

    return sendJson(res, 404, { error: '未知的 practice 操作' });
  }
    }
  };
}
