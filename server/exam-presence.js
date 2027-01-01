/**
 * 考试在线状态（心跳）。
 *
 * 只记录「谁在考、有没有点进入考试、是否全屏、当前在做哪题、多久没操作」，
 * 不记录按键、输入内容、剪贴板或屏幕。心跳不写磁盘：
 * 服务重启后由客户端在 10 秒内重新填充，避免每个考生每 10 秒触发一次整表重写。
 *
 * 同时承担「多端同时进入考试」检测：同一账号在 25 秒内有两个及以上已进入
 * 考试的会话，且来源地址或设备不同，才判为多端并发；同一浏览器多个标签页
 * 由前端 BroadcastChannel 的 multi-tab 事件负责，不在这里重复计。
 */
import { PRESENCE } from './config.js';

/* 在线、并发、保留与多端提醒节流窗口见 config.js PRESENCE。 */
const ONLINE_WINDOW_MS = PRESENCE.onlineWindowMs;
const HIDDEN_WINDOW_MS = PRESENCE.hiddenWindowMs;
const ACTIVE_WINDOW_MS = PRESENCE.activeWindowMs;
const KEEP_MS = PRESENCE.keepMs;
const CONFLICT_COOLDOWN_MS = PRESENCE.conflictCooldownMs;

const store = new Map(); // examId -> Map<uid, Map<sessionId, session>>
const conflicts = new Map(); // `${examId}:${uid}` -> lastConflictAt

function deviceOf(ua = '') {
  const s = String(ua || '');
  const browser = /Edg\//.test(s) ? 'Edge'
    : /OPR\/|Opera/.test(s) ? 'Opera'
    : /Firefox\//.test(s) ? 'Firefox'
    : /Chrome\//.test(s) ? 'Chrome'
    : /Safari\//.test(s) ? 'Safari'
    : /curl\//i.test(s) ? 'curl'
    : /python|node|undici|axios/i.test(s) ? '脚本客户端'
    : (s ? '其他浏览器' : '未知客户端');
  const os = /Android/.test(s) ? 'Android'
    : /iPhone|iPad|iPod/.test(s) ? 'iOS'
    : /Windows/.test(s) ? 'Windows'
    : /Mac OS X|Macintosh/.test(s) ? 'macOS'
    : /Linux/.test(s) ? 'Linux'
    : '未知系统';
  return browser + ' · ' + os;
}

function alive(rec, now) {
  const age = now - rec.at;
  return age <= (rec.hidden ? HIDDEN_WINDOW_MS : ONLINE_WINDOW_MS);
}

function sweepExam(examMap, now) {
  for (const [uid, sessions] of examMap) {
    for (const [sid, rec] of sessions) {
      if (now - rec.at > KEEP_MS) sessions.delete(sid);
    }
    if (!sessions.size) examMap.delete(uid);
  }
}

/** 清洗客户端上报的每题作答时间段：只保留考试题单内、时间在合理范围内的条目。 */
function cleanTimings(list, now = Date.now(), minAt = 0) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  const low = Math.max(0, Math.floor(Number(minAt) || 0));
  const high = now + 5000;
  for (const item of list.slice(0, 200)) {
    const id = typeof item?.id === 'string' ? item.id.slice(0, 80) : '';
    if (!id || seen.has(id)) continue;
    const first = Math.floor(Number(item?.firstAt) || 0);
    const last = Math.floor(Number(item?.lastAt) || 0);
    if (!Number.isFinite(first) || !Number.isFinite(last) || first <= 0) continue;
    seen.add(id);
    const firstAt = Math.min(high, Math.max(low, first));
    const lastAt = Math.min(high, Math.max(firstAt, last));
    out.push({ id, firstAt, lastAt });
  }
  return out;
}

function conflictOf(sessions) {
  const entered = sessions.filter(s => s.entered);
  if (entered.length < 2) return { count: entered.length, conflict: false };
  const ips = new Set(entered.map(s => s.ip).filter(Boolean));
  const devices = new Set(entered.map(s => s.device));
  return { count: entered.length, conflict: ips.size > 1 || devices.size > 1 };
}

/**
 * 记录一次考生心跳。
 * @param {object} input 只接受状态字段，不接收代码或输入内容
 * @returns {null|{examId:string,uid:string,at:number,online:boolean,entered:boolean,fullscreen:boolean,
 *   hidden:boolean,questionId:string,idleSec:number,conflict:boolean,conflictNew:boolean,sessions:number}}
 */
