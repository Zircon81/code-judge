/**
 * 桌面「代码 / 结果」页签 + 窄屏搜索折叠。
 *   ① 桌面：页签可见、默认「代码」、控制台不占位
 *   ② 判题后：自动切到「结果」，编辑器让位，结果在首屏内
 *   ③ 点「代码」切回去
 *   ④ 窄屏：页签隐藏，两个区块都可见（上下堆叠）
 *   ⑤ 窄屏：搜索框默认收起，点图标展开并聚焦
 * 用法：node tools/check-work-tabs.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5561);
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'test-admin-pass';
const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');
const sleep = ms => new Promise(r => setTimeout(r, ms));

await rm(DATA_TEST, { recursive: true, force: true });
const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1', ADMIN_PASSWORD: PASS, PYEXAM_DATA_DIR: DATA_TEST },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

const out = {};
const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
try {
  for (let i = 0; i < 120; i++) { await sleep(300); if (/机考训练/.test(log)) break; }
  await sleep(700);

  const page = await browser.newPage();
  await page.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  await page.setViewport({ width: 1440, height: 900 });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 100)));
  page.on('console', m => { if (m.type() === 'error' && !m.text().includes('favicon')) errs.push('console: ' + m.text().slice(0, 90)); });

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await page.click('#tabRegister');
  await sleep(200);
  await page.type('#authUser', 'stu_tabs');
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');
  await sleep(3200);

  const probe = () => page.evaluate(() => {
    const vis = sel => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return getComputedStyle(el).display !== 'none' && r.height > 0;
    };
    const tabs = document.getElementById('workTabs');
    return {
      view: document.body.dataset.workView || null,
      tabsVisible: tabs ? getComputedStyle(tabs).display !== 'none' : false,
      activeTab: document.querySelector('.work-tab.is-active')?.dataset.work || null,
      editorVisible: vis('.editor-card'),
      consoleVisible: vis('.console-card'),
      searchVisible: vis('#qSearch'),
      toggleVisible: getComputedStyle(document.getElementById('searchToggle')).display !== 'none',
    };
  });

  out.desktopInitial = await probe();

  // ② 判题
  await page.evaluate(() => {
    const s = document.getElementById('source');
    s.value = 'a, b = map(int, input().split())\nprint(a + b)';
    s.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(300);
  await page.click('#judgeBtn');
  await sleep(6500);

  out.afterJudge = await page.evaluate(() => {
    const r = document.getElementById('results');
    const rect = r.getBoundingClientRect();
    return {
      view: document.body.dataset.workView,
      activeTab: document.querySelector('.work-tab.is-active')?.dataset.work,
      summary: r.querySelector('strong')?.textContent || '',
      resultsInViewport: rect.top < window.innerHeight && rect.bottom > 0,
      editorHidden: getComputedStyle(document.querySelector('.editor-card')).display === 'none',
    };
  });

  // ③ 切回代码
  await page.click('.work-tab[data-work="code"]');
  await sleep(500);
  out.backToCode = await probe();

  // ④⑤ 窄屏
  await page.setViewport({ width: 390, height: 844, isMobile: true });
  await sleep(800);
  out.mobileInitial = await probe();

  await page.click('#searchToggle');
  await sleep(400);
  out.mobileSearchOpen = await page.evaluate(() => {
    const box = document.getElementById('qSearch');
    return {
      visible: getComputedStyle(box).display !== 'none',
      focused: document.activeElement === box,
      expanded: document.getElementById('searchToggle').getAttribute('aria-expanded'),
    };
  });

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
