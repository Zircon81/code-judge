/**
 * 验证监听模式：
 *   ① 默认（无 HOST）只监听 127.0.0.1，局域网地址连不上
 *   ② HOST=lan 监听 0.0.0.0，局域网地址能连
 *   ③ 启动日志里打印了局域网地址与安全提示
 * 用法：node tools/check-lan.js
 */
import { spawn } from 'node:child_process';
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

async function tryFetch(url, timeoutMs = 1500) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ac.signal });
    return { ok: true, status: res.status };
  } catch (e) {
    return { ok: false, error: e.name === 'AbortError' ? 'timeout' : (e.cause?.code || e.message) };
  } finally {
    clearTimeout(t);
  }
}

async function runCase(label, port, env, probeUrls) {
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: { ...process.env, PYEXAM_DATA_DIR: (process.env.PYEXAM_TEST_DIR ? path.resolve(process.env.PYEXAM_TEST_DIR) : path.join(ROOT, 'data-test')), ADMIN_PASSWORD: 'test-admin-pass', PORT: String(port), ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let out = '';
  child.stdout.on('data', d => { out += d; });
  child.stderr.on('data', d => { out += d; });

  // 等端口就绪
  for (let i = 0; i < 40; i++) {
    await sleep(200);
    const r = await tryFetch(`http://127.0.0.1:${port}/api/health`);
    if (r.ok) break;
    if (child.exitCode !== null) break;
  }

  const probes = [];
  for (const url of probeUrls) {
    probes.push({ url, ...(await tryFetch(url)) });
  }

  child.kill();
  await sleep(250);

  return { label, port, probes, log: out };
}

const ip = lanIp();
const PORT_A = 4611;
const PORT_B = 4612;

const result = { lanIp: ip };

const local = await runCase('默认（本机模式）', PORT_A, {}, [
  `http://127.0.0.1:${PORT_A}/api/health`,
  ...(ip ? [`http://${ip}:${PORT_A}/api/health`] : []),
]);
result.local = {
  probes: local.probes,
  logHasLanWarning: /局域网模式的边界|注意：局域网模式/.test(local.log),
  logMentionsLan: /局域网\s+http/.test(local.log),
};

const lan = await runCase('HOST=lan（局域网模式）', PORT_B, { HOST: 'lan' }, [
  `http://127.0.0.1:${PORT_B}/api/health`,
  ...(ip ? [`http://${ip}:${PORT_B}/api/health`] : []),
]);
result.lan = {
  probes: lan.probes,
  logHasLanWarning: /局域网模式的边界|注意：局域网模式/.test(lan.log),
  logMentionsLan: /局域网\s+http/.test(lan.log),
  logHasAddress: ip ? lan.log.includes(ip) : null,
};

// 打印启动日志片段，便于人工核对
const slice = s => s.split('\n').filter(l => l.trim()).slice(0, 14).join('\n');
result.logSample = { local: slice(local.log), lan: slice(lan.log) };

console.log(JSON.stringify(result, null, 1));
