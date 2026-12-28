/**
 * 当按钮用的 <a> 不能带下划线。
 * 用法：node tools/check-link-decoration.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5251);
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
  for (let i = 0; i < 100; i++) { await sleep(300); if (/机考训练/.test(log)) break; }
  await sleep(700);

  const page = await browser.newPage();
  await page.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  await page.setViewport({ width: 1400, height: 900 });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await page.type('#authUser', 'administrator');
  await page.type('#authPass', PASS);
  await page.click('#authSubmit');
  await sleep(2400);

  out.indexLink = await page.evaluate(() => {
    const a = document.getElementById('adminLink');
    const cs = getComputedStyle(a);
    return {
      text: a.textContent.trim(),
      visible: cs.display !== 'none',
      textDecorationLine: cs.textDecorationLine,
      noUnderline: cs.textDecorationLine === 'none',
    };
  });

  await page.goto(BASE + '/admin.html', { waitUntil: 'domcontentloaded' });
  await sleep(2200);

  out.adminLink = await page.evaluate(() => {
    const a = [...document.querySelectorAll('a')].find(x => x.textContent.trim() === '返回练习');
    if (!a) return { found: false };
    const cs = getComputedStyle(a);
    return {
      found: true,
      textDecorationLine: cs.textDecorationLine,
      noUnderline: cs.textDecorationLine === 'none',
    };
  });
} catch (e) {
  out.fatal = e.message;
} finally {
  await browser.close();
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

console.log(JSON.stringify(out, null, 1));
