/**
 * 验证「自动打开的地址」：默认应是 https + 局域网 IP，而不是 http + 127.0.0.1。
 * 用 nobrowser / -NoBrowser 让它把地址打印出来，避免真的弹浏览器。
 * 用法：node tools/check-openurl.js
 */
import { spawn, execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = ms => new Promise(r => setTimeout(r, ms));

function lanIp() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const info of list || []) {
      if (info.family === 'IPv4' && !info.internal
        && !/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(info.address)) {
        return info.address;
      }
    }
  }
  return null;
}

const gbk = new TextDecoder('gbk');
const ip = lanIp();

function run(cmd, args, port, decode) {
  return new Promise(resolve => {
    const child = spawn(cmd, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    const dec = decode === 'gbk' ? gbk : new TextDecoder('utf8');
    child.stdout.on('data', d => { out += dec.decode(d, { stream: true }); });
    child.stderr.on('data', d => { out += dec.decode(d, { stream: true }); });
    setTimeout(() => {
      try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
      resolve(out);
    }, 12000);
  });
}

const out = { lanIp: ip };

// start.bat 默认（局域网 + HTTPS + nobrowser）
// 注意：nobrowser 只是不弹浏览器，服务仍会启动并占用端口，所以给独立端口
const bat = await run('cmd.exe', ['/c', 'start.bat', 'nobrowser', '4691'], 4691, 'utf8');
const batLine = (bat.split('\n').find(l => l.includes('[访问]')) || '').trim();
out.bat = {
  line: batLine,
  isHttps: /https:\/\//.test(batLine),
  usesLanIp: ip ? batLine.includes(ip) : null,
  notLoopback: !/127\.0\.0\.1/.test(batLine),
};

// start.ps1 默认
const ps1 = await run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'start.ps1', '-Port', '4692', '-NoBrowser'], 4692, 'gbk');
const ps1Line = (ps1.split('\n').find(l => l.includes('将打开')) || '').trim();
out.ps1 = {
  line: ps1Line,
  isHttps: /https:\/\//.test(ps1Line),
  usesLanIp: ip ? ps1Line.includes(ip) : null,
  notLoopback: !/127\.0\.0\.1/.test(ps1Line),
};

// 本机模式仍应回落到 127.0.0.1
const local = await run('cmd.exe', ['/c', 'start.bat', 'local', 'nobrowser', '4693'], 4693, 'utf8');
const localLine = (local.split('\n').find(l => l.includes('[访问]')) || '').trim();
out.batLocal = {
  line: localLine,
  isLoopback: /127\.0\.0\.1/.test(localLine),
  isHttps: /https:\/\//.test(localLine),
};

console.log(JSON.stringify(out, null, 1));
