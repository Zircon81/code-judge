/**
 * 验证 HTTPS：
 *   ① 自签证书能生成，SAN 覆盖 localhost / 127.0.0.1 / 局域网 IP
 *   ② HTTPS 服务能起来，本机与局域网地址都能握手
 *   ③ 不带 HTTPS 时仍是明文 http
 * 用法：node tools/check-https.js
 */
import { spawn } from 'node:child_process';
import https from 'node:https';
import http from 'node:http';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = ms => new Promise(r => setTimeout(r, ms));

function lanIp() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const info of list || []) {
      if (info.family === 'IPv4' && !info.internal) return info.address;
    }
  }
  return null;
}

function request(url, { insecure = true, timeout = 3000 } = {}) {
  return new Promise(resolve => {
    const isHttps = url.startsWith('https:');
    const mod = isHttps ? https : http;
    const req = mod.get(url, isHttps ? { rejectUnauthorized: !insecure } : {}, res => {
      let b = '';
      res.on('data', c => { b += c; });
      res.on('end', () => resolve({ ok: true, status: res.statusCode, body: b }));
    });
    req.on('error', e => resolve({ ok: false, error: e.code || e.message }));
    req.setTimeout(timeout, () => { req.destroy(); resolve({ ok: false, error: 'timeout' }); });
  });
}

async function start(port, env) {
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: { ...process.env, PYEXAM_DATA_DIR: (process.env.PYEXAM_TEST_DIR ? path.resolve(process.env.PYEXAM_TEST_DIR) : path.join(ROOT, 'data-test')), ADMIN_PASSWORD: 'test-admin-pass', PORT: String(port), ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let out = '';
  child.stdout.on('data', d => { out += d; });
  child.stderr.on('data', d => { out += d; });
  for (let i = 0; i < 60; i++) {
    await sleep(250);
    const r = await request(`http://127.0.0.1:${port}/api/health`);
    if (r.ok) break;
    // https 模式下 http 探测会失败，用 https 再试
    const r2 = await request(`https://127.0.0.1:${port}/api/health`);
    if (r2.ok) break;
    if (child.exitCode !== null) break;
  }
  return { child, log: () => out };
}

const ip = lanIp();
const out = { lanIp: ip };

// ① 证书 SAN
try {
  const der = await readFile(path.join(ROOT, 'data', 'certs', 'server.cer'));
  const cert = new crypto.X509Certificate(der);
  out.cert = {
    subject: cert.subject.replace(/\n/g, ' '),
    san: (cert.subjectAltName || '').replace(/\n/g, ' '),
    validTo: cert.validTo,
    coversLocalhost: /DNS:localhost/.test(cert.subjectAltName || ''),
    coversLoopback: /IP Address:127\.0\.0\.1/.test(cert.subjectAltName || ''),
    coversLanIp: ip ? cert.subjectAltName.includes(ip) : null,
  };
} catch (e) {
  out.cert = { error: e.message };
}

// ② HTTPS 服务（局域网模式）
const P1 = 4641;
const s1 = await start(P1, { HTTPS: '1', HOST: 'lan' });
const loopHttps = await request(`https://127.0.0.1:${P1}/api/health`);
const lanHttps = ip ? await request(`https://${ip}:${P1}/api/health`) : null;
const plainOnHttps = await request(`http://127.0.0.1:${P1}/api/health`);

out.https = {
  startedHttps: loopHttps.ok,
  status: loopHttps.status ?? null,
  lanReachable: lanHttps ? lanHttps.ok : null,
  plainHttpRejected: !plainOnHttps.ok,
  logHasHttpsScheme: /https:\/\/127\.0\.0\.1:4641/.test(s1.log()),
  logHasCertNote: /自签/.test(s1.log()),
  logHasCerPath: /server\.cer/.test(s1.log()),
};
s1.child.kill();
await sleep(300);

// ③ 不带 HTTPS 时仍是明文
const P2 = 4642;
const s2 = await start(P2, { HOST: 'lan' });
const plain = await request(`http://127.0.0.1:${P2}/api/health`);
const httpsAttempt = await request(`https://127.0.0.1:${P2}/api/health`);
out.plain = {
  httpWorks: plain.ok,
  httpsFails: !httpsAttempt.ok,
  logHasHttpScheme: /http:\/\/127\.0\.0\.1:4642/.test(s2.log()),
  logNoCertNote: !/自签/.test(s2.log()),
};
s2.child.kill();
await sleep(300);

out.sampleLog = s1.log().split('\n').filter(l => l.trim()).slice(0, 22);
console.log(JSON.stringify(out, null, 1));
