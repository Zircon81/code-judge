/**
 * 验证 start.ps1：用系统自带的 powershell.exe（5.1）跑，确认 BOM 生效、能起服务。
 * 用法：node tools/check-startps1.js
 */
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function tryFetch(url, timeoutMs = 1200) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ac.signal });
    return { ok: true, status: res.status, body: await res.text() };
  } catch (e) {
    return { ok: false, error: e.name === 'AbortError' ? 'timeout' : e.message };
  } finally {
    clearTimeout(t);
  }
}

// BOM 检查
const bytes = await readFile(path.join(ROOT, 'start.ps1'));
const hasBom = bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF;

function runPs1(args, port) {
  return new Promise(resolve => {
    const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'start.ps1', ...args], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let out = '';
    // start.ps1 是 UTF-8(BOM)，PowerShell 输出到管道时按控制台编码（本机为 GBK）
    const gbk = new TextDecoder('gbk');
    child.stdout.on('data', d => { out += gbk.decode(d, { stream: true }); });
    child.stderr.on('data', d => { out += gbk.decode(d, { stream: true }); });

    (async () => {
      let health = null;
      for (let i = 0; i < 60; i++) {
        await sleep(250);
        const r = await tryFetch(`http://127.0.0.1:${port}/api/health`);
        if (r.ok) { health = r; break; }
      }
      try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
      await sleep(400);
      resolve({ out, health });
    })();
  });
}

const P1 = 4631;
const local = await runPs1(['-Port', String(P1), '-NoBrowser'], P1);

const P2 = 4632;
const lan = await runPs1(['-Port', String(P2), '-Lan', '-NoBrowser'], P2);

const result = {
  bom: hasBom,
  local: {
    started: !!local.health,
    status: local.health?.status ?? null,
    hasNode: /Node\.js\s+v\d+/.test(local.out),
    hasPython: /Python\s+Python\s+\d/.test(local.out),
    hasFileCheck: /关键文件\s+齐全/.test(local.out),
    hasPortCheck: /端口\s+4631\s+空闲/.test(local.out),
    hasUrl: local.out.includes(`http://127.0.0.1:${P1}/`),
    noLanBanner: !/局域网模式/.test(local.out),
    noParseError: !/ParserError|无法识别|is not recognized/.test(local.out),
  },
  lan: {
    started: !!lan.health,
    hasLanIp: /局域网地址\s+\d+\.\d+\.\d+\.\d+/.test(lan.out),
    hasLanUrl: new RegExp(`局域网\\s+http://\\d+\\.\\d+\\.\\d+\\.\\d+:${P2}/`).test(lan.out),
    hasBoundary: /没有容器隔离/.test(lan.out),
  },
  sample: {
    local: local.out.split('\n').filter(l => l.trim()).slice(0, 14),
    lan: lan.out.split('\n').filter(l => l.trim()).slice(0, 18),
  },
};

console.log(JSON.stringify(result, null, 1));
