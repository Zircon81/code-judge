/**
 * 数据留存与用户隐私：按天留存清理、个人数据导出、账号注销（匿名化保留成绩）。
 *
 * 留存策略（均可在 server/config.js 的 PRIVACY 组通过环境变量覆盖）：
 *   · 操作审计保留 180 天（裁剪最旧记录，剩余哈希链仍可校验）；
 *   · 管理事件保留 180 天；
 *   · AI 会话保留 90 天（按最近更新时间，置顶会话不清理）。
 *
 * 注销策略：保留用户记录与提交/考试成绩（用匿名账号承接成绩归属），
 * 清除口令、会话、TOTP、个人资料、个人密钥以及草稿、笔记、收藏、
 * AI 对话/记忆、通知偏好、界面设置、班级成员关系。
 */
import { PRIVACY } from './config.js';
import { listUsers, anonymizeUser, verifyUserPassword } from './auth.js';
import { exportUserChats, deleteChatsForUser, pruneChatsOlderThan } from './chat.js';
import { pruneOlderThan as pruneAuditOlderThan } from './audit.js';
import { pruneAdminEventsOlderThan } from './admin-events.js';
import { deleteMemoryForUser } from './ai-memory.js';
import { deleteWorkspaceForUser } from './ai-workspace.js';
import { removeUserProvider } from './ai-providers.js';
import { clearFavorites, listFavorites } from './favorites.js';
import { deleteNotesForUser, listNotes } from './notes.js';
import { listReviews, deleteReviewsForUser } from './review.js';
import { loadDrafts, deleteDraftsForUser, readSubmissions } from './store.js';
import { historyForUser } from './exam.js';
import { getSettings, deleteSettings } from './user-settings.js';
import { getPref, deletePref } from './notify-pref.js';
import { pruneMember } from './class.js';

const DAY = 24 * 60 * 60 * 1000;

/**
 * 执行一轮留存清理，返回各数据源清理数量。
 * @param {{ now?: number }} [opts]
 */
export async function runRetention({ now = Date.now() } = {}) {
  const auditCutoff = now - PRIVACY.auditKeepDays * DAY;
  const eventCutoff = now - PRIVACY.adminEventKeepDays * DAY;
  const chatCutoff = now - PRIVACY.aiChatKeepDays * DAY;
  const result = {
    audit: 0, adminEvents: 0, aiChats: 0,
    days: { audit: PRIVACY.auditKeepDays, adminEvents: PRIVACY.adminEventKeepDays, aiChats: PRIVACY.aiChatKeepDays },
  };
  const attempts = [
    ['audit', () => pruneAuditOlderThan(auditCutoff)],
    ['adminEvents', () => pruneAdminEventsOlderThan(eventCutoff)],
    ['aiChats', () => pruneChatsOlderThan(chatCutoff)],
  ];
  for (const [key, task] of attempts) {
    try { result[key] = Number(await task()) || 0; }
    catch (error) {
      console.error(`[retention] ${key} 清理失败：${error.message}`);
      result[key] = -1;
    }
  }
  return result;
}

/** 启动留存轮询：启动后先跑一轮，之后按间隔执行。 */
export function startRetentionLoop() {
  if (!PRIVACY.retentionEnabled) return null;
  const tick = () => { runRetention().catch(error => console.error('[retention] 清理失败：', error.message)); };
  const initial = setTimeout(tick, 30 * 1000);
  initial.unref?.();
  const timer = setInterval(tick, PRIVACY.retentionIntervalMs);
  timer.unref?.();
  return timer;
}

