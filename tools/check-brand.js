/**
 * 品牌与文案：不再绑定 Python 单一语言。
 *
 *   ① 前台标题是「机考训练 IDE」，不是「Python 机考训练 IDE」
 *   ② 后台标题同步
 *   ③ 参考答案折叠区只写「参考答案」，不写「最优解」
 *   ④ 启动日志列出三种语言的状态
 * 用法：node tools/check-brand.js
 */
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5631);
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'test-admin-pass';
const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');
const sleep = ms => new Promise(r => setTimeout(r, ms));

const out = {};

// ① 静态检查：源码里不该再有旧名字
{
  const files = ['public/index.html', 'public/admin.html', 'package.json', 'server/index.js', 'README.md'];
  const hits = [];
  for (const f of files) {
    fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n').forEach((l, i) => {
      if (/Python\s*机考训练 IDE/.test(l)) hits.push(f + ':' + (i + 1));
      if (/参考答案\s*·\s*最优解/.test(l)) hits.push(f + ':' + (i + 1) + ' (最优解)');
    });
  }
  out.staleNames = hits;
}

await rm(DATA_TEST, { recursive: true, force: true });
const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1', ADMIN_PASSWORD: PASS, PYEXAM_DATA_DIR: DATA_TEST },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
try {
  for (let i = 0; i < 120; i++) { await sleep(300); if (/机考训练 IDE/.test(log)) break; }
  await sleep(900);

  // ④ 启动日志
  out.bootLog = log.split('\n')
    .filter(l => /IDE  ·|Python|C\+\+|^  C /.test(l))
    .map(l => l.trim())
    .slice(0, 6);

  const page = await browser.newPage();
  await page.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  await page.setViewport({ width: 1200, height: 900 });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 90)));

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await page.click('#tabRegister');
  await sleep(200);
  await page.type('#authUser', 'stu_brand');
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');
  await sleep(3200);

  out.student = await page.evaluate(() => ({
    docTitle: document.title,
    brand: document.querySelector('.brand-title')?.textContent.trim(),
    solutionSummary: document.querySelector('#solutionBox > summary')?.textContent.trim(),
    ariaSource: document.querySelector('#source')?.getAttribute('aria-label'),
  }));

  await page.goto(BASE + '/admin.html', { waitUntil: 'domcontentloaded' });
  await sleep(2200);
  out.admin = await page.evaluate(() => ({
    docTitle: document.title,
    footer: document.querySelector('.site-footer')?.textContent.replace(/\s+/g, ' ').trim().slice(0, 60) || '',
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
