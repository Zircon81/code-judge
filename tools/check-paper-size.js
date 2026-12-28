/**
 * 组卷设置的题量输入框校验。
 *
 * `min`/`max` 只约束上下箭头和表单提交，手打数字浏览器不拦 ——
 * 输入 999 会原样留在框里，直到点「生成」才被悄悄夹成 30。
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (8730 + Math.floor(Math.random() * 10));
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

/* 往输入框打一串字符，返回 input 事件之后的即时值 */
const typeInto = async (page, text, { blur = false } = {}) => {
  await page.evaluate(() => {
    const el = document.getElementById('paperOptsSize');
    el.value = '';
    el.focus();
  });

  /* 逐字输入，模拟真实敲键（每敲一下就触发一次 input） */
  for (const ch of text) {
    await page.keyboard.type(ch);
    await sleep(30);
  }

  const during = await page.evaluate(
    () => document.getElementById('paperOptsSize').value,
  );

  if (!blur) return { during };

  await page.evaluate(() => document.getElementById('paperOptsSize').blur());
  await sleep(120);

  const after = await page.evaluate(
    () => document.getElementById('paperOptsSize').value,
  );
  return { during, after };
};

try {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 900 });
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
        username: 'sz_' + Math.random().toString(36).slice(2, 6),
        password: 'pass1234',
      }),
    });
    const data = await res.json().catch(() => null);
    if (data?.token) sessionStorage.setItem('pyexam_token', data.token);
  });

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(2800);

  /* 打开「发起自测」的设置面板 */
  await page.evaluate(() => document.getElementById('selfPaperBtn')?.click());
  await sleep(500);

  out.opened = await page.evaluate(() => {
    const m = document.getElementById('paperOpts');
    return { visible: !!m && !m.hidden, value: document.getElementById('paperOptsSize')?.value };
  });

  /* ① 超上限：输入过程中就该被夹住，不用等失焦 */
  out.overMax = await typeInto(page, '999');

  /* ② 刚好上限 */
  out.atMax = await typeInto(page, '30');

  /* ③ 正常值不被打断 */
  out.normal = await typeInto(page, '25');

  /* ④ 想输 25 的人先按了 2 —— 这时不该被改成 3 */
  out.partial = await typeInto(page, '2');

  /* ⑤ 低于下限：失焦才纠正 */
  out.underMin = await typeInto(page, '1', { blur: true });

  /* ⑥ 清空：失焦回到该模式的默认值（自测 10） */
  out.cleared = await typeInto(page, '', { blur: true });

  /* ⑦ 真题卷：清空后回到 6，不是 10 */
  await page.evaluate(() => {
    document.getElementById('paperOptsCancel')?.click();
  });
  await sleep(200);
  await page.evaluate(() => document.getElementById('mockPaperBtn')?.click());
  await sleep(500);

  out.mockDefault = await page.evaluate(
    () => document.getElementById('paperOptsSize')?.value,
  );
  out.mockCleared = await typeInto(page, '', { blur: true });
} catch (e) {
  out.fatal = e.message;
} finally {
  try { if (browser) await browser.close(); } catch { /* 忽略 */ }
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  /* 999 打到第二个 9 时就该变成 30 —— 判据是 during，不是 after */
  clampsOverMaxImmediately: out.overMax?.during === '30',
  keepsAtMax: out.atMax?.during === '30',
  keepsNormal: out.normal?.during === '25',

  /*
   * 「2」不该在输入阶段被改成 3。
   *
   * 这是这条规则最容易被写成「input 时同时夹上下限」的地方 ——
   * 那样想输 25 的人永远输不进去。
   */
  allowsPartialInput: out.partial?.during === '2',

  /* 失焦后才补下限 */
  clampsUnderMinOnBlur: out.underMin?.after === '3',

  /* 清空回默认：自测 10 / 真题 6，各归各的 */
  restoresAutoDefault: out.cleared?.after === '10',
  mockStartsWithSix: out.mockDefault === '6',
  restoresMockDefault: out.mockCleared?.after === '6',
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
