/**
 * 语言选择器：没装编译器的语言要「留着但置灰」，而不是直接消失。
 *   ① #langSelect 存在且默认 Python
 *   ② C / C++ 出现在列表里但 disabled，文案说明「未安装编译器」
 *   ③ 编辑器栏文件名随语言变化
 *   ④ Python 判题仍然通过
 * 用法：node tools/check-lang-ui.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5441);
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
  for (let i = 0; i < 120; i++) { await sleep(300); if (/机考训练/.test(log)) break; }
  await sleep(700);

  const page = await browser.newPage();
  await page.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  await page.setViewport({ width: 1400, height: 950 });
  const errs = [];
  page.on('pageerror', e => errs.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !m.text().includes('favicon') && !m.text().includes('403')) errs.push('console: ' + m.text()); });

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await page.click('#tabRegister');
  await sleep(200);
  await page.type('#authUser', 'stu_lang');
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');
  await sleep(3000);

  out.langSelect = await page.evaluate(() => {
    const sel = document.getElementById('langSelect');
    if (!sel) return { found: false };
    return {
      found: true,
      value: sel.value,
      fileName: document.getElementById('editorFileName')?.textContent,
      options: [...sel.options].map(o => ({
        value: o.value,
        text: o.textContent,
        disabled: o.disabled,
        title: o.title,
      })),
    };
  });

  // Python 判题仍然正常
  await page.evaluate(() => {
    const s = document.getElementById('source');
    s.value = 'a, b = map(int, input().split())\nprint(a + b)';
    s.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.click('#judgeBtn');
  await sleep(5000);

  out.judge = await page.evaluate(() => ({
    summary: document.querySelector('#results strong')?.textContent,
    meta: document.querySelector('#results .metric')?.textContent,
  }));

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
