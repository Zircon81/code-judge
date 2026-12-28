/**
 * 验证选择行为：界面结构不可选、内容区可选。
 * 用法：node tools/check-select.js
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (Number(process.env.SELECT_PORT || 4593));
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
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelectorAll('#qSelect option').length > 0, { timeout: 15000 });
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

  const result = await page.evaluate(() => {
    const pick = sel => {
      const el = document.querySelector(sel);
      if (!el) return { sel, missing: true };
      const cs = getComputedStyle(el);
      return { sel, value: cs.userSelect || cs.webkitUserSelect };
    };
    const group = (name, selectors) => ({
      name,
      items: selectors.map(pick),
    });
    return [
      group('应不可选（界面结构）', [
        'body',
        'h1',
        'h2',
        '#stateBadge',
        '#serverBadge',
        '.card-head strong',
        '.section',
        '.label',
        '.chips span',
        '.buttons button',
        '.editor-bar span',
        '.editor-foot span',
        '#qDesc','#qSampleIn','#qSampleOut',
      ]),
      group('应可选（可复制内容）', [
        '#stdout',
        '#stderr',
        '#source',
        '#stdin',
        '#highlight',
      ]),
    ];
  });

  const problems = [];
  for (const g of result) {
    const wantText = g.name.startsWith('应可选');
    for (const item of g.items) {
      if (item.missing) { problems.push(item.sel + ' 不存在'); continue; }
      const isText = item.value === 'text';
      if (isText !== wantText) {
        problems.push(`${item.sel} 期望 ${wantText ? 'text' : 'none'}，实际 ${item.value}`);
      }
    }
  }

  // 实际拖选测试：在卡片标题上划一段，不该产生选区
  const dragSelect = await page.evaluate(() => {
    const heading = document.querySelector('.card-head strong');
    if (!heading) return '找不到标题';
    const range = document.createRange();
    range.selectNodeContents(heading);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    const text = sel.toString();
    sel.removeAllRanges();
    return text.trim().slice(0, 20);
  });

  console.log(JSON.stringify({
    checks: result.map(g => ({
      group: g.name,
      items: g.items.map(i => `${i.sel} = ${i.value}`),
    })),
    problems,
    // user-select:none 的元素即使被 Range 选中，toString 也可能拿到文本（
    // 浏览器实现差异），所以这里只作参考，真正依据是上面的 computed style
    dragSelectSample: dragSelect,
  }, null, 1));

  await browser.close();
  return problems.length ? 1 : 0;
}

let code = 1;
try {
  code = await main();
} catch (e) {
  console.error('FAIL:', e.message);
  console.error(log.split('\n').slice(-8).join('\n'));
} finally {
  await browser?.close().catch(()=>{});
  child.kill();
}
process.exit(code);
