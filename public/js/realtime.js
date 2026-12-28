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

function wsUrl(tokenValue) {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}/ws?token=${encodeURIComponent(tokenValue)}`;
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

  if (msg.type === 'assignment.due') {
    notify('assignment.due', {
      title: `${msg.title} ${msg.stage === '1h' ? '还剩不到 1 小时' : '还剩不到 1 天'}`,
      body: msg.body || '',
      /*
       * 用服务端给的 assignmentId + stage 做键 ——
       * 和前端那套补发逻辑用的是同一个身份，
       * 两边都收到时不会弹两条。
       */
      key: 'ws-asg-' + msg.assignmentId + '-' + msg.stage,
      dedupeMs: 0,
      tone: 'alarm',
    });
  }
}

function connect() {
  if (stopped || !token) return;

  try {
    socket = new WebSocket(wsUrl(token));
  } catch {
    scheduleRetry();
    return;
  }

  socket.addEventListener('open', () => {
    retry = 0;
  });

  socket.addEventListener('message', onMessage);

  socket.addEventListener('close', () => {
    socket = null;
    scheduleRetry();
  });

  /* 出错后浏览器也会触发 close，这里不重复排重连 */
  socket.addEventListener('error', () => { /* 交给 close */ });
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
  token = String(userToken || '');
  if (!token) return;
  if (socket) return;   // 已经在连了

  stopped = false;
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
    try { socket.close(); } catch { /* 忽略 */ }
    socket = null;
  }
}

/** 当前是否连着（调试用）。 */
export function isRealtimeOpen() {
  return socket?.readyState === WebSocket.OPEN;
}
