/**
 * 页头：版本号移除、模式切换归入操作组、管理员也能看到考试中心。
 *
 *   ① 页头不再出现 v1.0.0
 *   ② 模式徽章和「考试中心 / 学习 / 后台 / 退出」在同一组
 *   ③ 管理员登录后，考试中心与学习都可见
 *   ④ 学生登录后也一样可见
 * 用法：node tools/check-header-buttons.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5811);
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

const readHeader = page => page.evaluate(() => {
  const groups = [...document.querySelectorAll('.hs-group')];
  const visible = el => el && !el.hidden && getComputedStyle(el).display !== 'none';

  // 找出包含 modeBadge 的那一组，看它和哪些按钮同组
  const opGroup = groups.find(g => g.querySelector('#modeBadge'));
  const btnNames = opGroup
    ? [...opGroup.querySelectorAll('button, a')].filter(visible).map(b => (b.textContent || '').trim())
    : [];

  return {
    headerText: (document.querySelector('.site-header')?.textContent || '').replace(/\s+/g, ' ').trim(),
    hasVersionTag: !!document.querySelector('.version-tag'),
    // 页头里不该出现 v1.0.0
    headerHasVersionText: /v\d+\.\d+\.\d+/.test(document.querySelector('.site-header')?.textContent || ''),
    // 页眉里不该再有模式徽章
    modeInHeader: !!document.querySelector('.site-header #modeBadge'),
    // 题面卡片的题号行应该带着它
    modeInQCard: !!document.querySelector('.q-card #modeBadge'),
    modeText: document.getElementById('modeBadge')?.textContent.trim() || '',
    opGroupButtons: btnNames,
    examCenterVisible: visible(document.getElementById('myResultBtn')),
    studyVisible: visible(document.getElementById('studyBtn')),
    adminVisible: visible(document.getElementById('adminLink')),
    logoutVisible: visible(document.getElementById('logoutBtn')),
  };
});

try {
  for (let i = 0; i < 140; i++) { await sleep(300); if (/机考训练 IDE/.test(log)) break; }
  await sleep(900);

  // ---- 学生 ----
  const stu = await browser.newPage();
  await stu.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  await stu.setViewport({ width: 1300, height: 900 });
  const errs = [];
  stu.on('pageerror', e => errs.push(e.message.slice(0, 100)));

  await stu.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await stu.click('#tabRegister');
  await sleep(200);
  await stu.type('#authUser', 'stu_hdr');
  await stu.type('#authPass', 'pass1234');
  await stu.click('#authSubmit');
  await sleep(7500);

  out.student = await readHeader(stu);

  // ---- 管理员 ----
  const adm = await browser.newPage();
  await adm.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  await adm.setViewport({ width: 1300, height: 900 });
  adm.on('pageerror', e => errs.push(e.message.slice(0, 100)));

  await adm.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await adm.click('#tabLogin');
  await sleep(200);
  // 管理员账号名默认是 administrator（见 server/auth.js 的 ADMIN_USER）
  await adm.type('#authUser', 'administrator');
  await adm.type('#authPass', PASS);
  await adm.click('#authSubmit');
  await sleep(7500);

  out.admin = await readHeader(adm);

  await adm.screenshot({ path: path.join(ROOT, 'hdr-admin.png'), clip: { x: 0, y: 0, width: 1300, height: 80 } });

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
