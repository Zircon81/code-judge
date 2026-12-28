/**
 * 页脚：结构、双语声明、法律条、响应式。
 *
 *   ① 上层：品牌区 + 三栏说明，宽屏左右排、同一行
 *   ② 三栏标题带短下划线
 *   ③ 「使用声明」里有英文补充段（斜体、淡色）
 *   ④ 法律条：左侧「© 年份 权利人 │ 保留所有权利 · All rights reserved.」
 *   ⑤ 右侧版本与许可，用圆点分隔
 *   ⑥ <meta> 里有机器可读的版权与作者
 *   ⑦ 窄屏三栏单列堆叠、不溢出
 * 用法：node tools/check-footer.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5852);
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
  await page.setViewport({ width: 1380, height: 1000 });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 100)));

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(1400);

  out.footer = await page.evaluate(() => {
    const q = sel => document.querySelector(sel);
    const cs = el => (el ? getComputedStyle(el) : null);

    const brand = q('.footer-brand');
    const grid = q('.footer-main .footer-grid');
    const cols = [...document.querySelectorAll('.footer-main .footer-col')];
    const copy = q('.legal-copy');
    const meta = q('.legal-meta');
    const en = q('.footer-en');

    return {
      hasBrand: !!brand,
      brandName: q('.fbr-name')?.textContent.trim() || '',
      brandDesc: q('.fbr-desc')?.textContent.trim() || '',
      colCount: cols.length,
      titles: cols.map(c => c.querySelector('.footer-title')?.textContent.trim() || ''),
      titleHasUnderline: cols.every(c => {
        const t = c.querySelector('.footer-title');
        return t ? parseFloat(cs(t).paddingBottom) >= 5 : false;
      }),
      brandSameRow: brand && grid
        ? Math.abs(brand.getBoundingClientRect().top - grid.getBoundingClientRect().top) < 8
        : false,

      hasEnglishNotice: !!en,
      englishItalic: en ? cs(en).fontStyle : '(缺失)',
      englishSnippet: en ? en.textContent.replace(/\s+/g, ' ').trim().slice(0, 48) : '',

      legalCopy: copy ? copy.textContent.replace(/\s+/g, ' ').trim() : '',
      contacts: [...document.querySelectorAll('.legal-contact a')].map(a=>[a.href,a.title,a.getAttribute('aria-label'),!!a.querySelector('svg')]),
      copyParts: ['legal-owner', 'legal-rights']
        .map(cls => copy?.querySelector('.' + cls)?.textContent.trim() || '(缺失)'),
      hasEnglishRights: /All rights reserved/.test(copy?.textContent || ''),
      ownerColor: cs(copy?.querySelector('.legal-owner'))?.color || '',
      rightsColor: cs(copy?.querySelector('.legal-rights'))?.color || '',
      rightsBorder: cs(copy?.querySelector('.legal-rights'))?.borderLeftWidth || '',

      metaItems: meta
        ? [...meta.querySelectorAll('span')].map(s => s.textContent.trim()).filter(Boolean)
        : [],

      metaAuthor: q('meta[name="author"]')?.content || '',
      metaCopyright: q('meta[name="copyright"]')?.content || '',
    };
  });

  await page.evaluate(() => document.querySelector('.site-footer')?.scrollIntoView());
  await sleep(700);
  const el = await page.$('.site-footer');
  if (el) await el.screenshot({ path: path.join(ROOT, 'footer-v2.png') });

  // 窄屏
  await page.setViewport({ width: 420, height: 900 });
  await sleep(800);
  out.narrow = await page.evaluate(() => {
    const cols = [...document.querySelectorAll('.footer-main .footer-col')];
    const g = document.querySelector('.footer-main .footer-grid');
    const legal = document.querySelector('.footer-legal');
    return {
      // 单列时后一栏应落到前一栏下方
      stacked: cols.length > 1
        ? cols[1].getBoundingClientRect().top > cols[0].getBoundingClientRect().bottom - 4
        : null,
      gridCols: g ? getComputedStyle(g).gridTemplateColumns : '',
      legalDirection: legal ? getComputedStyle(legal).flexDirection : '',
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
