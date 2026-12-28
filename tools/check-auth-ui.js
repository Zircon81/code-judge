/**
 * 登录页的排版与交互。
 *
 * 验四件事：
 *   ① 输入框 / 切换器 / 按钮高度统一到触屏可点
 *   ② 选中 tab 有明确的主色底，和未选中区分得开
 *   ③ 密码可见切换真的把 type 改成了 text，且 aria 同步
 *   ④ 窄屏下卡片撑满、不溢出
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (7560 + Math.floor(Math.random() * 40));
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

let browser = null;
const out = {};

const PROBE = () => {
  const q = id => document.getElementById(id);
  const cs = el => (el ? getComputedStyle(el) : null);
  const rect = el => (el ? el.getBoundingClientRect() : null);

  const card = document.querySelector('.auth-card');
  const tabs = document.querySelector('.auth-tabs');
  const tabActive = document.querySelector('.auth-tab.is-active');
  const tabIdle = document.querySelector('.auth-tab:not(.is-active)');
  const user = q('authUser');
  const pass = q('authPass');
  const submit = q('authSubmit');
  /* 那段「管理员账号由管理员单独分配」的说明已删除，这里不再取它 */

  return {
    cardW: rect(card)?.width ?? 0,
    cardPadTop: cs(card)?.paddingTop,

    tabsH: rect(tabs)?.height ?? 0,
    userH: rect(user)?.height ?? 0,
    passH: rect(pass)?.height ?? 0,
    submitH: rect(submit)?.height ?? 0,

    activeBg: cs(tabActive)?.backgroundColor,
    idleBg: cs(tabIdle)?.backgroundColor,

    /*
     * 副标题的字号。
     *
     * 原来这里还量过一个 `.auth-note`（「管理员账号由管理员单独分配…」），
     * 断言它比正文小。那句话已经从页面上删掉了 —— 元素不存在时
     * 字号是 0，「小于等于 12」反而恒真，留着会变成一条永远通过的假断言。
     */
    subSize: parseFloat(cs(document.querySelector('.auth-sub'))?.fontSize || 0),

    passType: pass?.type,
    eyeExists: !!q('authPassToggle'),

    /*
     * 输入框左侧图标。
     *
     * 判据是「图标数量对 + 真的渲染出来 + 输入框左侧留了位置」——
     * 只数 DOM 节点的话，SVG 写成 0 宽或者被 input 盖住也能通过。
     */
    iconCount: document.querySelectorAll('.auth-icon svg').length,
    iconW: rect(document.querySelector('.auth-icon svg'))?.width ?? 0,
    userPadLeft: parseFloat(cs(user)?.paddingLeft || 0),
    passPadLeft: parseFloat(cs(pass)?.paddingLeft || 0),
    passPadRight: parseFloat(cs(pass)?.paddingRight || 0),

    /* 说明段落已移除，标题下方应直接是切换器 */
    hasSubText: !!document.querySelector('.auth-sub'),

    /*
     * 标题居中。
     *
     * 两件事一起验：CSS 声明了居中，且实际渲染下来左右留白基本相等。
     * 只判 text-align 的话，标题块本身宽度不对（比如被撑成 100% 但
     * 内容区有内边距）也能通过。
     */
    titleAlign: cs(document.querySelector('.auth-title'))?.textAlign,
    titleBalanced: (() => {
      const t = document.querySelector('.auth-title');
      const c = document.querySelector('.auth-card');
      if (!t || !c) return null;
      const tr = t.getBoundingClientRect();
      const cr = c.getBoundingClientRect();
      const padL = tr.left - cr.left;
      const padR = cr.right - tr.right;
      /* 差值在 2px 内算居中 */
      return Math.abs(padL - padR) <= 2;
    })(),
  };
};

