/**
 * 验证默认行为：不带参数时为「局域网 + HTTPS」。
 * 用法：node tools/check-defaults.js
 */
import { spawn, execFileSync } from 'node:child_process';
import https from 'node:https';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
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

function probe(url, timeout = 2000) {
  return new Promise(resolve => {
    const isHttps = url.startsWith('https:');
    const mod = isHttps ? https : http;
    const req = mod.get(url, isHttps ? { rejectUnauthorized: false } : {}, res => {
      let b = '';
      res.on('data', c => { b += c; });
      res.on('end', () => resolve({ ok: true, status: res.statusCode, body: b }));
    });
    req.on('error', e => resolve({ ok: false, error: e.code || e.message }));
    req.setTimeout(timeout, () => { req.destroy(); resolve({ ok: false, error: 'timeout' }); });
  });
}

const utf8 = new TextDecoder('utf8');

/** 起一个进程（server 或 bat），等到能通过 https 访问或超时。 */
async function boot(cmd, args, port) {
  const child = spawn(cmd, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let out = '';
  const dec = new TextDecoder('utf8');
  child.stdout.on('data', d => { out += dec.decode(d, { stream: true }); });
  child.stderr.on('data', d => { out += dec.decode(d, { stream: true }); });

  let health = null;
  for (let i = 0; i < 80; i++) {
    await sleep(300);
    health = await probe(`https://127.0.0.1:${port}/api/health`);
    if (health.ok) break;
    if (child.exitCode !== null) break;
  }
  return { child, log: () => out, health };
}

function kill(child) {
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
}

const ip = lanIp();
const out = { lanIp: ip };

// ① 直接跑 server：不传任何环境变量，应默认 https + 0.0.0.0
const P1 = 4661;
const env = { ...process.env };
delete env.HTTPS;
delete env.HOST;
env.PORT = String(P1);
const s1 = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
let log1 = '';
s1.stdout.on('data', d => { log1 += d; });
s1.stderr.on('data', d => { log1 += d; });
let h1 = null;
for (let i = 0; i < 80; i++) {
  await sleep(300);
  h1 = await probe(`https://127.0.0.1:${P1}/api/health`);
  if (h1.ok) break;
  if (s1.exitCode !== null) break;
}
const lanProbe = ip ? await probe(`https://${ip}:${P1}/api/health`) : null;
const plainProbe = await probe(`http://127.0.0.1:${P1}/api/health`);
out.defaultServer = {
  https: h1 ? h1.ok : false,
  lanReachable: lanProbe ? lanProbe.ok : null,
  plainRejected: plainProbe ? !plainProbe.ok : null,
  logSaysLan: /局域网模式/.test(log1),
  logSaysHttps: /HTTPS/.test(log1),
  logHasHttpsUrl: /https:\/\/127\.0\.0\.1:/.test(log1),
};
kill(s1);
await sleep(400);

// ② 只指定端口并关闭浏览器，沿用局域网与 HTTPS 默认值
const P2 = 4662;
const s2 = await boot('cmd.exe', ['/c', 'start.bat', 'nobrowser', String(P2)], P2);
out.batDefault = {
  https: s2.health ? s2.health.ok : false,
  logSaysLan: /局域网模式/.test(s2.log()),
  logSaysHttps: /HTTPS/.test(s2.log()),
  logHasMenu: /请选择/.test(s2.log()),
  logHttpsUrl: new RegExp(`https://127\\.0\\.0\\.1:${P2}/`).test(s2.log()),
};
kill(s2.child);
await sleep(400);

// ③ start.bat local：只关局域网，HTTPS 仍在
const P3 = 4663;
const s3 = await boot('cmd.exe', ['/c', 'start.bat', 'nobrowser', 'local', String(P3)], P3);
const lan3 = ip ? await probe(`https://${ip}:${P3}/api/health`) : null;
out.batLocal = {
  httpsWorks: s3.health ? s3.health.ok : false,
  lanBlocked: lan3 ? !lan3.ok : null,
  logSaysLocal: /本机模式/.test(s3.log()),
  logHasHttpsUrl: new RegExp(`https://127\\.0\\.0\\.1:${P3}/`).test(s3.log()),
};
kill(s3.child);
await sleep(400);

// ④ start.bat local http：本机 + 明文
const P4 = 4664;
const s4 = spawn('cmd.exe', ['/c', 'start.bat', 'nobrowser', 'local', 'http', String(P4)], {
  cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let log4 = '';
s4.stdout.on('data', d => { log4 += utf8.decode(d, { stream: true }); });
s4.stderr.on('data', d => { log4 += utf8.decode(d, { stream: true }); });
let plain4 = null;
for (let i = 0; i < 60; i++) {
  await sleep(300);
  plain4 = await probe(`http://127.0.0.1:${P4}/api/health`);
  if (plain4.ok) break;
  if (s4.exitCode !== null) break;
}
out.batLocalHttp = {
  httpWorks: plain4 ? plain4.ok : false,
  logHasHttpUrl: new RegExp(`http://127\\.0\\.0\\.1:${P4}/`).test(log4),
  logNoHttpsNote: !/HTTPS 说明/.test(log4),
};
kill(s4);
await sleep(400);

out.sample = {
  defaultServer: log1.split('\n').filter(l => l.trim()).slice(0, 12),
  batDefault: s2.log().split('\n').filter(l => l.trim()).slice(0, 18),
};

console.log(JSON.stringify(out, null, 1));
