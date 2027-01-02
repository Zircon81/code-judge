/**
 * 由 server/index.js 的 handleApi 按领域拆分而来。
 * 路由匹配顺序、错误文案、状态码与响应封装保持与拆分前一致；共享依赖经 $ctx 注入。
 */
import { requireDanger } from '../../admin-guard.js';

export function createAdminOperationsRoutes($ctx) {
  const { sourceMatches, auditLabel, internalId, loadQuestions, listSubmissions, countSubmissions, getSubmission, stats, auditList, auditActions, auditVerify, checkIntegrity, updateManifest, verifyCode, fingerprint, inspectWatermark, resolveWatermark, traceList, traceViewers, listAssignments, assigneesOf, listClasses, getActiveExam, toCsv, listUsers, findUserById, sendJson, sendCsv, readBody, auditFilters, submissionFilters, classMemberMap, audit } = $ctx;
  return async function adminOperationsRoutes(req, res, url, parts, route, method, action) {
    {

    /*
     * 操作审计：/api/admin/audit
     *
     * 只读。审计本身也是敏感数据（谁在什么时候删了谁），
     * 所以和别的 admin 接口一样要求管理员身份。
     */
    /*
     * 注意 `parts[2] !== 'export'`。
     *
     * 这条只看 action 和 method，不看路径后面的段 ——
     * `/api/admin/audit/export` 的 action 也是 `audit`，
     * 不排除的话它会被当成一次普通查询，返回 JSON，
     * 而前端把响应存成 `.csv`，打开是一坨 JSON。
     */
    /*
     * 题目访问留痕。
     *
     *   GET /api/admin/trace?userId=&target=&kind=&limit=
     *   GET /api/admin/trace/viewers/:qid   某道题被谁看过
     */
    if (action === 'trace' && method === 'GET') {
      if (parts[2] === 'viewers' && parts[3]) {
        const rows = await traceViewers(internalId(decodeURIComponent(parts[3])));
        return sendJson(res, 200, { questionId: parts[3], rows });
      }

      const data = await traceList({
        limit: Number(url.searchParams.get('limit') || 200),
        userId: url.searchParams.get('userId') || '',
        target: url.searchParams.get('target') || '',
        kind: url.searchParams.get('kind') || '',
        since: Number(url.searchParams.get('since') || 0),
      });

      return sendJson(res, 200, data);
    }


    /*
     * 水印反查。
     *
     * 拿到一份疑似泄露的文本，贴进来 → 还原出埋在上面的账号指纹。
     * `POST /api/admin/watermark/resolve { text }`
     *
     * 顺带返回「干净文本」——老师要辨认内容时不该被零宽字符干扰。
     */
    if (action === 'watermark' && parts[2] === 'resolve' && method === 'POST') {
      const body = await readBody(req);
      const text = String(body?.text || '');

      if (!text) return sendJson(res, 400, { error: '没有收到文本' });

      const evidence = inspectWatermark(text);
      const printed = new Map();
      for (const [i,line] of text.split('\n').entries()) {
        for (const m of line.matchAll(/\bCJ[- ]?([a-f0-9]{4})[- ]?([a-f0-9]{4})\b/gi)) {
          const fp = 'CJ-'+(m[1]+m[2]).toUpperCase();
          const group = printed.get(fp) || {fp,lines:[],copies:0};
          group.copies++;
          if (group.lines.at(-1) !== i+1) group.lines.push(i+1);
          printed.set(fp,group);
        }
      }
      evidence.push(...printed.values());
      const fps = evidence.map(item => item.fp);
      const users = await listUsers();
      const hits = resolveWatermark(fps.filter(fp => !printed.has(fp)), users);
      if (printed.size) {
        for (const user of users) {
          const fp = 'CJ-'+fingerprint('screen:'+user.id).toUpperCase();
          if (printed.has(fp)) hits.push({fp,user});
        }
        const known = new Set(hits.map(h => h.fp));
        for (const fp of printed.keys()) if (!known.has(fp)) hits.push({fp,user:null});
      }

      audit(req, 'watermark.resolve', `${fps.length} 个指纹`,
        hits.filter(h => h.user).map(h => h.user.username).join(',') || '未匹配到账号');

      return sendJson(res, 200, {
        fingerprints: fps, evidence,
        sources: sourceMatches(text, await loadQuestions()),
        truncatedSearch: text.trim().length > 24000,
        /* 能对上的账号 */
        matches: hits.filter(h => h.user).map(h => ({
          fp: h.fp,
          id: h.user.id,
          username: h.user.username,
          nickname: h.user.nickname || h.user.username,
        })),
        /* 对不上的（账号可能已删除） */
        unknown: hits.filter(h => !h.user).map(h => h.fp),
        clean: text.replace(/\u200D[\u200B\u200C]{32}\u200D/g, ''),
      });
    }


    /*
     * 数据文件完整性。
     *
     *   GET  /api/admin/integrity/check   逐文件校验，看有没有被绕过应用改过
     *   POST /api/admin/integrity/resign  确认是本人改动后重新签名
     *
     * check 是只读的；resign 要写审计（它等于「我确认这些改动是合法的」）。
     */
    if (action === 'integrity' && parts[2] === 'check' && method === 'GET') {
      return sendJson(res, 200, await checkIntegrity());
    }


    if (action === 'integrity' && parts[2] === 'resign' && method === 'POST') {
      await requireDanger(req, 'integrity.resign');
      const manifest = await updateManifest();
      audit(req, 'integrity.resign', '',
        `重新签名 ${Object.keys(manifest.files || {}).length} 个文件` + (req.adminReason ? ` · 原因：${req.adminReason}` : ''));
      return sendJson(res, 200, { ok: true, manifest });
    }


    /*
     * 校验审计哈希链。
     *
     * 只读、只回答「有没有哪条被改过」。返回 brokenAt 时前端能直接
     * 定位到那一条 —— 只说「校验失败」的话，两千条里没法查。
     */
    if (action === 'audit' && parts[2] === 'verify' && method === 'GET') {
      const result = await auditVerify();
      return sendJson(res, 200, result);
    }


    if (action === 'audit' && parts[2] !== 'export' && method === 'GET') {
      const limit = Number(url.searchParams.get('limit') || 200);
      const data = await auditList({
        ...auditFilters(url), limit, offset: url.searchParams.get('offset'),
      });

      return sendJson(res, 200, {
        ...data,
        /* 用过的动作类型，前端拿来做筛选项 */
        actions: await auditActions(),
      });
    }


    /*
     * 导出审计日志：/api/admin/audit/export
     *
     * 必须排在 `action === 'audit'` 之前 —— 那条只看 action 不看 parts[2]，
     * 放后面的话 `audit/export` 会被当成一次普通的日志查询，
     * 返回 JSON 而不是 CSV（下载下来是个 .csv 后缀的 JSON 文件）。
     *
     * 导的是**全部**，不受列表页 limit 限制 ——
     * 要对账时看到的和导出的必须是同一批数据。
     */
    if (action === 'audit' && parts[2] === 'export' && method === 'GET') {
      const data = await auditList({ ...auditFilters(url), limit: null });

      const header = ['时间', '操作人', '操作', '对象', '结果', '说明', 'IP'];
      const rows = (data.rows || []).map(e => [
        new Date(e.ts).toLocaleString(),
        e.actorName || e.actorId || '',
        auditLabel(e.action),
        e.target || '',
        e.ok ? '成功' : '失败',
        e.detail || '',
        e.ip || '',
      ]);

      const d = new Date();
      const p2 = n => String(n).padStart(2, '0');
      const stamp = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}`;

      return sendCsv(res, `操作审计_${stamp}.csv`, toCsv(header, rows));
    }


    if (action === 'overview' && method === 'GET') {
      /*
       * 后台首页的那一屏。
       *
       * 原来只有四个数字，其中两个是错的：`submissionCount` 和 `solvedCount`
       * 都是从 `listSubmissions(200)` 那一页算出来的 —— 提交超过 200 条以后，
       * 面板上永远显示 200，而「通过次数」只统计最近两百条。
       * 真实总数在 `stats()` 里，它读的是完整文件。
       */
      const recent = await listSubmissions(200, { withCode: false, userId: null });
      const totals = await stats(null);
      const users = await listUsers();
      const questions = await loadQuestions();

      const byUser = {};
      for (const item of recent) {
        const key = item.userId || 'anonymous';
        if (!byUser[key]) byUser[key] = { total: 0, solved: 0 };
        byUser[key].total += 1;
        if (item.all) byUser[key].solved += 1;
      }

      /*
       * 今日 / 近 7 天 / 通过率全部来自 `totals`，也就是**全量**提交。
       *
       * 原来这几项都是从 `recent`（最近 200 条）算的 ——
       * 提交一多，面板上的「通过次数」就永远停在某个数上，
       * 「今日」也只反映最近两百条里今天的部分。
       * 现在统一口径：所有「总共多少」都是全量，
       * 只有下面 `recent` 字段本身是最近 20 条（给「最近提交」列表用）。
       */

      /*
       * 题库规模。
       *
       * 测试点总数是「判一次要跑多少次」的量级，比题数更能说明机器的负担；
       * 专题数用来对上界面上那排标签。
       */
      const topicSet = new Set();
      let testPointCount = 0;
      let hardCount = 0;
      for (const q of questions) {
        if (q.topic) topicSet.add(q.topic);
        testPointCount += Array.isArray(q.tests) ? q.tests.length : 0;
        if (q.level === '困难') hardCount += 1;
      }

      /* 至少通过过一次的题数 —— 和「通过次数」不是一回事，stats 里已经算好了 */
      const solvedQuestionCount = totals.solvedCount;

      /*
       * 进行中的考试。
       *
       * 后台最该一眼看到的就是这个：有没有考试正在跑、还剩多久、还有几个人没交。
       * 原来要点进「考试记录」才知道。
       */
      let exam = null;
      try {
        const active = await getActiveExam();
        if (active) {
          const submittedCount = Object.keys(active.submitted || {}).length;
          /* 不指定应考人时，「应考」就是全体学生 —— 和状态判定口径保持一致 */
          const expected = Array.isArray(active.participants) && active.participants.length
            ? active.participants.length
            : users.filter(u => u.role === 'student').length;
          exam = {
            id: active.id,
            title: active.title,
            remainingMs: active.remainingMs || 0,
            endsAt: active.endsAt || 0,
            questionCount: (active.questionIds || []).length,
            expected,
            submitted: submittedCount,
          };
        }
      } catch { /* 考试模块挂了不该拖垮首页 */ }

      /*
       * 班级统计。
       *
       * 每班给三个数：人数、近 7 天活跃人数、平均作业完成率。
       *
       * 完成率 = 「该班成员在自己应交的作业里做对的题 / 应交的题总数」。
       * 跨作业汇总，所以是「平均完成率」，不是某一份作业的。
       * 想看单份作业的按班成绩，走「作业 → 进度」或「按班导出」。
       *
       * 两个口径必须说清楚，否则数字会骗人：
       *
       *   ① 只有**布置给这个班**的作业才计入。原来的实现遍历全部作业、
       *      对本班每个人累加题数，于是「别的班的作业」也被算成他们的
       *      应做量 —— 一个没被布置作业的班会显示 0%，看起来像全班没做。
       *
       *   ② 没有应交作业时返回 null，不是 0。前端显示「—」。
       *      「没作业」和「有作业但一道没做」是两件事，都是 0% 就分不清了。
       */
      let classStats = [];
      try {
        const students = users.filter(u => u.role === 'student');
        const cls = await listClasses();
        const cm = await classMemberMap();
        const asgs = await listAssignments({ userId: '', role: 'admin', students });
        const WEEK = 7 * 24 * 60 * 60 * 1000;
        const now = Date.now();
        const userById = new Map(users.map(u => [u.id, u]));

        /* 预先展开每份作业的应交名单 —— 作业可以按班布置，也可以只点几个人 */
        const rosters = asgs
          .map(a => ({
            a,
            ids: a.questionIds || [],
            who: new Set(assigneesOf(a, students, cm)),
          }))
          .filter(item => item.ids.length && item.who.size);

        classStats = cls.map(c => {
          const members = (c.members || []).map(id => userById.get(id)).filter(Boolean);

          let active7d = 0;
          for (const m of members) {
            if (m.lastLoginAt && (now - m.lastLoginAt) <= WEEK) active7d += 1;
          }

          let solved = 0;
          let total = 0;
          for (const { a, ids, who } of rosters) {
            for (const m of members) {
              /* 不在这份作业的应交名单里，就不是他的应做量 */
              if (!who.has(m.id)) continue;
              const mine = a.answers?.[m.id] || {};
              total += ids.length;
              solved += ids.filter(qid => mine[qid]?.all).length;
            }
          }

          return {
            id: c.id,
            name: c.name,
            members: members.length,
            active7d,
            /* null = 这个班还没有应交作业，前端显示「—」而不是 0% */
            rate: total ? Math.round((solved / total) * 100) : null,
            solvedCount: solved,
            totalCount: total,
          };
        });
      } catch { /* 班级统计失败不该拖垮首页 */ }

      return sendJson(res, 200, {
        userCount: users.length,
        adminCount: users.filter(u => u.role === 'admin').length,
        studentCount: users.filter(u => u.role === 'student').length,
        questionCount: questions.length,
        topicCount: topicSet.size,
        testPointCount,
        hardCount,

        /* 以下五个都是**全量**口径，和「最近 200 条」无关 */
        submissionCount: totals.totalSubmissions || 0,
        solvedCount: totals.solvedSubmissions || 0,
        solvedQuestionCount,
        todayCount: totals.todayCount || 0,
        weekCount: totals.weekCount || 0,
        /* 上一个 7 天的提交量，用于趋势条上的环比 */
        prevWeekCount: totals.prevWeekCount || 0,
        activeUsers: totals.activeUsers || 0,
        passRate: totals.passRate || 0,
        /* 最近 7 天逐日明细（提交 / 通过 / 人数 / 日期），从旧到新 */
        daily: totals.daily || [],

        exam,
        classStats,
        byUser,
        recent: recent.slice(0, 20),
      });
    }


    /*
     * 服务端草稿。
     *
     * 前端主存 localStorage，但那是按 origin 隔离的 —— 重启后地址一变
     * （localhost ↔ 127.0.0.1、端口改动、局域网 IP 变化），
     * 浏览器就当成另一个站点，草稿全看不见，用户以为代码丢了。
     *
     * 这两条是兜底：本地没有时从这里恢复；本地有时照样写一份过来。
     */
    /*
     * 提交签名的验证。
     *
     *   单条  GET /api/admin/submissions/:id/verify
     *   批量  GET /api/admin/submissions/verify?limit=50
     *
     * 单条返回该提交的验签结论（ok / legacy / no-key / mismatch）；
     * 批量抽样最近 N 条，返回总数与坏的数量。
     */
    if (action === 'submissions' && parts[2] && parts[3] === 'verify' && method === 'GET') {
      const sub = await getSubmission(parts[2]);
      if (!sub) return sendJson(res, 404, { error: '提交不存在' });

      if (!sub.signature) {
        return sendJson(res, 200, { ok: false, reason: 'legacy', id: sub.id, userId: sub.userId });
      }

      const user = await findUserById(sub.userId);
      const pub = user?.signKey?.public || '';
      const valid = verifyCode(pub, sub.userId, sub.code || '', sub.signedAt || 0, sub.signature);

      return sendJson(res, 200, {
        ok: valid,
        reason: !pub ? 'no-key' : valid ? 'ok' : 'mismatch',
        id: sub.id,
        userId: sub.userId,
        username: user?.username || '',
        signedAt: sub.signedAt || 0,
        codeHash: sub.codeHash || '',
      });
    }


    if (action === 'submissions' && parts[2] === 'verify' && method === 'GET') {
      const limit = Number(url.searchParams.get('limit') || 50);
      const rows = await listSubmissions(limit, { withCode: true, userId: null });

      const checked = [];
      for (const s of rows) {
        if (!s.signature) {
          checked.push({ id: s.id, userId: s.userId, ok: false, reason: 'legacy' });
          continue;
        }
        const user = await findUserById(s.userId).catch(() => null);
        const pub = user?.signKey?.public || '';
        const valid = verifyCode(pub, s.userId, s.code || '', s.signedAt || 0, s.signature);
        checked.push({
          id: s.id,
          userId: s.userId,
          ok: valid,
          reason: !pub ? 'no-key' : valid ? 'ok' : 'mismatch',
        });
      }

      const bad = checked.filter(c => !c.ok);
      return sendJson(res, 200, {
        total: checked.length,
        badCount: bad.length,
        rows: checked,
      });
    }


    if (action === 'submissions' && method === 'GET') {
      const users = await listUsers();
      const names = new Map(users.map(user => [user.id, user.nickname || user.username]));
      const query = (url.searchParams.get('user') || '').trim().toLowerCase();
      const userIds = query ? users.filter(user => [user.nickname, user.username].some(
        value => (value || '').toLowerCase().includes(query)
      )).map(user => user.id) : undefined;
      const filters = {
        ...submissionFilters(url),
        userId: url.searchParams.get('userId') || undefined,
        scope: ['practice','exam'].includes(url.searchParams.get('scope')) ? url.searchParams.get('scope') : undefined,
        userIds,
        result: url.searchParams.get('result'),
      };
      const decorate = row => ({
        ...row,
        nickname: row.userId ? (names.get(row.userId) || '(已删除)') : '匿名',
      });
      const paged = url.searchParams.get('paged') === '1';
      if (paged) {
        const pageSize = Math.max(1, Math.min(100, Math.trunc(Number(url.searchParams.get('limit')) || 50)));
        const page = Math.max(1, Math.trunc(Number(url.searchParams.get('page')) || 1));
        const total = await countSubmissions(filters);
        const totalPages = Math.max(1, Math.ceil(total / pageSize));
        const safePage = Math.min(page, totalPages);
        const rows = await listSubmissions(pageSize, { ...filters, offset: (safePage - 1) * pageSize });
        return sendJson(res, 200, {
          items: rows.map(decorate),
          total,
          page: safePage,
          pageSize,
          totalPages,
        });
      }
      const rows = await listSubmissions(url.searchParams.get('limit') || 50, filters);
      return sendJson(res, 200, rows.map(decorate));
    }
    }
  };
}