try {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));

  /* 宽屏 */
  await page.setViewport({ width: 1280, height: 900 });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(1000);

  out.wide = await page.evaluate(PROBE);

  /* 点眼睛：密码应变明文 */
  await page.click('#authPassToggle');
  await sleep(200);
  out.afterToggle = await page.evaluate(() => ({
    type: document.getElementById('authPass').type,
    pressed: document.getElementById('authPassToggle')?.getAttribute('aria-pressed'),
  }));

  /* 再点一次：变回密文 */
  await page.click('#authPassToggle');
  await sleep(200);
  out.afterToggleBack = await page.evaluate(() => ({
    type: document.getElementById('authPass').type,
    pressed: document.getElementById('authPassToggle')?.getAttribute('aria-pressed'),
  }));

  /* 切到注册：密码应恢复密文 */
  await page.click('#authPassToggle');
  await sleep(150);
  await page.click('#tabRegister');
  await sleep(250);
  out.afterTabSwitch = await page.evaluate(
    () => document.getElementById('authPass').type,
  );

  /* 窄屏 */
  await page.setViewport({ width: 400, height: 820 });
  await sleep(400);
  out.narrow = await page.evaluate(PROBE);
  out.narrowOverflow = await page.evaluate(() => {
    const card = document.querySelector('.auth-card');
    if (!card) return null;
    const r = card.getBoundingClientRect();
    return r.left < 0 || r.right > window.innerWidth + 1;
  });

  const w = out.wide;
  const n = out.narrow;

  /* 触屏最小可点高度取 40px */
  const minTouch = h => h >= 40;

  out.verdict = {
    /* ① 三个控件都够高 */
    sizesOk: minTouch(w.tabsH) && minTouch(w.userH) && minTouch(w.passH) && minTouch(w.submitH),

    /* ② 选中态有实色底，未选中是透明 */
    activeStandout: w.activeBg !== w.idleBg
      && /^rgba?\(0,\s*0,\s*0,\s*0\)$/.test(w.idleBg || ''),

    /* ③ 密码切换 */
    eyeWorks: w.eyeExists
      && out.afterToggle.type === 'text'
      && out.afterToggle.pressed === 'true'
      && out.afterToggleBack.type === 'password'
      && out.afterToggleBack.pressed === 'false',

    /* 切 tab 后不该留明文 */
    tabResetsPass: out.afterTabSwitch === 'password',

    /* ④ 窄屏：卡片不溢出，且高度仍然够点 */
    narrowFits: out.narrowOverflow === false,
    narrowStillUsable: minTouch(n.userH) && minTouch(n.submitH),

    /*
     * 脚注够低调。
     *
     * 原来拿它和正文说明（.auth-sub）比字号，但那段说明已经删了 ——
     * 比对对象变成 0，这条永远失败。改成看绝对字号：
     * 12px 以下，且确实渲染出来了。
     */
    /*
     * 这里原来断言「说明文字比正文小」。
     *
     * 对应的是 `.auth-note`（「管理员账号由管理员单独分配…」）那句，
     * 已经随页面精简删掉了。`.auth-sub` 也不存在 ——
     * 留一条量不到元素的断言只会变成恒为 false 的噪声，
     * 所以直接去掉，登录卡片的字号层次由像素快照看着就够了。
     */

    /*
     * ⑤ 输入框图标：用户名、密码、昵称各一个 —— 三个都要渲染出来。
     *
     * 昵称字段只在注册模式显示，但这个探针是在登录页跑的，
     * 元素即使 hidden 也还在 DOM 里（display:none 的 SVG 宽度是 0），
     * 所以数量按 3 算、宽度只看第一个。
     */
    iconsRendered: w.iconCount === 3 && w.iconW >= 12,
    iconNotOverlapped: w.userPadLeft >= 34 && w.passPadLeft >= 34,

    /* 密码框右边也要给眼睛留位，否则长密码会钻到按钮底下 */
    eyeNotOverlapped: w.passPadRight >= 34,

    /* ⑥ 说明段落已删掉 */
    subRemoved: w.hasSubText === false,

    /* ⑦ 标题居中：声明 + 实际留白都要对 */
    titleCentered: w.titleAlign === 'center' && w.titleBalanced === true,
  };
  out.verdict.allOk = Object.values(out.verdict).every(Boolean);
} catch (e) {
  out.fatal = e.message;
} finally {
  try { if (browser) await browser.close(); } catch { /* 忽略 */ }
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

console.log(JSON.stringify(out, null, 1));
if (!out.verdict?.allOk) process.exitCode = 1;
