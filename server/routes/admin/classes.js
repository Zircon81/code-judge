/**
 * 由 server/index.js 的 handleApi 按领域拆分而来。
 * 路由匹配顺序、错误文案、状态码与响应封装保持与拆分前一致；共享依赖经 $ctx 注入。
 */
import { requireDanger } from '../../admin-guard.js';

export function createAdminClassesRoutes($ctx) {
  const { loadQuestions, readSubmissions, listClasses, getClass, createClass, updateClass, removeClass, changeMembers, decorate, parseRoster, rosterTemplate, rosterCsv, ensureClassesWithMembers, buildClassAnalytics, register, listUsers, sendJson, sendCsv, readBody, audit } = $ctx;
  /* 文件名日期按服务器本地时区取：toISOString 是 UTC，凌晨导出会差一天 */
  const localStamp = (d = new Date()) => {
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  };
  return async function adminClassesRoutes(req, res, url, parts, route, method, action) {
    {

    /*
     * 班级（管理端）。
     *
     *   GET    /api/admin/classes               全部班级
     *   POST   /api/admin/classes               新建
     *   PATCH  /api/admin/classes/:id           改名 / 备注
     *   DELETE /api/admin/classes/:id           删除
     *   POST   /api/admin/classes/:id/members   批量加人 / 移人 { ids, mode }
     */
    if (action === 'classes') {
      const all = await listUsers();
      const students = all.filter(u => u.role === 'student');

      /* 班级学情：只读聚合，数据来自现有提交记录 */
      if (method === 'GET' && parts[3] === 'analytics') {
        const cls = await getClass(parts[2]);
        if (!cls) return sendJson(res, 404, { error: '班级不存在' });
        const [questions, submissions] = await Promise.all([loadQuestions(), readSubmissions({})]);
        const analytics = buildClassAnalytics({
          classInfo: cls,
          users: all,
          questions,
          submissions,
        });
        try {
          const [{ buildClassPeriod }, { classMaterials }] = await Promise.all([
            import('../../class-analytics.js'),
            import('../../knowledge.js'),
          ]);
          const materials = await classMaterials(cls.id);
          analytics.materials = materials;
          analytics.period = buildClassPeriod({
            classInfo: cls,
            users: all,
            submissions,
            materials,
          });
        } catch {
          analytics.materials = [];
          analytics.period = null;
        }
        return sendJson(res, 200, analytics);
      }

      /* 名单模板：让老师知道要填哪几列 */
      if (method === 'GET' && parts[2] === 'import-template') {
        const stamp = localStamp();
        return sendCsv(res, `学生名单模板_${stamp}.csv`, rosterTemplate());
      }

      /* 导出班级名单：按班级分组，方便对账「谁在哪个班」 */
      if (method === 'GET' && parts[2] === 'export') {
        const stamp = localStamp();
        const cls = await listClasses();
        return sendCsv(res, `班级名单_${stamp}.csv`, rosterCsv(all, cls));
      }

      /*
       * 导入名单。
       *
       * 一次导入同时创建账号和班级 —— CSV 里的「班级」列同名归并，
       * 不存在的班自动建。用户名已存在则跳过，不覆盖已改过的密码。
       */
      if (method === 'POST' && parts[2] === 'import-roster') {
        const body = await readBody(req);
        const text = String(body.csv || body.text || '');

        if (!text.trim()) {
          return sendJson(res, 400, { error: '没有收到名单内容' });
        }

        const { accounts, classes, errors } = parseRoster(text);

        if (!accounts.length && !classes.size) {
          return sendJson(res, 400, { error: errors[0] || '名单里没有有效数据' });
        }

        const DEFAULT_PASSWORD = '12345678';
        const created = [];
        const skipped = [];
        const userByName = new Map();

        for (const acc of accounts) {
          /* 密码留空用默认，不足 8 位也补成默认（避免整批被一个短密码卡死） */
          let pass = acc.password;
          if (!pass || pass.length < 8) pass = DEFAULT_PASSWORD;

          try {
            const u = await register({ username: acc.username, password: pass, nickname: acc.nickname });
            const id = u?.user?.id || u?.id;
            if (id) {
              created.push(acc.username);
              userByName.set(acc.username, { id });
            }
          } catch (err) {
            /* 409 表示已存在，跳过；其它错误也跳过但记录下来 */
            skipped.push({ username: acc.username, error: err.message });
          }
        }

        /* 分班：只对成功创建的账号生效 */
        const { created: newClasses, addedCount } = await ensureClassesWithMembers(
          classes, userByName,
        );

        audit(req, 'roster.import',
          `${accounts.length} 行 · 建 ${created.length} 账号`,
          `新班 ${newClasses.length} · 入班 ${addedCount} 人 · 跳过 ${skipped.length}`,
          errors.length === 0);

        return sendJson(res, 200, {
          ok: true,
          created: created.length,
          skipped,
          newClasses,
          addedCount,
          rowErrors: errors,
          defaultPassword: created.length ? DEFAULT_PASSWORD : '',
        });
      }

      if (method === 'GET' && !parts[2]) {
        const list = await listClasses();
        return sendJson(res, 200, list.map(c => decorate(c, all)));
      }

      if (method === 'POST' && !parts[2]) {
        const body = await readBody(req);
        try {
          const c = await createClass({ ...body, createdBy: req.user.id });
          audit(req, 'class.create', c.name, `${c.members.length} 人`);
          return sendJson(res, 200, decorate(c, all));
        } catch (err) {
          return sendJson(res, err.status || 400, { error: err.message });
        }
      }

      if (method === 'PATCH' && parts[2]) {
        const body = await readBody(req);
        try {
          const c = await updateClass(parts[2], body);
          audit(req, 'class.update', c.name,
            `字段：${Object.keys(body || {}).join(', ') || '无'}`);
          return sendJson(res, 200, decorate(c, all));
        } catch (err) {
          return sendJson(res, err.status || 400, { error: err.message });
        }
      }

      if (method === 'DELETE' && parts[2]) {
        await requireDanger(req, 'classes.delete');
        try {
          const gone = await removeClass(parts[2]);
          audit(req, 'class.delete', gone?.name || parts[2], `${(gone?.members || []).length} 人` + (req.adminReason ? ` · 原因：${req.adminReason}` : ''));
          return sendJson(res, 200, { ok: true, id: parts[2] });
        } catch (err) {
          return sendJson(res, err.status || 400, { error: err.message });
        }
      }

      if (method === 'POST' && parts[2] && parts[3] === 'members') {
        const body = await readBody(req);
        const mode = body.mode === 'remove' ? 'remove' : 'add';

        /*
         * 只让学生进班级。管理员本来就不该被布置作业，
         * 混进名单只会让「全选」多勾几个不相干的人。
         */
        const studentIds = new Set(students.map(u => u.id));
        const ids = (Array.isArray(body.ids) ? body.ids.map(String) : [])
          .filter(id => studentIds.has(id));

        if (!ids.length) {
          return sendJson(res, 400, { error: '没有可加入的学生' });
        }

        try {
          const { item, changed } = await changeMembers(parts[2], ids, mode);
          audit(req, mode === 'add' ? 'class.addMembers' : 'class.removeMembers',
            item.name, `${changed} 人`);
          return sendJson(res, 200, {
            ok: true,
            changed,
            class: decorate(item, all),
          });
        } catch (err) {
          return sendJson(res, err.status || 400, { error: err.message });
        }
      }
    }
    }
  };
}
