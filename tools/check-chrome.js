/**
 * 页眉 / 页脚的外观与结构。
 *
 *   ① 页眉：品牌标识 + 四组分区（身份 / 操作 / 元信息 / 健康）
 *   ② 健康状态两个 badge 合成一条，中间有分隔点，不再是两段独立绿字
 *   ③ 页脚：三栏标题带下划线，版本信息独立成行
 *   ④ 底部条：品牌名与说明文字有主次之分
 *   ⑤ 窄屏不溢出
 * 用法：node tools/check-chrome.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5791);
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
  await page.setViewport({ width: 1400, height: 1000 });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 100)));

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await page.click('#tabRegister');
  await sleep(200);
  await page.type('#authUser', 'stu_chrome');
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');
  await sleep(8000);

  out.header = await page.evaluate(() => {
    const h = document.querySelector('.site-header');
    const mark = document.querySelector('.brand-mark');
    const groups = [...document.querySelectorAll('.hs-group')];
    const style = el => (el ? getComputedStyle(el) : null);

    return {
      title: document.querySelector('.brand-title')?.textContent.trim() || '',
      hasMark: !!mark,
      markBg: mark ? style(mark).backgroundColor : '',
      groupCount: groups.length,
      // 相邻组之间应该有左竖线
      groupBorders: groups.slice(1).map(g => style(g).borderLeftWidth),
      headerH: h ? Math.round(h.getBoundingClientRect().height) : 0,
      // 健康组：两个 badge 之间靠伪元素加的分隔点
      healthText: (document.querySelector('.hs-health')?.textContent || '').replace(/\s+/g, ' ').trim(),
      healthBorder: style(document.querySelector('.hs-health .status'))?.borderTopWidth || '',
    };
  });

  out.footer = await page.evaluate(() => {
    const cols = [...document.querySelectorAll('.footer-col')];
    const meta = document.querySelector('.footer-meta');
    const bar = document.querySelector('.footer-bar');
    const style = el => (el ? getComputedStyle(el) : null);

    return {
      colCount: cols.length,
      titles: cols.map(c => c.querySelector('.footer-title')?.textContent.trim() || ''),
      // 每个标题下应该有 22px 的色条（::after 不好直接读，用宽度差近似）
      titleHasPad: cols.map(c => {
        const t = c.querySelector('.footer-title');
        return t ? parseFloat(style(t).paddingBottom) >= 5 : false;
      }),
      metaItems: meta ? [...meta.querySelectorAll('.fm-item')].map(i => i.textContent.replace(/\s+/g, ' ').trim()) : [],
      metaBorder: meta ? style(meta).borderTopWidth : '',
      barBrand: bar?.querySelector('.fb-brand')?.textContent.trim() || '',
      barNote: bar?.querySelector('.fb-note')?.textContent.trim() || '',
      // 底部品牌名应该比说明文字更亮
      brandColor: style(bar?.querySelector('.fb-brand'))?.color || '',
      noteColor: style(bar?.querySelector('.fb-note'))?.color || '',
    };
  });

  await page.screenshot({ path: path.join(ROOT, 'chrome-header.png'), clip: { x: 0, y: 0, width: 1400, height: 80 } });
  await page.evaluate(() => document.querySelector('.site-footer')?.scrollIntoView());
  await sleep(600);
  const footEl = await page.$('.site-footer');
  if (footEl) await footEl.screenshot({ path: path.join(ROOT, 'chrome-footer.png') });

  // 窄屏
  await page.setViewport({ width: 420, height: 900 });
  await sleep(700);
  await page.evaluate(() => window.scrollTo(0, 0));
  await sleep(300);
  out.narrow = await page.evaluate(() => {
    const h = document.querySelector('.site-header');
    return {
      headerH: h ? Math.round(h.getBoundingClientRect().height) : 0,
      overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
    };
  });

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
