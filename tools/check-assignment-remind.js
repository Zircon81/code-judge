/**
 * 作业提醒 + 学习面板里的作业页签。
 *
 * 提醒的判据是两档：剩 1 天、剩 1 小时，各发一次，已完成的不发。
 *
 * 「只发一次」这条最容易写错：如果用通知系统自带的内存去重，
 * 刷新一次页面就清空，于是每刷一次都弹一条。所以标记要落盘。
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9250 + Math.floor(Math.random() * 10));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const ADMIN_PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const HOUR = 3600e3;
const DAY = 24 * HOUR;

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, 'public', 'data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}
for (const f of ['users.json', 'submissions.json', 'exams.json', 'drafts.json']) {
  fs.writeFileSync(path.join(DATA_TEST, f), '[]', 'utf8');
}

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: ADMIN_PASS, PYEXAM_DATA_DIR: DATA_TEST, PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});

let browser = null;
const out = {};

const api = async (token, p, body, method) => {
  const res = await fetch(BASE + p, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
};

try {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const login = await api(null, '/api/auth/login', { username: 'administrator', password: ADMIN_PASS });
  const token = login.data?.token;

  const stu = await api(null, '/api/auth/register', {
    username: 'rm_' + Math.random().toString(36).slice(2, 6), password: 'pass1234',
  });
  const stuId = stu.data?.user?.id;

  /*
   * 三份作业：
   *   A 剩 2 小时  → 触发「1 天」那一档（<= 1 天且 > 1 小时）
   *   B 剩 30 分钟 → 触发「1 小时」那一档
   *   C 剩 2 小时但**已完成** → 一条都不该发
   */
  const a = await api(token, '/api/admin/assignments', {
    title: '两小时后截止', questionIds: ['b01', 'b02'], dueAt: Date.now() + 2 * HOUR,
  });
  const b = await api(token, '/api/admin/assignments', {
    title: '半小时后截止', questionIds: ['s01'], dueAt: Date.now() + 0.5 * HOUR,
  });
  const c = await api(token, '/api/admin/assignments', {
    title: '已做完的作业', questionIds: ['l01'], dueAt: Date.now() + 2 * HOUR,
  });

  /*
   * 让 C 变成「已完成」。
   *
   * 写作业自己的 `answers`，不写 submissions ——
   * 作业完成度和练习记录是隔离的，练习里 AC 过不算这份作业做完。
   */
  const asgFile = path.join(DATA_TEST, 'assignments.json');
  const asgList = JSON.parse(fs.readFileSync(asgFile, 'utf8'));
  const target = asgList.find(a => a.id === c.data?.id);
  if (target) {
    target.answers = {
      [stuId]: {
        l01: { ts: Date.now() - 60e3, passed: 4, total: 4, score: 100, all: true, lang: 'python', code: '' },
      },
    };
    fs.writeFileSync(asgFile, JSON.stringify(asgList, null, 2), 'utf8');
  }

  /* 改文件后要重启才读得到 */
  child.kill('SIGKILL');
  await sleep(700);

  const child2 = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
      ADMIN_PASSWORD: ADMIN_PASS, PYEXAM_DATA_DIR: DATA_TEST, PYEXAM_DISABLE_DOCKER: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });

  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 980 });

  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 150)));

  /* 先进一次页面拿 origin，设好 token 与条款 */
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(400);
  await page.evaluate((t) => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
    sessionStorage.setItem('pyexam_token', t);
  }, stu.data?.token);

  /*
   * 清掉提醒标记。
   *
   * 标记现在按账号存（settings 模块，键是 pyexam:u:<uid>:…），
   * 而且新旧两种形式都可能出现（旧的裸键 + 新的用户键）——
   * 凡是名字里带 reminded 的键一律清掉，别猜它在哪个位置。
   */
  await page.evaluate(() => {
    for (const k of Object.keys(localStorage)) {
      if (k.includes('reminded')) localStorage.removeItem(k);
    }
  });

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(3600);

  out.reminders = await page.evaluate(async () => {
    const mod = await import('/js/notify.js');
    const { getSetting } = await import('/js/settings.js');
    const st = mod.getState();
    return {
      count: st.log.length,
      kinds: st.log.map(x => x.kind),
      titles: st.log.map(x => x.title),
      reminded: getSetting('pyexam:asg:reminded', {}) || {},
    };
  });

  /* 再刷一次：同一档不该重发 */
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(3400);

  out.afterReload = await page.evaluate(async () => {
    const mod = await import('/js/notify.js');
    return { count: mod.getState().log.length };
  });

  /* 学习面板里应该有「作业」页签 */
  out.studyTab = await page.evaluate(async () => {
    document.getElementById('studyBtn')?.click();
    await new Promise(r => setTimeout(r, 400));

    const tabs = [...document.querySelectorAll('.study-tab')].map(t => t.textContent);
    const asgTab = [...document.querySelectorAll('.study-tab')].find(t => t.textContent === '作业');
    if (asgTab) asgTab.click();
    await new Promise(r => setTimeout(r, 800));

    return {
      tabs,
      hasAsgTab: !!asgTab,
      items: document.querySelectorAll('#studyBody .asg-item').length,
      text: (document.getElementById('studyBody')?.textContent || '').slice(0, 120),
    };
  });

  /* 老卡片应该已经不在页面上了 */
  out.noStandaloneCard = await page.evaluate(() => !document.getElementById('asgBar'));

  /*
   * 前端补发后应把标记回写到服务端 reminders.json：
   * 否则每分钟的定时扫描会在同一档位再推一次 WebSocket。
   */
  await sleep(600);
  const marksPath = path.join(DATA_TEST, 'reminders.json');
  out.serverMarks = fs.existsSync(marksPath) ? JSON.parse(fs.readFileSync(marksPath, 'utf8')) : {};
  out.stuId = stuId;
  out.asgIds = [a.data?.id, b.data?.id];

  out.pageErrors = errs;

  /* 清理 B/C，避免影响别的测试 */
  for (const id of [a.data?.id, b.data?.id, c.data?.id]) {
    if (id) await api(token, '/api/admin/assignments/' + id, null, 'DELETE');
  }

  child2.kill('SIGKILL');
} catch (e) {
  out.fatal = e.message;
} finally {
  try { if (browser) await browser.close(); } catch { /* 忽略 */ }
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const titles = out.reminders?.titles || [];
const remindedKeys = Object.keys(out.reminders?.reminded || {});

const verdict = {
  noPageErrors: (out.pageErrors || []).length === 0,

  /* 两档各发一条 */
  sendsDayReminder: titles.some(t => /两小时后截止/.test(t)),
  sendsHourReminder: titles.some(t => /半小时后截止/.test(t)),

  /* 已完成的那份一条都不发 */
  skipsFinished: !titles.some(t => /已做完的作业/.test(t)),

  /* 只剩 30 分钟时不该同时触发「1 天」那一档 */
  noDuplicateStage: titles.filter(t => /两小时后截止/.test(t)).length === 1,

  /* 标记落盘：两份作业各一档 = 2 个键 */
  marksPersisted: remindedKeys.length === 2,

  /* 刷新后不重发 */
  noRepeatAfterReload: (out.afterReload?.count || 0) <= (out.reminders?.count || 0),

  /* 学习面板里的页签 */
  hasAssignmentTab: out.studyTab?.hasAsgTab === true,
  tabRendersItems: (out.studyTab?.items || 0) === 3,
  standaloneCardGone: out.noStandaloneCard === true,

  /* 前端补发的两档提醒都应回写到服务端标记（键形如 作业id:用户id:档位） */
  serverMarksFromFrontend: (() => {
    const keys = Object.keys(out.serverMarks || {});
    const [aId, bId] = (out.asgIds || []);
    return !!aId && !!bId && keys.length === 2
      && keys.includes(`${aId}:${out.stuId}:1d`)
      && keys.includes(`${bId}:${out.stuId}:1h`);
  })(),
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
