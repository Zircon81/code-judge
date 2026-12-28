/**
 * 通知的静默开关。
 *
 * 核心是「静默 ≠ 关闭」：
 *   静默   仍然记录，只是不弹
 *   关闭   什么都不留
 *
 * 如果两者混为一谈，用户临时静音一下，回来会发现这段时间的通知全没了 ——
 * 而他的本意只是「现在别吵我」。
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9140 + Math.floor(Math.random() * 10));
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
    localStorage.removeItem('pyexam:notify:pref');
    localStorage.setItem('pyexam:theme', 'dark');
    document.documentElement.dataset.theme = 'dark';
  }, login?.token);
  await page.goto(BASE + '/admin.html#users', { waitUntil: 'domcontentloaded' });
  await sleep(3000);

  out.pageErrors = errs;

  /* ① 面板里有设置区、三个开关 */
  out.ui = await page.evaluate(async () => {
    document.querySelectorAll('.toast').forEach(t => t.remove());
    document.getElementById('notifyBtn')?.click();
    await new Promise(r => setTimeout(r, 350));

    const panel = document.querySelector('.notify-panel');
    const gear = panel?.querySelector('.notify-gear');
    const box = panel?.querySelector('.notify-settings');

    /* 默认收起 */
    const collapsedByDefault = box ? box.hidden : false;

    gear?.click();
    await new Promise(r => setTimeout(r, 200));

    const keys = [...(panel?.querySelectorAll('.notify-switch') || [])]
      .map(i => i.dataset.pref);

    return {
      hasGear: !!gear,
      collapsedByDefault,
      openedAfterClick: box ? !box.hidden : false,
      switches: keys,
    };
  });

  /* ② 平时会弹 toast */
  out.normal = await page.evaluate(async () => {
    const mod = await import('/js/notify.js');
    mod.setPref({ silent: false });
    document.querySelectorAll('.toast').forEach(t => t.remove());
    mod.notify('admin.ok', { title: '普通通知', key: 'k1', dedupeMs: 0 });
    await new Promise(r => setTimeout(r, 200));
    return { toasts: document.querySelectorAll('.toast').length };
  });

  /* ③ 静默后不弹，但记得下 */
  out.silent = await page.evaluate(async () => {
    const mod = await import('/js/notify.js');
    mod.setPref({ silent: true });
    document.querySelectorAll('.toast').forEach(t => t.remove());

    const before = mod.getState().log.length;
    mod.notify('admin.fail', { title: '静默中的失败', key: 'k2', dedupeMs: 0 });
    await new Promise(r => setTimeout(r, 250));

    const st = mod.getState();
    return {
      toasts: document.querySelectorAll('.toast').length,
      logGrew: st.log.length > before,
      latestLevel: st.log[0]?.level,
      latestTitle: st.log[0]?.title,
      prefSilent: st.pref.silent,
    };
  });

  /* ④ 静默时要压过「页面在后台会自动升档」 */
  out.silentBeatsHidden = await page.evaluate(async () => {
    const mod = await import('/js/notify.js');
    mod.setPref({ silent: true });
    mod.setContext({ exam: true });   /* 考试中，本该升到 urgent */

    document.querySelectorAll('.toast').forEach(t => t.remove());
    mod.notify('violation', { title: '考试中的违规', key: 'k3', dedupeMs: 0 });
    await new Promise(r => setTimeout(r, 200));

    const st = mod.getState();
    mod.setContext({ exam: false });

    return { toasts: document.querySelectorAll('.toast').length, level: st.log[0]?.level };
  });

  /* ⑤ 偏好写进 localStorage，刷新后还在 */
  out.persist = await page.evaluate(() => {
    const raw = JSON.parse(localStorage.getItem('pyexam:notify:pref') || 'null');
    return { saved: !!raw, silent: raw?.silent };
  });

  /* ⑥ 面板标题显示「静默中」 */
  out.titleMark = await page.evaluate(async () => {
    const mod = await import('/js/notify.js');
    mod.setPref({ silent: true });
    /* 触发一次渲染 */
    mod.notify('admin.ok', { title: '刷一次', key: 'k4', dedupeMs: 0 });
    await new Promise(r => setTimeout(r, 200));
    const t = document.querySelector('.notify-panel .notify-title');
    return { text: t?.textContent, hasClass: t?.classList.contains('is-silent') };
  });

  /* ⑦ 静默时铃铛不该有红点 */
  out.badge = await page.evaluate(async () => {
    const mod = await import('/js/notify.js');
    const btn = document.getElementById('notifyBtn');

    /* 先确认非静默时会有角标 */
    mod.setPref({ silent: false });
    mod.notify('admin.ok', { title: '非静默那条', key: 'k5', dedupeMs: 0 });
    await new Promise(r => setTimeout(r, 200));
    const whenLoud = btn?.dataset.unread;

    /* 再开静默，角标应立刻归零 */
    mod.setPref({ silent: true });
    await new Promise(r => setTimeout(r, 200));
    const whenSilent = btn?.dataset.unread;
    const dimmed = btn?.classList.contains('is-silent');

    /* 但记录和未读状态都还在 */
    const st = mod.getState();

    return {
      whenLoud,
      whenSilent,
      dimmed,
      unreadStillCounted: st.unread,
    };
  });

  /* 恢复，别影响后续截图 */
  await page.evaluate(async () => {
    const mod = await import('/js/notify.js');
    mod.setPref({ silent: false });
  });
} catch (e) {
  out.fatal = e.message;
} finally {
  try { if (browser) await browser.close(); } catch { /* 忽略 */ }
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  noPageErrors: (out.pageErrors || []).length === 0,

  /* UI */
  gearExists: out.ui?.hasGear === true,
  settingsCollapsedByDefault: out.ui?.collapsedByDefault === true,
  settingsOpenOnClick: out.ui?.openedAfterClick === true,
  threeSwitches: JSON.stringify(out.ui?.switches) === JSON.stringify(['silent', 'sound', 'native']),

  /* 行为 */
  normalShowsToast: (out.normal?.toasts || 0) >= 1,
  silentHidesToast: out.silent?.toasts === 0,
  silentStillRecords: out.silent?.logGrew === true,
  silentLevelIsZero: out.silent?.latestLevel === 0,

  /*
   * 核心：静默要压过「考试中自动升档」。
   * 用户明确按了静音，系统不该替他决定「这条太重要必须弹」。
   */
  silentBeatsAutoUpgrade: out.silentBeatsHidden?.toasts === 0
    && out.silentBeatsHidden?.level === 0,

  prefPersisted: out.persist?.saved === true && out.persist?.silent === true,
  titleShowsSilent: /静默/.test(out.titleMark?.text || ''),

  /*
   * 静默时铃铛不挂红点。
   *
   * 两条一起验才说明问题：非静默时要有角标（否则「一直是 0」也能通过），
   * 静默时要归零。
   */
  badgeShownWhenLoud: Number(out.badge?.whenLoud) > 0,
  badgeHiddenWhenSilent: out.badge?.whenSilent === '0',
  /* 角标没了但未读还在 —— 记录不该因为静默丢掉 */
  unreadStillCounted: (out.badge?.unreadStillCounted || 0) > 0,
  bellDimmed: out.badge?.dimmed === true,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
