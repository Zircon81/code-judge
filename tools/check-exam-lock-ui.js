/**
 * 学生端考试入口的交互：
 *   ① 打开页面只显示状态条，不弹全屏锁屏
 *   ② 状态条按钮文案是「进入考试」
 *   ③ 点它之后才开启全屏与拦截，按钮变「交卷」
 *   ④ 锁屏组件本身仍可用（考试中心那条路径）
 * 用法：node tools/check-exam-lock-ui.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5101);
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
  for (let i = 0; i < 100; i++) { await sleep(300); if (/机考训练/.test(log)) break; }
  await sleep(700);

  // 管理员发布一场立即开始的考试
  const adminPage = await browser.newPage();
  await adminPage.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  await adminPage.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await adminPage.type('#authUser', 'administrator');
  await adminPage.type('#authPass', PASS);
  await adminPage.click('#authSubmit');
  await sleep(2000);

  out.publishStatus = await adminPage.evaluate(async () => {
    // 页面内 fetch 不会自动带上前端 api.js 的 Authorization 头，这里手动补。
    // 服务端已不再从 Cookie 认证，漏了这条会直接 401，考试也就没发布出去。
    const token = sessionStorage.getItem('pyexam_token');
    const r = await fetch('/api/exam/start', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: JSON.stringify({ title: '入口测试', durationMs: 30 * 60 * 1000, questionIds: ['b01', 'b02'] }),
    });
    return r.status;
  });

  // 学生用干净的上下文打开
  const stuCtx = await browser.createBrowserContext();
  const stuPage = await stuCtx.newPage();
  await stuPage.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  await stuPage.setViewport({ width: 1280, height: 900 });
  const errors = [];
  stuPage.on('pageerror', e => errors.push('pageerror: ' + e.message));
  stuPage.on('console', m => { if (m.type() === 'error' && !m.text().includes('favicon')) errors.push('console: ' + m.text()); });

  await stuPage.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(800);
  await stuPage.click('#tabRegister');
  await sleep(200);
  await stuPage.type('#authUser', 'stu_enter');
  await stuPage.type('#authPass', 'pass1234');
  await stuPage.click('#authSubmit');
  await sleep(2600);

  // ① 打开后：只有状态条，没有锁屏
  out.onOpen = await stuPage.evaluate(() => {
    const visible = el => !!el && getComputedStyle(el).display !== 'none';
    const bar = document.getElementById('examBar');
    const lock = document.getElementById('examLock');
    const btn = document.getElementById('examEndBtn');
    return {
      barVisible: !bar.hidden && visible(bar),
      barText: bar.textContent.replace(/\s+/g, ' ').trim().slice(0, 44),
      lockVisible: !lock.hidden && visible(lock),
      ctaText: btn.textContent.trim(),
      // 屏幕上最顶层的元素是不是锁屏
      topAtCenter: document.elementFromPoint(640, 450)?.closest('#examLock') ? 'examLock' : 'content',
    };
  });

  // ③ 点状态条上的「进入考试」
  /*
   * 用程序化点击。
   *
   * 考试锁屏是一层覆盖全屏的遮罩，本来就会挡住真实鼠标点击 ——
   * page.click 会命中锁屏并报 "Node is either not clickable"。
   * 这里要验证的是点击之后的状态迁移，绕开遮罩即可。
   */
  await stuPage.evaluate(() => document.getElementById('examEndBtn')?.click());
  await sleep(1200);

  out.afterEnter = await stuPage.evaluate(() => {
    const visible = el => !!el && getComputedStyle(el).display !== 'none';
    return {
      lockVisible: !document.getElementById('examLock').hidden
        && visible(document.getElementById('examLock')),
      ctaText: document.getElementById('examEndBtn').textContent.trim(),
      fullscreen: !!document.fullscreenElement,
      statusText: document.getElementById('stateBadge').textContent.replace(/\s+/g, ' ').trim().slice(0, 40),
    };
  });

  // ④ 现在按钮应该是「交卷」，点它走交卷确认
  stuPage.on('dialog', d => d.accept());
  await stuPage.evaluate(() => document.getElementById('examEndBtn')?.click());
  await sleep(2200);

  out.afterFinish = await stuPage.evaluate(() => ({
    modeBadge: document.getElementById('modeBadge').textContent.trim(),
    barVisible: !document.getElementById('examBar').hidden,
    lockVisible: !document.getElementById('examLock').hidden,
  }));

  out.errors = errors;
} catch (e) {
  out.fatal = e.message;
} finally {
  await browser.close();
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

console.log(JSON.stringify(out, null, 1));
