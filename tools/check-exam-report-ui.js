/**
 * 成绩详情页的排版。
 *
 * 不跑真实考试（那要建考、发布、交卷，几十秒），
 * 直接往容器里塞一份同构 DOM 读计算样式 —— 验的是 CSS，不是业务。
 *
 * 要验的三件事：
 *   ① 每题是五列网格，不是一堆空格拼起来的行内文本
 *   ② 状态徽标三态颜色不同（通过绿 / 未通过红 / 未作答灰）
 *   ③ 头部标题和分数分成两层，分数比题目行大
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (7500 + Math.floor(Math.random() * 40));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'solutions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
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
  await page.setViewport({ width: 1200, height: 900 });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(1200);

  out.probe = await page.evaluate(() => {
    const host = document.getElementById('results') || document.body;

    /*
     * 必须让它可见：display:none 时所有 getBoundingClientRect() 都是 0，
     * 量出来的「列间距 = 0」会被误判成布局没生效。
     */
    host.hidden = false;

    host.innerHTML = `
      <div class="report-head">
        <h3 class="rh-title">模拟考试</h3>
        <div class="rh-score">
          <strong class="rh-got">85</strong>
          <span class="rh-total">/ 120 分</span>
          <em class="rh-pct">70% · 通过 7 / 10 题</em>
        </div>
      </div>
      <p class="report-meta"><span>作答 10 题</span><span>违规 3 次</span><span>交卷于 2026/11/10</span></p>

      <div class="rep-item">
        <div class="rep-row">
          <span class="rep-id">b01</span>
          <span class="rep-name">两数之和</span>
          <span class="rep-score">10 / 10</span>
          <span class="rep-badge is-pass">通过</span>
          <span class="rep-acts"><button class="tiny">看答案</button></span>
        </div>
      </div>
      <div class="rep-item">
        <div class="rep-row">
          <span class="rep-id">b02</span>
          <span class="rep-name">摄氏转华氏</span>
          <span class="rep-score">0 / 10</span>
          <span class="rep-badge is-fail">未通过 2/5</span>
          <span class="rep-acts"><button class="tiny">看答案</button></span>
        </div>
      </div>
      <div class="rep-item">
        <div class="rep-row">
          <span class="rep-id">b03</span>
          <span class="rep-name">圆的面积</span>
          <span class="rep-score">0 / 10</span>
          <span class="rep-badge is-idle">未作答</span>
          <span class="rep-acts"></span>
        </div>
      </div>
    `;

    const cs = el => (el ? getComputedStyle(el) : null);
    const row = host.querySelector('.rep-row');
    const got = host.querySelector('.rh-got');
    const title = host.querySelector('.rh-title');
    const pass = host.querySelector('.rep-badge.is-pass');
    const fail = host.querySelector('.rep-badge.is-fail');
    const idle = host.querySelector('.rep-badge.is-idle');
    const meta = host.querySelector('.report-meta');

    const rgb = el => (cs(el)?.color || '');

    /*
     * 别用坐标量列宽 —— #results 的父容器此刻仍是 display:none，
     * 所有 getBoundingClientRect() 都是 0，量出来永远是「没分开」。
     * （check-case-style 当初也栽在这上面。）
     *
     * 改看 grid-template-columns 的声明值：它能证明五条轨道都建起来了。
     */
    const rows = cs(row)?.gridTemplateColumns || '';
    const rowParts = row.querySelectorAll(':scope > *');

    return {
      rowDisplay: cs(row)?.display,
      rowColsRaw: rows,
      partCount: rowParts.length,
      /* 固定轨道 + 弹性轨道都在，说明列定义生效 */
      // 长题号列按比例收缩，得分列保留固定宽度。
      hasResponsiveTracks: /^minmax\(0(?:px)?,\s*26%\)\s+minmax\(0(?:px)?,\s*1fr\)\s+62px auto auto$/.test(rows),
      hasFlexTrack: rows.includes('1fr'),
      columnGap: cs(row)?.columnGap,
      gotSize: parseFloat(cs(got)?.fontSize || 0),
      titleSize: parseFloat(cs(title)?.fontSize || 0),

      passColor: rgb(pass),
      failColor: rgb(fail),
      idleColor: rgb(idle),
      passBorder: cs(pass)?.borderTopStyle,
      idleBorder: cs(idle)?.borderTopStyle,

      /* 元信息靠伪元素插点，不是手写的 · */
      metaChildren: meta ? meta.children.length : 0,
      metaFirstBefore: meta ? getComputedStyle(meta.children[0], '::before').content : null,
    };
  });

  const p = out.probe;

  /* 颜色是否明显不同 */
  const distinct = (a, b) => a && b && a !== b;
  const isReddish = s => {
    const m = /rgb\((\d+),\s*(\d+),\s*(\d+)\)/.exec(s || '');
    return !!m && Number(m[1]) > 150 && Number(m[1]) - Number(m[2]) > 60;
  };
  const isGreenish = s => {
    const m = /rgb\((\d+),\s*(\d+),\s*(\d+)\)/.exec(s || '');
    return !!m && Number(m[2]) > 120 && Number(m[2]) - Number(m[1]) > 40;
  };

  out.verdict = {
    /*
     * ① 五列网格。
     *
     * 判据是「五个元素 + 固定轨道在 + 弹性轨道在 + 有列间距」。
     * 不数 token 个数（minmax 里带逗号会数错），
     * 也不量坐标（父容器 display:none 时全是 0）。
     */
    rowIsGrid: p.rowDisplay === 'grid'
      && p.partCount === 5
      && p.hasResponsiveTracks === true
      && p.hasFlexTrack === true
      && p.columnGap !== 'normal'
      && p.columnGap !== '0px',

    /* ② 三态颜色互不相同，且通过绿、未通过红 */
    badgeColorsDistinct: distinct(p.passColor, p.failColor)
      && distinct(p.failColor, p.idleColor)
      && distinct(p.passColor, p.idleColor),
    passIsGreen: isGreenish(p.passColor),
    failIsRed: isReddish(p.failColor),

    /* 未作答用虚线边，和「有结果但没通过」区分开 */
    idleIsDashed: p.idleBorder === 'dashed',

    /* ③ 分数比标题大 —— 得分是这一屏最该被看到的数字 */
    scoreIsProminent: p.gotSize > p.titleSize,

    /* 元信息是多个 span，靠 CSS 插点 */
    metaStructured: p.metaChildren === 3,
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
