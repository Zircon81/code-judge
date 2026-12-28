/**
 * 验证注册 400 的根因与修复：
 *   ① 请求体被二次 JSON.stringify 时，服务端读到的是字符串 → 400
 *   ② 正确序列化时 → 200
 *   ③ 前端 api.js 的 register / login / startExam 真的能成功
 * 用法：node tools/check-auth-fix.js
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { rm } from 'node:fs/promises';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (Number(process.env.FIX_PORT || 4761));
const BASE = `http://127.0.0.1:${PORT}`;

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

for (const f of ['users.json', 'submissions.json', 'exam.json', 'session.key']) {
  await rm(path.join(ROOT, 'data-test', f), { force: true });
}

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PYEXAM_DATA_DIR: (process.env.PYEXAM_TEST_DIR ? path.resolve(process.env.PYEXAM_TEST_DIR) : path.join(ROOT, 'data-test')), ADMIN_PASSWORD: 'test-admin-pass', PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1' },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function postRaw(bodyText) {
  const res = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: bodyText,
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, error: data?.error, user: data?.user };
}

const out = {};
try {
  for (let i = 0; i < 60; i++) {
    await sleep(250);
    try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch { }
  }

  // ① 复现：请求体已经是字符串，又被 stringify 了一次
  const doubled = JSON.stringify(JSON.stringify({ username: 'dupuser', password: 'pass1234' }));
  out.doubledStringify = await postRaw(doubled);

  // ② 正常序列化
  out.correct = await postRaw(JSON.stringify({ username: 'okuser', password: 'pass1234' }));

  // ③ 前端模块实际调用
  const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu', '--mute-audio'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(800);

  out.frontendApi = await page.evaluate(async () => {
    const api = await import('/js/api.js');
    const result = {};

    try {
      const reg = await api.register('uiuser', 'pass1234');
      result.register = { ok: true, username: reg.user.username, role: reg.user.role };
    } catch (e) {
      result.register = { ok: false, error: e.message };
    }

    try {
      const me = await api.getMe();
      result.me = me.user ? me.user.username : null;
    } catch (e) {
      result.me = 'ERR ' + e.message;
    }

    try {
      const exam = await api.startExam({ title: '接口自测', durationMs: 600000, questionIds: ['b01'] });
      result.startExam = { ok: true, mode: exam.mode, title: exam.title };
    } catch (e) {
      result.startExam = { ok: false, error: e.message };
    }

    try {
      const ended = await api.endExam();
      result.endExam = { ok: true, mode: ended.mode };
    } catch (e) {
      result.endExam = { ok: false, error: e.message };
    }

    try {
      const out2 = await api.logout();
      result.logout = { ok: true };
    } catch (e) {
      result.logout = { ok: false, error: e.message };
    }

    return result;
  });

  out.errors = errors;
  await browser.close();
} catch (e) {
  out.fatal = e.message;
} finally {
  child.kill();
  await sleep(300);
  for (const f of ['users.json', 'submissions.json', 'exam.json']) {
    await rm(path.join(ROOT, 'data-test', f), { force: true });
  }
}

console.log(JSON.stringify(out, null, 1));