export function recordPresence({
  examId, uid, sessionId, questionId = '', entered = false, fullscreen = false,
  hidden = false, idleSec = 0, ip = '', ua = '', timings = undefined, minAt = 0,
}, now = Date.now()) {
  if (!examId || !uid || !sessionId) return null;

  if (store.size > 64) {
    for (const [id, map] of store) {
      sweepExam(map, now);
      if (!map.size) store.delete(id);
    }
  }

  let examMap = store.get(examId);
  if (!examMap) store.set(examId, examMap = new Map());
  let sessions = examMap.get(uid);
  if (!sessions) examMap.set(uid, sessions = new Map());

  for (const [sid, rec] of sessions) {
    if (now - rec.at > KEEP_MS) sessions.delete(sid);
  }

  const prev = sessions.get(sessionId);
  const incomingTimings = timings === undefined ? (prev?.timings || []) : cleanTimings(timings, now, minAt);
  const timingMap = new Map();
  for (const item of [...(prev?.timings || []), ...incomingTimings]) {
    const cur = timingMap.get(item.id);
    if (!cur) timingMap.set(item.id, { id: item.id, firstAt: item.firstAt, lastAt: item.lastAt });
    else {
      cur.firstAt = Math.min(cur.firstAt, item.firstAt);
      cur.lastAt = Math.max(cur.lastAt, item.lastAt);
    }
  }
  const rec = {
    sessionId,
    at: now,
    firstAt: prev?.firstAt || now,
    entered: entered === true,
    fullscreen: fullscreen === true,
    hidden: hidden === true,
    questionId: typeof questionId === 'string' ? questionId.slice(0, 80) : '',
    idleSec: Math.max(0, Math.min(86400, Math.floor(Number(idleSec) || 0))),
    ip: String(ip || '').slice(0, 64),
    device: deviceOf(ua),
    /* 每题起始/离开时间（客户端按当前题切换记录，服务端只存时间戳并合并取最早/最晚）。 */
    timings: [...timingMap.values()],
  };
  sessions.set(sessionId, rec);

  const active = [...sessions.values()].filter(s => now - s.at <= ACTIVE_WINDOW_MS);
  const enteredActive = active.filter(s => s.entered);
  const { count, conflict } = conflictOf(enteredActive);
  let conflictNew = false;
  if (conflict) {
    const key = examId + ':' + uid;
    const last = conflicts.get(key) || 0;
    if (now - last >= CONFLICT_COOLDOWN_MS) {
      conflicts.set(key, now);
      conflictNew = true;
    }
  }

  return {
    examId,
    uid,
    at: now,
    online: true,
    entered: rec.entered,
    fullscreen: rec.fullscreen,
    hidden: rec.hidden,
    questionId: rec.questionId,
    idleSec: rec.idleSec,
    conflict,
    conflictNew,
    sessions: count,
  };
}

/**
 * 一场考试全体考生的在线摘要（给监考端）。不改动存储内容，只读取聚合结果。
 * @returns {Map<string, object>} uid -> 在线状态与最近一次会话信息
 */
export function presenceForExam(examId, now = Date.now()) {
  const out = new Map();
  const examMap = store.get(examId);
  if (!examMap) return out;
  sweepExam(examMap, now);
  if (!examMap.size) {
    store.delete(examId);
    return out;
  }

  for (const [uid, sessions] of examMap) {
    if (!sessions.size) continue;
    const all = [...sessions.values()].sort((a, b) => b.at - a.at);
    const latest = all[0];
    const active = all.filter(s => alive(s, now));
    const online = active.length > 0;
    const enteredActive = active.filter(s => s.entered);
    const primary = enteredActive[0] || active[0] || latest;
    const { count, conflict } = conflictOf(enteredActive);
    /* 在线会话的来源地址集合，供监考地理位置检测判断多端异地同时在线。 */
    const ips = [...new Set((active.length ? active : all).map(s => s.ip).filter(Boolean))];
    const merged = new Map();
    for (const s of all) {
      for (const t of s.timings || []) {
        const cur = merged.get(t.id);
        if (!cur) merged.set(t.id, { id: t.id, firstAt: t.firstAt, lastAt: t.lastAt });
        else {
          cur.firstAt = Math.min(cur.firstAt, t.firstAt);
          cur.lastAt = Math.max(cur.lastAt, t.lastAt);
        }
      }
    }
    out.set(uid, {
      online,
      entered: online && enteredActive.length > 0,
      fullscreen: online && primary.entered ? primary.fullscreen : false,
      hidden: online && primary.hidden,
      questionId: primary.questionId || '',
      idleSec: primary.idleSec || 0,
      lastSeen: latest.at,
      since: primary.firstAt || primary.at,
      device: primary.device || '',
      ip: primary.ip || '',
      ips,
      sessions: count,
      conflict,
      timings: [...merged.values()].sort((a, b) => a.firstAt - b.firstAt || a.id.localeCompare(b.id)),
    });
  }
  return out;
}

/** 清空某场考试（或不传时全部）的在线状态。 */
export function clearExamPresence(examId = '') {
  if (!examId) {
    store.clear();
    conflicts.clear();
    return;
  }
  store.delete(examId);
  const prefix = examId + ':';
  for (const key of conflicts.keys()) {
    if (key.startsWith(prefix)) conflicts.delete(key);
  }
}

/** 供测试与诊断：当前保留的考试数量与会话数量。 */
export function presenceStats() {
  let sessions = 0;
  for (const map of store.values()) {
    for (const set of map.values()) sessions += set.size;
  }
  return { exams: store.size, sessions };
}
