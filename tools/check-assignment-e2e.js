/**
 * 作业的端到端：从「学习 → 作业」点进去做题，判题请求要带上 assignmentId。
 *
 * 接口层已经单独验过（check-assignment-isolation），这里验的是前端有没有
 * 真的把上下文传下去 —— 少传一个字段的话，学生做完作业进度不动，
 * 而界面上一切正常。
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9300 + Math.floor(Math.random() * 10));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const ADMIN_PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, 'public', 'data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}
for (const f of ['users.json', 'submissions.json', 'exams.json', 'drafts.json']) {
  fs.writeFileSync(path.join(DATA_TEST, f), '[]', 'utf8');
}

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: ADMIN_PASS, PYEXAM_DATA_DIR: DATA_TEST, PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});

const out = {};
const H = t => ({ 'Content-Type': 'application/json', Authorization: 'Bearer ' + t });

try {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const login = await fetch(BASE + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'administrator', password: ADMIN_PASS }),
  }).then(r => r.json());

  const stu = await fetch(BASE + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'e2e_' + Math.random().toString(36).slice(2, 6), password: 'pass1234' }),
  }).then(r => r.json());

  const asg = await fetch(BASE + '/api/admin/assignments', {
    method: 'POST', headers: H(login.token),
    body: JSON.stringify({ title: '端到端作业', questionIds: ['b01'], dueAt: Date.now() + 864e5 }),
  }).then(r => r.json());
  out.asgId = asg.id;

  const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 960 });

  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 150)));

  /* 拦截判题请求，记下 body */
  const judgeBodies = [];
  page.on('request', req => {
    if (req.method() === 'POST' && req.url().endsWith('/api/judge')) {
      try { judgeBodies.push(JSON.parse(req.postData() || '{}')); } catch { /* 忽略 */ }
    }
  });

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(400);
  await page.evaluate((t) => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
    localStorage.setItem('pyexam:theme', 'dark');
    sessionStorage.setItem('pyexam_token', t);
  }, stu.token);
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(3400);

  /* 打开「学习 → 作业」，点第一份作业 */
  out.openStudy = await page.evaluate(async () => {
    document.getElementById('studyBtn')?.click();
    await new Promise(r => setTimeout(r, 400));
    [...document.querySelectorAll('.study-tab')].find(t => t.textContent === '作业')?.click();
    await new Promise(r => setTimeout(r, 900));

    const item = document.querySelector('#studyBody .asg-item.is-clickable');
    if (!item) return { ok: false, items: document.querySelectorAll('#studyBody .asg-item').length };
    item.click();
    await new Promise(r => setTimeout(r, 900));
    return { ok: true };
  });

  out.currentQ = await page.evaluate(() => ({
    title: document.querySelector('.q-title, #qTitle')?.textContent?.slice(0, 20) || '',
    hint: document.getElementById('hintBox')?.hidden === false,
  }));

  /* 填一段能过 b01 的代码并判题 */
  await page.waitForFunction(
    () => document.getElementById('editorBox')?.classList.contains('is-monaco')
      || !!document.querySelector('.cm-content'),
    { timeout: 20000 },
  ).catch(() => null);
  await sleep(600);

  out.injected = await page.evaluate(() => {
    const code = 'a, b = map(int, input().split())\nprint(a + b)\n';
    /* 优先走 Monaco 的 API，退化到 textarea */
    const ta = document.querySelector('.monaco-host textarea, .cm-content, #source');
    if (!ta) return false;
    if (ta.tagName === 'TEXTAREA') {
      ta.value = code;
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    }
    return false;
  });

  await page.evaluate(() => document.getElementById('judgeBtn')?.click());
  await sleep(9000);

  out.judgeBody = judgeBodies[0] || null;
  out.judgeHasAssignmentId = !!(judgeBodies[0]?.assignmentId);

  out.result = await page.evaluate(async () => {
    const mod = await import('/js/api.js');
    let p = null;
    try {
      const list = await mod.listAssignments();
      p = list?.[0]?.progress || null;
    } catch { /* 忽略 */ }
    return {
      status: document.getElementById('stateBadge')?.textContent || '',
      progress: p,
    };
  });

  out.pageErrors = errs;
  await browser.close();
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  noPageErrors: (out.pageErrors || []).length === 0,
  entersAssignment: out.openStudy?.ok === true,

  /*
   * 判题请求被信封加密了。
   *
   * 抓到的 body 是 `{ seal: { iv, ct } }`，看不到 assignmentId ——
   * 所以「有没有带上作业上下文」不能靠解析请求体来验，
   * 要看结果：进度条真的涨了，说明服务端确实把这次作答记进了那份作业。
   */
  judgeRequestSealed: !!(out.judgeBody && out.judgeBody.seal),

  /* 判题成功并计入进度 —— 这一条才是 assignmentId 真正生效的证据 */
  judged: /通过|答案错误|运行/.test(out.result?.status || ''),
  progressUpdated: (out.result?.progress?.solved || 0) >= 1,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
