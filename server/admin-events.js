/**
 * 管理端事件中心。
 *
 * 关键事件（交卷、安全处置、异常行为、运维事件）统一收口到这里：
 *   · 落盘到 data/admin-events.json（最多保留 ADMIN_ALERTS.maxEvents 条）
 *   · 通过 WebSocket 推送给在线的员工（按事件所属权限域过滤角色）
 *   · 配了 PYEXAM_ADMIN_WEBHOOK_URL 时推送到群机器人（json/wecom/feishu/dingtalk）
 *
 * 写入不 await 外部 IO：记录事件不能拖慢交卷或管理操作；失败只打日志。
 */
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { DATA_DIR, ADMIN_ALERTS } from './config.js';
import { pushToStaff } from './ws.js';
import { sealText, openText } from './vault.js';

const EVENTS_FILE = path.join(DATA_DIR, 'admin-events.json');
const LEVEL_WEIGHT = Object.freeze({ info: 1, warn: 2, critical: 3 });

let events = [];
let loaded = false;
let loading = null;
let writeChain = Promise.resolve();

function validLevel(level) {
  return Object.prototype.hasOwnProperty.call(LEVEL_WEIGHT, level) ? level : 'info';
}

async function ensureLoaded() {
  if (loaded) return;
  if (!loading) {
    loading = (async () => {
      try {
        const raw = await readFile(EVENTS_FILE, 'utf8');
        const parsed = JSON.parse(raw);
        const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.events) ? parsed.events : []);
        events = list
          .filter(item => item && typeof item === 'object')
          .slice(0, ADMIN_ALERTS.maxEvents)
          /* 事件详情落盘为密文（可能含学生姓名、分数、IP 等），内存保持明文用于展示/推送 */
          .map(item => ({ ...item, detail: item.detail ? openText(item.detail) : item.detail }));
      } catch {
        events = [];
      }
      loaded = true;
    })().finally(() => { loading = null; });
  }
  await loading;
}

function persist() {
  /* 落盘前把详情字段加密；老事件在下一次写入时一并转为密文 */
  const sealedEvents = events.map(item => (item && typeof item.detail === 'string' && item.detail
    ? { ...item, detail: sealText(item.detail) }
    : item));
  const snapshot = JSON.stringify({ updatedAt: Date.now(), events: sealedEvents }, null, 2);
  writeChain = writeChain.then(async () => {
    try {
      await mkdir(DATA_DIR, { recursive: true });
      const tmp = EVENTS_FILE + '.tmp-' + process.pid;
      await writeFile(tmp, snapshot, 'utf8');
      await rename(tmp, EVENTS_FILE);
    } catch (error) {
      console.error('[admin-events] 写入失败：', error.message);
    }
  }).catch(() => null);
  return writeChain;
}

function webhookPayload(event) {
  const text = `【${event.level.toUpperCase()}】${event.title}${event.detail ? '\n' + event.detail : ''}\n时间：${new Date(event.at).toLocaleString('zh-CN', { hour12: false })}`;
  switch (ADMIN_ALERTS.webhookFormat) {
    case 'wecom':
      return { msgtype: 'text', text: { content: text } };
    case 'feishu':
      return { msg_type: 'text', content: { text } };
    case 'dingtalk':
      return { msgtype: 'text', text: { content: text } };
    default:
      return { type: 'admin.event', event };
  }
}

async function sendWebhook(event) {
  const url = ADMIN_ALERTS.webhookUrl;
  if (!url) return;
  if ((LEVEL_WEIGHT[event.level] || 1) < (LEVEL_WEIGHT[ADMIN_ALERTS.webhookMinLevel] || 2)) return;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(webhookPayload(event)),
      signal: AbortSignal.timeout(ADMIN_ALERTS.webhookTimeoutMs),
    });
    if (!res.ok) console.error('[admin-events] Webhook 返回 ' + res.status);
  } catch (error) {
    /* 网络不可达或超时不重试：告警本身不该成为新的告警源 */
    console.error('[admin-events] Webhook 失败：', error.message);
  }
}

/**
 * 记录一条管理事件并广播。
 *
 * @param {{type?:string, level?:'info'|'warn'|'critical', title:string, detail?:string, scope?:string, view?:string}} input
 * @returns {Promise<object>} 已记录的事件
 */
export async function recordAdminEvent(input = {}) {
  await ensureLoaded();
  const event = {
    id: 'evt-' + Date.now().toString(36) + '-' + randomBytes(3).toString('hex'),
    type: String(input.type || 'event').slice(0, 40),
    level: validLevel(input.level),
    title: String(input.title || '管理事件').slice(0, 120),
    detail: String(input.detail || '').slice(0, 400),
    scope: String(input.scope || 'overview').slice(0, 24),
    view: String(input.view || '').slice(0, 24),
    at: Date.now(),
    read: false,
  };
  events.unshift(event);
  if (events.length > ADMIN_ALERTS.maxEvents) events.length = ADMIN_ALERTS.maxEvents;

  /* 广播与落盘都不阻塞调用方 */
  try { pushToStaff({ type: 'admin.event', event }, event.scope); } catch { /* 推送失败不影响记录 */ }
  persist().catch(() => null);
  sendWebhook(event).catch(() => null);
  return event;
}

/**
 * 列出事件（新的在前）。
 * @param {{limit?:number, unreadOnly?:boolean, level?:string, scope?:string}} [options]
 */
export async function listAdminEvents(options = {}) {
  await ensureLoaded();
  const limit = Math.max(1, Math.min(200, Number(options.limit) || 50));
  const items = events.filter(item => (
    (!options.unreadOnly || !item.read)
    && (!options.level || item.level === options.level)
    && (!options.scope || item.scope === options.scope)
  ));
  return {
    items: items.slice(0, limit),
    total: events.length,
    unread: events.filter(item => !item.read).length,
    webhook: { enabled: !!ADMIN_ALERTS.webhookUrl, format: ADMIN_ALERTS.webhookFormat, minLevel: ADMIN_ALERTS.webhookMinLevel },
  };
}

/** 标记事件已读；不传 ids 表示全部已读。 */
export async function markAdminEventsRead(ids) {
  await ensureLoaded();
  const wanted = Array.isArray(ids) ? new Set(ids.map(String)) : null;
  let changed = 0;
  const now = Date.now();
  for (const item of events) {
    if (item.read) continue;
    if (wanted && !wanted.has(item.id)) continue;
    item.read = true;
    item.readAt = now;
    changed += 1;
  }
  if (changed) await persist();
  return { changed, unread: events.filter(item => !item.read).length };
}

/** 清空事件（仅管理员可调用；接口层有权限校验）。 */
export async function clearAdminEvents() {
  await ensureLoaded();
  const removed = events.length;
  events = [];
  await persist();
  return { removed };
}

/** 按留存天数清理过期管理事件。 */
export async function pruneAdminEventsOlderThan(cutoffTs) {
  await ensureLoaded();
  const cut = Number(cutoffTs);
  if (!Number.isFinite(cut)) return 0;
  const before = events.length;
  events = events.filter(item => (Number(item?.at) || 0) >= cut);
  const removed = before - events.length;
  if (removed > 0) await persist();
  return removed;
}

/** 测试/诊断用：丢弃内存状态（下次访问重新读盘）。 */
export function resetAdminEventsCache() {
  events = [];
  loaded = false;
  loading = null;
}
