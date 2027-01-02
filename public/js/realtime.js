/**
 * WebSocket 客户端。
 *
 * 目前只有一件事：接收服务端推来的作业提醒。
 *
 * 为什么需要它 —— 前端那套「打开页面时检查」有个空档：
 * 恰好错过临界点（比如还剩 1 小时那一刻）且没开页面的话，就收不到。
 * 服务端定时任务补上了这个空档，但得有通道把消息送到浏览器。
 *
 * 断线重连是必须的：笔记本合盖、WiFi 切换、代理空闲超时都会断开，
 * 而这些事在正常使用里天天发生。没有重连的话，功能看起来时好时坏。
 */
import { notify } from './notify.js';

/** 重连退避：1s → 2s → 4s → … → 30s 封顶。 */
const BACKOFF = [1000, 2000, 4000, 8000, 15000, 30000];

let socket = null;
let retry = 0;
let timer = null;
let stopped = false;
/** 手动关掉（退出登录）时不重连 */
let token = '';

/**
 * 令牌走 Sec-WebSocket-Protocol 子协议而不是 query string：
 * 避免令牌出现在 URL、代理日志与浏览器历史里（服务端同时兼容旧 query 方式）。
 */
function wsUrl() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}/ws`;
}

/**
 * 处理服务端推来的消息。
 *
 * 消息体是 `{ type, ... }`，目前只有 `assignment.due`。
 * 未知类型直接忽略 —— 服务端将来加新类型时，旧版前端不该报错。
 */
function onMessage(ev) {
  let msg = null;
  try {
    msg = JSON.parse(ev.data);
  } catch {
    return;
  }
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'ready') {
    /* 握手成功，重置退避 */
    retry = 0;
    document.dispatchEvent(new Event('ai-usage-change'));
    return;
  }

  if(msg.type==='ai.quota.changed'){document.dispatchEvent(new Event('ai-usage-change'));return;}

  if (msg.type === 'admin.event') {
    /* 管理端事件：通知中心提示 + 广播给后台页面（用于刷新当前视图与事件角标） */
    const event = msg.event || {};
    notify('admin.event', {
      title: event.title || '管理事件',
      body: event.detail || '',
      key: 'admin-' + (event.id || event.at || Date.now()),
      tone: event.level === 'warn' || event.level === 'critical' ? 'alarm' : 'ok',
    });
    document.dispatchEvent(new CustomEvent('admin-event', { detail: event }));
    return;
  }

  if (msg.type === 'assignment.due') {
    notify('assignment.due', {
      title: `${msg.title} ${msg.stage === '1h' ? '还剩不到 1 小时' : '还剩不到 1 天'}`,
      body: msg.body || '',
      /*
       * 用服务端给的 assignmentId + stage 做键 ——
       * 和前端那套补发逻辑（main.js 的 checkAssignmentReminders）同样的键，
       * 两边恰好同时到达时由 notify 的去重窗口挡掉第二条。
       */
      key: 'asg-' + msg.assignmentId + ':' + msg.stage,
      dedupeMs: 60000,
      tone: 'alarm',
    });
  }
}

function connect() {
  if (stopped || !token) return;

  let ws;
  try {
    ws = new WebSocket(wsUrl(), ['codejudge', 'auth.' + token]);
  } catch {
    scheduleRetry();
    return;
  }
  socket = ws;

  ws.addEventListener('open', () => {
    if (ws !== socket) return;
    retry = 0;
  });

  ws.addEventListener('message', onMessage);

  ws.addEventListener('close', () => {
    /*
     * 旧连接（退出登录或被新令牌替换）的 close 可能晚于新连接建立才到达。
     * 这时不能把全局 socket 置空，更不能排一次重连 —— 否则会把正在用的连接
     * 丢掉，还会在 1 秒后多连出一条幽灵连接。
     */
    if (ws !== socket) return;
    socket = null;
    scheduleRetry();
  });

  /* 出错后浏览器也会触发 close，这里不重复排重连 */
  ws.addEventListener('error', () => { /* 交给 close */ });
}

function scheduleRetry() {
  if (stopped || !token) return;
  if (timer) return;

  const wait = BACKOFF[Math.min(retry, BACKOFF.length - 1)];
  retry += 1;

  timer = setTimeout(() => {
    timer = null;
    connect();
  }, wait);
}

/**
 * 建立实时连接。
 *
 * @param {string} userToken 登录令牌；空字符串表示未登录，直接跳过
 */
export function startRealtime(userToken) {
  const next = String(userToken || '');
  if (!next) return;
  if (next === token && socket) return;   // 同一令牌已经在连了

  /* 换了账号/令牌（或旧的连接已断）：清掉退避定时器与旧连接后重新建连 */
  if (timer) { clearTimeout(timer); timer = null; }
  if (socket) {
    const old = socket;
    socket = null;
    try { old.close(); } catch { /* 忽略 */ }
  }
  stopped = false;
  token = next;
  retry = 0;
  connect();
}

/** 断开并停止重连（退出登录时调）。 */
export function stopRealtime() {
  stopped = true;
  token = '';
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (socket) {
    const old = socket;
    /* 先摘掉全局引用：旧连接的 close 回调会据此忽略自身，不影响之后的重新登录 */
    socket = null;
    try { old.close(); } catch { /* 忽略 */ }
  }
  retry = 0;
}

/** 当前是否连着（调试用）。 */
export function isRealtimeOpen() {
  return socket?.readyState === WebSocket.OPEN;
}
