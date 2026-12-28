/**
 * 验证「证书已装进受信任的根」这件事真的生效：
 *   ① 当前用户根存储里能查到该证书
 *   ② curl（走 Windows Schannel，读系统存储）不带 -k 也能连上 HTTPS
 *   ③ 换成本机局域网 IP 访问同样可信（验证 SAN）
 * 用法：node tools/check-trust.js
 */
import { spawn, execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (Number(process.env.TRUST_PORT || 4681));
const sleep = ms => new Promise(r => setTimeout(r, ms));

function lanIp() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const info of list || []) {
      if (info.family === 'IPv4' && !info.internal) return info.address;
    }
  }
  return null;
}

function curl(url) {
  try {
    const out = execFileSync('curl.exe', ['-sS', '--max-time', '6', '-o', 'NUL', '-w', '%{http_code}', url], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 10000,
    });
    return { ok: true, code: String(out).trim() };
  } catch (err) {
    const msg = (err.stderr || err.message || '').toString().split(/\r?\n/).filter(Boolean)[0] || 'error';
    return { ok: false, error: msg };
  }
}

const out = { lanIp: lanIp() };

// ① 根存储
try {
  const store = execFileSync('certutil', ['-store', '-user', 'Root'], { encoding: 'utf8' });
  const hit = /Python Exam IDE/.test(store);
  const lines = store.split(/\r?\n/).filter(l => /Python Exam IDE|BC0AA0525A37E94983AC3FB03E9E907E506C44D7/.test(l));
  out.rootStore = { installed: hit, evidence: lines.slice(0, 2) };
} catch (e) {
  out.rootStore = { error: e.message };
}

// ② 起服务并用 curl 验证
const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PYEXAM_DATA_DIR: (process.env.PYEXAM_TEST_DIR ? path.resolve(process.env.PYEXAM_TEST_DIR) : path.join(ROOT, 'data-test')), ADMIN_PASSWORD: 'test-admin-pass', PORT: String(PORT), HTTPS: '1', HOST: 'lan' },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

for (let i = 0; i < 80; i++) {
  await sleep(300);
  if (/已启动|机考训练/.test(log)) break;
  if (child.exitCode !== null) break;
}
await sleep(600);

out.local = curl(`https://127.0.0.1:${PORT}/api/health`);
if (out.lanIp) out.lan = curl(`https://${out.lanIp}:${PORT}/api/health`);
if (out.lanIp) out.localhost = curl(`https://localhost:${PORT}/api/health`);

child.kill();
await sleep(300);

console.log(JSON.stringify(out, null, 1));
