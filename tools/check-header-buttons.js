/**
 * 页头：版本号移除、模式切换归入操作组、管理员也能看到考试中心。
 *
 *   ① 页头不再出现 v1.0.0
 *   ② 模式徽章和「考试中心 / 学习 / 后台 / 退出」在同一组
 *   ③ 管理员登录后，考试中心与学习都可见
 *   ④ 学生登录后也一样可见
 * 用法：node tools/check-header-buttons.js
 */
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5811);
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'test-admin-pass';
const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');
const sleep = ms => new Promise(r => setTimeout(r, ms));

await rm(DATA_TEST, { recursive: true, force: true });
const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1', ADMIN_PASSWORD: PASS, PYEXAM_DATA_DIR: DATA_TEST, PYEXAM_TEST_MODE: '1', PYEXAM_AI_WARMUP: '0', PYEXAM_DISABLE_DOCKER: '1' },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

const out = {};
const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });

const readHeader = page => page.evaluate(() => {
  const groups = [...document.querySelectorAll('.hs-group')];
  const visible = el => el && !el.hidden && getComputedStyle(el).display !== 'none';

  // 找出包含 modeBadge 的那一组，看它和哪些按钮同组
  const opGroup = groups.find(g => g.querySelector('#modeBadge'));
  const btnNames = opGroup
    ? [...opGroup.querySelectorAll('button, a')].filter(visible).map(b => (b.textContent || '').trim())
    : [];

  return {
    headerText: (document.querySelector('.site-header')?.textContent || '').replace(/\s+/g, ' ').trim(),
    hasVersionTag: !!document.querySelector('.version-tag'),
    // 页头里不该出现 v1.0.0
    headerHasVersionText: /v\d+\.\d+\.\d+/.test(document.querySelector('.site-header')?.textContent || ''),
    // 页眉里不该再有模式徽章
    modeInHeader: !!document.querySelector('.site-header #modeBadge'),
    // 题面卡片的题号行应该带着它
    modeInQCard: !!document.querySelector('.q-card #modeBadge'),
    modeText: document.getElementById('modeBadge')?.textContent.trim() || '',
    opGroupButtons: btnNames,
    examCenterVisible: visible(document.getElementById('myResultBtn')),
    studyVisible: visible(document.getElementById('studyBtn')),
    adminVisible: visible(document.getElementById('adminLink')),
    logoutInHeader: !!document.querySelector('.practice-navigation #logoutBtn'),
    logoutInModal: !!document.querySelector('#acctModal .acct-actions #logoutBtn'),
  };
});

try {
  for (let i = 0; i < 140; i++) { await sleep(300); try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* waiting */ } }
  await sleep(500);

  // ---- 学生 ----
  const stu = await browser.newPage();
  await stu.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  await stu.setViewport({ width: 1300, height: 900 });
  const errs = [];
  stu.on('pageerror', e => errs.push(e.message.slice(0, 100)));

  await stu.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await stu.click('#tabRegister');
  await sleep(200);
  await stu.type('#authUser', 'stu_hdr');
  await stu.type('#authPass', 'pass1234');
  await stu.click('#authSubmit');
  await sleep(7500);

  out.student = await readHeader(stu);

  /* 学生端账号弹层：退出登录按钮位于弹层内，页头不再有「退出」 */
  await stu.click('#userBadge');
  await sleep(400);
  out.studentAccountModal = await stu.evaluate(() => {
    const modal = document.getElementById('acctModal');
    const logout = document.querySelector('#acctModal .acct-actions #logoutBtn');
    const rename = document.getElementById('acctRename');
    const passwd = document.getElementById('acctPasswd');
    return {
      visible: !!modal && !modal.hidden,
      logoutText: logout?.textContent.trim() || '',
      logoutVisible: !!logout && getComputedStyle(logout).display !== 'none' && logout.getBoundingClientRect().width > 0,
      actions: [...document.querySelectorAll('#acctModal .acct-actions button')].map(b => b.textContent.trim()),
      sameRow: !!logout && !!rename && !!passwd
        && Math.abs(logout.getBoundingClientRect().top - rename.getBoundingClientRect().top) < 4,
    };
  });

  /* 桌面端注入脚本：模拟 Tauri 窗口 API，全屏按钮应进入页头三图标组并同样式 */
  const chromeSource = (await import('node:fs')).readFileSync(path.join(ROOT, 'desktop', 'ui', 'desktop-chrome.js'), 'utf8');
  out.desktopButton = await stu.evaluate(async (code) => {
    window.__TAURI__ = { window: { getCurrentWindow: () => ({
      isFullscreen: async () => true,
      setFullscreen: async (next) => { window.__lastFullscreen = next; },
    }) } };
    // eslint-disable-next-line no-eval
    (0, eval)(code);
    await new Promise(r => setTimeout(r, 250));
    const btn = document.getElementById('cj-desktop-fullscreen');
    const theme = document.getElementById('themeBtn');
    const meta = document.querySelector('.practice-header .hs-meta');
    if (!btn) return { present: false };
    const br = btn.getBoundingClientRect();
    const tr = theme.getBoundingClientRect();
    const before = btn.title;
    btn.click();
    await new Promise(r => setTimeout(r, 120));
    return {
      present: true,
      inMeta: btn.parentElement === meta,
      afterTheme: theme.nextElementSibling === btn,
      className: btn.className,
      sameSize: Math.abs(br.width - tr.width) < 1 && Math.abs(br.height - tr.height) < 1,
      sameTop: Math.abs(br.top - tr.top) < 1,
      labelBefore: before,
      labelAfter: btn.title,
      pressed: btn.getAttribute('aria-pressed'),
      called: window.__lastFullscreen,
      fixed: getComputedStyle(btn).position === 'fixed',
      siblings: [...meta.querySelectorAll('button')].map(b => b.id),
    };
  }, chromeSource);

  // ---- 管理员 ----
  const adm = await browser.newPage();
  /* 学生页可能把「记住我」令牌写进同源 localStorage；管理员页单独清空后再进入登录闸门 */
  await adm.evaluateOnNewDocument(()=>{
    try { localStorage.clear(); sessionStorage.clear(); } catch {}
    localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()}));
  });
  await adm.setViewport({ width: 1300, height: 900 });
  adm.on('pageerror', e => errs.push(e.message.slice(0, 100)));

  await adm.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await adm.click('#tabLogin');
  await sleep(200);
  // 管理员账号名默认是 administrator（见 server/auth.js 的 ADMIN_USER）
  await adm.type('#authUser', 'administrator');
  await adm.type('#authPass', PASS);
  await adm.click('#authSubmit');
  await sleep(7500);

  out.admin = await readHeader(adm);

  await adm.screenshot({ path: path.join(ROOT, 'hdr-admin.png'), clip: { x: 0, y: 0, width: 1300, height: 80 } });

  out.errors = errs;
} catch (e) {
  out.fatal = e.message;
} finally {
  await browser.close();
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

console.log(JSON.stringify(out, null, 1));
