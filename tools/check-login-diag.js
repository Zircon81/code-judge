/**
 * 登录全链路诊断：用户文件、内置管理员、登录、会话、各接口可用性。
 * 用法：node tools/check-login-diag.js
 */
import { spawn, execFileSync } from 'node:child_process';
import https from 'node:https';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (Number(process.env.DIAG_PORT || 4841));
const BASE = `https://127.0.0.1:${PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** 带 cookie 的极简客户端。 */
function client() {
  let cookie = '';
  return async function call(pathname, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (cookie) headers.Cookie = cookie;
    const res = await fetch(BASE + pathname, {
      ...options,
      headers,
      // 自签证书：Node 的 fetch 需要显式放宽
      dispatcher: undefined,
    }).catch(e => ({ status: 0, _err: String(e.message) }));
    if (res.status === 0) return { status: 0, error: res._err };
    const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const c of sc) {
      const kv = c.split(';')[0];
      if (kv.startsWith('pyexam_session=')) cookie = kv.split('=')[1] ? kv : '';
    }
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    return { status: res.status, data };
  };
}

/** Node 的 fetch 不认自签证书，改用 https 模块直接请求。 */
function req(pathname, { method = 'GET', body, cookie = '' } = {}) {
  return new Promise(resolve => {
    const data = body ? JSON.stringify(body) : null;
    const r = https.request(BASE + pathname, {
      method,
      rejectUnauthorized: false,
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}),
      },
    }, res => {
      let text = '';
      res.on('data', c => { text += c; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(text); } catch { json = null; }
        resolve({
          status: res.statusCode,
          setCookie: res.headers['set-cookie'] || [],
          data: json,
        });
      });
    });
    r.on('error', e => resolve({ status: 0, error: e.code || e.message }));
    r.setTimeout(8000, () => { r.destroy(); resolve({ status: 0, error: 'timeout' }); });
    if (data) r.write(data);
    r.end();
  });
}

const out = {};

// ① 用户文件
try {
  const users = JSON.parse(await readFile(path.join(ROOT, 'data-test', 'users.json'), 'utf8'));
  out.usersFile = {
    exists: true,
    count: users.length,
    names: users.map(u => `${u.username}(${u.role})`),
    hasBuiltinAdmin: users.some(u => u.username === 'administrator' && u.role === 'admin'),
  };
} catch (e) {
  out.usersFile = { exists: false, error: '文件不存在或无法解析' };
}

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PYEXAM_DATA_DIR: (process.env.PYEXAM_TEST_DIR ? path.resolve(process.env.PYEXAM_TEST_DIR) : path.join(ROOT, 'data-test')), ADMIN_PASSWORD: 'test-admin-pass', PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

try {
  for (let i = 0; i < 90; i++) {
    await sleep(300);
    if (/机考训练/.test(log)) break;
    if (child.exitCode !== null) break;
  }
  await sleep(800);

  out.launchLog = log.split('\n').filter(l => l.trim()).slice(0, 14);

  // ② 启动后用户文件（应该已重建 administrator）
  try {
    const users = JSON.parse(await readFile(path.join(ROOT, 'data-test', 'users.json'), 'utf8'));
    out.usersAfterBoot = {
      count: users.length,
      names: users.map(u => `${u.username}(${u.role})`),
      adminHasHash: users.filter(u => u.role === 'admin').every(u => !!u.hash && !!u.salt),
    };
  } catch {
    out.usersAfterBoot = { error: '仍不存在' };
  }

  // ③ 匿名探测
  out.anonymous = {
    health: (await req('/api/health')).status,
    questions: (await req('/api/questions')).status,
    me: (await req('/api/auth/me')).data,
  };

  // ④ 登录
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { username: 'administrator', password: 'test-admin-pass' },
  });
  const rawCookie = (login.setCookie || []).find(c => c.startsWith('pyexam_session=')) || '';
  const cookie = rawCookie.split(';')[0];

  out.login = {
    status: login.status,
    error: login.data && login.data.error,
    user: login.data && login.data.user ? {
      username: login.data.user.username,
      role: login.data.user.role,
    } : null,
    cookieSet: !!cookie,
    cookieHasSecure: /;\s*Secure/i.test(rawCookie),
    cookieHasHttpOnly: /HttpOnly/i.test(rawCookie),
    cookieSameSite: (/SameSite=([^;]+)/i.exec(rawCookie) || [])[1] || null,
    cookieMaxAge: (/Max-Age=(\d+)/i.exec(rawCookie) || [])[1] || null,
  };

  // ⑤ 带 cookie 的请求
  out.authenticated = {
    me: (await req('/api/auth/me', { cookie })).data,
    questions: (await req('/api/questions', { cookie })).status,
    mode: (await req('/api/mode', { cookie })).status,
    stats: (await req('/api/stats', { cookie })).status,
    submissions: (await req('/api/submissions?limit=5', { cookie })).status,
    dataJson: (await req('/data/questions.json', { cookie })).status,
    solution: (await req('/api/solution/b01', { cookie })).status,
  };

  // ⑥ 判题
  const judge = await req('/api/judge', {
    method: 'POST',
    cookie,
    body: { questionId: 'b01', code: 'a, b = map(int, input().split())\nprint(a + b)' },
  });
  out.judge = {
    status: judge.status,
    all: judge.data && judge.data.all,
    passed: judge.data && judge.data.passed,
    total: judge.data && judge.data.total,
  };

  // ⑦ 密码错误
  const bad = await req('/api/auth/login', {
    method: 'POST',
    body: { username: 'administrator', password: 'wrong-one' },
  });
  out.wrongPassword = { status: bad.status, error: bad.data && bad.data.error };
} catch (e) {
  out.fatal = e.message;
} finally {
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
}

console.log(JSON.stringify(out, null, 1));
