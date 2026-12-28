/**
 * 左右分栏的拖动条。
 *
 * 验五件事：
 *   ① 宽屏下真的分成三列，题面在左、代码在右
 *   ② 默认比例是 5:6（不加任何操作时版式和以前一样）
 *   ③ 拖动后比例变了
 *   ④ 刷新后记得住
 *   ⑤ 窄屏下拖动条不出现（上下堆叠，没有左右占比可言）
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (8680 + Math.floor(Math.random() * 10));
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
fs.writeFileSync(path.join(DATA_TEST, 'users.json'), '[]', 'utf8');
fs.writeFileSync(path.join(DATA_TEST, 'submissions.json'), '[]', 'utf8');
fs.writeFileSync(path.join(DATA_TEST, 'exams.json'), '[]', 'utf8');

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

/* 读当前布局：左列宽、右列宽、两列的左右位置 */
const layoutProbe = () => ({
  barDisplay: getComputedStyle(document.getElementById('splitBar') || document.body).display,
  barVisible: (() => {
    const b = document.getElementById('splitBar');
    return !!b && b.getBoundingClientRect().width > 4;
  })(),
  leftWidth: Math.round(document.querySelector('.q-card')?.getBoundingClientRect().width || 0),
  rightWidth: Math.round(document.querySelector('.work-col')?.getBoundingClientRect().width || 0),
  leftX: Math.round(document.querySelector('.q-card')?.getBoundingClientRect().left || 0),
  rightX: Math.round(document.querySelector('.work-col')?.getBoundingClientRect().left || 0),
  splitVar: getComputedStyle(document.getElementById('app')).getPropertyValue('--split-left').trim(),
});

try {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });

  /* ---------- 宽屏 ---------- */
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
        username: 'sp_' + Math.random().toString(36).slice(2, 6),
        password: 'pass1234',
      }),
    });
    const data = await res.json().catch(() => null);
    if (data?.token) sessionStorage.setItem('pyexam_token', data.token);
  });

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(2600);

  out.wideDefault = await page.evaluate(layoutProbe);

  /* 默认比例：左 / (左+右) 应该接近 5:6 = 45.45% */
  const total = out.wideDefault.leftWidth + out.wideDefault.rightWidth;
  out.defaultRatio = total ? out.wideDefault.leftWidth / total : 0;

  /* ---------- 拖动 ---------- */
  const barBox = await (await page.$('#splitBar')).boundingBox();
  out.barBox = { x: Math.round(barBox.x), w: Math.round(barBox.width), h: Math.round(barBox.height) };

  const startX = barBox.x + barBox.width / 2;
  const y = barBox.y + 200;

  await page.mouse.move(startX, y);
  await page.mouse.down();
  await page.mouse.move(startX - 220, y, { steps: 12 });
  await page.mouse.up();
  await sleep(300);

  out.afterDrag = await page.evaluate(layoutProbe);

  /* ---------- 刷新后是否记得 ---------- */
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(2600);

  out.afterReload = await page.evaluate(layoutProbe);

  /* ---------- 双击复位 ---------- */
  await page.evaluate(() => {
    const b = document.getElementById('splitBar');
    b.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  });
  await sleep(300);

  out.afterReset = await page.evaluate(layoutProbe);

  /* ---------- 窄屏 ---------- */
  const narrow = await browser.newPage();
  await narrow.setViewport({ width: 900, height: 900 });
  await narrow.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(2600);

  out.narrow = await narrow.evaluate(() => {
    const bar = document.getElementById('splitBar');
    const q = document.querySelector('.q-card');
    const w = document.querySelector('.work-col');
    return {
      barDisplay: getComputedStyle(bar).display,
      barWidth: Math.round(bar.getBoundingClientRect().width),
      /* 堆叠时题面在上、代码在下 → 题面的 top 应该小于代码的 top */
      stacked: (q?.getBoundingClientRect().top || 0) < (w?.getBoundingClientRect().top || 0),
    };
  });
} catch (e) {
  out.fatal = e.message;
} finally {
  try { if (browser) await browser.close(); } catch { /* 忽略 */ }
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  /* ① 宽屏分栏：题面在左、代码在右、中间有 10px 的拖动条 */
  barShownOnWide: out.wideDefault?.barVisible === true,
  leftIsLeft: (out.wideDefault?.leftX ?? 999) < (out.wideDefault?.rightX ?? 0),
  /* 拖动条本身要够宽才抓得住，但又不能宽到像一列留白 */
  barBetweenColumns: (out.barBox?.w ?? 0) >= 10 && (out.barBox?.w ?? 0) <= 18,

  /* ② 默认比例 5:6，留 3 个百分点余量给 gap 换算误差 */
  defaultRatioIs5to6: Math.abs((out.defaultRatio ?? 0) - 5 / 11) < 0.03,

  /* ③ 往左拖 → 左列变窄 */
  dragNarrowsLeft: (out.afterDrag?.leftWidth ?? 9999) < (out.wideDefault?.leftWidth ?? 0) - 30,

  /* ④ 刷新后还是拖过的宽度（和拖动后一致） */
  persistAfterReload: Math.abs(
    (out.afterReload?.leftWidth ?? 0) - (out.afterDrag?.leftWidth ?? 0),
  ) <= 2,

  /* ⑤ 双击回到默认 */
  resetRestoresDefault: Math.abs(
    (out.afterReset?.leftWidth ?? 0) - (out.wideDefault?.leftWidth ?? 0),
  ) <= 2,

  /* ⑥ 窄屏：拖动条不显示，改成上下堆叠 */
  narrowHidesBar: out.narrow?.barDisplay === 'none' && out.narrow?.barWidth === 0,
  narrowStacks: out.narrow?.stacked === true,
};

out.verdict = verdict;
out.allOk = Object.values(verdict).every(Boolean);

console.log(JSON.stringify({
  wideDefault: out.wideDefault,
  defaultRatio: Number((out.defaultRatio || 0).toFixed(4)),
  barBox: out.barBox,
  afterDrag: out.afterDrag,
  afterReload: out.afterReload,
  afterReset: out.afterReset,
  narrow: out.narrow,
  verdict,
  allOk: Object.values(verdict).every(Boolean),
  fatal: out.fatal,
}, null, 1));

if (!out.allOk) process.exitCode = 1;
