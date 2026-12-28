/**
 * 编辑器底栏。
 *
 *   ① 默认只显示「运行 / 判题」两条提示，不再是一整行八条
 *   ② 光标位置在右侧，且带等宽数字
 *   ③ 点「全部快捷键」弹出面板，两组分列（编辑 / 运行）
 *   ④ 再点一次、点别处、按 Esc 都能收起
 *   ⑤ 面板是浮层，展开时不改变底栏高度（不顶开下方内容）
 * 用法：node tools/check-editor-foot.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5771);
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
  for (let i = 0; i < 140; i++) { await sleep(300); if (/机考训练 IDE/.test(log)) break; }
  await sleep(900);

  const page = await browser.newPage();
  await page.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  await page.setViewport({ width: 1300, height: 1000 });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 100)));

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await page.click('#tabRegister');
  await sleep(200);
  await page.type('#authUser', 'stu_foot');
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');
  await sleep(8500);

  const readFoot = () => page.evaluate(() => {
    const foot = document.querySelector('.editor-foot');
    const panel = document.getElementById('keysPanel');
    const hints = [...document.querySelectorAll('.foot-hints .fk')];
    return {
      hintCount: hints.length,
      hintText: hints.map(h => h.textContent.replace(/\s+/g, ' ').trim()),
      pos: document.getElementById('cursorPos')?.textContent.trim() || '',
      footHeight: foot ? Math.round(foot.getBoundingClientRect().height) : 0,
      panelHidden: panel ? panel.hidden : true,
      expanded: document.getElementById('keysToggle')?.getAttribute('aria-expanded'),
      // 面板里的分组与条数
      groups: [...document.querySelectorAll('.keys-group')].map(g => ({
        title: g.querySelector('.keys-title')?.textContent.trim() || '',
        rows: g.querySelectorAll('.keys-list > div').length,
      })),
    };
  });

  out.collapsed = await readFoot();

  // 展开
  await page.click('#keysToggle');
  await sleep(400);
  out.expanded = await readFoot();

  // 浮层不该撑高底栏
  out.noLayoutShift = out.collapsed.footHeight === out.expanded.footHeight;

  await page.screenshot({ path: path.join(ROOT, 'foot-open.png'), clip: await page.evaluate(() => {
    const foot = document.querySelector('.editor-foot');
    const r = foot.getBoundingClientRect();
    return { x: r.x, y: Math.max(0, r.y - 190), width: r.width, height: r.height + 200 };
  }) });

  // 点别处收起
  await page.click('.q-card', { offset: { x: 20, y: 20 } }).catch(() => {});
  await sleep(300);
  out.afterOutsideClick = (await readFoot()).panelHidden;

  // Esc 收起
  await page.click('#keysToggle');
  await sleep(300);
  await page.keyboard.press('Escape');
  await sleep(300);
  out.afterEsc = (await readFoot()).panelHidden;

  // 窄屏
  await page.setViewport({ width: 420, height: 900 });
  await sleep(600);
  out.narrow = await page.evaluate(() => ({
    hintLabelsHidden: [...document.querySelectorAll('.foot-hints .fk span')]
      .every(s => getComputedStyle(s).display === 'none'),
    overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
  }));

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
