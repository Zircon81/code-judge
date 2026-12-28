/**
 * 编辑器加载骨架屏。
 *
 *   ① 加载 Monaco 期间骨架可见，且带「正在加载编辑器…」提示
 *   ② 编辑器就绪后骨架从 DOM 移除，不留残余
 *   ③ 加载很快时骨架不出现（延迟 150ms 才显示，避免闪一下）
 * 用法：node tools/check-editor-skeleton.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5761);
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'test-admin-pass';
const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');
const sleep = ms => new Promise(r => setTimeout(r, ms));

const out = {};

async function start(port) {
  const dir = DATA_TEST + '-p' + port;
  await rm(dir, { recursive: true, force: true }).catch(() => {});
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), HTTPS: '0', HOST: '127.0.0.1', ADMIN_PASSWORD: PASS, PYEXAM_DATA_DIR: dir },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let log = '';
  child.stdout.on('data', d => { log += d; });
  child.stderr.on('data', d => { log += d; });
  return { child, logRef: () => log };
}

const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });

try {
  // ---------- ① 人为放慢 Monaco，观察骨架 ----------
  {
    const { child, logRef } = await start(PORT);
    try {
      for (let i = 0; i < 140; i++) { await sleep(300); if (/机考训练 IDE/.test(logRef())) break; }
      await sleep(800);

      const page = await browser.newPage();
  await page.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
      await page.setViewport({ width: 1200, height: 900 });

      // 让 monaco.js 晚 3 秒返回，模拟慢网络
      await page.setRequestInterception(true);
      page.on('request', async req => {
        if (/\/vendor\/monaco\.js/.test(req.url())) {
          await sleep(3000);
          req.continue().catch(() => {});
        } else {
          req.continue().catch(() => {});
        }
      });

      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
      await sleep(900);
      await page.click('#tabRegister');
      await sleep(200);
      await page.type('#authUser', 'stu_sk');
      await page.type('#authPass', 'pass1234');
      await page.click('#authSubmit');

      // 加载中：骨架应该出现
      await sleep(1200);
      out.whileLoading = await page.evaluate(() => {
        const sk = document.getElementById('editorSkeleton');
        return {
          exists: !!sk,
          visible: sk ? getComputedStyle(sk).display !== 'none' : false,
          hint: sk ? sk.textContent.trim().slice(0, 30) : '',
          lines: sk ? sk.querySelectorAll('.sk-line').length : 0,
        };
      });

      await page.screenshot({ path: path.join(ROOT, 'skeleton.png') });

      // 等 Monaco 加载完
      for (let i = 0; i < 40; i++) {
        const kind = await page.evaluate(() => document.getElementById('editorBox')?.dataset.editorKind || '');
        if (kind) break;
        await sleep(500);
      }
      await sleep(1000);

      out.afterLoad = await page.evaluate(() => ({
        kind: document.getElementById('editorBox')?.dataset.editorKind || '(无)',
        skeletonGone: !document.getElementById('editorSkeleton'),
      }));
    } finally {
      try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
      await sleep(400);
    }
  }

  // ---------- ③ 正常速度：骨架不应该出现 ----------
  {
    const { child, logRef } = await start(PORT + 1);
    try {
      for (let i = 0; i < 140; i++) { await sleep(300); if (/机考训练 IDE/.test(logRef())) break; }
      await sleep(800);

      const page = await browser.newPage();
  await page.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
      await page.setViewport({ width: 1200, height: 900 });

      // 每 50ms 采样一次，看骨架有没有出现过
      const seen = [];
      const timer = setInterval(async () => {
        try {
          const on = await page.evaluate(() => {
            const sk = document.getElementById('editorSkeleton');
            return sk ? sk.classList.contains('is-on') : null;
          });
          if (on !== null) seen.push(on);
        } catch { /* 页面跳转中，忽略 */ }
      }, 50);

      await page.goto('http://127.0.0.1:' + (PORT + 1) + '/', { waitUntil: 'domcontentloaded' });
      await sleep(900);
      await page.click('#tabRegister');
      await sleep(200);
      await page.type('#authUser', 'stu_fast');
      await page.type('#authPass', 'pass1234');
      await page.click('#authSubmit');
      await sleep(9000);

      clearInterval(timer);
      out.fastLoad = {
        samples: seen.length,
        everShown: seen.some(v => v === true),
        kind: await page.evaluate(() => document.getElementById('editorBox')?.dataset.editorKind || '(无)'),
      };
    } finally {
      try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
      await sleep(400);
    }
  }
} catch (e) {
  out.fatal = e.message;
} finally {
  await browser.close();
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

console.log(JSON.stringify(out, null, 1));
