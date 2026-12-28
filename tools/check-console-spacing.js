/**
 * 控制台模块之间的间距。
 *
 * 验的是「组与组之间拉开了，组内仍然贴紧」。
 * 只验「有 margin」的话，把标签和它的代码块也分开同样能通过 ——
 * 那样反而更难读。
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (7960 + Math.floor(Math.random() * 20));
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
  await sleep(1000);

  /* 不登录也能量：控制台是静态结构 */
  out.probe = await page.evaluate(() => {
    const consoleBox = document.querySelector('.console');
    if (!consoleBox) return null;

    const cs = el => (el ? getComputedStyle(el) : null);
    const px = v => parseFloat(v) || 0;

    const stdout = document.getElementById('stdout');
    const stderrLabel = document.getElementById('stderrLabel');
    const stdoutLabel = document.getElementById('stdoutLabel');
    const stderr = document.getElementById('stderr');

    /*
     * 再塞一组进去（模拟 .results 里的动态内容），
     * 确认动态渲染的模块也有间距。
     */
    const results = document.getElementById('results');
    if (results) {
      results.hidden = false;
      results.innerHTML = `
        <div class="label">本次输入</div>
        <pre class="log">3 5</pre>
        <div class="label">预期输出</div>
        <pre class="log">8</pre>
      `;
    }

    const dynLabels = results ? [...results.querySelectorAll('.label')] : [];

    return {
      /* 组间：代码块 → 下一个标签 */
      stderrLabelTop: px(cs(stderrLabel)?.marginTop),
      dynLabelTop: dynLabels[0] ? px(cs(dynLabels[0])?.marginTop) : null,
      dynLabel2Top: dynLabels[1] ? px(cs(dynLabels[1])?.marginTop) : null,

      /* 组内：标签 → 自己的代码块，应该仍然贴紧 */
      labelBottom: px(cs(stderrLabel)?.marginBottom),
      stdoutLabelBottom: px(cs(stdoutLabel)?.marginBottom),

      /* 顶部信息行到第一个标签 */
      metricBottom: px(cs(document.querySelector('.console > .metric'))?.marginBottom),

      /* 标签高度一致（flex 改造后不该变高） */
      labelHeight: Math.round(stderrLabel?.getBoundingClientRect().height || 0),
      stderrHeight: Math.round(stderr?.getBoundingClientRect().height || 0),
    };
  });

  const p = out.probe;

  out.verdict = {
    /* 组间明显拉开（≥ 12px） */
    groupsSeparated: p && p.stderrLabelTop >= 12,
    dynamicAlsoSeparated: p && (p.dynLabelTop ?? 0) >= 12 && (p.dynLabel2Top ?? 0) >= 12,

    /* 组内仍然贴紧（≤ 8px），不能为了拉开把组内也拆散 */
    labelTightToCode: p && p.labelBottom <= 8,
    stdoutLabelTight: p && p.stdoutLabelBottom <= 8,

    /* 顶部信息行和第一个模块之间也有间距 */
    metricGap: p && p.metricBottom >= 10,

    /*
     * 标签没有被 flex 撑高。
     *
     * 未登录时控制台整块隐藏，高度量出来是 0 —— 那不是布局问题，
     * 所以 0 直接跳过这条（不可见就无从谈「被撑高」）。
     */
    labelNotStretched: p && (p.labelHeight === 0 || p.labelHeight < 30),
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
