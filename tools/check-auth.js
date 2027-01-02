/**
 * 账号与权限：
 *   ① 未登录时数据接口与题库文件都取不到
 *   ② 首个注册用户是管理员，其余是学生
 *   ③ 学生进不了后台，管理员能进
 *   ④ 提交记录按用户隔离
 * 用法：node tools/check-auth.js
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rm } from 'node:fs/promises';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (Number(process.env.AUTH_PORT || 4741));
const BASE = `http://127.0.0.1:${PORT}`;

for (const f of ['users.json', 'submissions.json', 'exam.json', 'session.key']) {
  await rm(path.join(ROOT, 'data-test', f), { force: true });
}

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PYEXAM_DATA_DIR: (process.env.PYEXAM_TEST_DIR ? path.resolve(process.env.PYEXAM_TEST_DIR) : path.join(ROOT, 'data-test')), ADMIN_PASSWORD: 'test-admin-pass', PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1' },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** 轻量客户端：自己保存 cookie，模拟浏览器会话。 */
function client() {
  let cookie = '';
  /*
   * 认证方式已从 Cookie 改为 Bearer token（见 public/js/api.js 的 TOKEN_KEY）。
   *
   * 这个封装原来只处理 Cookie，改版后所有需要鉴权的请求都拿不到身份，
   * 返回 401 的 {error, needLogin} 对象 —— 于是调用方
   * `(resp.data || []).find(...)` 会炸在 "find is not a function" 上，
   * 看起来像产品 bug，其实是测试的登录方式过期了。
   *
   * 现在两条都带上：token 优先，Cookie 保留（兼容可能的回退路径）。
   */
  let token = '';

  async function call(pathname, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (cookie) headers.Cookie = cookie;
    if (token) headers.Authorization = 'Bearer ' + token;
    /* 修改角色属于危险操作：确认词 + 原因 + 当前管理员密码 */
    if (String(options.method || 'GET').toUpperCase() === 'POST' && /^\/api\/admin\/users\/[^/]+\/role$/.test(pathname)) {
      headers['X-Admin-Confirm'] = 'ROLE';
      headers['X-Admin-Reason'] = encodeURIComponent('auth regression test');
      headers['X-Admin-Password'] = 'test-admin-pass';
    }

    const res = await fetch(BASE + pathname, { ...options, headers });

    // 顺手收 Cookie（保留兼容）
    const set = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const c of set) {
      const kv = c.split(';')[0];
      if (kv.startsWith('pyexam_session=')) {
        cookie = kv.split('=')[1] ? kv : '';
      }
    }

    let data = null;
    try { data = await res.json(); } catch { data = null; }

    // 登录 / 注册会把 token 放在响应体里
    if (data && typeof data.token === 'string' && data.token) {
      token = data.token;
    }

    return { status: res.status, data };
  }
  return {
    call,
    getCookie: () => cookie,
    getToken: () => token,
    clear: () => { cookie = ''; token = ''; },
  };
}

const post = (body) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

const out = {};
try {
  for (let i = 0; i < 60; i++) {
    await sleep(250);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { }
  }

  const anon = client();

  // ① 未登录
  out.anonymous = {
    questions: (await anon.call('/api/questions')).status,
    stats: (await anon.call('/api/stats')).status,
    dataFile: (await fetch(BASE + '/data/questions.json')).status,
    me: (await anon.call('/api/auth/me')).data,
  };

  // ② 内置管理员（服务启动时自动创建）
  const admin = client();
  const loginAdmin = await admin.call('/api/auth/login', post({ username: 'administrator', password: 'test-admin-pass' }));
  out.builtinAdmin = {
    status: loginAdmin.status,
    role: loginAdmin.data?.user?.role,
    username: loginAdmin.data?.user?.username,
  };

  // 注册的账号一律是学生
  const stu = client();
  const reg2 = await stu.call('/api/auth/register', post({ username: 'alice', password: 'pass1234' }));
  out.registered = { status: reg2.status, role: reg2.data?.user?.role };

  // 重名 / 弱密码
  out.duplicate = (await client().call('/api/auth/register', post({ username: 'administrator', password: 'pass1234' }))).status;
  out.weakPassword = (await client().call('/api/auth/register', post({ username: 'bobby', password: '123' }))).status;
  out.badLogin = (await client().call('/api/auth/login', post({ username: 'alice', password: 'wrong-pass' }))).status;

  // ③ 权限
  out.student = {
    adminUsers: (await stu.call('/api/admin/users')).status,
    adminOverview: (await stu.call('/api/admin/overview')).status,
    questions: (await stu.call('/api/questions')).status,
  };
  out.admin = {
    users: (await admin.call('/api/admin/users')).status,
    userCount: (await admin.call('/api/admin/users')).data?.length,
    overview: (await admin.call('/api/admin/overview')).status,
    questionList: (await admin.call('/api/admin/questions')).data?.questions?.length,
  };

  // ④ 提交隔离
  const solve = { questionId: 'b01', code: 'a, b = map(int, input().split())\nprint(a + b)' };
  await stu.call('/api/judge', post(solve));
  const stuSubs = await stu.call('/api/submissions?limit=10');
  const admSubs = await admin.call('/api/admin/submissions?limit=10');
  out.isolation = {
    studentSees: stuSubs.data?.length,
    studentOwnedOnly: Array.isArray(stuSubs.data) && stuSubs.data.every(x => x.userId),
    adminSeesAll: admSubs.data?.length,
    adminSeesUsername: admSubs.data?.[0]?.username,
  };

  // 让管理员也提交一条，才能真的测到"学生读他人记录"
  await admin.call('/api/judge', post(solve));
  const admSubs2 = await admin.call('/api/admin/submissions?limit=10');
  const adminSub = (admSubs2.data || []).find(x => x.username === 'administrator');
  out.crossAccess = adminSub
    ? (await stu.call('/api/submissions/' + adminSub.id)).status
    : null;
  out.adminReadOwn = adminSub
    ? (await admin.call('/api/submissions/' + adminSub.id)).status
    : null;

  // 统计按用户
  const stuStats = await stu.call('/api/stats');
  const admStats = await admin.call('/api/stats');
  out.stats = {
    studentTotal: stuStats.data?.totalSubmissions,
    adminTotal: admStats.data?.totalSubmissions,
  };

  // 登出
  await stu.call('/api/auth/logout', post({}));
  out.afterLogout = (await stu.call('/api/questions')).status;

  // 降级最后一个管理员应被拒
  const users = (await admin.call('/api/admin/users')).data || [];
  const adminUser = users.find(u => u.role === 'admin');
  out.lastAdminGuard = adminUser
    ? (await admin.call('/api/admin/users/' + adminUser.id + '/role', post({ role: 'student' }))).status
    : null;

  const signup = () => client().call('/api/auth/register', post({
    username: 'parallel-signup',
    password: 'pass1234',
  }));
  out.concurrentRegistration = (await Promise.all([signup(), signup()])).map(result => result.status).sort();
} catch (e) {
  out.fatal = e.message;
  out.log = log.split('\n').slice(-8);
} finally {
  child.kill();
  await sleep(300);
  for (const f of ['users.json', 'submissions.json', 'exam.json']) {
    await rm(path.join(ROOT, 'data-test', f), { force: true });
  }
}

console.log(JSON.stringify(out, null, 1));
if (out.fatal || out.afterLogout !== 401 || out.student?.adminUsers !== 403
  || !out.isolation?.studentOwnedOnly || out.isolation.studentSees < 1
  || out.concurrentRegistration?.join(',') !== '200,409') process.exitCode = 1;
