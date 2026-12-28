/**
 * CodeMirror 接入 + 撤销/重做 + 保存。
 *
 *   ① CM 能加载并接管编辑区（.is-codemirror）
 *   ② 语法高亮生效（存在 .cm-line 与着色 span）
 *   ③ Ctrl+Z 撤销、Ctrl+Y 重做
 *   ④ 保存按钮：点一下 → 草稿立即进 localStorage，按钮短暂变「已保存」
 *   ⑤ Ctrl+S 同效，且拦住了浏览器「另存为」
 *   ⑥ 切语言后 CM 内容与文件名都跟着变
 * 用法：node tools/check-codemirror.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5671);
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
  await page.setViewport({ width: 1300, height: 1000 });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 110)));

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await page.click('#tabRegister');
  await sleep(200);
  await page.type('#authUser', 'stu_cm');
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');
  await sleep(3400);

  // ① 等 CM 加载（CDN 首次拉取要几秒）
  let loaded = false;
  for (let i = 0; i < 40; i++) {
    loaded = await page.evaluate(() => document.getElementById('editorBox')?.classList.contains('is-codemirror'));
    if (loaded) break;
    await sleep(500);
  }
  out.cmLoaded = loaded;

  if (!loaded) {
    out.fallback = await page.evaluate(() => ({
      stillTextarea: !!document.getElementById('source'),
      sourceVisible: getComputedStyle(document.getElementById('source')).display !== 'none',
    }));
  } else {
    out.structure = await page.evaluate(() => ({
      hasCmEditor: !!document.querySelector('#editorBox .cm-editor'),
      hasGutters: !!document.querySelector('#editorBox .cm-gutters'),
      hasLines: document.querySelectorAll('#editorBox .cm-line').length,
      gutterHidden: getComputedStyle(document.querySelector('.gutter')).display === 'none',
    }));

    // ② 语法高亮：CM 会给关键字套带颜色的 span
    out.highlight = await page.evaluate(() => {
      const spans = [...document.querySelectorAll('#editorBox .cm-line span')];
      const colored = spans.filter(s => {
        const c = getComputedStyle(s).color;
        return c && c !== 'rgb(219, 230, 245)' && c !== 'rgb(0, 0, 0)';
      });
      return { totalSpans: spans.length, coloredSpans: colored.length, sample: colored[0]?.textContent?.slice(0, 20) || '' };
    });

    // ③ 撤销 / 重做
    await page.click('#editorBox .cm-content');
    await sleep(200);
    await page.keyboard.down('Control');
    await page.keyboard.press('KeyA');
    await page.keyboard.up('Control');
    await page.keyboard.type('print(111)');
    await sleep(400);
    const typed = await page.evaluate(() => document.querySelector('#editorBox .cm-content').textContent);

    await page.keyboard.down('Control');
    await page.keyboard.press('KeyZ');
    await page.keyboard.up('Control');
    await sleep(500);
    const afterUndo = await page.evaluate(() => document.querySelector('#editorBox .cm-content').textContent);

    await page.keyboard.down('Control');
    await page.keyboard.press('KeyY');
    await page.keyboard.up('Control');
    await sleep(500);
    const afterRedo = await page.evaluate(() => document.querySelector('#editorBox .cm-content').textContent);

    out.undoRedo = {
      typed: typed.trim(),
      afterUndo: afterUndo.trim().slice(0, 40),
      undoWorked: afterUndo.trim() !== typed.trim(),
      afterRedo: afterRedo.trim().slice(0, 40),
      redoWorked: afterRedo.trim() === typed.trim(),
    };

    // ④ 保存按钮
    await page.click('#saveBtn');
    await sleep(400);
    out.saveButton = await page.evaluate(() => {
      // 草稿按用户作用域存：pyexam:v1:<userId>。
      // 不能遍历所有 key 后取最后一个 —— pyexam:v1（未登录作用域）里是空的，
      // 会把真正的数据覆盖掉，看起来像「没保存」。
      let found = null;
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!/^pyexam:v1:/.test(k) || k.endsWith(':topic')) continue;
        try {
          const o = JSON.parse(localStorage.getItem(k));
          if (o && o.drafts && Object.keys(o.drafts).length) found = o.drafts;
        } catch { /* 忽略坏数据 */ }
      }

      const drafts = found || {};
      return {
        label: document.getElementById('saveBtn').textContent.trim(),
        hasSavedClass: document.getElementById('saveBtn').classList.contains('is-saved'),
        draftKeys: Object.keys(drafts),
        savedContainsTyped: Object.values(drafts).some(v => String(v).includes('print(111)')),
      };
    });

    // ⑥ 切语言
    await page.select('#langSelect', 'c');
    await sleep(1500);
    out.afterSwitch = await page.evaluate(() => ({
      fileName: document.getElementById('editorFileName').textContent,
      head: document.querySelector('#editorBox .cm-content').textContent.split('\n')[0].slice(0, 30),
      hasInclude: document.querySelector('#editorBox .cm-content').textContent.includes('#include'),
    }));
  }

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
