/**
 * 验证页头与页脚：结构、文案、可选性、响应式不溢出。
 * 用法：node tools/check-layout.js
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (Number(process.env.LAYOUT_PORT || 4601));
const BASE = 'http://127.0.0.1:' + PORT;

const requireHere = createRequire(import.meta.url);
let puppeteer = null;
try { puppeteer = requireHere('puppeteer'); } catch { /* 向上找 */ }
if (!puppeteer) {
  let dir = ROOT;
  for (let i = 0; i < 6 && !puppeteer; i++) {
    dir = path.dirname(dir);
    try { puppeteer = createRequire(path.join(dir, 'package.json'))('puppeteer'); } catch { /* 下一级 */ }
  }
}
if (!puppeteer) throw new Error('未找到 puppeteer');

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PYEXAM_DATA_DIR: (process.env.PYEXAM_TEST_DIR ? path.resolve(process.env.PYEXAM_TEST_DIR) : path.join(ROOT, 'data-test')), ADMIN_PASSWORD: 'test-admin-pass', PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1' },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function inspect(page) {
  return page.evaluate(() => {
    const text = sel => document.querySelector(sel)?.textContent.trim() || '';
    const cs = sel => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const s = getComputedStyle(el);
      return { select: s.userSelect || s.webkitUserSelect, size: s.fontSize, weight: s.fontWeight };
    };
    return {
      header: {
        title: text('.brand-title'),
        tagline: text('.brand-tagline'),
        version: (() => {
    const n = document.querySelector('.version-tag');
    return n ? n.textContent.trim() : '(已移除)';
  })(),
        serverBadge: document.getElementById('serverBadge')?.textContent,
        runtimeBadge: document.getElementById('runtimeBadge')?.textContent,
      },
      footer: {
        titles: Array.from(document.querySelectorAll('.footer-title')).map(x => x.textContent),
        cols: document.querySelectorAll('.footer-col').length,
        listItems: document.querySelectorAll('.footer-list li').length,
        paragraphs: Array.from(document.querySelectorAll('.footer-col p')).map(p => p.textContent.slice(0, 24)),
        bar: Array.from(document.querySelectorAll('.footer-bar span')).map(s => s.textContent),
        versionLine: text('.footer-version'),
      },
      select: {
        title: cs('.brand-title'),
        tagline: cs('.brand-tagline'),
        footerPara: cs('.footer-col p'),
        footerList: cs('.footer-list li'),
        footerBar: cs('.footer-bar span'),
      },
      overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
}

let browser;
async function main() {
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { }
  }

  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu', '--mute-audio'] });
  const page = await browser.newPage();
  const auth=await fetch(BASE+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'administrator',password:'test-admin-pass'})}).then(r=>r.json());
  if(!auth.token)throw Error('测试账号登录失败');
  await page.evaluateOnNewDocument(token=>{localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()}));sessionStorage.setItem('pyexam_token',token);},auth.token);
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

  await page.setViewport({ width: 1280, height: 900 });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelectorAll('#qSelect option').length > 0, { timeout: 15000 });
  await page.waitForFunction(() => !document.getElementById('runtimeBadge').textContent.includes('内核未就绪'), { timeout: 8000 }).catch(() => { });
  await sleep(300);

  const desktop = await inspect(page);

  // 窄屏：页脚应变成单列，且不出现横向滚动
  await page.setViewport({ width: 420, height: 900 });
  await sleep(400);
  const narrow = await page.evaluate(() => ({
    footerCols: getComputedStyle(document.querySelector('.footer-grid')).gridTemplateColumns,
    overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    headerWrap: getComputedStyle(document.querySelector('.site-header')).flexWrap,
  }));

  console.log(JSON.stringify({ desktop, narrow, errors }, null, 1));
  await browser.close();
}

try {
  await main();
} catch (e) {
  console.error('FAIL:', e.message);
  console.error(log.split('\n').slice(-8).join('\n'));
} finally {
  await browser?.close().catch(()=>{});
  child.kill();
}
