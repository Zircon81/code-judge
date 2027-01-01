/**
 * 草稿跨 origin 恢复。
 *
 * localStorage 按 origin 隔离 —— 同一台机器上换端口就是另一个站点，
 * 本地草稿全部看不见，用户以为代码丢了。这里模拟的正是那个场景。
 *
 * 不模拟键盘输入：那一步依赖 Monaco 的升级时序，容易测出假失败。
 * 直接往服务端写一条草稿，然后看新 origin 能不能把它捞回编辑器 ——
 * 这才是这次要验的链路。
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT_A = 8810;
const PORT_B = 8811;
const BASE_A = 'http://127.0.0.1:' + PORT_A;
const BASE_B = 'http://127.0.0.1:' + PORT_B;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}
for (const f of ['users.json', 'submissions.json', 'exams.json']) {
  fs.writeFileSync(path.join(DATA_TEST, f), '[]', 'utf8');
}

const start = port => spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(port), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: 'test-admin-pass',
    PYEXAM_DATA_DIR: DATA_TEST,
    PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});

const up = async base => {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(base + '/api/health')).ok) return true; } catch { /* 等 */ }
  }
  return false;
};

let childA = start(PORT_A);
let childB = null;
let browser = null;
const out = {};

try {
  await up(BASE_A);

  /* 注册 + 拿到题目 id */
  const reg = await fetch(BASE_A + '/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'ds_' + Math.random().toString(36).slice(2, 6), password: 'pass1234' }),
  }).then(r => r.json()).catch(() => null);

  out.registered = !!reg?.token;
  const token = reg?.token;
  const auth = { Authorization: 'Bearer ' + token };

  const qs = await fetch(BASE_A + '/api/questions', { headers: auth }).then(r => r.json()).catch(() => []);
  const q = (Array.isArray(qs) ? qs : [])[0];
  out.qid = q?.id;

  /* 直接往服务端写一条草稿，模拟前端推送（代码 + 自定义 stdin） */
  const MARK = 'XORIGIN_' + Date.now().toString(36);
  const put = await fetch(BASE_A + '/api/drafts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...auth },
    body: JSON.stringify({
      questionId: q.id,
      lang: 'python',
      code: `# ${MARK}\nprint("cross origin")\n`,
      stdin: 'STDIN_' + MARK,
    }),
  }).then(r => ({ status: r.status })).catch(e => ({ status: 0, error: e.message }));

  out.written = put;

  const readBack = await fetch(BASE_A + '/api/drafts', { headers: auth })
    .then(r => r.json()).catch(() => null);

  out.writtenBack = {
    keys: readBack ? Object.keys(readBack) : [],
    hasMark: JSON.stringify(readBack || {}).includes(MARK),
  };

  /* ---- 起第二个实例（另一个端口 = 另一个 origin） ---- */
  childB = start(PORT_B);
  await up(BASE_B);

  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });

  /* 先进一次 B，把 terms 与 token 落进它的 origin */
  await page.goto(BASE_B + '/', { waitUntil: 'domcontentloaded' });
  await sleep(400);
  await page.evaluate(t => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
    sessionStorage.setItem('pyexam_token', t);
  }, token);

  /* 此时 B 的 localStorage 里没有任何草稿 */
  out.localStorageOnB = await page.evaluate(
    () => Object.keys(localStorage).filter(k => k.startsWith('pyexam:v1')),
  );

  await page.goto(BASE_B + '/', { waitUntil: 'domcontentloaded' });
  await sleep(3600);

  out.afterSwitch = await page.evaluate((mark) => {
    const ta = document.querySelector('.monaco-host textarea, #source');
    const val = ta?.value || '';
    const stdinValue = document.getElementById('stdin')?.value || '';

    const keys = Object.keys(localStorage).filter(k => k.startsWith('pyexam:v1'));
    const detail = {};
    for (const k of keys) {
      const raw = localStorage.getItem(k) || '';
      detail[k] = { len: raw.length, hasMark: raw.includes(mark) };
    }

    return {
      editorValue: val.slice(0, 100),
      hasMark: val.includes(mark),
      stdinValue: stdinValue.slice(0, 100),
      hasStdinMark: stdinValue.includes('STDIN_' + mark),
      gateVisible: !document.getElementById('authGate')?.hidden,
      storage: detail,
    };
  }, MARK);
} catch (e) {
  out.fatal = e.message;
} finally {
  try { if (browser) await browser.close(); } catch { /* 忽略 */ }
  try { if (childA) childA.kill('SIGKILL'); } catch { /* 忽略 */ }
  try { if (childB) childB.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  /* 写入接口通 */
  writeAccepted: out.written?.status === 200,
  canReadBack: out.writtenBack?.hasMark === true,

  /* 换 origin 后本地确实没有草稿（这正是不修复时的困境） */
  otherOriginHasNoLocal: (out.localStorageOnB || []).length === 0,

  /* 但代码仍然出现在编辑器里 —— 来自服务端 */
  recoveredFromServer: out.afterSwitch?.hasMark === true,
  /* 自定义 stdin 同样要恢复：服务端键是 qid:lang，本地按题号存 */
  stdinRecoveredFromServer: out.afterSwitch?.hasStdinMark === true,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
