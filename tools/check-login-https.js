/**
 * 诊断「登录后又被退回登录页」：
 *   分别在 127.0.0.1 与局域网 IP 上走完整登录，检查
 *   证书 SAN 覆盖、Set-Cookie、/api/auth/me、/data/*.json 是否 200。
 * 用法：node tools/check-login-https.js
 */
import { spawn, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { readFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CERTS = path.join(ROOT, 'data-test', 'certs');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (Number(process.env.LOGINHTTPS_PORT || 4821));

const requireHere = createRequire(import.meta.url);
let puppeteer = null;
try { puppeteer = requireHere('puppeteer'); } catch { /* 向上找 */ }
if (!puppeteer) {
  let dir = ROOT;
  for (let i = 0; i < 6 && !puppeteer; i++) {
    dir = path.dirname(dir);
    try { puppeteer = createRequire(path.join(dir, 'package.json'))('puppeteer'); } catch { /* 下一级 */ }
  }
}
if (!puppeteer) throw new Error('未找到 puppeteer');

const sleep = ms => new Promise(r => setTimeout(r, ms));

function allIps() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const info of list || []) {
      if (info.family === 'IPv4' && !info.internal) out.push(info.address);
    }
  }
  return out;
}

await rm(path.join(ROOT, 'data-test', 'users.json'), { force: true });
await rm(path.join(ROOT, 'data-test', 'submissions.json'), { force: true });

// 先看当前证书覆盖了哪些地址
let san = '';
try {
  const der = await readFile(path.join(CERTS, 'server.cer'));
  san = new crypto.X509Certificate(der).subjectAltName || '';
} catch { san = '(读不到 server.cer)'; }

const ips = allIps();
const out = {
  serverCert: {
    san,
    localIps: ips,
    covered: ips.map(ip => ({ ip, inSan: san.includes(ip) })),
  },
};

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PYEXAM_DATA_DIR: (process.env.PYEXAM_TEST_DIR ? path.resolve(process.env.PYEXAM_TEST_DIR) : path.join(ROOT, 'data-test')), ADMIN_PASSWORD: 'test-admin-pass', PORT: String(PORT) },   // 不覆盖 HOST/HTTPS，走默认值
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu', '--mute-audio'] });

async function tryLogin(origin, label) {
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  const errors = [];
  const bad = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('response', r => { if (r.status() >= 400) bad.push(r.status() + ' ' + r.url().replace(origin, '')); });

  const result = { origin };
  try {
    await page.goto(origin + '/', { waitUntil: 'domcontentloaded', timeout: 20000 });
    await sleep(1200);
    result.gateBefore = await page.evaluate(() => getComputedStyle(document.getElementById('authGate')).display !== 'none');

    await page.type('#authUser', 'administrator');
    await page.type('#authPass', 'test-admin-pass');
    await page.click('#authSubmit');

    // 抓 login 的响应头，确认 Set-Cookie 真的下来了
    const loginResp = await page.waitForResponse(
      r => r.url().includes('/api/auth/login'), { timeout: 15000 }
    ).catch(() => null);
    if (loginResp) {
      const sc = loginResp.headers()['set-cookie'] || '';
      result.setCookie = {
        status: loginResp.status(),
        hasCookie: sc.includes('pyexam_session='),
        hasSecure: /;\s*Secure/i.test(sc),
        hasHttpOnly: /HttpOnly/i.test(sc),
        sameSite: (/SameSite=([^;]+)/i.exec(sc) || [])[1] || null,
      };
    }

    await sleep(2600);

    result.after = await page.evaluate(async () => {
      const me = await fetch('/api/auth/me').then(r => r.json()).catch(e => ({ error: String(e) }));
      const q = await fetch('/data/questions.json').catch(() => null);
      return {
        gateVisible: getComputedStyle(document.getElementById('authGate')).display !== 'none',
        qOptions: document.querySelectorAll('#qSelect option').length,
        userBadge: document.getElementById('userBadge').textContent,
        statusText: document.getElementById('authStatus').textContent.trim(),
        statusHidden: (getComputedStyle(document.getElementById('authStatus')).display === 'none'),
        meUser: me && me.user ? me.user.username : null,
        questionsStatus: q ? q.status : 'ERR',
      };
    });
  } catch (e) {
    result.fatal = String(e.message || e).split('\n')[0];
  }
  result.errors = errors;
  result.badResponses = bad.slice(0, 8);
  await page.close();
  return result;
}

try {
  for (let i = 0; i < 90; i++) {
    await sleep(300);
    if (/机考训练/.test(log)) break;
    if (child.exitCode !== null) break;
  }
  await sleep(900);

  out.launchLog = log.split('\n').filter(l => l.trim()).slice(0, 12);

  out.onLoopback = await tryLogin(`https://127.0.0.1:${PORT}`, 'loopback');

  const lanIp = ips.find(ip => !/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip)) || ips[0];
  if (lanIp) out.onLanIp = await tryLogin(`https://${lanIp}:${PORT}`, 'lan');
} catch (e) {
  out.fatal = e.message;
} finally {
  await browser.close();
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  for (const f of ['users.json', 'submissions.json']) {
    await rm(path.join(ROOT, 'data-test', f), { force: true });
  }
}

console.log(JSON.stringify(out, null, 1));
