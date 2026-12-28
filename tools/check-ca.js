/**
 * 验证 CA 方案：
 *   ① curl（不加 -k）能连通，说明系统信任链通过
 *   ② 删掉服务器证书强制重签后，CA 指纹不变、curl 仍然通过
 *      —— 这是"装一次长期有效"的核心证明
 * 用法：node tools/check-ca.js
 */
import { spawn, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { readFile, rm, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CERTS = path.join(ROOT, 'data-test', 'certs');
const sleep = ms => new Promise(r => setTimeout(r, ms));

function lanIp() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const info of list || []) {
      if (info.family === 'IPv4' && !info.internal
        && !/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(info.address)) return info.address;
    }
  }
  return null;
}

function curl(url) {
  try {
    const code = execFileSync('curl.exe', ['-sS', '--max-time', '8', '-o', 'NUL', '-w', '%{http_code}', url],
      { encoding: 'utf8', timeout: 12000 });
    return { ok: true, code: String(code).trim() };
  } catch (err) {
    return { ok: false, error: (err.stderr || err.message || '').toString().split(/\r?\n/).filter(Boolean)[0] };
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
  await sleep(800);
  return { child, log: () => log };
}

function kill(c) {
  try { execFileSync('taskkill', ['/PID', String(c.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
}

async function caThumb() {
  const der = await readFile(path.join(CERTS, 'ca.cer'));
  const cert = new crypto.X509Certificate(der);
  return crypto.createHash('sha1').update(cert.raw).digest('hex');
}

const ip = lanIp();
const out = { lanIp: ip };

const caBefore = await caThumb();
out.caThumbBefore = caBefore;

// 第一次：当前证书
const P1 = 4781;
const s1 = await boot(P1);
out.firstRun = {
  local: curl(`https://127.0.0.1:${P1}/api/health`),
  localhost: curl(`https://localhost:${P1}/api/health`),
  lan: ip ? curl(`https://${ip}:${P1}/api/health`) : null,
  logSaysCa: /CA 沿用|已新建 CA/.test(s1.log()),
};
kill(s1.child);
await sleep(500);

// 强制重新签发服务器证书：只删 server.pfx，CA 私钥保留
await rm(path.join(CERTS, 'server.pfx'), { force: true });
const hasCa = await stat(path.join(CERTS, 'ca.pfx')).then(() => true).catch(() => false);
out.caPrivateStillThere = hasCa;

const P2 = 4782;
const s2 = await boot(P2);
const caAfter = await caThumb();
out.caThumbAfter = caAfter;
out.caUnchanged = caBefore === caAfter;
out.secondRun = {
  resigned: /服务器证书已重签/.test(s2.log()),
  local: curl(`https://127.0.0.1:${P2}/api/health`),
  localhost: curl(`https://localhost:${P2}/api/health`),
  lan: ip ? curl(`https://${ip}:${P2}/api/health`) : null,
};
kill(s2.child);
await sleep(300);

console.log(JSON.stringify(out, null, 1));