/** 导出某用户的个人数据（仅本人或管理员可请求，由路由层鉴权）。 */
export async function exportUserData(userId) {
  const profile = (await listUsers()).find(u => u.id === userId) || null;
  if (!profile) throw Object.assign(new Error('用户不存在'), { status: 404 });
  const out = {
    format: 'code-judge-privacy-export-v1',
    exportedAt: new Date().toISOString(),
    profile,
    submissions: await readSubmissions({ userId, withCode: true, limit: 5000 }),
    exams: await historyForUser(userId, [], { size: 50 }).catch(() => null),
    drafts: await loadDrafts(userId),
    notes: await listNotes(userId),
    favorites: await listFavorites(userId),
    reviews: await listReviews(userId).catch(() => []),
    aiChats: await exportUserChats(userId),
    settings: await getSettings(userId),
    notifyPrefs: await getPref(userId),
    retention: {
      auditKeepDays: PRIVACY.auditKeepDays,
      adminEventKeepDays: PRIVACY.adminEventKeepDays,
      aiChatKeepDays: PRIVACY.aiChatKeepDays,
    },
  };
  return out;
}

/**
 * 注销账号并匿名化（成绩保留）。
 * @returns {Promise<{ userId:string, removed:object }>}
 */
export async function anonymizeAccount(userId) {
  const auth = await anonymizeUser(userId);
  const removed = {};
  const run = async (key, fn) => {
    try { removed[key] = await fn(); }
    catch (error) { removed[key] = -1; console.error(`[privacy] 清理 ${key} 失败：${error.message}`); }
  };
  await run('drafts', () => deleteDraftsForUser(userId));
  await run('notes', () => deleteNotesForUser(userId));
  await run('favorites', () => clearFavorites(userId));
  await run('aiChats', () => deleteChatsForUser(userId));
  await run('aiMemory', () => deleteMemoryForUser(userId));
  await run('aiWorkspace', () => deleteWorkspaceForUser(userId));
  await run('aiUserProvider', () => { removeUserProvider(userId); return true; });
  await run('settings', () => deleteSettings(userId));
  await run('notifyPrefs', () => deletePref(userId));
  await run('reviews', () => deleteReviewsForUser(userId));
  await run('classes', () => pruneMember(userId));
  return { userId, removed };
}


/** 注销确认的失败限速：连续输错口令达阈值后锁定冷却，避免会话被盗后暴力试密码。 */
const deleteFails = new Map(); // userId -> { fails, lockedUntil }
const DELETE_MAX_FAILS = 5;
const DELETE_LOCK_MS = 15 * 60 * 1000;

export function resetDeleteFails() { deleteFails.clear(); }

/** 校验注销确认（确认词 + 当前密码），带失败锁定。 */
export async function confirmAccountDeletion(userId, { password = '', confirm = '' } = {}) {
  const key = String(userId || '');
  const now = Date.now();
  const state = deleteFails.get(key) || { fails: 0, lockedUntil: 0 };
  if (state.lockedUntil && state.lockedUntil <= now) { state.fails = 0; state.lockedUntil = 0; }
  if (state.lockedUntil && state.lockedUntil > now) {
    const retryAfterMs = state.lockedUntil - now;
    throw Object.assign(new Error(`注销确认失败次数过多，请 ${Math.max(1, Math.ceil(retryAfterMs / 60000))} 分钟后再试`), { status: 429, code: 'PRIVACY_LOCKED', retryAfterMs });
  }
  if (String(confirm || '').trim().toUpperCase() !== 'DELETE') {
    throw Object.assign(new Error('请输入确认词 DELETE 以确认注销账号'), { status: 400, code: 'PRIVACY_CONFIRM' });
  }
  const ok = await verifyUserPassword(userId, String(password || '')).catch(() => false);
  if (!ok) {
    state.fails += 1;
    if (state.fails >= DELETE_MAX_FAILS) state.lockedUntil = now + DELETE_LOCK_MS;
    deleteFails.set(key, state);
    throw Object.assign(new Error('当前密码不正确，无法注销账号'), { status: 403, code: 'PRIVACY_PASSWORD' });
  }
  deleteFails.delete(key);
  return true;
}

export { PRIVACY };
