/**
 * 考试双重门：必须点「进入考试」才能作答，且学生端会发现新发布的考试。
 *
 * 两条一起验：
 *   ① 状态条出现但锁屏盖着 —— 学生看不到题、点不到编辑器
 *   ② 点按钮之后锁屏收起
 *   ③ 已经打开的页面能在轮询周期内发现「考试开始了」
 *      （不用手动刷新）
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (8500 + Math.floor(Math.random() * 10));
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

/* 先不放考试：让学生先进到练习页，验证「之后发布能被发现」 */
fs.writeFileSync(path.join(DATA_TEST, 'users.json'), '[]', 'utf8');
fs.writeFileSync(path.join(DATA_TEST, 'submissions.json'), '[]', 'utf8');
fs.writeFileSync(path.join(DATA_TEST, 'exams.json'), '[]', 'utf8');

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

  const token = await page.evaluate(async () => {
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'g_' + Math.random().toString(36).slice(2, 6),
        password: 'pass1234',
      }),
    });
    const data = await res.json().catch(() => null);
    if (data?.token) sessionStorage.setItem('pyexam_token', data.token);
    return data?.token || '';
  });

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(2600);

  /* 起始：没有考试，锁屏不该出现 */
  out.before = await page.evaluate(() => {
    const lock = document.getElementById('examLock');
    return { lockHidden: !!lock?.hidden };
  });

  /* 服务端直接下发一场考试（模拟老师点「发布」） */
  const admin = await fetch(BASE + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'administrator', password: 'test-admin-pass' }),
  }).then(r => r.json());

  const started = await fetch(BASE + '/api/exam/start', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + admin.token,
    },
    body: JSON.stringify({ title: '轮询测试', questionIds: [q0.id], durationMs: 3600000 }),
  }).then(r => r.json());

  out.started = { status: started?.exam?.status };

  /*
   * 不刷新页面，等轮询发现它（15 秒一次，留 20 秒余量）。
   *
   * 这一步正是这条测试的核心：老师发布后，已经打开页面的学生
   * 应该自己看到状态条，而不是要人喊「你刷新一下」。
   */
  let detected = false;
  for (let i = 0; i < 40; i++) {
    await sleep(600);
    detected = await page.evaluate(() => {
      const bar = document.querySelector('.exam-bar');
      return !!bar && !bar.hidden;
    });
    if (detected) break;
  }
  out.detected = detected;

  /* 发现之后：锁屏必须盖着，学生还没点「进入考试」 */
  out.gated = await page.evaluate(() => {
    const lock = document.getElementById('examLock');
    const bar = document.querySelector('.exam-bar');
    const btn = document.getElementById('examEndBtn');

    return {
      lockVisible: !!lock && !lock.hidden,
      barVisible: !!bar && !bar.hidden,
      ctaText: (btn?.textContent || '').trim(),
      /* 锁屏里的按钮才是「进入考试」 */
      enterBtnVisible: !!document.getElementById('examEnterBtn')
        && !document.getElementById('examEnterBtn').hidden,
    };
  });

  /* 点「进入考试」 */
  await page.evaluate(() => document.getElementById('examEnterBtn')?.click());
  await sleep(1200);

  out.afterEnter = await page.evaluate(() => {
    const lock = document.getElementById('examLock');
    return {
      lockHidden: !!lock?.hidden,
      entered: lock?.dataset?.entered,
    };
  });
} catch (e) {
  out.fatal = e.message;
} finally {
  try { if (browser) await browser.close(); } catch { /* 忽略 */ }
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

out.verdict = {
  /* 初始没有考试时是干净的 */
  startsClean: out.before?.lockHidden === true,

  /* 不刷新页面也能发现新发布的考试 */
  pollingDetectsNewExam: out.detected === true,

  /*
   * 发现了但还没进去：状态条出现、锁屏盖着。
   *
   * 只验「状态条出现」不够 —— 那样学生已经能看到题了，
   * 全屏和粘贴拦截却没生效。
   */
  gatedByLock: out.gated?.lockVisible === true && out.gated?.barVisible === true,
  ctaStillEnter: out.gated?.ctaText === '进入考试',

  /* 点过之后锁屏收起 */
  unlockAfterEnter: out.afterEnter?.lockHidden === true
    && out.afterEnter?.entered === '1',
};
out.verdict.allOk = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allOk) process.exitCode = 1;
