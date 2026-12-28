/**
 * 考试期间的快捷键拦截与多标签页检测。
 *
 * 先说清能力边界，测试也按这个来验：
 *
 *   F12 / Ctrl+Shift+I / F11
 *       浏览器自己处理，网页 preventDefault **无效**
 *       → 只验「记了一笔违规」，不验「被拦住了」
 *
 *   Ctrl+U / Ctrl+S / Ctrl+P / F5
 *       走页面默认行为，能拦
 *       → 验「默认行为被取消」+「记了违规」
 *
 *   多标签页
 *       浏览器不允许网页关闭别人的标签，只能**检测**
 *       → 验「第二个标签页认领时记了违规」
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (8360 + Math.floor(Math.random() * 20));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'solutions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}

const bank = JSON.parse(fs.readFileSync(path.join(DATA_TEST, 'questions.json'), 'utf8'));
const list = Array.isArray(bank) ? bank : bank.questions;
const q0 = list[0];
const now = Date.now();

fs.writeFileSync(path.join(DATA_TEST, 'users.json'), '[]', 'utf8');
fs.writeFileSync(path.join(DATA_TEST, 'submissions.json'), '[]', 'utf8');
fs.writeFileSync(path.join(DATA_TEST, 'exams.json'), JSON.stringify([{
  id: 'exam_hot',
  title: '快捷键测试考试',
  questionIds: [q0.id],
  startAt: now - 60000,
  endsAt: now + 3600000,
  durationMs: 3600000,
  createdBy: 'admin',
  createdAt: now - 120000,
  answers: {},
  submitted: {},
  violations: {},
}], null, 2), 'utf8');

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: 'test-admin-pass',
    PYEXAM_DATA_DIR: DATA_TEST,
    PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});

const out = {};
let browser = null;

try {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 900 });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(600);

  /* 注册 + 登录 */
  const reg = await page.evaluate(async () => {
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'hot_' + Math.random().toString(36).slice(2, 6),
        password: 'pass1234',
      }),
    });
    const data = await res.json().catch(() => null);
    if (data?.token) sessionStorage.setItem('pyexam_token', data.token);
    return { status: res.status, hasToken: !!data?.token };
  });
  out.register = reg;

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(2600);

  /* 进入考试：点状态条上的「进入考试」 */
  out.enter = await page.evaluate(() => {
    const btn = document.getElementById('examEndBtn');
    if (!btn) return { clicked: false };
    const label = (btn.textContent || '').trim();
    btn.click();
    return { clicked: true, label };
  });
  await sleep(1200);

  /* 确认 guard 真的开了 */
  out.guardActive = await page.evaluate(
    () => document.getElementById('examLock')?.hidden === true,
  );

  /**
   * 派发一个 keydown，返回「默认行为是否被取消」。
   *
   * 用 dispatchEvent 而不是真按键：无头环境里按 F12 会去开
   * 开发者工具，反而干扰。dispatchEvent 能准确读到
   * defaultPrevented —— 那正是我们想验的东西。
   */
  await page.waitForSelector('#questionStatement.has-screen-ref',{visible:true});
  const screenshot = await page.screenshot({fullPage:true});
  out.readable = await page.evaluate(async png=>{
    const {scanScreenshot} = await import('/js/screen-mark.js');
    const codes=await scanScreenshot(new Blob([Uint8Array.from(atob(png),c=>c.charCodeAt(0))],{type:'image/png'}));
    const visible=document.querySelector('#questionStatement').dataset.mark;
    return codes.length===1 && codes[0]===visible;
  },Buffer.from(screenshot).toString('base64'));
  out.photo=await page.evaluate(async()=>{
    const {scanScreenshot}=await import('/js/screen-mark.js');
    const body=document.querySelector('#questionStatement');
    const image=new Image();
    image.src=body.style.getPropertyValue('--ref-tile').match(/data:image[^")]+/)[0];
    await image.decode();
    const c=document.createElement('canvas');
    c.width=c.height=150;
    const ctx=c.getContext('2d');
    ctx.fillStyle='white';ctx.fillRect(0,0,150,150);
    ctx.translate(75,75);ctx.rotate(0.32);ctx.transform(0.92,0.06,0.12,1,0,0);
    ctx.drawImage(image,-43,-43);
    const file=await new Promise(done=>c.toBlob(done,'image/jpeg',0.75));
    const codes=await scanScreenshot(file);
    if(!codes.length) return 'no code';
    return codes[0]===body.dataset.mark;
  });
  out.glare=await page.evaluate(async()=>{
    const {scanScreenshot}=await import('/js/screen-mark.js');
    const body=document.querySelector('#questionStatement');
    const image=new Image();
    image.src=body.style.getPropertyValue('--ref-tile').match(/data:image[^")]+/)[0];
    await image.decode();
    const c=document.createElement('canvas');
    c.width=420;c.height=320;
    const ctx=c.getContext('2d');
    ctx.fillStyle='#fafafa';ctx.fillRect(0,0,420,320);
    ctx.filter='blur(1.6px)';
    ctx.drawImage(image,68,22,261,1044);
    ctx.filter='none';
    const glare=ctx.createRadialGradient(115,90,5,115,90,165);
    glare.addColorStop(0,'rgba(255,255,255,.7)');glare.addColorStop(1,'rgba(255,255,255,0)');
    ctx.fillStyle=glare;ctx.fillRect(0,0,420,320);
    const im=ctx.getImageData(0,0,420,320);
    for(let y=0;y<320;y++) for(let x=0;x<420;x++) for(let k=0;k<3;k++)
      im.data[4*(y*420+x)+k]+=28*Math.sin(2.3*x+.3*y+k)+15*Math.sin(.9*y);
    ctx.putImageData(im,0,0);
    const codes=await scanScreenshot(await new Promise(done=>c.toBlob(done,'image/jpeg',.69)));
    return codes.includes(body.dataset.mark);
  });
  out.ocr=await page.evaluate(async()=>{
    const {scanScreenshot}=await import('/js/screen-mark.js');
    const body=document.querySelector('#questionStatement');
    const image=new Image();
    image.src=body.style.getPropertyValue('--ref-text').match(/data:image[^")]+/)[0];
    await image.decode();
    const c=document.createElement('canvas');
    c.width=155;c.height=85;
    const ctx=c.getContext('2d');
    ctx.fillStyle='white';ctx.fillRect(0,0,155,85);
    ctx.drawImage(image,-12,-10);
    const codes=await scanScreenshot(await new Promise(done=>c.toBlob(done)));
    return codes[0]===body.dataset.mark;
  });
  const press = async (key, mods = {}) => page.evaluate((k, m) => {
    const ev = new KeyboardEvent('keydown', {
      key: k,
      ctrlKey: !!m.ctrl,
      shiftKey: !!m.shift,
      bubbles: true,
      cancelable: true,
    });
    document.dispatchEvent(ev);
    return { prevented: ev.defaultPrevented };
  }, key, mods);

  /* ① 能拦的：Ctrl+U（查看源码） */
  out.ctrlU = await press('u', { ctrl: true });
  await sleep(400);

  /* ② 拦不住的：F12 —— 只要求不崩、并记违规 */
  out.f12 = await press('F12');
  await sleep(400);

  /* ③ 拦不住的：Ctrl+Shift+I */
  out.ctrlShiftI = await press('I', { ctrl: true, shift: true });
  await sleep(600);

  /* 页面上应该出现违规提示 */
  out.status = await page.evaluate(
    () => (document.getElementById('status')?.textContent || '').trim(),
  );

  // 以真实的第二个页面验证同场账号的多标签页事件。
  const page2 = await browser.newPage();
  await page2.setViewport({ width: 1200, height: 800 });
  await page2.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(600);
  await page2.evaluate(t => sessionStorage.setItem('pyexam_token', t),
    await page.evaluate(() => sessionStorage.getItem('pyexam_token')));
  await page2.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(2400);
  await page2.evaluate(() => document.getElementById('examEndBtn')?.click());
  await sleep(1400);

  out.tab2Status = await page2.evaluate(
    () => (document.getElementById('status')?.textContent || '').trim(),
  );

  const exam = JSON.parse(fs.readFileSync(path.join(DATA_TEST,'exams.json'),'utf8'))[0];
  out.events = Object.values(exam.violations).flat().map(e=>e.kind);
} catch (e) {
  out.fatal = e.message;
} finally {
  try { if (browser) await browser.close(); } catch { /* 忽略 */ }
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

out.verdict = {
  /* 真进了考试，否则后面测的都是普通页面 */
  enteredExam: out.enter?.clicked === true && out.guardActive === true,

  /*
   * 能拦的快捷键确实被拦了。
   *
   * 这条验的是 `defaultPrevented`——不是「记了违规」。
   * 只验违规计数的话，一个只记不拦的实现也能通过。
   */
  glareBlurMoire:out.glare===true,
  diagonalOCR:out.ocr===true,
  tiltedPhoto:out.photo===true,
  readsExamScreenshot:out.readable===true,
  blocksCtrlU: out.ctrlU?.prevented === true,

  /*
   * 拦不住的：不要求 prevented。
   *
   * F12 在 Chrome 里是浏览器级快捷键，网页 preventDefault 无效。
   * 所以这条只验「没崩」——真正的防线是记录违规。
   * 如果哪天把它写成「必须 prevented」，测试会永远红着，
   * 而那是浏览器的行为，改不了。
   */
  survivesF12: out.f12 !== undefined,
  survivesCtrlShiftI: out.ctrlShiftI !== undefined,

  /* 违规记录确实出现了 */
  reportedViolation: out.events?.includes('blocked-shortcut'),

  /* 多标签页被识别 */
  detectedMultiTab: out.events?.includes('multi-tab'),
};
out.verdict.allOk = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allOk) process.exitCode = 1;
