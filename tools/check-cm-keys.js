/**
 * CodeMirror 版的行级编辑与补全。
 *
 *   ① Ctrl+D 复制当前行
 *   ② Alt+↑ 把当前行上移
 *   ③ Alt+↓ 把当前行下移
 *   ④ Tab 插入 4 个空格
 *   ⑤ Ctrl+Space 弹出补全，列表里有 Python 关键字
 *   ⑥ 切到 C 后补全给的是 C 关键字
 * 用法：node tools/check-cm-keys.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5711);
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
  for (let i = 0; i < 120; i++) { await sleep(300); if (/机考训练 IDE/.test(log)) break; }
  await sleep(900);

  const page = await browser.newPage();
  await page.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  await page.setRequestInterception(true);
  page.on('request',req=>req.url().includes('/vendor/monaco.js')?req.abort():req.continue());
  await page.setViewport({ width: 1300, height: 1000 });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 100)));

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await page.click('#tabRegister');
  await sleep(200);
  await page.type('#authUser', 'stu_ck');
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');

  // 等 CM 接管
  for (let i = 0; i < 40; i++) {
    const ok = await page.evaluate(() => document.getElementById('editorBox')?.classList.contains('is-codemirror'));
    if (ok) break;
    await sleep(500);
  }
  await sleep(800);

  /** 把编辑器内容换成 text，光标放到第 line 行（1 起）。 */
  const setDoc = async (text, line = 1) => {
    await page.evaluate(t => {
      const s = document.getElementById('source');
      if (s && s.offsetParent !== null) {
        s.value = t;
        s.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }, text);
    // CM 版：通过公开接口改。这里直接操作 DOM 里的 cm-content 不可靠，
    // 改用页面暴露的 editor（main.js 里 editor 是模块级变量，从 window 拿不到），
    // 所以用键盘全选重打。
    await page.click('#editorBox .cm-content');
    await sleep(150);
    await page.keyboard.down('Control');
    await page.keyboard.press('KeyA');
    await page.keyboard.up('Control');
    await page.keyboard.press('Backspace');
    await sleep(150);

    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (i) await page.keyboard.press('Enter');
      if (lines[i]) await page.keyboard.type(lines[i]);
    }

    // 把光标移到目标行
    await page.keyboard.down('Control');
    await page.keyboard.press('Home');
    await page.keyboard.up('Control');
    for (let i = 1; i < line; i++) await page.keyboard.press('ArrowDown');
    await sleep(200);
  };

  const getDoc = () => page.evaluate(() => {
    const el = document.querySelector('#editorBox .cm-content');
    if (!el) return '(无)';
    // 每个 .cm-line 是一行
    return [...el.querySelectorAll('.cm-line')].map(l => l.textContent).join('\n');
  });

  // ① Ctrl+D
  await setDoc('line1\nline2', 2);
  await page.keyboard.down('Control');
  await page.keyboard.press('KeyD');
  await page.keyboard.up('Control');
  await sleep(400);
  out.duplicated = await getDoc();

  // ② Alt+↑
  await setDoc('first\nsecond', 2);
  await page.keyboard.down('Alt');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.up('Alt');
  await sleep(400);
  out.movedUp = await getDoc();

  // ③ Alt+↓
  await setDoc('alpha\nbeta', 1);
  await page.keyboard.down('Alt');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.up('Alt');
  await sleep(400);
  out.movedDown = await getDoc();

  // ④ Tab：三种情况都要与 textarea 版一致
  //   行首 → 整行缩进；行内 → 插入 4 空格；多选 → 整块缩进
  const tabCase = async (setup, keys) => {
    await setDoc('x = 1', 1);
    await setup();
    for (const k of keys) await page.keyboard.press(k);
    await sleep(300);
    return page.evaluate(() => {
      const line = document.querySelector('#editorBox .cm-line');
      return line ? line.textContent : '(无)';
    });
  };

  // 行首按 Tab
  out.tabAtLineStart = await tabCase(async () => {
    await page.keyboard.down('Control');
    await page.keyboard.press('Home');
    await page.keyboard.up('Control');
  }, ['Tab']);

  // 行内（光标在 `x` 后面）按 Tab
  out.tabInLine = await tabCase(async () => {
    await page.keyboard.down('Control');
    await page.keyboard.press('Home');
    await page.keyboard.up('Control');
    await page.keyboard.press('ArrowRight');
  }, ['Tab']);

  // Shift+Tab 反缩进：先缩进两次再退一次
  out.tabShiftBack = await tabCase(async () => {
    await page.keyboard.down('Control');
    await page.keyboard.press('Home');
    await page.keyboard.up('Control');
  }, ['Tab', 'Tab']);
  await page.keyboard.down('Shift');
  await page.keyboard.press('Tab');
  await page.keyboard.up('Shift');
  await sleep(300);
  out.tabShiftBack = await page.evaluate(() => {
    const line = document.querySelector('#editorBox .cm-line');
    return line ? line.textContent : '(无)';
  });

  /*
   * ⑤ 补全：靠「打字自动弹出」（activateOnTyping）。
   *
   * 两个坑：
   *   · 不能用 Ctrl+Space 验证 —— 那个组合在 Windows 上常被输入法占用
   *   · 打完字后**不能移动光标**，一移弹窗就关了（setDoc 结尾会移到目标行）
   * 所以这里单独清空再逐字母敲。
   */
  const typeFresh = async text => {
    await page.click('#editorBox .cm-content');
    await sleep(120);
    await page.keyboard.down('Control');
    await page.keyboard.press('KeyA');
    await page.keyboard.up('Control');
    await page.keyboard.press('Backspace');
    await sleep(120);
    for (const ch of text) {
      await page.keyboard.type(ch);
      await sleep(60);
    }
    await sleep(900);
  };

  const readTip = () => page.evaluate(() => {
    const tip = document.querySelector('.cm-tooltip-autocomplete');
    if (!tip) return { shown: false, first: [] };
    const items = [...tip.querySelectorAll('li')].map(li => li.textContent.trim());
    return { shown: true, count: items.length, first: items.slice(0, 5) };
  });

  await typeFresh('pri');
  out.completion = await readTip();

  // ⑥ 切到 C：候选应该换成 C 的关键字（printf 也以 pri 开头）
  await page.keyboard.press('Escape');
  await page.select('#langSelect', 'c');
  await sleep(1600);
  await typeFresh('pri');
  const tipC = await readTip();
  out.completionC = tipC.first;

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
