/**
 * 全站无障碍与弱网状态（9.5）回归。
 *
 * 覆盖：
 *   ① 学生端 / 管理后台 / 离线页都有跳过导航链接、主内容 landmark 与可聚焦目标；
 *   ② 读屏播报区 #a11yStatus（role=status / aria-live=polite）自动注入；
 *   ③ 键盘首次 Tab 聚焦跳过链接，回车可把焦点移到主内容；
 *   ④ 断网 / 慢请求 / 恢复联网时 #netBanner 状态与文案、重试按钮、aria-live 正确；
 *   ⑤ prefers-reduced-motion 下动画关闭，核心控件具备可读名称（aria-label/title/文本）。
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9660 + Math.floor(Math.random() * 25));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'solutions.json']) {
  const src = path.join(ROOT, 'data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}
const topics = path.join(ROOT, 'public', 'data', 'topics.json');
if (fs.existsSync(topics)) fs.copyFileSync(topics, path.join(DATA_TEST, 'topics.json'));

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: 'A11y-test-pass-1',
    PYEXAM_DATA_DIR: DATA_TEST,
    PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});

let browser = null;
const out = {};
try {
  let up = false;
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) { up = true; break; } } catch { /* 等待 */ }
  }
  out.up = up;
  if (!up) throw new Error('服务未能启动');

  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e.message || e)));

  /* ---------- ① 学生端结构 ---------- */
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  out.index = await page.evaluate(() => {
    const skip = document.querySelector('.skip-link');
    const target = skip ? document.querySelector(skip.getAttribute('href')) : null;
    const main = document.querySelector('main');
    const live = document.getElementById('a11yStatus');
    const css = [...document.styleSheets].some(sheet => String(sheet.href || '').includes('a11y.css'));
    return {
      skipText: (skip?.textContent || '').trim(),
      skipHref: skip?.getAttribute('href') || '',
      skipTarget: !!target,
      mainLandmark: !!main && main.id === 'app',
      liveRole: live?.getAttribute('role') === 'status',
      liveAria: live?.getAttribute('aria-live') === 'polite',
      cssLoaded: css,
      bannerExists: !!document.getElementById('netBanner'),
      bannerHiddenInitially: !!document.getElementById('netBanner')?.hidden,
      htmlLang: document.documentElement.lang === 'zh-CN',
    };
  });

  /* ---------- ② 键盘跳过导航 ---------- */
  await page.evaluate(() => {
    /* 把顺序焦点起点移回文档开头，避免被页面自动聚焦的登录输入框带偏 */
    document.body.tabIndex = -1;
    document.body.focus();
    window.scrollTo(0, 0);
  });
  await page.keyboard.press('Tab');
  const firstFocus = await page.evaluate(() => (document.activeElement?.className || '') + '|' + (document.activeElement?.id || '') + '|' + (document.activeElement?.textContent || '').trim().slice(0, 20));
  out.keyboardFirstFocusSkip = firstFocus.includes('skip-link');
  await page.keyboard.press('Enter');
  await sleep(120);
  out.keyboardDebug = { firstFocus, afterEnter: await page.evaluate(() => (document.activeElement?.id || document.activeElement?.tagName || '') + '|' + location.hash) };
  out.keyboardEnterFocusMain = await page.evaluate(() => document.activeElement?.id === 'app');

  /* ---------- ③ 离线 / 慢网 / 恢复 ---------- */
  await page.evaluate(() => {
    try { Object.defineProperty(navigator, 'onLine', { value: false, configurable: true }); } catch { /* 忽略 */ }
    window.dispatchEvent(new Event('offline'));
  });
  await sleep(120);
  out.offlineBanner = await page.evaluate(() => {
    const b = document.getElementById('netBanner');
    return {
      visible: b && !b.hidden && b.dataset.kind === 'offline',
      text: b?.textContent || '',
      aria: b?.getAttribute('role') === 'status' && b?.getAttribute('aria-live') === 'polite',
      retryVisible: b ? !b.querySelector('.net-banner-retry').hidden : false,
      announced: (document.getElementById('a11yStatus')?.textContent || '').includes('断开'),
    };
  });

  await page.evaluate(() => {
    try { Object.defineProperty(navigator, 'onLine', { value: true, configurable: true }); } catch { /* 忽略 */ }
    window.dispatchEvent(new Event('online'));
  });
  await sleep(140);
  out.onlineBanner = await page.evaluate(() => {
    const b = document.getElementById('netBanner');
    return {
      visible: b && !b.hidden && b.dataset.kind === 'online',
      text: b?.textContent || '',
      retryHidden: b?.querySelector('.net-banner-retry').hidden === true,
      announced: (document.getElementById('a11yStatus')?.textContent || '').includes('恢复'),
    };
  });
  await sleep(3800);
  out.onlineBannerAutoHides = await page.evaluate(() => document.getElementById('netBanner')?.hidden === true);

  await page.evaluate(() => document.dispatchEvent(new Event('app-slow')));
  await sleep(120);
  out.slowBanner = await page.evaluate(() => {
    const b = document.getElementById('netBanner');
    return {
      kind: b?.dataset.kind,
      text: b?.textContent || '',
      visible: b && !b.hidden,
    };
  });

  /* ---------- ④ 减少动态效果 ---------- */
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  out.reducedMotion = await page.evaluate(() => {
    const dot = document.querySelector('.net-banner-dot');
    const skip = document.querySelector('.skip-link');
    const cs = node => (node ? getComputedStyle(node) : null);
    return {
      dotAnimation: cs(dot)?.animationName || 'none',
      skipTransition: cs(skip)?.transitionDuration || '0s',
      mediaMatches: matchMedia('(prefers-reduced-motion: reduce)').matches,
    };
  });
  /* 恢复普通动态效果，避免影响后续页面 */
  await page.emulateMediaFeatures([]);

  /* ---------- ⑤ 关键控件可读名称（无未标注的交互控件抽样） ---------- */
  out.accessibleNames = await page.evaluate(() => {
    const buttons = [...document.querySelectorAll('header button, header a, .auth-tabs button, footer a, footer button')]
      .filter(node => !node.hidden && node.getClientRects().length > 0);
    const unnamed = buttons.filter(node => {
      const text = (node.textContent || '').trim();
      const label = node.getAttribute('aria-label') || node.getAttribute('title') || '';
      const svgTitle = node.querySelector('svg title')?.textContent || '';
      return !text && !label && !svgTitle;
    });
    return { total: buttons.length, unnamed: unnamed.map(n => n.id || n.className).slice(0, 8) };
  });

  /* ---------- ⑥ 后台与离线页结构 ---------- */
  /* 管理后台要求登录态，先以管理员账号登录并写入会话令牌 */
  const loginRes = await fetch(BASE + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'administrator', password: 'A11y-test-pass-1' }),
  }).then(r => r.json()).catch(() => null);
  out.adminLogin = typeof loginRes?.token === 'string';
  if (out.adminLogin) {
    await page.evaluate(token => {
      try {
        localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
        sessionStorage.setItem('pyexam_token', token);
      } catch { /* 忽略 */ }
    }, loginRes.token);
  }
  await page.goto(BASE + '/admin.html', { waitUntil: 'domcontentloaded' });
  await sleep(1100);
  out.admin = await page.evaluate(() => {
    const skip = document.querySelector('.skip-link');
    return {
      skipHref: skip?.getAttribute('href') || '',
      targetMain: !!document.querySelector('main#adminMain'),
      live: !!document.getElementById('a11yStatus'),
      banner: !!document.getElementById('netBanner'),
    };
  });

  await page.goto(BASE + '/offline.html', { waitUntil: 'domcontentloaded' });
  await sleep(500);
  out.offlinePage = await page.evaluate(() => {
    const skip = document.querySelector('.skip-link');
    const main = document.querySelector('main#offlineMain');
    return {
      skipHref: skip?.getAttribute('href') || '',
      mainFocusable: main?.getAttribute('tabindex') === '-1',
      live: !!document.getElementById('a11yStatus'),
      banner: !!document.getElementById('netBanner'),
    };
  });

  out.pageErrors = errors;
} catch (err) {
  out.fatal = err.message + '\n' + (err.stack || '').split('\n').slice(0, 3).join('\n');
} finally {
  try { await browser?.close(); } catch { /* 忽略 */ }
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  up: out.up === true,
  indexSkipLink: out.index?.skipText === '跳到主要内容' && out.index?.skipHref === '#app' && out.index?.skipTarget === true,
  indexLandmark: out.index?.mainLandmark === true && out.index?.htmlLang === true,
  indexLiveRegion: out.index?.liveRole === true && out.index?.liveAria === true,
  a11yCssLoaded: out.index?.cssLoaded === true,
  netBannerMounted: out.index?.bannerExists === true && out.index?.bannerHiddenInitially === true,
  keyboardSkipWorks: out.keyboardFirstFocusSkip === true && out.keyboardEnterFocusMain === true,
  offlineBanner: out.offlineBanner?.visible === true && out.offlineBanner?.aria === true
    && String(out.offlineBanner?.text || '').includes('离线') && out.offlineBanner?.retryVisible === true
    && out.offlineBanner?.announced === true,
  onlineBanner: out.onlineBanner?.visible === true && String(out.onlineBanner?.text || '').includes('恢复')
    && out.onlineBanner?.retryHidden === true && out.onlineBanner?.announced === true,
  onlineAutoHide: out.onlineBannerAutoHides === true,
  slowBanner: out.slowBanner?.visible === true && out.slowBanner?.kind === 'slow'
    && String(out.slowBanner?.text || '').includes('较慢'),
  reducedMotion: out.reducedMotion?.mediaMatches === true && out.reducedMotion?.dotAnimation === 'none',
  accessibleNames: out.accessibleNames?.total > 0 && (out.accessibleNames?.unnamed || []).length === 0,
  adminStructure: out.admin?.skipHref === '#adminMain' && out.admin?.targetMain === true
    && out.admin?.live === true && out.admin?.banner === true,
  offlinePageStructure: out.offlinePage?.skipHref === '#offlineMain' && out.offlinePage?.mainFocusable === true
    && out.offlinePage?.live === true && out.offlinePage?.banner === true,
  noPageErrors: Array.isArray(out.pageErrors) && out.pageErrors.length === 0,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
