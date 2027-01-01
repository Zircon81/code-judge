/**
 * WebSocket 与定时提醒。
 *
 * 验三件事：
 *   ① 握手要鉴权 —— 不带 token 必须被拒（否则等于开了一条绕过登录的通道）
 *   ② 带上 token 能连上，服务端回一条 ready
 *   ③ 服务端启动时先扫一轮，把积压的提醒写进 data/reminders.json
 *
 * 不定时等 60 秒那轮 —— 那会让测试变慢且不稳定。
 * 启动那一轮扫的是同一份逻辑，验它就够了。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9290 + Math.floor(Math.random() * 10));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const ADMIN_PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const HOUR = 3600e3;

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, 'public', 'data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}
for (const f of ['users.json', 'submissions.json', 'exams.json', 'drafts.json']) {
  fs.writeFileSync(path.join(DATA_TEST, f), '[]', 'utf8');
}

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: ADMIN_PASS, PYEXAM_DATA_DIR: DATA_TEST, PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});

const out = {};
const api = async (token, p, body, method) => {
  const res = await fetch(BASE + p, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
};

/**
 * 手写一次 WebSocket 握手。
 *
 * 不用浏览器的 WebSocket —— Node 22+ 有内置的，但这个测试要跑在
 * 任意 Node 版本上，而且直接看握手响应码更能验证「鉴权」这件事。
 */
function handshake(tokenValue) {
  return new Promise(resolve => {
    const key = crypto.randomBytes(16).toString('base64');
    const url = `/ws${tokenValue ? '?token=' + encodeURIComponent(tokenValue) : ''}`;

    const req = http.request({
      host: '127.0.0.1',
      port: PORT,
      path: url,
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': key,
      },
    });

    let settled = false;
    const done = v => { if (!settled) { settled = true; resolve(v); } };

    req.on('upgrade', (res, socket) => {
      /* 收一帧：服务端连上会立刻推 ready */
      let buf = Buffer.alloc(0);
      const timer = setTimeout(() => {
        try { socket.destroy(); } catch { /* 忽略 */ }
        done({ status: 101, accept: res.headers['sec-websocket-accept'], gotReady: false });
      }, 1500);

      socket.on('data', chunk => {
        buf = Buffer.concat([buf, chunk]);
        if (buf.length < 3) return;

        const len = buf[1] & 0x7f;
        if (buf.length < 2 + len) return;

        const text = buf.subarray(2, 2 + len).toString('utf8');
        clearTimeout(timer);
        try { socket.destroy(); } catch { /* 忽略 */ }
        done({
          status: 101,
          accept: res.headers['sec-websocket-accept'],
          gotReady: text.includes('"ready"'),
          text: text.slice(0, 100),
        });
      });

      socket.on('error', () => {
        clearTimeout(timer);
        done({ status: 101, gotReady: false, error: true });
      });
    });

    req.on('response', res => {
      /* 没升级成功：401 / 400 */
      done({ status: res.statusCode, upgraded: false });
      req.destroy();
    });

    req.on('error', () => done({ status: 0, error: true }));
    req.end();
  });
}

