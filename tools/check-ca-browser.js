/**
 * 用真实浏览器验证 CA 信任：
 *   ① 首次访问不报证书错误
 *   ② 删掉服务器证书强制重签后，仍然不报错（CA 未变）
 * 同时用 curl --ssl-no-revoke 交叉确认连通性（Schannel 默认会检查吊销，自签环境没有 CRL）。
 * 用法：node tools/check-ca-browser.js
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
const sleep = ms => new Promise(r => setTimeout(r, ms));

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

function lanIp() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const info of list || []) {
      if (info.family === 'IPv4' && !info.internal
        && !/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(info.address)) return info.address;
    }
  }
  return null;
}

function curlNoRevoke(url) {
  try {
    const code = execFileSync('curl.exe',
      ['-sS', '--ssl-no-revoke', '--max-time', '8', '-o', 'NUL', '-w', '%{http_code}', url],
      { encoding: 'utf8', timeout: 12000 });
    return String(code).trim();
  } catch (err) {
    return 'ERR ' + (err.stderr || err.message || '').toString().split(/\r?\n/).filter(Boolean)[0];
  }
}

async function boot(port) {
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: { ...process.env, PYEXAM_DATA_DIR: (process.env.PYEXAM_TEST_DIR ? path.resolve(process.env.PYEXAM_TEST_DIR) : path.join(ROOT, 'data-test')), ADMIN_PASSWORD: 'test-admin-pass', PORT: String(port), HTTPS: '1', HOST: 'lan' },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  let log = '';
  child.stdout.on('data', d => { log += d; });
  child.stderr.on('data', d => { log += d; });
  for (let i = 0; i < 80; i++) {
    await sleep(300);
    if (/机考训练/.test(log)) break;
    if (child.exitCode !== null) break;
  }
  await sleep(900);
  return { child, log: () => log };
}

function kill(c) {
  try { execFileSync('taskkill', ['/PID', String(c.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
}

async function caThumb() {
  const der = await readFile(path.join(CERTS, 'ca.cer'));
  return crypto.createHash('sha1').update(new crypto.X509Certificate(der).raw).digest('hex');
}

/** 打开页面，返回是否出现证书错误。 */
async function probePage(browser, url) {
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 });
    const title = await page.title();
    const isGate = await page.evaluate(() => {
      const g = document.getElementById('authGate');
      return !!g && !g.hidden;
    }).catch(() => false);
    await page.close();
    return { ok: true, title, isGate, errs };
  } catch (e) {
    await page.close().catch(() => { });
    return { ok: false, error: String(e.message || e).split('\n')[0], errs };
  }
}

const ip = lanIp();
const out = { lanIp: ip };
const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu', '--mute-audio'] });

try {
  const caBefore = await caThumb();
  out.caThumbBefore = caBefore;

  // 第一次
  const P1 = 4791;
  const s1 = await boot(P1);
  out.firstRun = {
    browserLocal: await probePage(browser, `https://127.0.0.1:${P1}/`),
    browserLan: ip ? await probePage(browser, `https://${ip}:${P1}/`) : null,
    curlLocal: curlNoRevoke(`https://127.0.0.1:${P1}/api/health`),
  };
  kill(s1.child);
  await sleep(500);

  // 强制重签：只删服务器证书
  await rm(path.join(CERTS, 'server.pfx'), { force: true });

  const P2 = 4792;
  const s2 = await boot(P2);
  const caAfter = await caThumb();
  out.caUnchanged = caBefore === caAfter;
  out.secondRun = {
    resigned: /服务器证书已重签/.test(s2.log()),
    browserLocal: await probePage(browser, `https://127.0.0.1:${P2}/`),
    browserLan: ip ? await probePage(browser, `https://${ip}:${P2}/`) : null,
    curlLocal: curlNoRevoke(`https://127.0.0.1:${P2}/api/health`),
  };
  kill(s2.child);
} catch (e) {
  out.fatal = e.message;
} finally {
  await browser.close();
}

console.log(JSON.stringify(out, null, 1));
