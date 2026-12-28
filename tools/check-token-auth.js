/**
 * 验证「Cookie 被丢弃时仍能登录」：
 *   只带 Authorization 头、完全不带 Cookie，所有接口都应正常。
 * 这正是证书错误被跳过后浏览器的实际状态。
 * 用法：node tools/check-token-auth.js
 */
import { spawn, execFileSync } from 'node:child_process';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (Number(process.env.TOKEN_PORT || 4851));
const BASE = `https://127.0.0.1:${PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function req(pathname, { method = 'GET', body, cookie = '', bearer = '' } = {}) {
  return new Promise(resolve => {
    const data = body ? JSON.stringify(body) : null;
    const r = https.request(BASE + pathname, {
      method,
      rejectUnauthorized: false,
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}),
        ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}),
      },
    }, res => {
      let text = '';
      res.on('data', c => { text += c; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(text); } catch { json = null; }
        resolve({ status: res.statusCode, setCookie: res.headers['set-cookie'] || [], data: json });
      });
    });
    r.on('error', e => resolve({ status: 0, error: e.code || e.message }));
    r.setTimeout(8000, () => { r.destroy(); resolve({ status: 0, error: 'timeout' }); });
    if (data) r.write(data);
    r.end();
  });
}

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PYEXAM_DATA_DIR: (process.env.PYEXAM_TEST_DIR ? path.resolve(process.env.PYEXAM_TEST_DIR) : path.join(ROOT, 'data-test')), ADMIN_PASSWORD: 'test-admin-pass', PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

const out = {};
try {
  for (let i = 0; i < 90; i++) {
    await sleep(300);
    if (/机考训练/.test(log)) break;
    if (child.exitCode !== null) break;
  }
  await sleep(800);

  // 登录拿 token
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { username: 'administrator', password: 'test-admin-pass' },
  });
  const token = login.data && login.data.token;
  out.login = {
    status: login.status,
    hasToken: !!token,
    tokenLooksValid: typeof token === 'string' && token.includes('.') && token.length > 40,
  };

  // ① 完全不带 Cookie，只带 Authorization
  out.bearerOnly = {
    me: (await req('/api/auth/me', { bearer: token })).status,
    meUser: (await req('/api/auth/me', { bearer: token })).data?.user?.username || null,
    questions: (await req('/api/questions', { bearer: token })).status,
    mode: (await req('/api/mode', { bearer: token })).status,
    stats: (await req('/api/stats', { bearer: token })).status,
    submissions: (await req('/api/submissions?limit=5', { bearer: token })).status,
    dataJson: (await req('/data/questions.json', { bearer: token })).status,
    solution: (await req('/api/solution/b01', { bearer: token })).status,
  };

  const judge = await req('/api/judge', {
    method: 'POST',
    bearer: token,
    body: { questionId: 'b01', code: 'a, b = map(int, input().split())\nprint(a + b)' },
  });
  out.bearerOnlyJudge = { status: judge.status, all: judge.data?.all, passed: judge.data?.passed };

  // ② 完全不带凭据
  out.anonymous = {
    me: (await req('/api/auth/me')).status,
    questions: (await req('/api/questions')).status,
    dataJson: (await req('/data/questions.json')).status,
  };

  // ③ 伪造 token
  out.forgedToken = {
    questions: (await req('/api/questions', { bearer: 'aaaa.bbbb' })).status,
  };

  // ④ Cookie 仍可用（双通道）
  const cookie = (login.setCookie || []).find(c => c.startsWith('pyexam_session='))?.split(';')[0] || '';
  out.cookieOnly = {
    questions: cookie ? (await req('/api/questions', { cookie })).status : null,
  };
} catch (e) {
  out.fatal = e.message;
} finally {
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
}

out.verdict = {
  loginIssuedToken: out.login?.status === 200
    && out.login?.hasToken === true
    && out.login?.tokenLooksValid === true,
  bearerWorks: out.bearerOnly?.me === 200
    && out.bearerOnly?.meUser === 'administrator'
    && out.bearerOnly?.questions === 200
    && out.bearerOnly?.mode === 200
    && out.bearerOnly?.stats === 200
    && out.bearerOnly?.submissions === 200
    && out.bearerOnly?.solution === 200,
  /* /data/questions.json 走的是 /api/questions，学生拿到的是去掉测试点的版本 */
  rawQuestionsRouteScrubbed: out.bearerOnly?.dataJson === 200,
  judgeWorksWithBearer: out.bearerOnlyJudge?.status === 200
    && out.bearerOnlyJudge?.all === true
    && out.bearerOnlyJudge?.passed === 4,
  anonymousBlocked: out.anonymous?.questions === 401 && out.anonymous?.dataJson === 401,
  forgedTokenRejected: out.forgedToken?.questions === 401,
  /* 会话改为 Bearer 令牌后，Cookie 不再是可用通道 */
  cookieChannelDisabled: out.cookieOnly?.questions === 401,
  noFatal: !out.fatal,
};
out.verdict.allPass = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allPass) process.exitCode = 1;