try {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const login = await api(null, '/api/auth/login', { username: 'administrator', password: ADMIN_PASS });
  const token = login.data?.token;

  const stu = await api(null, '/api/auth/register', {
    username: 'ws_' + Math.random().toString(36).slice(2, 6), password: 'pass1234',
  });

  /* 一份 2 小时后截止的作业 —— 落在「1 天」那一档 */
  const asg = await api(token, '/api/admin/assignments', {
    title: '实时提醒测试',
    questionIds: ['b01', 'b02'],
    dueAt: Date.now() + 2 * HOUR,
  });
  out.created = asg.status;
  out.asgId = asg.data?.id;

  /* ① 不带 token：必须被拒 */
  out.noToken = await handshake('');

  /* ② 伪造 token：也要被拒 */
  out.badToken = await handshake('not-a-real-token');

  /* ③ 正常 token：101 + ready */
  out.goodToken = await handshake(stu.data?.token);

  /*
   * ④ 扫描与标记语义。
   *
   * 之前的实现不管有没有送达都写标记 —— 学生不在线时标记也被写成
   * 「发过了」，之后上线既收不到推送，前端看到服务端标记也会跳过补发，
   * 提醒直接丢失。现在只在推送实际送达（返回送达连接数 > 0）时落盘。
   *
   * 先在服务端启动后确认「连接数为 0 时启动扫描不落标记」，
   * 再直接调 scanOnce 用 mock push 验证「送达才写、且只写一次」。
   */
  child.kill('SIGKILL');
  await sleep(700);

  const child2 = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
      ADMIN_PASSWORD: ADMIN_PASS, PYEXAM_DATA_DIR: DATA_TEST, PYEXAM_DISABLE_DOCKER: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });

  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }
  /* 启动扫一轮需要一点时间 */
  await sleep(1500);

  const marksFile = path.join(DATA_TEST, 'reminders.json');
  out.marksAfterStartup = fs.existsSync(marksFile)
    ? JSON.parse(fs.readFileSync(marksFile, 'utf8'))
    : {};

  child2.kill('SIGKILL');
  await sleep(400);

  process.env.PYEXAM_DATA_DIR = DATA_TEST;
  const { scanOnce, marksForUser, markReminded } = await import('../server/reminder.js');

  const local = { id: 'asg_local_1', title: '本地扫描测试', dueAt: Date.now() + 2 * HOUR, questionIds: ['b01', 'b02'], answers: {} };
  const deps = (push) => ({
    listAssignments: async () => [local],
    listStudents: async () => [{ id: 'stu_local' }],
    classMembers: async () => new Map(),
    push,
  });

  const offline = await scanOnce(deps(() => 0));
  const afterOffline = fs.existsSync(marksFile)
    ? JSON.parse(fs.readFileSync(marksFile, 'utf8'))
    : {};
  let pushedCount = 0;
  const online = await scanOnce(deps(() => { pushedCount += 1; return 1; }));
  const afterOnline = fs.existsSync(marksFile)
    ? JSON.parse(fs.readFileSync(marksFile, 'utf8'))
    : {};
  const repeat = await scanOnce(deps(() => { pushedCount += 1; return 1; }));
  const seenByUser = await marksForUser('stu_local');
  const idempotent = await markReminded('asg_local_1', 'stu_local', '1d');

  out.scan = {
    offlineSent: offline.sent,
    offlineMarked: Object.keys(afterOffline).some(k => k.startsWith('asg_local_1:')),
    onlineSent: online.sent,
    pushedCount,
    onlineMarked: Object.keys(afterOnline).some(k => k.startsWith('asg_local_1:stu_local:1d')),
    repeatSent: repeat.sent,
    seenByUser,
    idempotent,
  };
  out.marks = afterOnline;
  out.markKeys = Object.keys(afterOnline);
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  createsAssignment: out.created === 200,

  /* 鉴权 */
  rejectsNoToken: out.noToken?.status === 401,
  rejectsBadToken: out.badToken?.status === 401,

  /* 正常连接 */
  upgradesWithToken: out.goodToken?.status === 101,
  sendsReady: out.goodToken?.gotReady === true,
  acceptHeaderValid: /^[A-Za-z0-9+/=]{20,}$/.test(out.goodToken?.accept || ''),

  /* 定时任务语义：未送达不落标记，送达才落，重复扫描不再发 */
  offlineScanDoesNotMark: (out.marksAfterStartup && Object.keys(out.marksAfterStartup).length === 0)
    && out.scan?.offlineSent === 0 && out.scan?.offlineMarked === false,
  onlineScanPushes: out.scan?.onlineSent === 1 && out.scan?.pushedCount === 1,
  onlineScanMarks: out.scan?.onlineMarked === true,
  repeatScanSkips: out.scan?.repeatSent === 0 && out.scan?.pushedCount === 1,
  marksVisibleToUser: out.scan?.seenByUser?.asg_local_1?.['1d'] > 0,
  markWriteIsIdempotent: out.scan?.idempotent === false,
  /* 键形如 `asgId:userId:1d` */
  markKeyShaped: (out.markKeys || []).length > 0 && (out.markKeys || []).every(k => k.split(':').length === 3),
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
