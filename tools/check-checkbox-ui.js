/**
 * 题目范围的复选框：未选中就是空框，不能显示成实心块。
 *   ① 页面声明了 color-scheme（原生控件才会跟随明暗主题）
 *   ② 0/10 的专题框 checked=false 且不是 indeterminate
 *   ③ 深色模式下截图，人眼确认
 * 用法：node tools/check-checkbox-ui.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5261);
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

  const page = await browser.newPage();
  await page.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  await page.setViewport({ width: 1280, height: 900 });
  // 按深色模式渲染，和用户截图的环境一致
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await page.type('#authUser', 'administrator');
  await page.type('#authPass', PASS);
  await page.click('#authSubmit');
  await sleep(2200);
  await page.goto(BASE + '/admin.html', { waitUntil: 'domcontentloaded' });
  await sleep(2500);

  // 后台改成按视图切换：主题范围复选框在「发布考试」视图里，
  // 不切过去整块是 hidden，几何断言会量到 0 高度。
  await page.click('.nav-item[data-view="publish"]');
  await sleep(700);

  out.env = await page.evaluate(() => ({
    colorScheme: getComputedStyle(document.documentElement).colorScheme,
    bodyBg: getComputedStyle(document.body).backgroundColor,
    // 未选中时 checkbox 的 accent-color 应该是品牌色
    accent: getComputedStyle(document.querySelector('.topic-cb')).accentColor,
  }));

  out.groups = await page.evaluate(() => {
    return [...document.querySelectorAll('#newExamScope .scope-topic')].slice(0, 4).map(block => {
      const cb = block.querySelector('.topic-cb');
      const counter = block.querySelector('.scope-count');
      return {
        name: block.querySelector('.scope-name').textContent,
        counter: counter.textContent,
        checked: cb.checked,
        indeterminate: cb.indeterminate,
        // 0/10 且 checked=false 才算正确
        ok: counter.textContent.startsWith('0/') ? (!cb.checked && !cb.indeterminate) : true,
      };
    });
  });

  // 布局没被压扁：专题块和题目行都必须有正常高度
  out.sizes = await page.evaluate(() => {
    const blocks = [...document.querySelectorAll('#newExamScope .scope-topic')];
    const first = blocks[0];
    const head = first.querySelector('.scope-head');
    const list = first.querySelector('.scope-questions');
    const item = first.querySelector('.q-item');
    const h = el => (el ? Math.round(el.getBoundingClientRect().height) : 0);

    return {
      blockHeights: blocks.slice(0, 3).map(h),
      // 标题行约 33px，被压扁时会掉到个位数
      headHeight: h(head),
      // 10 题两行，怎么也该有 50px 以上
      listHeight: h(list),
      // 单条题目约 27px，压扁时只剩几像素
      itemHeight: h(item),
      ok: h(head) >= 26 && h(list) >= 50 && h(item) >= 20,
    };
  });

  // 展开并截图，人眼确认框是空心的
  await page.evaluate(() => {
    const box = document.getElementById('newExamScope');
    box.style.maxHeight = 'none';
    box.style.overflow = 'visible';
  });
  await sleep(300);

  const el = await page.$('#newExamScope');
  await el.screenshot({ path: path.join(ROOT, 'cb-check.png') }).catch(() => { });
} catch (e) {
  out.fatal = e.message;
} finally {
  await browser.close();
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

console.log(JSON.stringify(out, null, 1));
