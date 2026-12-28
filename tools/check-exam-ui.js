/**
 * 开考面板的排版检查：字段对齐、宽度、窄屏折行、无横向溢出，以及还能正常开考。
 * 用法：node tools/check-exam-ui.js
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { rm } from 'node:fs/promises';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (Number(process.env.EXAMUI_PORT || 4731));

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

await rm(path.join(ROOT, 'data-test', 'exam.json'), { force: true });
await rm(path.join(ROOT, 'data-test', 'submissions.json'), { force: true });

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PYEXAM_DATA_DIR: (process.env.PYEXAM_TEST_DIR ? path.resolve(process.env.PYEXAM_TEST_DIR) : path.join(ROOT, 'data-test')), ADMIN_PASSWORD: 'test-admin-pass', PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1' },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
const sleep = ms => new Promise(r => setTimeout(r, ms));

const out = {};
let browser;
try {
  for (let i = 0; i < 60; i++) {
    await sleep(250);
    try { if ((await fetch(`http://127.0.0.1:${PORT}/api/health`)).ok) break; } catch { }
  }

  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu', '--mute-audio'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('dialog', d => d.accept());

  await page.setViewport({ width: 1280, height: 900 });
  const login=await fetch(`http://127.0.0.1:${PORT}/api/auth/login`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'administrator',password:'test-admin-pass'})}).then(r=>r.json());
  if(!login.token)throw Error('测试账号登录失败');
  await page.evaluateOnNewDocument(token=>{localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()}));sessionStorage.setItem('pyexam_token',token);},login.token);
  await page.goto(`http://127.0.0.1:${PORT}/admin.html#publish`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#newExamScope .scope-head',{timeout:20000});
  await sleep(400);

  const measure = () => page.evaluate(() => {
    const panel = document.querySelector('section[data-view="publish"]');
    const form = panel.querySelector('.exam-form');
    const fields = Array.from(form.querySelectorAll('.field'));
    const rect = el => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; };
    return {
      panel: rect(panel),
      form: rect(form),
      columns: getComputedStyle(form).gridTemplateColumns,
      fields: fields.map(f => {
        const label = f.querySelector('label');
        const control = f.querySelector('input, select');
        return {
          label: label.textContent.trim(),
          field: rect(f),
          labelY: Math.round(label.getBoundingClientRect().y),
          control: rect(control),
        };
      }),
      overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      headTitle: panel.querySelector('.card-head strong').getBoundingClientRect().height,
      footHasBorder: getComputedStyle(panel.querySelector('.exam-setup-foot')).borderTopWidth,
    };
  });

  out.wide = await measure();

  // 窄屏
  await page.setViewport({ width: 420, height: 820 });
  await sleep(400);
  out.narrow = await measure();

  // 回到宽屏并真的开考，确认功能没被改坏
  await page.setViewport({ width: 1280, height: 900 });
  await sleep(300);
  await page.click('#scopeNoneBtn');await page.type('#scopeSearch','b01 两数');await page.click('#scopeAllBtn');
  await page.click('#publishExamBtn');
  await page.waitForFunction(()=>!document.getElementById('publishExamBtn').disabled,{timeout:90000});
  out.startWorks=await page.$eval('#publishStatus',node=>({status:node.textContent,ok:node.classList.contains('ok')}));
  if(!out.startWorks.ok)throw Error(out.startWorks.status);
  if(out.wide.overflowX>2||out.narrow.overflowX>2)throw Error('发布考试页面横向溢出');
  out.errors = errors;
  await browser.close();
} catch (e) {
  out.fatal = e.message;process.exitCode=1;
} finally {
  await browser?.close().catch(()=>{});
  child.kill();
  await sleep(300);
  await rm(path.join(ROOT, 'data-test', 'exam.json'), { force: true });
}

console.log(JSON.stringify(out, null, 1));
