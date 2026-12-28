/**
 * 学生端界面：窄屏页头瘦身、专题栏滚动提示、判题后结果可见。
 *   ① 窄屏页头 ≤ 100px，副标题/版本号/内核状态不占位
 *   ② 服务端状态收成小圆点，但仍带 title
 *   ③ 专题栏在窄屏有右侧渐隐（mask）
 *   ④ 桌面端页头仍保留完整信息
 *   ⑤ 判题后结果区进入视口
 * 用法：node tools/check-home-ui.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5551);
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
  await page.setViewport({ width: 390, height: 844, isMobile: true });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 90)));

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await page.click('#tabRegister');
  await sleep(200);
  await page.type('#authUser', 'stu_home');
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');
  await sleep(3200);

  const probe = () => page.evaluate(() => {
    const cs = id => getComputedStyle(document.getElementById(id));
    const header = document.querySelector('.site-header');
    const bar = document.querySelector('.topic-bar');
    return {
      headerH: Math.round(header.getBoundingClientRect().height),
      taglineShown: getComputedStyle(document.querySelector('.brand-tagline')).display !== 'none',
      // 版本号已从页头移除，元素不存在时返回 false 而不是抛错
      versionShown: (() => {
        const n = document.querySelector('.version-tag');
        return n ? getComputedStyle(n).display !== 'none' : false;
      })(),
      runtimeShown: cs('runtimeBadge').display !== 'none',
      serverBadgeFont: cs('serverBadge').fontSize,
      serverBadgeRound: cs('serverBadge').borderRadius,
      topicMasked: getComputedStyle(bar).maskImage !== 'none',
      overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
    };
  });

  out.mobile = await probe();

  // 窄屏下判题，看结果是否进入视口
  await page.evaluate(() => {
    const s = document.getElementById('source');
    s.value = 'a, b = map(int, input().split())\nprint(a + b)';
    s.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(300);
  await page.click('#judgeBtn');
  await sleep(6000);

  out.afterJudge = await page.evaluate(() => {
    const r = document.getElementById('results');
    const rect = r.getBoundingClientRect();
    return {
      summary: r.querySelector('strong')?.textContent || '',
      inViewport: rect.top < window.innerHeight && rect.bottom > 0,
      top: Math.round(rect.top),
      viewportH: window.innerHeight,
    };
  });

  // 桌面：完整信息应当保留
  await page.setViewport({ width: 1440, height: 900 });
  await sleep(900);
  out.desktop = await probe();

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
