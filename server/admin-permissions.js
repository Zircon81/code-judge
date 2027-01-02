/**
 * 管理后台权限模型。
 *
 * 角色 → 权限域（scope）级别：none 不可访问、read 只读、write 可读可写。
 * 路由入口（routes/admin/index.js）按 action 映射到 scope 统一校验；
 * 前端只消费 permissionsFor() 的结果，用来隐藏无权限的导航与按钮。
 *
 * 新增管理能力时：先在 ACTION_SCOPES 里登记 action —— 没登记的一律归 system，
 * 也就是只有管理员能用，避免新接口默认对所有角色敞开。
 */

/** 角色中文名：审计、界面与提示统一从这里取。 */
export const ADMIN_ROLE_LABELS = Object.freeze({
  admin: '管理员',
  teacher: '教师',
  assistant: '助教',
  proctor: '监考员',
  student: '学生',
});

/** 管理端可分配的角色（含学生）。 */
export const ASSIGNABLE_ROLES = Object.freeze(['student', 'admin', 'teacher', 'assistant', 'proctor']);

/** 权限域。 */
export const SCOPES = Object.freeze([
  'overview', 'questions', 'exams', 'classes', 'users', 'security', 'audit', 'ai', 'system',
]);

export const SCOPE_LABELS = Object.freeze({
  overview: '工作台',
  questions: '题库',
  exams: '考试与监考',
  classes: '班级与作业',
  users: '用户',
  security: '安全中心',
  audit: '操作审计',
  ai: 'AI 管理',
  system: '系统与运维',
});

/** 管理员全写；受限角色的只读域用来查名单/看数据，不能改动。 */
const ROLE_SCOPES = Object.freeze({
  admin: Object.freeze({
    overview: 'write', questions: 'write', exams: 'write', classes: 'write', users: 'write',
    security: 'write', audit: 'write', ai: 'write', system: 'write',
  }),
  teacher: Object.freeze({
    overview: 'write', questions: 'write', exams: 'write', classes: 'write', users: 'read', ai: 'write',
  }),
  assistant: Object.freeze({
    overview: 'read', questions: 'read', exams: 'write', classes: 'write', users: 'read',
  }),
  proctor: Object.freeze({
    overview: 'read', exams: 'write',
  }),
  student: Object.freeze({}),
});

/**
 * action（/api/admin/<action> 的 action 段）→ scope。
 * 没有登记的 action 落入 system（仅管理员），宁可多拦也不放过。
 */
const ACTION_SCOPES = Object.freeze({
  permissions: 'overview',
  overview: 'overview',
  leaderboard: 'overview',
  submissions: 'overview',
  trace: 'overview',
  watermark: 'overview',
  'exam-summary': 'overview',
  'class-draft': 'overview',
  events: 'overview',
  dashboard: 'overview',

  questions: 'questions',
  solutions: 'questions',
  quality: 'questions',

  exams: 'exams',
  templates: 'exams',
  tasks: 'exams',
  'judge-jobs': 'exams',
  'proctor-review': 'exams',

  assignments: 'classes',
  classes: 'classes',

  users: 'users',

  security: 'security',
  'security-lookup': 'security',

  audit: 'audit',

  'ai-usage': 'ai',
  'ai-dashboard': 'ai',
  'ai-eval-batches': 'ai',
  'ai-quota': 'ai',

  system: 'system',
  backup: 'system',
  backups: 'system',
  restore: 'system',
  integrity: 'system',
  'judge-status': 'system',
  'judge-lab': 'system',
  location: 'system',
  config: 'system',
});

/** 前端视图 → 可见所需 scope。 */
export const VIEW_SCOPES = Object.freeze({
  overview: 'overview',
  ranking: 'overview',
  dashboard: 'overview',
  submissions: 'overview',
  watermark: 'overview',
  events: 'overview',
  questions: 'questions',
  edit: 'questions',
  import: 'questions',
  knowledge: 'questions',
  quality: 'questions',
  publish: 'exams',
  exams: 'exams',
  proctor: 'exams',
  scheduler: 'exams',
  assignments: 'classes',
  classes: 'classes',
  users: 'users',
  audit: 'audit',
  security: 'security',
  system: 'system',
});

/** 监考员可以做的写操作：监考动作（提醒/冻结/恢复…）与异常线索的复核结论；不能发布/删除考试。 */
function proctorWriteAllowed(action, method, parts) {
  if (action === 'proctor-review') return method === 'POST' && !parts[2];
  if (action !== 'exams' || method !== 'POST') return false;
  return parts[3] === 'conduct';
}

export function roleLabelOf(role) {
  return ADMIN_ROLE_LABELS[role] || String(role || '?');
}

export function scopeOf(action) {
  return ACTION_SCOPES[action] || 'system';
}

/**
 * 某个角色对某个 scope 的级别：none / read / write。
 * 未登记的角色一律 none。
 */
export function levelOf(role, scope) {
  if (role === 'admin') return 'write';
  return ROLE_SCOPES[role]?.[scope] || 'none';
}

/** 是否属于可进入后台的员工角色。 */
export function isStaffRole(role) {
  return SCOPES.some(scope => levelOf(role, scope) !== 'none');
}

/**
 * 路由级权限判定。
 *
 * @returns {{ok:true, scope:string}|{ok:false, status:number, error:string}}
 */
export function canAdmin(user, action, method, parts = []) {
  if (!user) return { ok: false, status: 401, error: '未登录' };
  const role = user.role;
  if (role === 'admin') return { ok: true, scope: 'all' };

  if (!isStaffRole(role)) {
    return { ok: false, status: 403, error: '需要管理员权限' };
  }

  const scope = scopeOf(action);
  const level = levelOf(role, scope);
  if (level === 'none') {
    return {
      ok: false,
      status: 403,
      error: `当前角色（${roleLabelOf(role)}）无权访问${SCOPE_LABELS[scope] || scope}模块`,
    };
  }

  const read = method === 'GET' || method === 'HEAD' || method === 'OPTIONS';
  if (!read) {
    /*
     * 事件已读 / 清空阅读状态属于个人读操作：只读角色也可以标记已读；
     * `events/clear` 在路由内单独限制为管理员。
     */
    const personalRead = action === 'events' && parts[2] === 'read';
    if (level !== 'write' && !personalRead) {
      return {
        ok: false,
        status: 403,
        error: `当前角色（${roleLabelOf(role)}）对${SCOPE_LABELS[scope] || scope}仅有查看权限`,
      };
    }
    if (role === 'proctor' && !proctorWriteAllowed(action, method, parts)) {
      return { ok: false, status: 403, error: '监考员仅可执行监考相关操作' };
    }
  }
  return { ok: true, scope };
}

/**
 * 前端可见能力描述。
 * views 是可见视图列表；scopes 给出每个域的级别，前端据此隐藏按钮。
 */
export function permissionsFor(user) {
  const role = user?.role || '';
  const scopes = {};
  for (const scope of SCOPES) scopes[scope] = levelOf(role, scope);
  const views = role === 'admin'
    ? Object.keys(VIEW_SCOPES)
    : Object.keys(VIEW_SCOPES).filter(view => scopes[VIEW_SCOPES[view]] !== 'none');
  return {
    role,
    roleLabel: roleLabelOf(role),
    super: !!user?.super || role === 'admin',
    staff: isStaffRole(role),
    scopes,
    views,
  };
}
