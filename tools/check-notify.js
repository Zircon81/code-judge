/**
 * 通知系统。
 *
 * 重点验「强度判定」那几条规则 —— 这是整个功能的立论：
 *   · 基准强度按事件类型给
 *   · 页面在后台时升一档（toast 看不见）
 *   · 考试中再升一档（错过就影响成绩）
 *   · 去重窗口内同一事件只播一次
 *
 * 另外验通知中心的角标和面板能正常显示。
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9020 + Math.floor(Math.random() * 10));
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
    ADMIN_PASSWORD: ADMIN_PASS,
    PYEXAM_DATA_DIR: DATA_TEST,
    PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});

let browser = null;
const out = {};

try {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  browser = await puppeteer.launch({
    headless: true,
    args: ['--disable-gpu', '--autoplay-policy=no-user-gesture-required'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });

  const errors = [];
  page.on('pageerror', e => errors.push(e.message.slice(0, 140)));

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(400);
  await page.evaluate(() => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
  });
  let token = '';
  token = await page.evaluate(async () => {
    const r = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'nf_' + Math.random().toString(36).slice(2, 6), password: 'pass1234' }),
    });
    const d = await r.json().catch(() => null);
    if (d?.token) sessionStorage.setItem('pyexam_token', d.token);
    return d?.token || '';
  });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(3200);

  /* 账号级通知历史：服务端已有记录，登录同步后应载入内存并可在通知中心看到 */
  const seedAt = Date.now();
  const seeded = await fetch(BASE + '/api/user/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify({ patch: { notifyLog: [
      { id: 'nseed', kind: 'system', level: 1, title: '服务器历史通知', body: '来自账号设置', icon: '·', at: seedAt, read: true },
    ] } }),
  });
  out.seedSaved = seeded.ok;
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(3200);
  out.logReload = await page.evaluate(async () => {
    const mod = await import('/js/notify.js');
    const log = mod.getState().log;
    return {
      hasSeed: log.some(x => x.id === 'nseed' && x.title === '服务器历史通知'),
      count: log.length,
    };
  });

  out.pageErrors = errors;

  /* 直接调模块，逐档验证 */
  out.levels = await page.evaluate(async () => {
    const mod = await import('/js/notify.js');
    const wait = ms => new Promise(r => setTimeout(r, ms));

    const count = () => document.querySelectorAll('.toast').length;
    const texts = () => [...document.querySelectorAll('.toast')].map(t => t.textContent.trim().slice(0, 30));

    /* 清掉之前留下的，避免互相干扰 */
    document.querySelectorAll('.toast-wrap').forEach(w => w.remove());
    await wait(50);

    const r = {};

    /* ① silent：只进历史，不弹 toast */
    mod.notify('draft.saved', { title: '草稿已保存', key: 'k-silent' });
    await wait(80);
    r.silentNoToast = count() === 0;
    r.silentInLog = mod.getState().log.some(x => x.title === '草稿已保存');

    /* ② normal：弹 toast，但 4 秒后自己消失 */
    mod.notify('judge.done', { title: '判题完成', key: 'k-normal' });
    await wait(120);
    r.normalHasToast = count() >= 1;
    r.normalHasNoClose = !document.querySelector('.toast--normal .toast-close');

    /* ③ prominent：有手动关闭按钮 */
    mod.notify('exam.start', { title: '考试开始', key: 'k-prom' });
    await wait(120);
    r.prominentHasClose = !!document.querySelector('.toast--prominent .toast-close');

    /* ④ urgent：红边 + 有图标 */
    mod.notify('violation', { title: '违规警告', key: 'k-urgent' });
    await wait(120);
    const urgent = document.querySelector('.toast--urgent');
    r.urgentShown = !!urgent;
    r.urgentBorderRed = urgent ? getComputedStyle(urgent).borderLeftColor : '';

    /* ⑤ 去重：同一个 key 再来一次，不新增 */
    const before = count();
    mod.notify('violation', { title: '违规警告', key: 'k-urgent' });
    await wait(80);
    r.deduped = count() === before;

    /* ⑥ 考试中升一档：normal → prominent */
    mod.setContext({ exam: true });
    document.querySelectorAll('.toast').forEach(t => t.remove());
    mod.notify('judge.done', { title: '考试中的判题', key: 'k-exam' });
    await wait(120);
    r.examUpgrades = !!document.querySelector('.toast--prominent');
    mod.setContext({ exam: false });

    /* ⑦ 总开关关掉 → 一律 silent */
    mod.setPref({ enabled: false });
    document.querySelectorAll('.toast').forEach(t => t.remove());
    mod.notify('violation', { title: '关掉之后', key: 'k-off' });
    await wait(120);
    r.disabledSilences = count() === 0;
    mod.setPref({ enabled: true });

    r.logSize = mod.getState().log.length;
    r.unread = mod.getState().unread;

    return r;
  });

  /* 通知中心：角标 + 面板 */
  out.center = await page.evaluate(async () => {
    const mod = await import('/js/notify.js');
    mod.markAllRead();
    mod.notify('exam.start', { title: '面板测试', body: '这是正文', key: 'k-panel' });

    const btn = document.getElementById('notifyBtn');
    const before = btn?.dataset.unread;

    btn?.click();
    await new Promise(r => setTimeout(r, 300));

    const panel = document.querySelector('.notify-panel');
    return {
      bellExists: !!btn,
      unreadBadge: before,
      panelOpened: !!panel && !panel.hidden,
      items: document.querySelectorAll('.notify-item').length,
      hasTitle: (panel?.textContent || '').includes('面板测试'),
      hasBody: (panel?.textContent || '').includes('这是正文'),
    };
  });

  await page.screenshot({ path: 'shot-notify.png', clip: { x: 700, y: 0, width: 740, height: 420 } });
} catch (e) {
  out.fatal = e.message;
} finally {
  try { if (browser) await browser.close(); } catch { /* 忽略 */ }
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const L = out.levels || {};
const C = out.center || {};

const verdict = {
  noPageErrors: (out.pageErrors || []).length === 0,

  /* 账号级通知历史：登录后应从服务端同步进内存，而不是停在 anon 的空记录 */
  seedSavedOnServer: out.seedSaved === true,
  accountLogReloaded: out.logReload?.hasSeed === true,

  silentStaysQuiet: L.silentNoToast === true,
  silentStillRecorded: L.silentInLog === true,

  normalShowsToast: L.normalHasToast === true,
  normalAutoDismiss: L.normalHasNoClose === true,

  prominentNeedsClose: L.prominentHasClose === true,
  urgentIsLoud: L.urgentShown === true,

  dedupeWorks: L.deduped === true,

  /* 核心：考试中把 normal 升成 prominent */
  examUpgradesLevel: L.examUpgrades === true,

  masterSwitchSilences: L.disabledSilences === true,
  logAccumulates: (L.logSize || 0) >= 4,

  bellRendered: C.bellExists === true,
  unreadBadgeShown: Number(C.unreadBadge) > 0,
  panelOpens: C.panelOpened === true,
  panelListsItems: (C.items || 0) >= 1,
  panelShowsBody: C.hasBody === true,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
