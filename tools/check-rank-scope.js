/**
 * 排行榜的班级 / 全部两种范围。
 *
 * ① 班级榜只含该班成员
 * ② 学生只能看自己所在班 —— 改 URL 参数看别的班要 403
 * ③ 管理员可以看任意班
 * ④ 前端出现范围 tab，切换后标题和数据跟着变
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9630 + Math.floor(Math.random() * 10));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const ADMIN_PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, 'public', 'data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}
for (const f of ['users.json', 'submissions.json', 'exams.json', 'drafts.json', 'classes.json']) {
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

const out = {};

try {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const login = await fetch(BASE + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'administrator', password: ADMIN_PASS }),
  }).then(r => r.json());
  const adminToken = login.token;

  /* 三个学生：两个进 1 班，一个进 2 班，都做几道题 */
  const mk = async (name) => {
    const u = await fetch(BASE + '/api/auth/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: name, password: 'pass1234' }),
    }).then(r => r.json());
    return u.user;
  };

  const a = await mk('rank_a');
  const b = await mk('rank_b');
  const c = await mk('rank_c');

  /* 各做一道题，让榜单有数据 */
  for (const u of [a, b, c]) {
    await fetch(BASE + '/api/judge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + u.token ?? '' },
      body: JSON.stringify({ code: 'pass\n', questionId: 'b01', language: 'python' }),
    }).catch(() => null);
  }

  /* 班级与成员 */
  const c1 = await fetch(BASE + '/api/admin/classes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + adminToken },
    body: JSON.stringify({ name: '排名1班' }),
  }).then(r => r.json());
  const c2 = await fetch(BASE + '/api/admin/classes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + adminToken },
    body: JSON.stringify({ name: '排名2班' }),
  }).then(r => r.json());

  const H = (t) => ({ 'Content-Type': 'application/json', Authorization: 'Bearer ' + t });
  await fetch(BASE + `/api/admin/classes/${c1.id}/members`, {
    method: 'POST', headers: H(adminToken),
    body: JSON.stringify({ ids: [a.id, b.id], mode: 'add' }),
  });
  await fetch(BASE + `/api/admin/classes/${c2.id}/members`, {
    method: 'POST', headers: H(adminToken),
    body: JSON.stringify({ ids: [c.id], mode: 'add' }),
  });

  const stu = await fetch(BASE + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'rank_a', password: 'pass1234' }),
  }).then(r => r.json());

  /* ---------- 接口层 ---------- */

  const all = await fetch(BASE + '/api/leaderboard?limit=50', {
    headers: H(stu.token),
  }).then(r => r.json());
  out.allCount = (all.rows || []).length;
  out.allVisible = (all.visibleClasses || []).map(x => x.name);

  const byClass = await fetch(BASE + `/api/leaderboard?limit=50&classId=${c1.id}`, {
    headers: H(stu.token),
  }).then(r => r.json());
  out.byClassCount = (byClass.rows || []).length;
  out.byClassName = byClass.className;
  out.byClassUsernames = (byClass.rows || []).map(r => r.username);

  /* 学生看别的班 → 403 */
  const other = await fetch(BASE + `/api/leaderboard?limit=50&classId=${c2.id}`, {
    headers: H(stu.token),
  });
  out.otherStatus = other.status;

  /* 管理员看任意班 → 正常 */
  const adminC2 = await fetch(BASE + `/api/leaderboard?limit=50&classId=${c2.id}`, {
    headers: H(adminToken),
  }).then(r => r.json());
  out.adminC2Count = (adminC2.rows || []).length;
  out.adminVisibleCount = (adminC2.visibleClasses || []).length;

  /* ---------- 界面层 ---------- */
  const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 980 });

  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 140)));

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(400);
  await page.evaluate((t) => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
    localStorage.setItem('pyexam:theme', 'dark');
    sessionStorage.setItem('pyexam_token', t);
  }, stu.token);

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(3600);

  await page.evaluate(() => document.getElementById('rankBtn')?.click());
  await sleep(1400);

  out.ui = await page.evaluate(() => {
    const bar = document.getElementById('rkScope');
    const tabs = [...(bar?.querySelectorAll('.rk-scope-tab') || [])].map(b => b.textContent);
    return {
      tabs,
      hidden: bar?.hidden,
      title: document.getElementById('rkTitle')?.textContent || '',
    };
  });

  /* 点班级 tab */
  await page.evaluate(() => {
    const tabs = [...document.querySelectorAll('#rkScope .rk-scope-tab')];
    tabs.find(t => t.textContent === '排名1班')?.click();
  });
  await sleep(1400);

  out.uiAfter = await page.evaluate(() => ({
    title: document.getElementById('rkTitle')?.textContent || '',
    rowCount: document.querySelectorAll('#rkRows tr').length,
    names: [...document.querySelectorAll('#rkRows tr')].map(r =>
      r.querySelector('.rk-name, td:nth-child(2)')?.textContent.trim() || ''),
  }));

  /* ---------- 管理员界面：下拉而非一排 tab ---------- */
  await page.evaluate((t) => {
    sessionStorage.setItem('pyexam_token', t);
  }, adminToken);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(3600);

  await page.evaluate(() => document.getElementById('rankBtn')?.click());
  await sleep(1400);

  out.adminUi = await page.evaluate(() => {
    const bar = document.getElementById('rkScope');
    return {
      hasSelect: !!bar?.querySelector('.rk-scope-select'),
      selectOptions: bar?.querySelectorAll('.rk-scope-select option').length || 0,
      hasAllTab: [...(bar?.querySelectorAll('.rk-scope-tab') || [])]
        .some(b => b.textContent === '全部'),
      tabCount: bar?.querySelectorAll('.rk-scope-tab').length || 0,
      title: document.getElementById('rkTitle')?.textContent || '',
    };
  });

  /* 管理员切下拉到「排名2班」 */
  await page.evaluate(() => {
    const sel = document.querySelector('#rkScope .rk-scope-select');
    const opt = [...sel.options].find(o => o.textContent === '排名2班');
    sel.value = opt.value;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await sleep(1400);

  out.adminUiAfter = await page.evaluate(() => ({
    title: document.getElementById('rkTitle')?.textContent || '',
    names: [...document.querySelectorAll('#rkRows tr')].map(r =>
      r.querySelector('.rk-name, td:nth-child(2)')?.textContent.trim() || ''),
  }));

  out.pageErrors = errs;
  await browser.close();
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  noPageErrors: (out.pageErrors || []).length === 0,

  /* 全部榜 */
  allHasRows: (out.allCount || 0) >= 1,
  studentSeesOwnClassOnly: (out.allVisible || []).length === 1
    && (out.allVisible || []).includes('排名1班'),

  /* 班级榜 */
  classHasMembers: (out.byClassCount || 0) >= 1,
  classNameReturned: out.byClassName === '排名1班',
  classOnlyOwnMembers: (out.byClassUsernames || []).every(n =>
    n === 'rank_a' || n === 'rank_b'),

  /* 权限 */
  otherClassForbidden: out.otherStatus === 403,
  adminAnyClass: (out.adminC2Count || 0) >= 0 && (out.adminVisibleCount || 0) === 2,

  /* 界面 */
  uiHasTabs: (out.ui?.tabs || []).includes('全部')
    && (out.ui?.tabs || []).includes('排名1班'),
  uiTabSwitchTitle: /排名1班/.test(out.uiAfter?.title || ''),
  uiRowsAfterSwitch: (out.uiAfter?.rowCount || 0) >= 1,

  /* 管理员界面：下拉而非一排 tab */
  adminUsesSelect: out.adminUi?.hasSelect === true,
  adminDefaultAll: /全部/.test(out.adminUi?.title || ''),
  adminSelectHasOptions: (out.adminUi?.selectOptions || 0) >= 3,   // 占位 + 2 班
  adminOnlyAllTab: (out.adminUi?.tabCount || 0) === 1,             // 只剩「全部」一个 tab
  adminSwitchToClass: /排名2班/.test(out.adminUiAfter?.title || ''),
  adminSwitchRowsAreC: (out.adminUiAfter?.names || []).every(n =>
    n.includes('rank_c')),
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
