/**
 * 验证 HTML 里的 js/css 引用带了内容指纹，且带指纹的 URL 能正常取到。
 * 用法：node tools/check-asset-version.js
 */
import { spawn, execFileSync } from 'node:child_process';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (Number(process.env.ASSET_PORT || 4881));
const sleep = ms => new Promise(r => setTimeout(r, ms));

function get(pathname) {
  return new Promise(resolve => {
    const r = https.request(`https://127.0.0.1:${PORT}${pathname}`, { rejectUnauthorized: false }, res => {
      let body = '';
      res.on('data', c => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, cc: res.headers['cache-control'], body }));
    });
    r.on('error', e => resolve({ err: e.code || e.message }));
    r.setTimeout(4000, () => { r.destroy(); resolve({ err: 'timeout' }); });
    r.end();
  });
}

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PYEXAM_DATA_DIR: (process.env.PYEXAM_TEST_DIR ? path.resolve(process.env.PYEXAM_TEST_DIR) : path.join(ROOT, 'data-test')), ADMIN_PASSWORD: 'test-admin-pass', PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

const out = {};
try {
  for (let i = 0; i < 90; i++) {
    await sleep(300);
    if (/机考训练/.test(log)) break;
    if (child.exitCode !== null) break;
  }
  await sleep(700);

  const page = await get('/');
  out.pageStatus = page.status;

  const refs = [...(page.body || '').matchAll(/(?:src|href)="((?:js|css)\/[^"]+)"/g)].map(m => m[1]);
  out.refs = refs;
  out.allVersioned = refs.length > 0 && refs.every(r => r.includes('?v='));

  // 带指纹的资源应能正常拿到，且内容非空
  const checks = [];
  for (const r of refs.slice(0, 4)) {
    const res = await get('/' + r);
    checks.push({ ref: r, status: res.status, bytes: (res.body || '').length, cc: res.cc });
  }
  out.assetFetch = checks;

  // 不带指纹的裸路径也应仍可访问（兼容旧缓存与直接引用）
  const bare = await get('/js/main.js');
  out.bareAsset = { status: bare.status, bytes: (bare.body || '').length };
} catch (e) {
  out.fatal = e.message;
} finally {
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
}

console.log(JSON.stringify(out, null, 1));
