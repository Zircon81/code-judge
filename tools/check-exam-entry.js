/**
 * 下发考试的入口只有后台，练习页不再有「开始考试」。
 *   ① 学生页头没有 #examOpenBtn
 *   ② 管理员页头也没有（入口统一收到后台）
 *   ③ 后台有发布表单（#newExamTitle / #publishExamBtn）
 *   ④ 后台的发布接口仍然只有管理员能用
 * 用法：node tools/check-exam-entry.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5281);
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

  const errs = [];

  // 学生
  const stuCtx = await browser.createBrowserContext();
  const stu = await stuCtx.newPage();
  await stu.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  stu.on('pageerror', e => errs.push('stu: ' + e.message));
  await stu.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(800);
  await stu.click('#tabRegister');
  await sleep(200);
  await stu.type('#authUser', 'stu_entry2');
  await stu.type('#authPass', 'pass1234');
  await stu.click('#authSubmit');
  await sleep(2400);

  out.student = await stu.evaluate(() => ({
    hasOpenBtn: !!document.getElementById('examOpenBtn'),
    hasSetup: !!document.getElementById('examSetup'),
    headerText: document.querySelector('.header-status').textContent.replace(/\s+/g, ' ').trim(),
  }));

  // 管理员
  const admCtx = await browser.createBrowserContext();
  const adm = await admCtx.newPage();
  await adm.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  adm.on('pageerror', e => errs.push('adm: ' + e.message));
  await adm.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(800);
  await adm.type('#authUser', 'administrator');
  await adm.type('#authPass', PASS);
  await adm.click('#authSubmit');
  await sleep(2400);

  out.admin = await adm.evaluate(() => ({
    hasOpenBtn: !!document.getElementById('examOpenBtn'),
    hasSetup: !!document.getElementById('examSetup'),
    headerText: document.querySelector('.header-status').textContent.replace(/\s+/g, ' ').trim(),
    hasAdminLink: !document.getElementById('adminLink').hidden,
  }));

  // 后台发布表单
  await adm.goto(BASE + '/admin.html', { waitUntil: 'domcontentloaded' });
  await sleep(2400);
  out.adminPage = await adm.evaluate(() => {
    const btn = document.getElementById('publishExamBtn');
    const title = document.getElementById('newExamTitle');
    return {
      hasPublishBtn: !!btn,
      publishText: btn ? btn.textContent.trim() : null,
      publishVisible: btn ? getComputedStyle(btn).display !== 'none' : false,
      hasTitleInput: !!title,
      topicGroups: document.querySelectorAll('#newExamScope .scope-topic').length,
    };
  });

  // 学生仍然不能下发考试
  out.studentStartForbidden = await stu.evaluate(async () => {
    const token = sessionStorage.getItem('pyexam_token');
    const r = await fetch('/api/exam/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify({ title: 'x', durationMs: 60000 }),
    });
    return r.status;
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
