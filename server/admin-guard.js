/**
 * 管理后台危险操作保护。
 *
 * 高风险写操作（删用户、改角色、重置密码、改安全策略、恢复备份、重签清单…）
 * 必须在请求头里带上二次确认信息：
 *   X-Admin-Confirm   确认词（与服务端约定，前端弹层自动提示）
 *   X-Admin-Reason    操作原因（URL 编码，≥2 个字符）
 *   X-Admin-Password  当前管理员密码（仅高风险操作要求）
 *
 * 为什么走请求头：各路由处理函数已经消费过请求体，入口再读一次流只能拿到空对象。
 * 校验失败抛错：缺信息返回 403 + code=ADMIN_CONFIRM_REQUIRED，
 * 密码/原因不对返回 403 + code=ADMIN_CONFIRM_INVALID；
 * 前端 api 层捕获后弹出统一确认框，补上请求头自动重试一次。
 */
import { verifyUserPassword } from './auth.js';
import { ADMIN_GUARD } from './config.js';

/**
 * 危险操作密码二次确认的失败限速。
 *
 * 每次危险操作路由都需要管理员重输密码，若不限速，拿到一个有效管理员
 * 会话的人可以在这里无限次试密码（绕过登录入口的失败锁定）。这里按
 * 管理员 id 统计连续失败次数，达到上限后在冷却期内直接拒绝，成功即清零。
 */
const passwordFails = new Map(); // userId → { fails, lockedUntil }

function lockState(userId, now = Date.now()) {
  const item = passwordFails.get(String(userId || ''));
  if (!item) return { fails: 0, lockedUntil: 0 };
  if (item.lockedUntil && item.lockedUntil <= now) {
    passwordFails.delete(String(userId || ''));
    return { fails: 0, lockedUntil: 0 };
  }
  return item;
}

function notePasswordFail(userId) {
  const key = String(userId || '');
  const now = Date.now();
  const item = lockState(key, now);
  item.fails += 1;
  if (item.fails >= ADMIN_GUARD.passwordMaxFails) {
    item.lockedUntil = now + ADMIN_GUARD.passwordLockMs;
  }
  passwordFails.set(key, item);
}

function clearPasswordFails(userId) {
  passwordFails.delete(String(userId || ''));
}

export const DANGER_POLICIES = Object.freeze({
  'users.delete': Object.freeze({ label: '删除用户', word: 'DELETE', reason: true, password: true }),
  'users.bulk-delete': Object.freeze({ label: '批量删除用户', word: 'DELETE', reason: true, password: true }),
  'users.anonymize': Object.freeze({ label: '注销并匿名化用户', word: 'ANONYMIZE', reason: true, password: true }),
  'users.role': Object.freeze({ label: '修改用户角色', word: 'ROLE', reason: true, password: true }),
  'users.password': Object.freeze({ label: '重置用户密码', word: 'RESET', reason: false, password: true }),
  'security.policy': Object.freeze({ label: '修改安全策略', word: 'POLICY', reason: true, password: true }),
  'restore.apply': Object.freeze({ label: '恢复数据备份', word: 'RESTORE', reason: true, password: true }),
  'integrity.resign': Object.freeze({ label: '重签题库清单', word: 'RESIGN', reason: true, password: true }),
  'exams.delete': Object.freeze({ label: '删除考试', word: 'DELETE', reason: true, password: false }),
  'classes.delete': Object.freeze({ label: '删除班级', word: 'DELETE', reason: true, password: false }),
  'events.clear': Object.freeze({ label: '清空事件中心', word: 'CLEAR', reason: true, password: true }),
});

function dangerInfo(kind, policy) {
  return { kind, label: policy.label, word: policy.word, reason: policy.reason, password: policy.password };
}

function fail(policy, kind, message, code = 'ADMIN_CONFIRM_REQUIRED', status = 403) {
  return Object.assign(new Error(message), {
    status,
    code,
    danger: dangerInfo(kind, policy),
  });
}

function headerOf(req, name) {
  const raw = req.headers?.[name];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === 'string' ? value : '';
}

function decodeReason(raw) {
  try { return decodeURIComponent(raw).trim(); } catch { return raw.trim(); }
}

/**
 * 校验危险操作的二次确认。
 *
 * @param {object} req 已通过管理员鉴权的请求（req.user 必须是管理员，受限角色不能执行这些操作）
 * @param {string} kind DANGER_POLICIES 的键
 * @returns {Promise<{reason:string}>}
 * @throws {Error} 缺少/错误的确认信息（带 code 与 danger 描述）
 */
export async function requireDanger(req, kind) {
  const policy = DANGER_POLICIES[kind];
  if (!policy) return { reason: '' };

  const confirm = headerOf(req, 'x-admin-confirm').trim().toUpperCase();
  const reason = decodeReason(headerOf(req, 'x-admin-reason'));
  const password = headerOf(req, 'x-admin-password');

  if (!confirm) {
    throw fail(policy, kind, `「${policy.label}」需要二次确认，请填写确认词${policy.reason ? '与操作原因' : ''}`);
  }
  if (confirm !== policy.word) {
    throw fail(policy, kind, `确认词不正确，应输入 ${policy.word}`, 'ADMIN_CONFIRM_INVALID');
  }
  if (policy.reason && reason.length < 2) {
    throw fail(policy, kind, '请填写至少 2 个字的操作原因', 'ADMIN_CONFIRM_INVALID');
  }
  if (policy.password) {
    if (!password) throw fail(policy, kind, `「${policy.label}」需要验证当前管理员密码`);
    const locked = lockState(req.user?.id);
    if (locked.lockedUntil && locked.lockedUntil > Date.now()) {
      const retryAfterMs = locked.lockedUntil - Date.now();
      throw Object.assign(
        new Error(`管理员密码连续校验失败次数过多，请 ${Math.max(1, Math.ceil(retryAfterMs / 60000))} 分钟后再试`),
        { status: 429, code: 'ADMIN_CONFIRM_LOCKED', retryAfterMs },
      );
    }
    let ok = false;
    try { ok = await verifyUserPassword(req.user?.id, password); } catch { ok = false; }
    if (!ok) {
      notePasswordFail(req.user?.id);
      throw fail(policy, kind, '管理员密码不正确，请重新输入', 'ADMIN_CONFIRM_INVALID', 403);
    }
    clearPasswordFails(req.user?.id);
  }

  /* 路由里的审计可以顺手带上原因（audit(req, ..., req.adminReason)） */
  req.adminReason = reason;
  return { reason };
}

/** 已登记的危险操作列表（检查脚本与前端提示可复用）。 */
export function listDangerPolicies() {
  return Object.entries(DANGER_POLICIES).map(([kind, policy]) => ({ kind, ...policy }));
}
