/**
 * 最小 WebSocket 服务端。
 *
 * 项目是零依赖的（服务端只用 Node 原生模块），所以不能用 `ws` 库。
 * 这里只实现推送需要的那一小部分协议：
 *
 *   · 握手（Sec-WebSocket-Accept）
 *   · 收文本帧（客户端发的帧一定带 mask，要解）
 *   · 发文本帧（服务端发的帧不能带 mask）
 *   · ping / pong / close
 *
 * 不做：分片消息、二进制帧、扩展协商。
 * 我们的推送都是几百字节的 JSON，一帧装得下，用不到分片。
 *
 * 安全：握手时校验 token，校验不过直接 401 ——
 * 不带鉴权的 WebSocket 等于给所有人开了一条绕过登录的通道。
 */
import { RUNTIME, WS } from './config.js';
import { levelOf } from './admin-permissions.js';
import crypto from 'node:crypto';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/** 所有在线连接：userId -> Set<socket> */
const clients = new Map();

/** 在线用户的角色，用于管理端事件按权限域推送（连接时从会话用户取）。 */
const roles = new Map();

/** 心跳间隔。半分钟一次，比大多数代理的 60 秒空闲超时短。 */
const PING_MS = RUNTIME.wsPingMs;

let pingTimer = null;

/* ---------------- 帧编解码 ---------------- */

/**
 * 组装一个服务端 → 客户端的帧。
 *
 * 长度只有三种编码方式，按需选最省的那种：
 *   < 126          → 7 位长度
 *   < 65536        → 16 位
 *   否则            → 64 位
 *
 * 服务端发出的帧**不加 mask**（RFC 6455 规定），
 * 加了的话浏览器会直接断开连接。
 */
function encodeFrame(payload, opcode = 0x1) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8');
  const len = data.length;

  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  header[0] = 0x80 | opcode;   // FIN + opcode

  return Buffer.concat([header, data]);
}

/**
 * 从缓冲区里解出尽可能多的帧。
 *
 * 一次 TCP 读可能包含半个帧，也可能包含好几个 —— 所以要把没解完的
 * 尾巴留回缓冲区，不能直接丢掉。丢掉的后果是「偶尔丢一条消息」，
 * 而且只在网络恰好切在帧中间时出现，最难查。
 */
function decodeFrames(buf) {
  const frames = [];
  let offset = 0;

  while (offset + 2 <= buf.length) {
    const opcode = buf[offset] & 0x0f;
    const masked = (buf[offset + 1] & 0x80) === 0x80;
    let len = buf[offset + 1] & 0x7f;
    let pos = offset + 2;

    if (len === 126) {
      if (pos + 2 > buf.length) break;
      len = buf.readUInt16BE(pos);
      pos += 2;
    } else if (len === 127) {
      if (pos + 8 > buf.length) break;
      len = Number(buf.readBigUInt64BE(pos));
      pos += 8;
    }

    const maskLen = masked ? 4 : 0;
    if (pos + maskLen + len > buf.length) break;   // 半个帧，等下一次数据

    let payload = buf.subarray(pos + maskLen, pos + maskLen + len);
    if (masked) {
      const mask = buf.subarray(pos, pos + 4);
      const out = Buffer.alloc(len);
      for (let i = 0; i < len; i++) out[i] = payload[i] ^ mask[i % 4];
      payload = out;
    }

    frames.push({ opcode, payload });
    offset = pos + maskLen + len;
  }

  return { frames, rest: buf.subarray(offset) };
}

/* ---------------- 连接管理 ---------------- */

function addClient(userId, socket, role = '') {
  if (!clients.has(userId)) clients.set(userId, new Set());
  clients.get(userId).add(socket);
  if (role) roles.set(userId, role);

  socket.on('close', () => {
    const set = clients.get(userId);
    if (!set) return;
    set.delete(socket);
    if (!set.size) {
      clients.delete(userId);
      roles.delete(userId);
    }
  });

  socket.on('error', () => {
    try { socket.destroy(); } catch { /* 忽略 */ }
  });
}

function sendTo(socket, text) {
  try {
    socket.write(encodeFrame(text));
    return true;
  } catch {
    try { socket.destroy(); } catch { /* 忽略 */ }
    return false;
  }
}

/**
 * 给某个用户推一条消息。
 *
 * @returns {number} 实际推送成功的连接数（多标签页会同时收到）
 */
export function pushToUser(userId, message) {
  const set = clients.get(String(userId));
  if (!set || !set.size) return 0;

  const text = typeof message === 'string' ? message : JSON.stringify(message);
  let sent = 0;
  for (const socket of set) {
    if (sendTo(socket, text)) sent += 1;
  }
  return sent;
}

/** Broadcast an invalidation only; user-specific amounts are fetched through authenticated API. */
export function broadcastQuotaChange(){
  for(const userId of clients.keys())pushToUser(userId,{type:'ai.quota.changed'});
}

/**
 * 给所有具备某权限域（默认工作台）的在线员工推送消息。
 * 学生连接不会收到任何管理端事件；受限角色按其权限域过滤（如安全事件只推给有 security 权限的人）。
 */
