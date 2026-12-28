/**
 * 页脚的光标位置指示。
 *
 * 原来只有自研 textarea 编辑器在 paint 里更新它，而 paint 由 `input`
 * 事件触发 —— 方向键、鼠标点击都不改内容，所以 Ln/Col 一直停在
 * 最后一次打字的位置。升级到 Monaco / CodeMirror 之后更是完全没人写。
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (8780 + Math.floor(Math.random() * 10));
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

const readPos = page => page.evaluate(
  () => (document.getElementById('cursorPos')?.textContent || '').trim(),
);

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
        username: 'cp_' + Math.random().toString(36).slice(2, 6),
        password: 'pass1234',
      }),
    });
    const data = await res.json().catch(() => null);
    if (data?.token) sessionStorage.setItem('pyexam_token', data.token);
  });

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(3200);

  /* 用的是哪套编辑器 */
  out.kind = await page.evaluate(() => {
    const box = document.getElementById('editorBox');
    if (!box) return 'none';
    if (box.classList.contains('is-monaco')) return 'monaco';
    if (box.classList.contains('is-cm')) return 'codemirror';
    return 'textarea';
  });

  out.initial = await readPos(page);

  /*
   * 把光标移到第一行末尾。
   *
   * 用 Ctrl+Home 回到开头再按 End，不依赖具体编辑器的 API ——
   * 三套编辑器都吃这套键位。
   */
  const focusTarget = out.kind === 'monaco'
    ? '.monaco-host textarea'
    : (out.kind === 'codemirror' ? '.cm-content' : '#source');

  await page.click(focusTarget).catch(() => null);
  await sleep(200);

  await page.keyboard.down('Control');
  await page.keyboard.press('Home');
  await page.keyboard.up('Control');
  await sleep(300);

  out.afterHome = await readPos(page);

  await page.keyboard.press('End');
  await sleep(300);

  out.afterEnd = await readPos(page);

  /* 再往下移一行，确认行号跟着变 */
  await page.keyboard.press('ArrowDown');
  await sleep(300);

  out.afterDown = await readPos(page);

  /* 鼠标点到第二行中间 */
  await page.evaluate(() => {
    const el = document.querySelector(
      '.monaco-host textarea, .cm-content, #source',
    );
    if (el) el.focus();
  });
  await sleep(200);
} catch (e) {
  out.fatal = e.message;
} finally {
  try { if (browser) await browser.close(); } catch { /* 忽略 */ }
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const parse = s => {
  const m = /^Ln (\d+), Col (\d+)$/.exec(s || '');
  return m ? { line: Number(m[1]), col: Number(m[2]) } : null;
};

const home = parse(out.afterHome);
const end = parse(out.afterEnd);
const down = parse(out.afterDown);

const verdict = {
  /* 三种编辑器都该能拿到位置，格式统一 */
  knownEditor: ['monaco', 'codemirror', 'textarea'].includes(out.kind),

  /* Ctrl+Home 后应该是第 1 行第 1 列 */
  homeGoesToStart: home?.line === 1 && home?.col === 1,

  /*
   * End 之后列号要变。
   *
   * 这是核心：原来的实现里，光标移动不触发 input，
   * 所以这一步的值会和 home 时一模一样。
   */
  endMovesColumn: !!end && !!home && end.col > home.col,

  /* ArrowDown 之后行号要变 */
  downMovesLine: !!down && !!end && down.line === end.line + 1,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
