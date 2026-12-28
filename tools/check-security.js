/**
 * 安全加固验证：
 *   ① 管理员密码来自环境变量；未设时生成随机强密码
 *   ② 登录页不再出现明文口令
 *   ③ 连续失败 5 次后锁定
 *   ④ 密码哈希：scrypt(32768) + 32 字节盐 + pepper，文件里不存在明文
 * 用法：node tools/check-security.js
 */
import { spawn, execFileSync } from 'node:child_process';
import https from 'node:https';
import path from 'node:path';
import { readFile, readdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const sleep = ms => new Promise(r => setTimeout(r, ms));

function req(port, pathname, { method = 'GET', body, cookie = '' } = {}) {
  return new Promise(resolve => {
    const data = body ? JSON.stringify(body) : null;
    const r = https.request(`https://127.0.0.1:${port}${pathname}`, {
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
        resolve({ status: res.statusCode, data: json, text, setCookie: res.headers['set-cookie'] || [] });
      });
    });
    r.on('error', e => resolve({ status: 0, error: e.code || e.message }));
    r.setTimeout(10000, () => { r.destroy(); resolve({ status: 0, error: 'timeout' }); });
    if (data) r.write(data);
    r.end();
  });
}

async function boot(port, env = {}) {
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: { ...process.env, PYEXAM_DATA_DIR: DATA_DIR, PORT: String(port), ...env },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  let log = '';
  child.stdout.on('data', d => { log += d; });
  child.stderr.on('data', d => { log += d; });
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    if (/机考训练/.test(log)) break;
    if (child.exitCode !== null) break;
  }
  /*
   * 横幅标题出现时，账号初始化与随机口令还没打印完。
   * 等到最后一行「停止：Ctrl+C」再返回，否则首启口令永远是 null。
   */
  for (let i = 0; i < 60; i++) {
    await sleep(200);
    if (/停止：Ctrl\+C/.test(log)) break;
    if (child.exitCode !== null) break;
  }
  return { child, log: () => log };
}

function kill(c) {
  try { execFileSync('taskkill', ['/PID', String(c.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
}

/** 从启动日志里取出打印的随机密码。 */
function extractPrintedPassword(log) {
  const m = /密码\s{2,}([A-Za-z0-9]{12,})/.exec(log);
  return m ? m[1] : null;
}

const out = {};
const clean = async () => {
  /* 整个目录一起清：只删 users.json 会留下 access/审计等文件，启动时可能把老管理员带回来 */
  await rm(DATA_DIR, { recursive: true, force: true });
};

try {
  // ① 不设环境变量 → 生成随机密码
  await clean();
  const s1 = await boot(4901);
  const printed = extractPrintedPassword(s1.log());
  out.randomAdmin = {
    printedPassword: printed ? printed.length + ' 位' : null,
    notWeakDefault: printed ? printed !== 'admin123' : null,
    logHasWeakEcho: /admin123/.test(s1.log()),
  };

  if (printed) {
    const ok = await req(4901, '/api/auth/login', {
      method: 'POST', body: { username: 'administrator', password: printed },
    });
    out.randomAdmin.loginWithPrinted = ok.status;

    // ③ 连续失败 5 次后应 429
    const codes = [];
    for (let i = 0; i < 6; i++) {
      const r = await req(4901, '/api/auth/login', {
        method: 'POST', body: { username: 'administrator', password: 'definitely-wrong' },
      });
      codes.push(r.status);
    }
    out.lockout = {
      codes,
      lockedAt429: codes.includes(429),
      lockedError: (await req(4901, '/api/auth/login', {
        method: 'POST', body: { username: 'administrator', password: printed },
      })).data?.error,
    };
  }
  kill(s1.child);
  await sleep(500);

  // ② 环境变量指定管理员
  await clean();
  const s2 = await boot(4902, { ADMIN_USER: 'root_admin', ADMIN_PASSWORD: 'Str0ng-Passw0rd!' });
  const login2 = await req(4902, '/api/auth/login', {
    method: 'POST', body: { username: 'root_admin', password: 'Str0ng-Passw0rd!' },
  });
  out.envAdmin = {
    logSaysCreated: /已创建管理员 root_admin/.test(s2.log()),
    logPrintsPassword: /Str0ng-Passw0rd/.test(s2.log()),
    loginStatus: login2.status,
    role: login2.data?.user?.role,
  };
  kill(s2.child);
  await sleep(500);

  // ④ 存储层检查
  const users = JSON.parse(await readFile(path.join(DATA_DIR, 'users.json'), 'utf8'));
  const u = users[0];
  out.storage = {
    hashLength: u.hash ? u.hash.length : 0,
    saltBytes: u.salt ? u.salt.length / 2 : 0,
    alg: u.alg,
    plaintextStored: JSON.stringify(users).includes('Str0ng-Passw0rd'),
    files: (await readdir(DATA_DIR)).filter(f => !f.endsWith('.json')),
  };
  out.pepperExists = (await readFile(path.join(DATA_DIR, 'pepper.key'), 'utf8')).trim().length >= 32;

  // ② 登录页不含明文口令
  await clean();
  const s3 = await boot(4903);
  const page = await req(4903, '/');
  out.loginPage = {
    hasWeakHint: /admin123/.test(page.text),
    hasAdminWord: /administrator/.test(page.text),
  };
  kill(s3.child);
} catch (e) {
  out.fatal = e.message;
} finally {
  await clean();
}

out.verdict = {
  randomPasswordGenerated: Boolean(out.randomAdmin?.printedPassword)
    && out.randomAdmin?.notWeakDefault === true,
  weakPasswordNotEchoed: out.randomAdmin?.logHasWeakEcho === false,
  printedPasswordWorks: out.randomAdmin?.loginWithPrinted === 200,
  lockoutAfterFailures: out.lockout?.lockedAt429 === true,
  envAdminCreated: out.envAdmin?.logSaysCreated === true && out.envAdmin?.loginStatus === 200,
  envPasswordNotLogged: out.envAdmin?.logPrintsPassword === false,
  passwordHashed: out.storage?.hashLength === 128 && out.storage?.saltBytes === 32,
  noPlaintextPassword: out.storage?.plaintextStored === false,
  pepperPresent: out.pepperExists === true,
  loginPageClean: out.loginPage?.hasWeakHint === false,
  noFatal: !out.fatal,
};
out.verdict.allPass = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allPass) process.exitCode = 1;