export function pushToStaff(message, scope = 'overview') {
  const text = typeof message === 'string' ? message : JSON.stringify(message);
  let sent = 0;
  for (const [userId, set] of clients) {
    const role = roles.get(userId);
    if (!role || role === 'student') continue;
    if (levelOf(role, scope) === 'none') continue;
    for (const socket of set) {
      if (sendTo(socket, text)) sent += 1;
    }
  }
  return sent;
}

/** 在线人数（去重到人，不是连接数）。 */
export function onlineCount() {
  return clients.size;
}

/* ---------------- 握手 ---------------- */

/**
 * 处理一次 HTTP upgrade。
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:net').Socket} socket
 * @param {(token:string) => Promise<object|null>} verify
 *        把 token 换成用户对象；返回 null 表示无效
 */
export async function handleUpgrade(req, socket, verify) {
  /*
   * 凭据来源：
   *   1. Sec-WebSocket-Protocol: auth.<token> —— 浏览器 WebSocket 构造函数支持
   *      子协议列表，令牌放在这里不会进入 URL / 访问日志（前端默认使用）；
   *   2. query string —— 旧客户端兼容（浏览器不能给 WebSocket 加自定义头时
   *      的历史做法），/ws 这条不记访问日志；
   *   3. Cookie —— 同源握手自动携带，兼容旧页面。
   *
   * Origin 校验：浏览器发起的握手必须与 Host 同源，防止任意网站借用户
   * 浏览器建立已登录的 WebSocket 连接（跨站 WebSocket 劫持）。
   * 没有 Origin 头的非浏览器客户端（脚本/测试）按凭据本身校验。
   */
  let userId = '';
  let userRole = '';
  let selectedProtocol = '';
  try {
    const origin = String(req.headers.origin || '').trim();
    if (origin) {
      let originHost = '';
      try { originHost = new URL(origin).host; } catch { originHost = ''; }
      if (!originHost || originHost !== String(req.headers.host || '')) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
    }

    const url = new URL(req.url, 'http://localhost');
    const protocols = String(req.headers['sec-websocket-protocol'] || '')
      .split(',').map(item => item.trim()).filter(Boolean);
    const authProto = protocols.find(item => item.startsWith('auth.'));
    const fromProtocol = authProto ? authProto.slice('auth.'.length) : '';
    if (protocols.includes('codejudge')) selectedProtocol = 'codejudge';

    /* query token 会把令牌写进 URL/代理日志，默认关闭；仅兼容旧客户端时可显式开启 */
    const fromQuery = WS.allowQueryToken ? (url.searchParams.get('token') || '') : '';
    const fromCookie = (() => {
      const raw = String(req.headers.cookie || '');
      const hit = raw.split(';').map(s => s.trim())
        .find(s => s.startsWith('pyexam_session='));
      return hit ? decodeURIComponent(hit.slice('pyexam_session='.length)) : '';
    })();

    let user = null;
    for (const t of [fromProtocol, fromQuery, fromCookie]) {
      if (!t) continue;
      /* eslint-disable no-await-in-loop */
      user = await verify(t).catch(() => null);
      /* eslint-enable no-await-in-loop */
      if (user) break;
    }

    if (!user?.id) throw new Error('unauthorized');
    userId = String(user.id);
    userRole = String(user.role || '');
  } catch {
    socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return;
  }

  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return;
  }

  const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');

  socket.write([
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Accept: ${accept}`,
    ...(selectedProtocol ? [`Sec-WebSocket-Protocol: ${selectedProtocol}`] : []),
    '', '',
  ].join('\r\n'));

  /* 有数据来也当心跳，重置空闲计时 */
  socket.setNoDelay(true);

  let buf = Buffer.alloc(0);

  socket.on('data', chunk => {
    buf = Buffer.concat([buf, chunk]);
    const { frames, rest } = decodeFrames(buf);
    buf = rest;

    for (const f of frames) {
      if (f.opcode === 0x8) {          // close
        try { socket.write(encodeFrame('', 0x8)); } catch { /* 忽略 */ }
        socket.destroy();
        return;
      }
      if (f.opcode === 0x9) {          // ping → pong
        try { socket.write(encodeFrame(f.payload, 0xA)); } catch { /* 忽略 */ }
        continue;
      }
      /* 文本帧目前不用处理：客户端只发 ping，不推业务数据 */
    }
  });

  addClient(userId, socket, userRole);

  /* 立刻回一条 ready，前端据此点亮「实时」状态 */
  sendTo(socket, JSON.stringify({ type: 'ready', at: Date.now() }));

  /* 定时 ping，防止代理把空闲连接掐掉 */
  if (!pingTimer) {
    pingTimer = setInterval(() => {
      for (const set of clients.values()) {
        for (const s of set) {
          try { s.write(encodeFrame(Buffer.alloc(0), 0x9)); } catch { /* 忽略 */ }
        }
      }
    }, PING_MS);
    /* 不阻止进程退出 —— 测试里起停服务时不会被这个定时器拖住 */
    pingTimer.unref?.();
  }
}

/** 关掉全部连接（测试收尾用）。 */
export function closeAll() {
  for (const set of clients.values()) {
    for (const s of set) {
      try { s.destroy(); } catch { /* 忽略 */ }
    }
  }
  clients.clear();
  roles.clear();
  if (pingTimer) {
    clearInterval(pingTimer);
    pingTimer = null;
  }
}
