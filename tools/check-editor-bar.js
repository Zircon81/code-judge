/**
 * 编辑器工具栏。
 *
 *   ① 三组按钮：字号 / 编辑 / 文件，组间有分隔线
 *   ② 保存是主操作（品牌色填充），重置是弱化操作（透明底、悬停才变红）
 *   ③ 撤销 / 重做是图标按钮（↶ ↷）
 *   ④ 文件名在左侧、弱一档颜色
 *   ⑤ 所有按钮仍然可点、id 未变
 * 用法：node tools/check-editor-bar.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5781);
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
  await page.type('#authUser', 'stu_bar');
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');
  await sleep(8500);

  out.layout = await page.evaluate(() => {
    const bar = document.querySelector('.editor-bar');
    const style = el => (el ? getComputedStyle(el) : null);

    const save = document.getElementById('saveBtn');
    const reset = document.getElementById('resetBtn');
    const undo = document.getElementById('undoBtn');

    return {
      groups: [...document.querySelectorAll('.eb-group')].map(g => ({
        label: g.getAttribute('aria-label'),
        buttons: [...g.querySelectorAll('button')].map(b => b.id || b.textContent.trim()),
      })),
      separators: document.querySelectorAll('.eb-sep').length,
      // 保存用品牌色填充，与其它按钮明显不同
      saveBg: style(save)?.backgroundColor || '',
      saveColor: style(save)?.color || '',
      resetBg: style(reset)?.backgroundColor || '',
      resetBorder: style(reset)?.borderColor || '',
      // 撤销/重做是图标，宽度收窄
      undoSymbol: undo?.textContent.trim() || '',
      undoWidth: undo ? Math.round(undo.getBoundingClientRect().width) : 0,
      fileName: document.getElementById('editorFileName')?.textContent || '',
      fileNameColor: style(document.getElementById('editorFileName'))?.color || '',
      barHeight: bar ? Math.round(bar.getBoundingClientRect().height) : 0,
      // 所有按钮都在可视区域内
      allInside: [...document.querySelectorAll('.editor-bar button')]
        .every(b => {
          const r = b.getBoundingClientRect();
          const br = bar.getBoundingClientRect();
          return r.right <= br.right + 1 && r.left >= br.left - 1;
        }),
    };
  });

  // 保存仍然能点，且会变绿
  await page.evaluate(() => {
    const s = document.getElementById('source');
    s.value = 'print(1)';
    s.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(500);
  await page.click('#saveBtn');
  await sleep(400);
  out.saveFeedback = await page.evaluate(() => {
    const b = document.getElementById('saveBtn');
    return {
      label: b.textContent.trim(),
      isSaved: b.classList.contains('is-saved'),
      bg: getComputedStyle(b).backgroundColor,
    };
  });

  /*
   * 撤销按钮可用性。
   *
   * 不能用 setValue 之后再撤销 —— 那是「重置文档」，编辑器的撤销栈会被清空，
   * 撤不回任何东西（这是正确行为，不是 bug）。
   * 要模拟真实操作：点进编辑区打字，再点撤销。
   */
  await page.evaluate(() => {
    const tab = document.querySelector('.work-tab[data-work="code"]');
    if (tab) tab.click();
  });
  await sleep(400);

  const before = await page.evaluate(() => document.getElementById('source')?.value || '');
  const editorSelector = await page.evaluate(() => {
    if (document.querySelector('#editorBox .monaco-editor')) return '#editorBox .monaco-editor';
    if (document.querySelector('#editorBox .cm-content')) return '#editorBox .cm-content';
    return '#source';
  });
  await page.click(editorSelector);
  await sleep(200);
  await page.keyboard.type('XYZ');
  await sleep(500);
  const typed = await page.evaluate(() => document.getElementById('source')?.value || '');

  await page.click('#undoBtn');
  await sleep(600);
  const afterUndo = await page.evaluate(() => document.getElementById('source')?.value || '');

  out.undo = {
    typedChanged: typed !== before,
    undoRestored: afterUndo === before,
    typedTail: typed.slice(-6),
    afterTail: afterUndo.slice(-6),
  };

  // 窄屏
  await page.setViewport({ width: 420, height: 900 });
  await sleep(600);
  out.narrow = await page.evaluate(() => {
    const bar = document.querySelector('.editor-bar');
    const br = bar.getBoundingClientRect();
    return {
      barHeight: Math.round(br.height),
      overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
      allInside: [...bar.querySelectorAll('button')].every(b => {
        const r = b.getBoundingClientRect();
        return r.right <= br.right + 1 && r.left >= br.left - 1;
      }),
    };
  });

  await page.setViewport({ width: 1200, height: 900 });
  await sleep(500);
  const card = await page.$('.editor-bar');
  if (card) await card.screenshot({ path: path.join(ROOT, 'bar-new.png') });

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
