/**
 * 由 server/index.js 的 handleApi 按领域拆分而来。
 * 路由匹配顺序、错误文案、状态码与响应封装保持与拆分前一致；共享依赖经 $ctx 注入。
 */
import { clientConfig } from '../config.js';
import { getTotpStatus, beginTotpSetup, enableTotp, disableTotp } from '../auth.js';

export function createSystemRoutes($ctx) {
  const { detectPython, limitSummary, availableLanguages, isolationInfo, loadQuestions, publicKeyPem, establishSession, dropSession, classesOfUser, register, login, revokeSession, countUsers, updateNickname, changePassword, listSessions, kickSession, sendJson, clearSessionCookie, sendText, readBody, clientIp, audit, pwaNetworkInfo, networkCors } = $ctx;
  return async function systemRoutes(req, res, url, parts, route, method, action) {
    {

  if(route==='pwa-network'&&(method==='GET'||method==='OPTIONS')){
    const origin=req.headers.origin||'';const headers=networkCors(origin);
    if(method==='OPTIONS'){if(!headers)return sendText(res,403,'Forbidden');res.writeHead(204,headers);res.end();return;}
    res.__noSeal=true;
    return sendJson(res,200,pwaNetworkInfo(),headers||{});
  }

  // 下发给前端的运行时参数（与页面注入同一份，均为非敏感项）
  if (route === 'config' && method === 'GET') {
    return sendJson(res, 200, clientConfig());
  }

  // 可用语言：前端据此决定下拉里放哪些、哪些置灰
  if (route === 'languages' && method === 'GET') {
    const list = await availableLanguages();
    return sendJson(res, 200, { languages: list });
  }


  if (route === 'health') {
    const py = await detectPython();

    // 前端用隔离方式区分容器、作业对象与 Python 进程内沙箱。
    const iso = await isolationInfo();

    /*
     * 健康检查公开面最小化：只保留登录页/编辑器启动判断所必需的
     * 「是否可用 Python、客户端限制、隔离方式标签」。
     * 版本号、解释器路径、题目数量等指纹信息仅对已登录管理员返回，
     * 避免未认证访问者借此枚举服务器环境。
     */
    const base = {
      ok: true,
      python: py ? true : null,
      limits: limitSummary(),
      isolation: { kind: iso.kind, label: iso.label },
    };
    if (req.user?.role === 'admin') {
      return sendJson(res, 200, {
        ...base,
        pythonVersion: py ? py.version : null,
        pythonCmd: py ? py.cmd : null,
        questions: (await loadQuestions()).length,
        node: process.version,
        isolation: iso,
      });
    }
    return sendJson(res, 200, base);
  }


  // 校区位置与天气（公开只读，未配置时返回 { configured:false }）
  if (route === 'location' && method === 'GET') {
    try {
      const mod = await import('../campus-location.js');
      return sendJson(res, 200, await mod.publicCampusInfo());
    } catch {
      return sendJson(res, 200, { configured: false });
    }
  }

  /* ---------------- 认证（不需要登录） ---------------- */

  /*
   * 信封加密的两个引导端点。
   *
   * 它们本身必须是明文的：客户端还没拿到会话密钥，加不了密。
   * 但内容不敏感 —— 公钥本来就是公开的，握手响应里只有一个
   * 随机会话 id（没有密钥本身）。
   */
  if (route === 'crypto') {
    const action = parts[1];

    /* 公钥：客户端用它包自己的会话密钥 */
    if (action === 'pubkey' && method === 'GET') {
      res.__noSeal = true;
      return sendJson(res, 200, {
        /* PEM 转成浏览器能 importKey 的格式由前端做，这里给原文 */
        pem: publicKeyPem(),
        alg: 'RSA-OAEP-256',
        /* 提示前端用哪种对称算法，将来换算法时不用两边同时改 */
        sym: 'AES-256-GCM',
      });
    }

    /* 握手：客户端送来 RSA-OAEP 包好的会话密钥 */
    if (action === 'handshake' && method === 'POST') {
      res.__noSeal = true;
      const body = await readBody(req);

      /* 此时 readBody 还没解密能力（没会话），body 就是明文的 { wrapped } */
      const wrapped = String(body?.wrapped || body?.sealed?.wrapped || '');
      if (!wrapped) return sendJson(res, 400, { error: '缺少会话密钥' });

      const session2 = establishSession(wrapped, req.user?.id || '');
      if (!session2) {
        return sendJson(res, 400, { error: '会话密钥无效（公钥不匹配或格式错误）' });
      }

      return sendJson(res, 200, { id: session2.id });
    }

    /* 作废会话（退出登录时调） */
    if (action === 'bye' && method === 'POST') {
      res.__noSeal = true;
      dropSession(req.headers['x-seal-id'] || '');
      return sendJson(res, 200, { ok: true });
    }
  }


  /*
   * 会话环境遥测：登录后上报浏览器环境与行为信号（操控/远程检测）。
   * 命中硬操控信号或高风险时撤销当前会话并锁定账号，返回 403 与 logout 提示。
   */
  if (route === 'security' && parts[1] === 'telemetry' && method === 'POST') {
    if (!req.user) return sendJson(res, 401, { error: '请先登录', needLogin: true });
    const body = await readBody(req);
    try {
      const { handleTelemetry } = await import('../security.js');
      const result = await handleTelemetry({
        userId: req.user.id,
        username: req.user.nickname || req.user.username,
        ip: clientIp(req),
        ua: String(req.headers['user-agent'] || ''),
        headers: req.headers,
        signals: body.clientSignals ?? body.signals ?? null,
        trustProxy: process.env.TRUST_PROXY === '1',
        context: typeof body.context === 'string' ? body.context.slice(0, 30) : 'app',
      });
      if (result.blocked) {
        await revokeSession(req.user.id, req.sessionId);
        return sendJson(res, 403, {
          error: result.message,
          code: result.code || 'AUTOMATION_DETECTED',
          logout: true,
          flags: result.flags,
          until: result.until,
        });
      }
      return sendJson(res, 200, result);
    } catch (err) {
      return sendJson(res, err.status || 400, { error: err.message });
    }
  }

  /* ---------------- 隐私：个人数据导出与账号注销 ---------------- */
  if (route === 'privacy') {
    const action = parts[1] || '';
    if (!req.user) return sendJson(res, 401, { error: '请先登录', needLogin: true });
    if (action === 'export' && method === 'GET') {
      try {
        const { exportUserData } = await import('../privacy.js');
        const data = await exportUserData(req.user.id);
        audit(req, 'privacy.export', req.user.username, `导出个人数据（提交 ${data.submissions.length} 条 · 对话 ${data.aiChats.length} 条）`);
        return sendJson(res, 200, data);
      } catch (err) {
        return sendJson(res, err.status || 500, { error: err.message || '导出失败' });
      }
    }
    if (action === 'delete' && method === 'POST') {
      const body = await readBody(req);
      try {
        const { confirmAccountDeletion, anonymizeAccount } = await import('../privacy.js');
        await confirmAccountDeletion(req.user.id, { password: body?.password, confirm: body?.confirm });
        const username = req.user.username;
        const result = await anonymizeAccount(req.user.id);
        audit(req, 'privacy.delete', username, '本人注销账号（匿名化保留成绩）');
        return sendJson(res, 200, { ok: true, anonymized: true, removed: result.removed }, {
          'Set-Cookie': clearSessionCookie(),
        });
      } catch (err) {
        audit(req, 'privacy.delete', req.user?.username || '', err.message, false);
        return sendJson(res, err.status || 400, {
          error: err.message,
          ...(err.code ? { code: err.code } : {}),
          ...(err.retryAfterMs ? { retryAfterMs: err.retryAfterMs } : {}),
        });
      }
    }
    return sendJson(res, 404, { error: '未知的隐私接口' });
  }

  if (route === 'auth') {
    const action = parts[1];

    if (action === 'register' && method === 'POST') {
      const body = await readBody(req);
      try {
        const session = await register({
          username: body.username,
          password: body.password,
          // 留空就自动用用户名，注册表单里不是必填
          nickname: body.nickname,
          /*
           * 注册也会建会话。不传设备信息的话，这条会话在「在线设备」里
           * 显示成「未知设备」—— 用户看不出那是自己刚注册的那一台。
           */
          device: { ip: clientIp(req), ua: String(req.headers['user-agent'] || '') },
          ip: clientIp(req),
          ua: String(req.headers['user-agent'] || ''),
          headers: req.headers,
          signals: body.clientSignals ?? body.signals ?? null,
          remember: body.remember === true,
        });
        return sendJson(res, 200, session, { 'Set-Cookie': clearSessionCookie() });
      } catch (err) {
        return sendJson(res, err.status || 400, {
          error: err.message,
          ...(err.code ? { code: err.code } : {}),
          ...(err.retryAfterMs ? { retryAfterMs: err.retryAfterMs } : {}),
        });
      }
    }

    if (action === 'login' && method === 'POST') {
      const body = await readBody(req);
      try {
        const session = await login({
          username: body.username,
          password: body.password,
          newPassword: body.newPassword,
          ip: clientIp(req),
          /* 设备标识：用于会话列表显示、异常登录检测与会话漂移校验 */
          ua: String(req.headers['user-agent'] || ''),
          remember: body.remember === true,
          /* 异常登录反制：中等风险时要求提交一次性安全验证答案 */
          challengeToken: typeof body.challengeToken === 'string' ? body.challengeToken : '',
          challengeAnswer: body.challengeAnswer == null ? '' : String(body.challengeAnswer),
          /* 超级管理员两步验证：6 位动态码或一次性恢复码 */
          totpCode: body.totpCode == null ? '' : String(body.totpCode),
          recoveryCode: body.recoveryCode == null ? '' : String(body.recoveryCode),
          /* 代理头检测、精确地址与客户端环境信号（操控/远程检测） */
          headers: req.headers,
          signals: body.clientSignals ?? body.signals ?? null,
          trustProxy: process.env.TRUST_PROXY === '1',
        });
        return sendJson(res, 200, session, { 'Set-Cookie': clearSessionCookie() });
      } catch (err) {
        return sendJson(res, err.status || 400, {
          error: err.message,
          ...(err.code ? { code: err.code } : {}),
          ...(err.retryAfterMs ? { retryAfterMs: err.retryAfterMs } : {}),
          ...(err.challenge ? { challenge: err.challenge } : {}),
          ...(Array.isArray(err.reasons) && err.reasons.length ? { reasons: err.reasons } : {}),
        });
      }
    }

    if (action === 'logout' && method === 'POST') {
      if (req.user) await revokeSession(req.user.id, req.sessionId);
      return sendJson(res, 200, { ok: true }, {
        'Set-Cookie': clearSessionCookie(),
      });
    }

    /*
     * 改昵称。
     *
     * 用户名不提供修改入口 —— 它是登录凭据，也是提交记录、考试成绩
     * 的关联键，改了之后历史数据会全部对不上。
     *
     * 昵称一个月只能改一次：排行榜上天天变名字，同学认不出谁是谁。
     * 被拒时返回剩余天数，让前端能直接显示「还需 N 天」。
     */
    /*
     * 改密码（用户自己）。
     *
     *   POST /api/auth/password  { oldPassword, newPassword }
     *
     * 必须验旧密码 —— 光有登录态不够，否则别人趁你离开电脑
     * 就能把密码改掉、把你锁在外面。
     *
     * 「重置密码」不在前台提供：那是管理员的事，见
     * /api/admin/users/:id/password。
     */
    if (action === 'password' && method === 'POST') {
      if (!req.user) return sendJson(res, 401, { error: '请先登录' });
      const body = await readBody(req);
      try {
        const session = await changePassword({
          userId: req.user.id,
          sessionId: req.sessionId,
          oldPassword: body.oldPassword,
          newPassword: body.newPassword,
          /* 改密码会重签会话，同样要带设备信息 */
          device: { ip: clientIp(req), ua: String(req.headers['user-agent'] || '') },
        });
        return sendJson(res, 200, { ok: true, ...session });
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
    }

    if (action === 'nickname' && method === 'POST') {
      if (!req.user) return sendJson(res, 401, { error: '请先登录' });
      const body = await readBody(req);
      try {
        const user = await updateNickname({
          userId: req.user.id,
          nickname: body.nickname,
        });
        return sendJson(res, 200, { ok: true, user });
      } catch (err) {
        return sendJson(res, err.status || 400, {
          error: err.message,
          ...(err.days ? { days: err.days } : {}),
        });
      }
    }

    /*
     * 在线设备。
     *
     *   GET  /api/auth/sessions           我有哪些设备在线
     *   POST /api/auth/sessions/:shortId  踢掉某一台
     *
     * 上限由 auth.js 的 MAX_SESSIONS 控制，超了自动踢最旧的；
     * 这里是让用户自己管理「我现在在用哪几台」。
     */
    if (action === 'totp' && method === 'GET') {
      if (!req.user) return sendJson(res, 401, { error: '请先登录' });
      try {
        return sendJson(res, 200, await getTotpStatus(req.user.id));
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
    }

    if (action === 'totp' && method === 'POST') {
      if (!req.user) return sendJson(res, 401, { error: '请先登录' });
      const body = await readBody(req);
      const act = String(body?.action || 'setup');
      try {
        if (act === 'setup') {
          const setup = await beginTotpSetup(req.user.id);
          audit(req, 'user.totp.setup', req.user.username, '生成两步验证绑定密钥');
          return sendJson(res, 200, setup);
        }
        if (act === 'enable') {
          const enabled = await enableTotp(req.user.id, body?.code);
          audit(req, 'user.totp.enable', req.user.username, '开启超级管理员两步验证');
          return sendJson(res, 200, enabled);
        }
        if (act === 'disable') {
          const disabled = await disableTotp(req.user.id, { code: body?.code, recoveryCode: body?.recoveryCode });
          audit(req, 'user.totp.disable', req.user.username, '关闭超级管理员两步验证');
          return sendJson(res, 200, disabled);
        }
        return sendJson(res, 400, { error: '未知的两步验证操作' });
      } catch (err) {
        return sendJson(res, err.status || 400, {
          error: err.message,
          ...(err.code ? { code: err.code } : {}),
        });
      }
    }

    if (action === 'sessions' && method === 'GET') {
      const rows = await listSessions(req.user.id, req.sessionId);
      return sendJson(res, 200, { rows, max: 3 });
    }

    if (action === 'sessions' && parts[2] && method === 'POST') {
      try {
        await kickSession(req.user.id, parts[2], req.sessionId);
        audit(req, 'user.kickSession', req.user.username, `会话 ${parts[2]}`);
        return sendJson(res, 200, { ok: true });
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
    }

    if (action === 'me' && method === 'GET') {
      /*
       * 顺带带上「我属于哪些班」。
       *
       * 学生自己需要知道这个 —— 作业按班级布置之后，
       * 「为什么我看不到那份作业」和「我到底在哪个班」是同一个问题的两面。
       *
       * 管理员不返回（他不在任何班，查了也是空数组），省一次文件读。
       */
      let classes = [];
      if (req.user && req.user.role !== 'admin') {
        try {
          classes = (await classesOfUser(req.user.id))
            .map(c => ({ id: c.id, name: c.name }));
        } catch { /* 班级表读不到不该影响登录 */ }
      }

      return sendJson(res, 200, {
        user: req.user ? { ...req.user, classes } : null,
        userCount: await countUsers(),
      });
    }

    return sendJson(res, 404, { error: '未知的认证接口' });
  }
    }
  };
}
