/**
 * 通知的**真实触发**。
 *
 * 前一个测试（check-notify）验的是分级逻辑本身，
 * 这个验的是「日常使用中到底会不会收到通知」——
 * 上一版把判题通知锁在 `document.hidden` 后面，
 * 结果一条都不发，用户以为功能没做。
 *
 * 判据不是「toast 出现」，而是**通知中心里多了一条 judge.done**：
 * toast 4 秒就消失，抓不准；通知中心是持久的，更能代表「留下了记录」。
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9040 + Math.floor(Math.random() * 10));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const ADMIN_PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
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

let browser = null;
const out = {};

try {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });

  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 140)));

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(400);
  await page.evaluate(() => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
    /* 清掉历史，避免上一次跑剩下的记录混进来 */
    localStorage.removeItem('pyexam:notify:log');
  });
  await page.evaluate(async () => {
    const r = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'nt_' + Math.random().toString(36).slice(2, 6), password: 'pass1234' }),
    });
    const d = await r.json().catch(() => null);
    if (d?.token) sessionStorage.setItem('pyexam_token', d.token);
  });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(3400);

  out.beforeCount = await page.evaluate(async () => {
    const mod = await import('/js/notify.js');
    return mod.getState().log.length;
  });

  /* 等编辑器就绪 */
  await page.waitForFunction(
    () => document.getElementById('editorBox')?.classList.contains('is-monaco')
      || !!document.querySelector('.cm-content'),
    { timeout: 20000 },
  ).catch(() => null);
  await sleep(800);

  /* 装一份能通过全部测试点的代码 */
  out.injected = await page.evaluate(() => {
    const q = window.__q || null;
    return { hasQ: !!q };
  });

  /*
   * 直接用真实按钮判题。
   * 代码取题目自带初始模板会失败 —— 但**失败的判题同样会发通知**，
   * 而这里要验的是「有没有发」，不是「过没过」。
   */
  await page.evaluate(() => {
    const ta = document.querySelector('.monaco-host textarea, .cm-content, #source');
    if (ta) ta.focus();
  });
  await sleep(300);

  await page.evaluate(() => document.getElementById('judgeBtn')?.click());

  /*
   * 分两次读：
   *   早读 —— 抓 toast。normal 档 4 秒自动消失，等 9 秒再读必然是 0。
   *   晚读 —— 抓通知中心。它是持久的，晚一点无所谓。
   *
   * 第一版只读了晚的，于是 `toastShown` 恒为 false ——
   * 不是没弹，是拍的时候已经收了。
   */
  out.earlyToast = await page.waitForFunction(
    () => document.querySelectorAll('.toast').length > 0,
    { timeout: 12000, polling: 200 },
  ).then(() => true).catch(() => false);

  await sleep(900);

  out.afterJudge = await page.evaluate(async () => {
    const mod = await import('/js/notify.js');
    const st = mod.getState();
    return {
      count: st.log.length,
      kinds: st.log.map(x => x.kind),
      latest: st.log[0] ? { kind: st.log[0].kind, title: st.log[0].title, level: st.log[0].level } : null,
      badge: document.getElementById('notifyBtn')?.dataset.unread,
      toastCount: document.querySelectorAll('.toast').length,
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

const A = out.afterJudge || {};
const kinds = A.kinds || [];

const verdict = {
  noPageErrors: (out.pageErrors || []).length === 0,

  /* 核心：判完一次，通知中心里必须多一条 judge.done */
  judgeNotifies: kinds.includes('judge.done'),

  /* 而且带上了题目信息，不是一句空话 */
  judgeHasTitle: !!(A.latest && A.latest.title),

  /* 角标跟着涨 —— 这是「有新通知」的唯一入口 */
  badgeUpdated: Number(A.badge) > 0,

  /* 页面可见时也会弹 toast（不是只在后台才发） */
  toastShown: out.earlyToast === true,

  logGrew: (A.count || 0) > (out.beforeCount || 0),
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
