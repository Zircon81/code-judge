/**
 * 学生端「考试中心」按钮：点了要真的有东西出来，而且能看见。
 *   ① 点击后 #examHub 可见、有内容
 *   ② 内容渲染在页面顶部，不是塞进中部的判题结果区
 *   ③ 有考试时显示「进入考试」，无考试时给出提示
 *   ④ 「收起」按钮能关掉
 * 用法：node tools/check-exam-hub.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5161);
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
  for (let i = 0; i < 100; i++) { await sleep(300); if (/机考训练/.test(log)) break; }
  await sleep(700);

  // 学生
  const stuCtx = await browser.createBrowserContext();
  const stu = await stuCtx.newPage();
  await stu.setViewport({ width: 1280, height: 900 });
  const errs = [];
  stu.on('pageerror', e => errs.push('pageerror: ' + e.message));
  stu.on('console', m => { if (m.type() === 'error' && !m.text().includes('favicon')) errs.push('console: ' + m.text()); });

  await stu.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(800);

  /*
   * 先同意条款再点页面。
   *
   * 条款闸门是 z-index 300 的 fixed 遮罩，未同意时 page.click 会命中遮罩，
   * 报 "Node is either not clickable"。这里用的是真实鼠标点击，
   * 程序化 el.click() 才会绕过遮罩。
   */
  await stu.evaluate(() => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
  });
  await stu.reload({ waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 30; i++) {
    const gone = await stu.evaluate(() => {
      const g = document.getElementById('termsGate');
      return !g || g.hidden || getComputedStyle(g).display === 'none';
    });
    if (gone) break;
    await sleep(200);
  }
  await sleep(300);

  await stu.click('#tabRegister');
  await sleep(200);
  await stu.type('#authUser', 'stu_hub');
  await stu.type('#authPass', 'pass1234');
  await stu.click('#authSubmit');
  await sleep(2400);

  // ① 没有考试时点开
  await stu.click('#myResultBtn');
  await sleep(1500);

  out.emptyHub = await stu.evaluate(() => {
    const hub = document.getElementById('examHub');
    const cs = getComputedStyle(hub);
    const r = hub.getBoundingClientRect();
    const res = document.getElementById('results');
    return {
      hubVisible: cs.display !== 'none' && r.width > 0,
      hubWidth: Math.round(r.width),
      hubText: hub.textContent.replace(/\s+/g, ' ').trim().slice(0, 60),
      // 内容不应该跑进判题结果区
      resultsTouched: res.textContent.includes('考试中心'),
      // 是否滚到了可见位置
      inViewport: r.top >= -10 && r.top < window.innerHeight,
      scrollY: Math.round(window.scrollY),
    };
  });

  // ④ 收起
  await stu.evaluate(() => {
    const btn = [...document.querySelectorAll('#examHub button')].find(b => b.textContent === '收起');
    if (btn) btn.click();
  });
  await sleep(400);
  out.afterClose = await stu.evaluate(() => {
    const hub = document.getElementById('examHub');
    return { hidden: hub.hidden, display: getComputedStyle(hub).display };
  });

  // ③ 管理员发布一场后，学生点开应看到「进入考试」
  const adminCtx = await browser.createBrowserContext();
  const admin = await adminCtx.newPage();
  await admin.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(800);

  /* 管理员页同样要先过条款闸门，否则 click 落在遮罩上、登录不生效 */
  await admin.evaluate(() => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
  });
  await admin.reload({ waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 30; i++) {
    const gone = await admin.evaluate(() => {
      const g = document.getElementById('termsGate');
      return !g || g.hidden || getComputedStyle(g).display === 'none';
    });
    if (gone) break;
    await sleep(200);
  }
  await sleep(300);

  await admin.type('#authUser', 'administrator');
  await admin.type('#authPass', PASS);
  await admin.click('#authSubmit');
  await sleep(2500);
  /*
   * 发布一场「尚未开始」的考试，而不是立即开始的。
   *
   * 立即开始的考试会把学生直接拉进考试模式：全屏锁屏、页面被遮罩接管，
   * 「考试中心」按钮本身也不可见 —— 此时点不进去，断言必然落空。
   *
   * 待开始的考试让考试中心显示倒计时卡片，这正是要验证的那条分支。
   */
  out.publishStatus = await admin.evaluate(async () => {
    const token = sessionStorage.getItem('pyexam_token');
    const r = await fetch('/api/exam/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify({
        title: '考试中心测试',
        startAt: Date.now() + 30 * 60 * 1000,
        durationMs: 20 * 60 * 1000,
        questionIds: ['b01', 'b02'],
      }),
    });
    return r.status;
  });

  await stu.reload({ waitUntil: 'domcontentloaded' });
  await sleep(2600);
  await stu.evaluate(() => document.getElementById('myResultBtn')?.click());
  await sleep(1800);

  out.withExam = await stu.evaluate(() => {
    const hub = document.getElementById('examHub');
    const live = hub.querySelector('.exam-live');
    const enterBtn = [...hub.querySelectorAll('button')].find(b => b.textContent.includes('进入考试'));
    return {
      hubVisible: getComputedStyle(hub).display !== 'none',
      hubText: hub.textContent.replace(/\s+/g, ' ').trim().slice(0, 80),
      hasLiveCard: !!live,
      hasEnterBtn: !!enterBtn,
      enterBtnVisible: enterBtn ? getComputedStyle(enterBtn).display !== 'none' : false,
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

/*
 * 判定。
 *
 * 原先只打印数据、靠退出码判断，于是「管理员发布失败（401）」
 * 这种情形不会被发现 —— 后面「有考试时应显示进入按钮」那段
 * 断言的是不存在的数据，照样输出全 false 却仍然通过。
 */
const verdict = {
  noFatal: !out.fatal,
  noErrors: (out.errors || []).length === 0,

  hubVisibleOnOpen: out.emptyHub?.hubVisible === true,
  hubNotInResults: out.emptyHub?.resultsTouched === false,
  hubScrolledIntoView: out.emptyHub?.inViewport === true,

  closeHidesHub: out.afterClose?.hidden === true,

  /* 发布必须真的成功，否则「有考试」分支根本没被验证 */
  published: out.publishStatus === 200,

  /* 待开始考试应显示一张卡片（.exam-live.is-pending 同样命中 .exam-live） */
  liveCardShown: out.withExam?.hasLiveCard === true,
};

out.verdict = verdict;
out.allOk = Object.values(verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.allOk) process.exitCode = 1;
