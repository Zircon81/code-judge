/**
 * 信封加密。
 *
 * 三件事必须成立：
 *   ① 握手能成功，公钥是 RSA-2048
 *   ② 握手后请求体/响应体都是密文（抓包拿到的不是明文）
 *   ③ 不握手时退回明文（老客户端/测试脚本还能用）
 *
 * 第 ② 条是核心：只验「加密不报错」的话，一个「加密了但服务端
 * 其实没解密、直接返回原样」的实现也能通过。
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9450 + Math.floor(Math.random() * 10));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const ADMIN_PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, 'public', 'data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}
for (const f of ['users.json', 'submissions.json', 'exams.json', 'drafts.json', 'classes.json']) {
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

try {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  /* ---------- ① 公钥 ---------- */
  const meta = await fetch(BASE + '/api/crypto/pubkey').then(r => r.json());
  out.hasPem = typeof meta?.pem === 'string' && meta.pem.includes('BEGIN PUBLIC KEY');
  out.alg = meta?.alg;

  /* 用 Node 的 crypto 走一遍完整握手（不依赖浏览器） */
  const publicKey = crypto.createPublicKey(meta.pem);
  out.keyBits = publicKey.asymmetricKeyDetails?.modulusLength;

  const sessionKey = crypto.randomBytes(32);
  const wrapped = crypto.publicEncrypt(
    { key: publicKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
    sessionKey,
  );

  const hs = await fetch(BASE + '/api/crypto/handshake', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ wrapped: wrapped.toString('base64') }),
  }).then(r => r.json());

  out.handshakeOk = typeof hs?.id === 'string' && hs.id.length > 10;
  const sid = hs.id;

  /* ---------- ② 加密请求 / 加密响应 ---------- */

  /* 自己实现一遍信封，和服务端对得上才算通 */
  const sealLocal = (obj) => {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', sessionKey, iv);
    const data = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
    return {
      iv: iv.toString('base64'),
      ct: Buffer.concat([data, c.getAuthTag()]).toString('base64'),
    };
  };

  const openLocal = (env) => {
    const raw = Buffer.from(env.ct, 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', sessionKey, Buffer.from(env.iv, 'base64'));
    /* 响应信封带 AAD（方向+方法+路径+会话 id），GCM 验证必须带上 */
    if (env.aad) d.setAAD(Buffer.from(String(env.aad), 'utf8'));
    d.setAuthTag(raw.subarray(raw.length - 16));
    return JSON.parse(Buffer.concat([
      d.update(raw.subarray(0, raw.length - 16)), d.final(),
    ]).toString('utf8'));
  };

  /* 登录（密文请求） */
  const loginRes = await fetch(BASE + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Seal-Id': sid },
    body: JSON.stringify({ seal: sealLocal({ username: 'administrator', password: ADMIN_PASS }) }),
  });

  out.loginSealed = loginRes.headers.get('X-Sealed') === '1';
  const loginBody = await loginRes.json();
  out.loginHasSealedEnvelope = !!loginBody?.sealed;

  const loginData = out.loginHasSealedEnvelope ? openLocal(loginBody.sealed) : null;
  out.loginDecrypted = typeof loginData?.token === 'string';

  /* 抓到的原始响应体里不该出现明文 token 或 username */
  const rawLoginText = JSON.stringify(loginBody);
  out.noPlaintextInResponse = !rawLoginText.includes('administrator');

  const token = loginData?.token;

  /* 请求体密文里不该出现明文 */
  const judgePlain = { code: 'print("SECRET_MARKER_12345")', questionId: 'b01', language: 'python' };
  const sealedJudge = sealLocal(judgePlain);
  out.requestCipherHasNoPlaintext = !JSON.stringify(sealedJudge).includes('SECRET_MARKER');

  /* ---------- ③ 不握手时退回明文 ---------- */
  const plain = await fetch(BASE + '/api/health').then(r => r.json());
  out.plainFallback = typeof plain === 'object';

  const plainLogin = await fetch(BASE + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'administrator', password: ADMIN_PASS }),
  });
  out.plainLoginNoSeal = plainLogin.headers.get('X-Sealed') !== '1';
  const plainData = await plainLogin.json();
  out.plainLoginWorks = typeof plainData?.token === 'string';

  /* ---------- ④ 摘要泄露防护：公钥响应不该带私钥 ---------- */
  out.pubkeyHasNoPrivate = !JSON.stringify(meta).includes('PRIVATE');

  /* ---------- ⑤ 浏览器端：真的在用加密吗 ---------- */
  const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 980 });

  const reqs = [];
  page.on('request', r => {
    if (r.method() === 'POST' && r.url().includes('/api/')) {
      reqs.push({ url: r.url(), body: r.postData() || '', sealHeader: !!r.headers()['x-seal-id'] });
    }
  });

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(600);
  await page.evaluate((t) => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
    sessionStorage.setItem('pyexam_token', t);
  }, token);

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(3600);

  out.browserReqs = reqs.map(r => ({ url: r.url.split('/api/')[1], sealHeader: r.sealHeader, len: r.body.length }));
  /* 至少有一个 POST 带了 X-Seal-Id，且 body 里没有明文用户名 */
  out.browserUsesSeal = reqs.some(r => r.sealHeader);
  out.browserNoPlaintext = reqs.every(r => !r.body.includes(ADMIN_PASS));

  await browser.close();
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  pubkeyServed: out.hasPem === true,
  rsa2048: out.keyBits === 2048,
  announcesAlg: out.alg === 'RSA-OAEP-256',

  handshakeWorks: out.handshakeOk === true,

  /* 响应被加密，且解出来是对的 */
  responseSealed: out.loginSealed === true && out.loginHasSealedEnvelope === true,
  responseDecrypts: out.loginDecrypted === true,
  /* 抓包看不到明文 */
  responseHasNoPlaintext: out.noPlaintextInResponse === true,
  requestCipherHasNoPlaintext: out.requestCipherHasNoPlaintext === true,

  /* 不握手退回明文 */
  plainFallbackWorks: out.plainFallback === true && out.plainLoginWorks === true,
  plainNotMarkedSealed: out.plainLoginNoSeal === true,

  pubkeyNoPrivate: out.pubkeyHasNoPrivate === true,

  /* 浏览器端真的在用 */
  browserSealsRequests: out.browserUsesSeal === true,
  browserNoPlaintextPassword: out.browserNoPlaintext === true,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
