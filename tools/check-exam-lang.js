/**
 * 考试限定技术栈。
 *
 * 两条路径都要堵：
 *   ① 界面上其它语言选项被禁用（改了值只是初始状态，不是约束）
 *   ② 服务端拒绝非限定语言的判题请求（改请求绕不过去）
 *
 * 只做前端的话，直接 POST 一个别的 language 照样能判；
 * 只做后端的话，界面上摆着三个选项、选完才报错，体验很差。
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (8340 + Math.floor(Math.random() * 20));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'solutions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}

const bank = JSON.parse(fs.readFileSync(path.join(DATA_TEST, 'questions.json'), 'utf8'));
const list = Array.isArray(bank) ? bank : bank.questions;
const q0 = list[0];

const now = Date.now();
fs.writeFileSync(path.join(DATA_TEST, 'users.json'), '[]', 'utf8');
fs.writeFileSync(path.join(DATA_TEST, 'submissions.json'), '[]', 'utf8');
fs.writeFileSync(path.join(DATA_TEST, 'exams.json'), JSON.stringify([{
  id: 'exam_lang',
  title: '只考 Python 的考试',
  questionIds: [q0.id],
  /* 限定技术栈 —— 这是这次要验的字段 */
  language: 'python',
  startAt: now - 60000,
  endsAt: now + 3600000,
  durationMs: 3600000,
  createdBy: 'admin',
  createdAt: now - 120000,
  answers: {},
  submitted: {},
  violations: {},
}], null, 2), 'utf8');

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: 'test-admin-pass',
    PYEXAM_DATA_DIR: DATA_TEST,
    PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});

async function api(token, pathname, body) {
  const res = await fetch(BASE + pathname, {
    method: body ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
}

const out = {};
let browser = null;

try {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  /* ---- 后端：非限定语言必须 403 ---- */
  const reg = await api(null, '/api/auth/register', {
    username: 'lang_' + Math.random().toString(36).slice(2, 6),
    password: 'pass1234',
  });
  const token = reg.data?.token;

  const pyJudge = await api(token, '/api/judge', {
    code: 'print(input())',
    questionId: q0.id,
    language: 'python',
  });
  const cJudge = await api(token, '/api/judge', {
    code: '#include <stdio.h>\nint main(){return 0;}',
    questionId: q0.id,
    language: 'c',
  });
  const cppJudge = await api(token, '/api/judge', {
    code: 'int main(){return 0;}',
    questionId: q0.id,
    language: 'cpp',
  });

  out.server = {
    pyStatus: pyJudge.status,
    cStatus: cJudge.status,
    cppStatus: cppJudge.status,
    cError: cJudge.data?.error || '',
    cppError: cppJudge.data?.error || '',
  };

  /* ---- 前端：其它选项必须 disabled ---- */
  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 900 });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(600);

  await page.evaluate(t => sessionStorage.setItem('pyexam_token', t), token);
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(2600);

  out.ui = await page.evaluate(() => {
    const sel = document.getElementById('langSelect');
    if (!sel) return null;

    return {
      value: sel.value,
      options: [...sel.options].map(o => ({
        value: o.value,
        disabled: o.disabled,
        /* 未就绪的语言本来也该是灰的，区分一下 */
        notReady: o.dataset.notReady === '1',
      })),
    };
  });
} catch (e) {
  out.fatal = e.message;
} finally {
  try { if (browser) await browser.close(); } catch { /* 忽略 */ }
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const opts = out.ui?.options || [];
const py = opts.find(o => o.value === 'python');
const c = opts.find(o => o.value === 'c');
const cpp = opts.find(o => o.value === 'cpp');

out.verdict = {
  /* 后端拦住了非限定语言 */
  serverAllowsLimited: out.server?.pyStatus === 200,
  serverBlocksC: out.server?.cStatus === 403,
  serverBlocksCpp: out.server?.cppStatus === 403,

  /* 拒绝理由要说清「限定使用 python」 */
  serverExplains: /限定使用\s*python/i.test(out.server?.cError || ''),

  /* 前端：限定的可选，其余禁用 */
  uiLockedToPython: out.ui?.value === 'python',
  uiPythonEnabled: py ? py.disabled === false : false,
  uiBlocksC: c ? c.disabled === true : false,
  uiBlocksCpp: cpp ? cpp.disabled === true : false,
};
out.verdict.allOk = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allOk) process.exitCode = 1;
