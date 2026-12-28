/**
 * 判题结果列表的样式回归。
 *
 * 起因：清理 .case-diff 时用 lastIndexOf('/*') 定位注释，
 * 把前面 .case-item / .test / .case-right / .pass / .fail 一并删了。
 * 表现是「测试点 1 · 公开样例答案错误409 ms」全部挤成一行。
 *
 * 这个脚本不跑判题 —— 直接往 #results 里塞一份同构的 DOM，
 * 读计算样式。跑一次判题要 30 秒，而这里要验的只是 CSS 有没有生效。
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (6460 + Math.floor(Math.random() * 60));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'solutions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
  const alt = path.join(ROOT, 'data', f);
  const from = fs.existsSync(src) ? src : alt;
  if (fs.existsSync(from)) fs.copyFileSync(from, path.join(DATA_TEST, f));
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

try {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1360, height: 900 });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(1000);

  out.style = await page.evaluate(() => {
    /*
     * 复刻 ui.js 里判题结果的结构：
     *   .case-item > .test > [名字 span][.case-right > .fail + .case-cost][button]
     */
    const area = document.getElementById('results');
    if (!area) return { err: '没有 #results' };
    area.hidden = false;
    area.replaceChildren();

    const item = document.createElement('div');
    item.className = 'case-item';

    const row = document.createElement('div');
    row.className = 'test';

    const name = document.createElement('span');
    name.textContent = '测试点 2 · 隐藏测试';

    const right = document.createElement('span');
    right.className = 'case-right';

    const fail = document.createElement('span');
    fail.className = 'fail';
    fail.textContent = '答案错误';

    const cost = document.createElement('span');
    cost.className = 'case-cost';
    cost.textContent = '345 ms';

    right.append(fail, cost);
    row.append(name, right);
    item.append(row);
    area.append(item);

    const cs = el => getComputedStyle(el);
    const rowStyle = cs(row);
    const nameStyle = cs(name);
    const failStyle = cs(fail);

    return {
      rowDisplay: rowStyle.display,
      rowGap: rowStyle.gap,
      // 名字 flex:1 才能把右边顶到最右
      nameFlexGrow: nameStyle.flexGrow,
      // 结论必须是红色
      failColor: failStyle.color,
      failWeight: failStyle.fontWeight,
      // 名字与右侧之间的实际水平间距
      nameRight: Math.round(name.getBoundingClientRect().right),
      rightLeft: Math.round(right.getBoundingClientRect().left),
    };
  });

  /*
   * 颜色不能写死 #dc2626：暗色主题下 --bad 是 #f87171，
   * 两者都是「红」，硬编码会把正常渲染判成失败。
   * 这里只要求「红通道明显高于绿/蓝」。
   */
  const rgb = /rgb\((\d+),\s*(\d+),\s*(\d+)\)/.exec(out.style.failColor || '');
  const isReddish = !!rgb
    && Number(rgb[1]) > 150
    && Number(rgb[1]) - Number(rgb[2]) > 60
    && Number(rgb[1]) - Number(rgb[3]) > 60;

  out.verdict = {
    rowIsFlex: out.style.rowDisplay === 'flex',
    hasGap: out.style.rowGap && out.style.rowGap !== 'normal' && out.style.rowGap !== '0px',
    nameGrows: out.style.nameFlexGrow === '1',
    failIsRed: isReddish,
    /*
     * 不再用 getBoundingClientRect 量间距：
     * 结果面板此刻可能是 display:none（work view 停在「代码」页），
     * 所有矩形都会是 0，量出来永远是 0 间距。
     * rowGap 已经能证明两段之间有间隔。
     */
    failBold: Number(out.style.failWeight) >= 600,
  };
  out.verdict.allOk = Object.values(out.verdict).every(Boolean);
} catch (e) {
  out.fatal = e.message;
} finally {
  try { if (browser) await browser.close(); } catch { /* 忽略 */ }
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

console.log(JSON.stringify(out, null, 1));
if (!out.verdict?.allOk) process.exitCode = 1;
