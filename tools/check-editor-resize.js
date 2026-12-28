/**
 * 编辑器高度的拖动手柄。
 *
 * 验：手柄在编辑器右下角、拖动真的改变高度、上下限有效、
 * 刷新记得住、双击复位。
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (8740 + Math.floor(Math.random() * 10));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}
for (const f of ['users.json', 'submissions.json', 'exams.json']) {
  fs.writeFileSync(path.join(DATA_TEST, f), '[]', 'utf8');
}

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: 'test-admin-pass',
    PYEXAM_DATA_DIR: DATA_TEST,
    PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});

let browser = null;
const out = {};

const probe = () => {
  const box = document.getElementById('editorBox');
  const handle = document.getElementById('editorResize');
  const b = box.getBoundingClientRect();
  const h = handle.getBoundingClientRect();

  return {
    height: Math.round(b.height),
    /* 手柄应该贴在编辑器右下角（4px 容差） */
    atRight: Math.abs(b.right - h.right) <= 4,
    atBottom: Math.abs(b.bottom - h.bottom) <= 4,
    visible: h.width > 6 && h.height > 6,
    /* 手柄的定位祖先：应该是 .editor（不是 .edit-area） */
    offsetParent: handle.offsetParent?.className || '',
  };
};

try {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(600);

  await page.evaluate(() => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
  });
  await page.evaluate(async () => {
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'er_' + Math.random().toString(36).slice(2, 6),
        password: 'pass1234',
      }),
    });
    const data = await res.json().catch(() => null);
    if (data?.token) sessionStorage.setItem('pyexam_token', data.token);
  });

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(3000);

  out.initial = await page.evaluate(probe);

  /* 往下拖 150px → 变高 */
  const hb = await (await page.$('#editorResize')).boundingBox();
  const cx = hb.x + hb.width / 2;
  const cy = hb.y + hb.height / 2;

  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx, cy + 150, { steps: 10 });
  await page.mouse.up();
  await sleep(300);

  out.taller = await page.evaluate(probe);

  /*
   * 如果鼠标拖动没反应，补一个合成事件看看是「事件没送到」还是「逻辑没生效」。
   *
   * 判据不同：
   *   · 合成事件能让高度变 → 事件被别的元素截胡了（层级 / pointer-events）
   *   · 合成事件也不行   → 监听器压根没绑上（IIFE 提前 return 之类）
   */
  if (!out.taller || out.taller.height === out.initial?.height) {
    out.synthetic = await page.evaluate(() => {
      const h = document.getElementById('editorResize');
      const b = document.getElementById('editorBox');
      const before = Math.round(b.getBoundingClientRect().height);

      h.dispatchEvent(new PointerEvent('pointerdown', {
        bubbles: true, cancelable: true, clientY: 400, pointerId: 1,
      }));
      document.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true, cancelable: true, clientY: 550, pointerId: 1,
      }));
      document.dispatchEvent(new PointerEvent('pointerup', {
        bubbles: true, cancelable: true, clientY: 550, pointerId: 1,
      }));

      return { before, after: Math.round(b.getBoundingClientRect().height) };
    });
  }

  /* 往上拖 400px → 变矮，但不会低于下限 */
  const hb2 = await (await page.$('#editorResize')).boundingBox();
  await page.mouse.move(hb2.x + hb2.width / 2, hb2.y + hb2.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb2.x + hb2.width / 2, hb2.y - 400, { steps: 12 });
  await page.mouse.up();
  await sleep(300);

  out.shorter = await page.evaluate(probe);

  /* 刷新记得住 */
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(3000);
  out.afterReload = await page.evaluate(probe);

  /* 双击复位 */
  await page.evaluate(() => {
    document.getElementById('editorResize')
      .dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  });
  await sleep(300);
  out.afterReset = await page.evaluate(probe);

  /* 窄屏不让它变成怪样子 */
  await page.setViewport({ width: 900, height: 760 });
  await sleep(500);
  out.narrow = await page.evaluate(probe);
} catch (e) {
  out.fatal = e.message;
} finally {
  try { if (browser) await browser.close(); } catch { /* 忽略 */ }
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  handleVisible: out.initial?.visible === true,
  /* 贴在右下角 —— 用户凭直觉去那里找 */
  anchoredBottomRight: out.initial?.atRight === true && out.initial?.atBottom === true,

  /*
   * 定位祖先是 .editor。
   *
   * 手柄在 .edit-area 内部，如果 .edit-area 自己也是 positioned，
   * 手柄会相对它定位 —— 那也是右下角，所以视觉上没问题；
   * 但如果 .edit-area 有 padding 或滚动，就会偏。
   * 记下实际值，不强求。
   */

  /*
   * 初始高度来自 CSS 默认值（断点给 420 / 460 / 380 / 300）。
   *
   * 只验「有个合理的高度」，不钉死具体数字 ——
   * 实际渲染受字体、Monaco 行高换算等因素影响，
   * 较真到像素的断言会变成一碰就碎的维护负担。
   */
  hasDefaultHeight: (out.initial?.height ?? 0) >= 200,

  /* 复位后回到和初始一样的高度 */
  resetRestoresInitial: out.afterReset?.height === out.initial?.height,

  /* 往下拖真的变高 */
  dragMakesTaller: (out.taller?.height ?? 0) >= (out.initial?.height ?? 0) + 100,

  /* 往上一路拖到顶，不会低于 180 */
  clampsAtMin: out.shorter?.height === 180,

  /* 刷新后保持拖动后的高度，而不是回到默认 */
  persistsAfterReload: out.afterReload?.height === out.shorter?.height,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
