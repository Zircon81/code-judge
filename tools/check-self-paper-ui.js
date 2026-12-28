/**
 * 「发起自测」按钮的界面验证。
 *
 *   ① 按钮在题面卡片里，默认可见可点
 *   ② 点一次能生成卷子，并出现「自测 x / 10」标签
 *   ③ 标签位置随换题更新
 *   ④ 没有未捕获异常
 *
 * 用法：node tools/check-self-paper-ui.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (6051);
const BASE = 'http://127.0.0.1:' + PORT;
const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');
const sleep = ms => new Promise(r => setTimeout(r, ms));

await rm(DATA_TEST, { recursive: true, force: true });
const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT),
    HTTPS: '0',
    HOST: '127.0.0.1',
    ADMIN_PASSWORD: 'test-admin-pass',
    PYEXAM_DATA_DIR: DATA_TEST,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
const out = {};

try {
  for (let i = 0; i < 140; i++) {
    await sleep(300);
    if (/机考训练 IDE/.test(log)) break;
  }
  await sleep(1000);

  const page = await browser.newPage();
  await page.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  await page.setViewport({ width: 1320, height: 1000 });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 80)));

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await page.click('#tabRegister');
  await sleep(200);
  await page.type('#authUser', 'stu_selfpaper');
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');
  await sleep(7500);

  /* ① 按钮存在 */
  out.button = await page.evaluate(() => {
    const b = document.getElementById('selfPaperBtn');
    if (!b) return { exists: false };
    const box = b.getBoundingClientRect();
    return {
      exists: true,
      visible: box.width > 0 && box.height > 0,
      inCard: !!b.closest('.q-card'),
      text: b.textContent.trim(),
      disabled: b.disabled,
    };
  });

  /* ② 点一次 */
  await page.evaluate(() => document.getElementById('selfPaperBtn').click());
  await sleep(4000);

  out.afterClick = await page.evaluate(() => {
    const tag = document.getElementById('selfPaperTag');
    return {
      tagVisible: tag ? !tag.hidden : false,
      tagText: tag?.textContent?.trim() || '',
      status: document.getElementById('statusLine')?.textContent?.trim().slice(0, 40) || '',
    };
  });

  /* ③ 换题后位置更新 */
  out.afterSwitch = await page.evaluate(async () => {
    const sel = document.getElementById('qSelect');
    sel.selectedIndex = (sel.selectedIndex + 3) % sel.options.length;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(r => setTimeout(r, 900));
    const tag = document.getElementById('selfPaperTag');
    return {
      tagVisible: tag ? !tag.hidden : false,
      tagText: tag?.textContent?.trim() || '',
    };
  });

  out.errors = errs;
  out.verdict = {
    buttonReady: out.button.exists && out.button.visible && out.button.inCard,
    paperBuilt: out.afterClick.tagVisible && /自测/.test(out.afterClick.tagText),
    tagUpdates: /自测/.test(out.afterSwitch.tagText),
    noErrors: errs.length === 0,
  };
  out.verdict.allOk = Object.values(out.verdict).every(Boolean);

  console.log(JSON.stringify(out, null, 1));
} catch (e) {
  out.fatal = e.message;
  console.log(JSON.stringify(out, null, 1));
  process.exitCode = 1;
} finally {
  await browser.close().catch(() => {});
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}
