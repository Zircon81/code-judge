/**
 * 后台的通知系统。
 *
 * 验的是「后台不再用中间那行绿字」：
 *   · `say()` 走 toast，而不是写 `#status`
 *   · 成功是轻提示，失败要手动关
 *   · 铃铛和面板能开
 *   · 通知中心里能查到历史
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9120 + Math.floor(Math.random() * 10));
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

  const login = await fetch(BASE + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'administrator', password: ADMIN_PASS }),
  }).then(r => r.json()).catch(() => null);

  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1500, height: 950 });

  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 150)));

  await page.goto(BASE + '/admin.html', { waitUntil: 'domcontentloaded' });
  await sleep(600);
  await page.evaluate((t) => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
    sessionStorage.setItem('pyexam_token', t);
    localStorage.removeItem('pyexam:notify:log');
    localStorage.setItem('pyexam:theme', 'dark');
    document.documentElement.dataset.theme = 'dark';
  }, login?.token);
  await page.goto(BASE + '/admin.html#audit', { waitUntil: 'domcontentloaded' });
  await sleep(3000);

  out.pageErrors = errs;

  /* ① 铃铛在不在 */
  out.bell = await page.evaluate(() => {
    const b = document.getElementById('notifyBtn');
    const r = b?.getBoundingClientRect();
    return { exists: !!b, visible: !!r && r.width > 0, unread: b?.dataset.unread };
  });

  /* ② 点「导出」按钮，看是不是走 toast 而不是 #status */
  out.beforeExport = await page.evaluate(() => ({
    statusHidden: document.getElementById('status')?.hidden !== false,
    logLen: JSON.parse(localStorage.getItem('pyexam:notify:log') || '[]').length,
  }));

  await page.evaluate(() => document.getElementById('auditExport')?.click());

  /* 早读：抓 toast（4 秒就没了） */
  out.toastSeen = await page.waitForFunction(
    () => document.querySelectorAll('.toast').length > 0,
    { timeout: 8000, polling: 150 },
  ).then(() => true).catch(() => false);

  await page.evaluate(() => {});

  out.afterExport = await page.evaluate(async () => {
    const mod = await import('/js/notify.js');
    const st = mod.getState();
    return {
      /* 关键：中间那行绿字不该再被写 */
      statusText: document.getElementById('status')?.textContent || '',
      statusHidden: document.getElementById('status')?.hidden !== false,
      logLen: st.log.length,
      latest: st.log[0] ? { kind: st.log[0].kind, title: st.log[0].title, level: st.log[0].level } : null,
      badge: document.getElementById('notifyBtn')?.dataset.unread,
      toastCount: document.querySelectorAll('.toast').length,
    };
  });

  /* ③ 失败走 prominent（带关闭按钮） */
  out.failLevel = await page.evaluate(async () => {
    const mod = await import('/js/notify.js');
    document.querySelectorAll('.toast').forEach(t => t.remove());
    mod.notify('admin.fail', { title: '导出失败', key: 'test-fail', dedupeMs: 0 });
    await new Promise(r => setTimeout(r, 200));
    const box = document.querySelector('.toast--prominent');
    return {
      level: mod.getState().log[0]?.level,
      shown: !!box,
      hasClose: !!box?.querySelector('.toast-close'),
    };
  });

  /* ④ 面板能开、能看到刚才的记录 */
  out.panel = await page.evaluate(async () => {
    document.getElementById('notifyBtn')?.click();
    await new Promise(r => setTimeout(r, 400));
    const p = document.querySelector('.notify-panel');
    return {
      opened: !!p && !p.hidden,
      items: document.querySelectorAll('.notify-item').length,
      text: (p?.textContent || '').slice(0, 80),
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

const A = out.afterExport || {};

const verdict = {
  noPageErrors: (out.pageErrors || []).length === 0,

  bellMounted: out.bell?.exists === true && out.bell?.visible === true,

  /* 核心：不再写那行绿字 */
  statusStaysEmpty: A.statusText === '' && A.statusHidden === true,

  /* 改成 toast */
  toastAppears: out.toastSeen === true,

  /* 也进了历史 */
  logGrows: (A.logLen || 0) > (out.beforeExport?.logLen || 0),
  latestIsAdminOk: A.latest?.kind === 'admin.ok',
  badgeUpdated: Number(A.badge) > 0,

  /* 失败要更重 */
  failIsProminent: out.failLevel?.level === 2 && out.failLevel?.shown === true,
  failHasClose: out.failLevel?.hasClose === true,

  panelWorks: out.panel?.opened === true,
  panelListsHistory: (out.panel?.items || 0) >= 2,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
