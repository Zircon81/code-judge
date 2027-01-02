/**
 * 由 server/index.js 的 handleApi 按领域拆分而来。
 * 路由匹配顺序、错误文案、状态码与响应封装保持与拆分前一致；共享依赖经 $ctx 注入。
 */
import { ASSIGNABLE_ROLES } from '../../admin-permissions.js';
import { requireDanger } from '../../admin-guard.js';
import { anonymizeAccount, exportUserData } from '../../privacy.js';

export function createAdminUsersRoutes($ctx) {
  const { listClasses, classesOfUser, pruneMember, listUsers, setRole, removeUser, resetPassword, sendJson, readBody, roleLabel, audit } = $ctx;
  return async function adminUsersRoutes(req, res, url, parts, route, method, action) {
    {

    /* 管理员代导出个人数据 / 代注销（匿名化保留成绩） */
    if (action === 'users' && parts[2] && parts[3] === 'export' && method === 'GET') {
      if (req.user?.role !== 'admin') return sendJson(res, 403, { error: '仅管理员可导出他人数据' });
      try {
        const data = await exportUserData(parts[2]);
        audit(req, 'user.privacy.export', data.profile?.username || parts[2], '管理员代导出个人数据');
        return sendJson(res, 200, data);
      } catch (err) {
        return sendJson(res, err.status || 400, { error: err.message });
      }
    }

    if (action === 'users' && parts[2] && parts[3] === 'anonymize' && method === 'POST') {
      await requireDanger(req, 'users.anonymize');
      const target = (await listUsers()).find(u => u.id === parts[2]);
      if (!target) return sendJson(res, 404, { error: '用户不存在' });
      try {
        const result = await anonymizeAccount(parts[2]);
        audit(req, 'user.privacy.anonymize', target.username,
          '管理员注销并匿名化（保留成绩）' + (req.adminReason ? ` · 原因：${req.adminReason}` : ''));
        return sendJson(res, 200, { ok: true, ...result });
      } catch (err) {
        audit(req, 'user.privacy.anonymize', target.username, err.message, false);
        return sendJson(res, err.status || 400, { error: err.message });
      }
    }

    if (action === 'users' && method === 'GET') {
      const users = await listUsers();

      /*
       * 给每个用户附上所属班级。
       *
       * 一次读全部班级、构造成「userId → 班级列表」的映射，
       * 而不是对每个用户都调 classesOfUser —— 那样会读 N 次班级文件。
       *
       * 附的是 `{ id, name }`，前端只用来显示「属于哪些班」。
       */
      try {
        const cls = await listClasses();
        const byUser = new Map();
        for (const c of cls) {
          for (const uid of c.members || []) {
            if (!byUser.has(uid)) byUser.set(uid, []);
            byUser.get(uid).push({ id: c.id, name: c.name });
          }
        }
        for (const u of users) {
          u.classes = byUser.get(u.id) || [];
        }
      } catch { /* 班级表读不到时字段为空数组，不该影响用户列表 */ }

      /* 服务端分页与检索（paged=1 或带 page 参数时）；默认仍返回完整数组兼容旧调用 */
      const paged = url.searchParams.get('paged') === '1' || url.searchParams.has('page');
      if (!paged) return sendJson(res, 200, users);

      const qtext = (url.searchParams.get('q') || '').trim().toLowerCase();
      const role = (url.searchParams.get('role') || '').trim();
      const classId = (url.searchParams.get('classId') || '').trim();
      const active = (url.searchParams.get('active') || '').trim();
      const sort = (url.searchParams.get('sort') || 'createdAtDesc').trim();
      const pageSize = Math.max(1, Math.min(100, Math.trunc(Number(url.searchParams.get('pageSize')) || 20)));
      const page = Math.max(1, Math.trunc(Number(url.searchParams.get('page')) || 1));
      const week = Date.now() - 7 * 86400000;

      let filtered = users.filter(u => {
        if (qtext && !`${u.nickname || ''} ${u.username || ''}`.toLowerCase().includes(qtext)) return false;
        if (role && u.role !== role) return false;
        if (classId === '-') {
          if (u.role !== 'student' || (u.classes && u.classes.length)) return false;
        } else if (classId && !(u.classes || []).some(c => c.id === classId)) return false;
        if (active === 'week' && !(u.lastLoginAt >= week)) return false;
        if (active === 'never' && u.lastLoginAt) return false;
        return true;
      });
      const sorters = {
        createdAtDesc: (a, b) => (b.createdAt || 0) - (a.createdAt || 0),
        createdAt: (a, b) => (b.createdAt || 0) - (a.createdAt || 0),
        lastLoginAt: (a, b) => (b.lastLoginAt || 0) - (a.lastLoginAt || 0),
        username: (a, b) => String(a.username || '').localeCompare(String(b.username || '')),
      };
      filtered = filtered.slice().sort(sorters[sort] || sorters.createdAtDesc);
      const total = filtered.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const safePage = Math.min(page, totalPages);
      return sendJson(res, 200, {
        items: filtered.slice((safePage - 1) * pageSize, safePage * pageSize),
        total,
        page: safePage,
        pageSize,
        totalPages,
        summary: {
          total: users.length,
          students: users.filter(u => u.role === 'student').length,
          week: users.filter(u => u.lastLoginAt >= week).length,
          never: users.filter(u => !u.lastLoginAt).length,
        },
      });
    }


    /*
     * 批量改角色：POST /api/admin/users/bulk { ids: [], role }
     *
     * 必须排在 `users/:id` 那几条**之前**，否则 `bulk` 会被当成一个用户 id
     * 去查 —— 和之前 `exams/export` 被当 id 是同一类问题。
     *
     * 逐个调 setRole 而不是自己批量写盘：那条路里有「不能降级最后一个
     * 管理员」的保护，绕过它就等于把校验也绕过了。
     * 单个失败不影响其它，最后把失败列表回给前端。
     */
    if (action === 'users' && parts[2] === 'bulk' && method === 'POST') {
      const body = await readBody(req);
      const ids = Array.isArray(body.ids) ? body.ids.map(String) : [];
      const role = String(body.role || '');

      if (!ids.length) return sendJson(res, 400, { error: '没有选中用户' });
      if (!ASSIGNABLE_ROLES.includes(role)) {
        return sendJson(res, 400, { error: '角色只能是 ' + ASSIGNABLE_ROLES.join(' / ') });
      }
      await requireDanger(req, 'users.role');

      const users = await listUsers();
      const done = [];
      const failed = [];

      for (const id of ids) {
        const target = users.find(u => u.id === id);
        /* 不改自己的角色：降级之后可能连后台都进不来了 */
        if (id === req.user.id) {
          failed.push({ id, name: target?.username || id, error: '不能修改自己的角色' });
          continue;
        }
        /* 超管不参与批量 —— setRole 也会拒，但提前挡能给出更明确的文案 */
        if (target?.super) {
          failed.push({ id, name: target.username, error: '超级管理员不可修改' });
          continue;
        }
        try {
          await setRole(id, role);
          done.push(target?.username || id);
        } catch (err) {
          failed.push({ id, name: target?.username || id, error: err.message });
        }
      }

      audit(req, 'user.bulkRole', `${ids.length} 人 → ${roleLabel(role)}`,
        `成功 ${done.length} · 失败 ${failed.length}`,
        failed.length === 0);

      return sendJson(res, 200, { ok: true, done: done.length, failed });
    }


    /*
     * 批量删除用户：POST /api/admin/users/bulk-delete { ids: [] }
     *
     * 比改角色危险得多 —— 账号一删，那个人的提交记录就成了孤儿
     * （列表里显示「(已删除)」），所以：
     *   · 不删自己
     *   · 不删最后一个管理员（removeUser 里本来就有这道保护）
     *   · 逐个删，失败不影响其它，把失败原因回给前端
     */
    if (action === 'users' && parts[2] === 'bulk-delete' && method === 'POST') {
      const body = await readBody(req);
      const ids = Array.isArray(body.ids) ? body.ids.map(String) : [];

      if (!ids.length) return sendJson(res, 400, { error: '没有选中用户' });

      await requireDanger(req, 'users.bulk-delete');

      const users = await listUsers();
      const admins = users.filter(u => u.role === 'admin');

      const done = [];
      const failed = [];

      for (const id of ids) {
        const target = users.find(u => u.id === id);

        if (id === req.user.id) {
          failed.push({ id, name: target?.username || id, error: '不能删除自己' });
          continue;
        }

        /* 超管不可删 —— 提前挡，报「超级管理员不可删除」而不是内部那条 */
        if (target?.super) {
          failed.push({ id, name: target.username, error: '超级管理员不可删除' });
          continue;
        }

        /*
         * 提前挡一次「删掉最后一个管理员」。
         *
         * removeUser 内部也会拦，但它是按「删完还剩几个」判断的 ——
         * 批量删三个管理员时，第 2 个就会被拦（剩 1 个），
         * 报出来的错是「至少保留一个管理员」，看不出是第几个出的问题。
         */
        const isLastAdmin = target?.role === 'admin' && admins.length <= 1;
        if (isLastAdmin) {
          failed.push({ id, name: target?.username || id, error: '这是最后一个管理员' });
          continue;
        }

        try {
          await removeUser(id);
          /* 从所有班级里摘掉 —— 不然班级人数会虚高，作业名单里多出空号 */
          await pruneMember(id).catch(() => null);
          done.push(target?.username || id);
          /* 删掉一个管理员后，计数要跟着减，否则后面几个会被误判 */
          if (target?.role === 'admin') {
            const at = admins.findIndex(u => u.id === id);
            if (at >= 0) admins.splice(at, 1);
          }
        } catch (err) {
          failed.push({ id, name: target?.username || id, error: err.message });
        }
      }

      audit(req, 'user.bulkDelete', `${ids.length} 人`,
        `成功 ${done.length} · 失败 ${failed.length}`,
        failed.length === 0);

      return sendJson(res, 200, { ok: true, done: done.length, failed });
    }


    if (action === 'users' && parts[3] === 'role' && method === 'POST') {
      const body = await readBody(req);
      const before = (await listUsers()).find(u => u.id === parts[2]);
      await requireDanger(req, 'users.role');
      const user = await setRole(parts[2], body.role);
      audit(req, 'user.role', user?.username || parts[2],
        `${roleLabel(before?.role)} → ${roleLabel(body.role)}`);
      return sendJson(res, 200, user);
    }


    // 临时口令只在重置成功的响应中交给管理员。
    if (action === 'users' && parts[2] && parts[3] === 'password' && method === 'POST') {
      try {
        await requireDanger(req, 'users.password');
        const reset = await resetPassword(parts[2]);
        audit(req, 'user.password', reset.user.username, '签发临时重置口令');
        return sendJson(res, 200, { ok: true, ...reset });
      } catch (err) {
        audit(req, 'user.password', parts[2], err.message, false);
        return sendJson(res, err.status || 400, {
          error: err.message,
          ...(err.code ? { code: err.code, danger: err.danger } : {}),
        });
      }
    }


    if (action === 'users' && parts[2] && method === 'DELETE') {
      /* 危险操作：确认词 + 原因 + 管理员密码，校验不过不查库、不删除 */
      await requireDanger(req, 'users.delete');
      /*
       * 删人之前先把名字取出来 —— 删完就查不到了，
       * 而审计里最有用的恰恰是「删掉的是谁」。
       */
      const gone = (await listUsers()).find(u => u.id === parts[2]);
      try {
        await removeUser(parts[2]);
        /* 顺手从班级成员表里摘掉，避免留下对不上号的幽灵 id */
        await pruneMember(parts[2]).catch(() => null);
      } catch (err) {
        audit(req, 'user.delete', gone?.username || parts[2], err.message, false);
        throw err;
      }
      audit(req, 'user.delete', gone?.username || parts[2],
        (gone ? `角色 ${roleLabel(gone.role)}` : '') + (req.adminReason ? ` · 原因：${req.adminReason}` : ''));
      return sendJson(res, 200, { ok: true });
    }
    }
  };
}
