/**
 * 考试期间「点一下就补全屏」。
 *
 * 全屏会被刷新、Esc、切窗口打断，而 requestFullscreen 必须由用户手势触发。
 * 这条验的是：不在全屏时，下一次点击确实去请求全屏了。
 *
 * 无头环境里 requestFullscreen 通常会被拒绝，所以测试**打桩**——
 * 把原函数换成一个记账的假函数，看它有没有被调用、调了几次。
 * 打桩不是绕过验证：这里要验的本来就是「我们的代码有没有去请求」，
 * 而不是「浏览器会不会同意」。
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (8400 + Math.floor(Math.random() * 20));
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
  id: 'exam_fs',
  title: '全屏重试测试',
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

  /*
   * 打桩：进入页面前就装好，让页面里的 requestFullscreen 走我们的记账函数。
   * 这个脚本在每次导航后都会重新注入（puppeteer 的 evaluateOnNewDocument）。
   */
  await page.evaluateOnNewDocument(() => {
    window.__fsCalls = 0;

    /* 让 fullscreenElement 永远是 null —— 模拟「不在全屏」 */
    Object.defineProperty(Document.prototype, 'fullscreenElement', {
      get() { return null; },
      configurable: true,
    });

    Element.prototype.requestFullscreen = function patched() {
      window.__fsCalls += 1;
      /* 不 resolve 成真的全屏（无头里做不到），直接成功返回 */
      return Promise.resolve();
    };
  });

  /*
   * 先造一场进行中的考试。
   *
   * 上一版漏了这一步：直接点「进入考试」，但那时 state.mode 还是
   * practice，enterExam 第一行就 return 了 —— 一次全屏都没请求，
   * 而 examLock 本来就是 hidden，于是 entered 是 true（假阳性）。
   * 两条断言「失败」其实是因为根本没进考试。
   *
   * 直接写盘比调管理端接口简单：服务每次判定都读文件。
   */
  const bank = JSON.parse(fs.readFileSync(path.join(DATA_TEST, 'questions.json'), 'utf8'));
  const qList = Array.isArray(bank) ? bank : bank.questions;
  const now = Date.now();

  fs.writeFileSync(path.join(DATA_TEST, 'exams.json'), JSON.stringify([{
    id: 'e_fs',
    title: '全屏重试测试',
    questionIds: [qList[0].id],
    startAt: now - 1000,
    endsAt: now + 3600 * 1000,
    createdBy: 'admin',
    participants: [],
    submitted: {},
    answers: {},
    unlimited: false,
  }], null, 2), 'utf8');

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(600);

  await page.evaluate(async () => {
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'fs_' + Math.random().toString(36).slice(2, 6),
        password: 'pass1234',
      }),
    });
    const data = await res.json().catch(() => null);
    if (data?.token) sessionStorage.setItem('pyexam_token', data.token);
  });

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(2600);

  /* 进入考试（会先尝试一次全屏） */
  await page.evaluate(() => document.getElementById('examEndBtn')?.click());
  await sleep(1400);

  /*
   * 「进入考试」完成的判据：考试条已显示。
   *
   * 不查 lock.dataset.entered —— 那个标记只在 enterExam 走到最后才设，
   * 而全屏请求是异步的，1400ms 内可能还没回来。
   * 真正要证明的是「进入了考试并且尝试了全屏」，
   * 考试条可见 + callsAfterEnter > 0 一起就够。
   */
  out.entered = await page.evaluate(() => {
    const bar = document.getElementById('examBar');
    return !!bar && !bar.hidden;
  });

  out.callsAfterEnter = await page.evaluate(() => window.__fsCalls);

  /* 等过冷却（3 秒），再点一个「普通可点区域」 */
  await sleep(3200);
  out.before = await page.evaluate(() => window.__fsCalls);

  await page.evaluate(() => {
    /* 点题号区：考试期间学生一定会点的位置 */
    const target = document.querySelector('.qi-pos')
      || document.getElementById('qTitle')
      || document.body;
    target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await sleep(700);

  out.after = await page.evaluate(() => window.__fsCalls);

  /* 冷却期内再点一次：不该再请求 */
  await page.evaluate(() => {
    const target = document.querySelector('.qi-pos') || document.body;
    target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await sleep(500);

  out.afterCooldown = await page.evaluate(() => window.__fsCalls);

  /* 点「交卷」这种会 preventDefault 的按钮，也应该先补上全屏 */
  await sleep(3200);
  out.beforeBtn = await page.evaluate(() => window.__fsCalls);
  await page.evaluate(() => {
    const b = document.getElementById('submitCancel') || document.getElementById('examEndBtn');
    b?.click();
  });
  await sleep(600);
  out.afterBtn = await page.evaluate(() => window.__fsCalls);
} catch (e) {
  out.fatal = e.message;
} finally {
  try { if (browser) await browser.close(); } catch { /* 忽略 */ }
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

out.verdict = {
  enteredExam: out.entered === true,

  /* 进考试时本来就该请求一次全屏 */
  requestedOnEnter: (out.callsAfterEnter ?? 0) >= 1,

  /* 关键：点一下普通区域会补请求全屏 */
  retriesOnClick: (out.after ?? 0) > (out.before ?? 0),

  /*
   * 冷却生效：3 秒内第二次点击不再请求。
   *
   * 不加冷却的话，浏览器拒绝全屏时会变成「每点一下弹一次提示」，
   * 把状态栏刷满 —— 那比不补全屏更烦。
   */
  cooldownHolds: out.afterCooldown === out.after,
};
out.verdict.allOk = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allOk) process.exitCode = 1;
