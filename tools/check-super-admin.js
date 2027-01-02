/**
 * 超级管理员。
 *
 * 三层都要验：
 *   接口 —— 其他管理员对超管做改角色/删除/重置密码都 403
 *   批量 —— 批量操作里选中超管时跳过并报「超级管理员不可修改」
 *   界面 —— 用户表显示金色「超级管理员」标签、没有操作按钮
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9430 + Math.floor(Math.random() * 10));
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
/* 危险操作二次确认头：确认词 + 原因 + 当前管理员密码（见 server/admin-guard.js） */
const dangerHeaders = (word, password, reason = 'super-admin regression test') => ({
  'X-Admin-Confirm': word,
  'X-Admin-Reason': encodeURIComponent(reason),
  'X-Admin-Password': password,
});
const api = async (token, p, body, method, extraHeaders = {}) => {
  const res = await fetch(BASE + p, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...extraHeaders },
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

  /* 另一个管理员，用来测「别的管理员能不能动超管」 */
  const other = await api(null, '/api/auth/register', {
    username: 'second_adm_' + Math.random().toString(36).slice(2, 5), password: 'pass1234',
  });
  const otherToken = other.data?.token;
  await api(token, `/api/admin/users/${other.data?.user?.id}/role`, { role: 'admin' }, 'POST', dangerHeaders('ROLE', ADMIN_PASS));

  const users = await api(token, '/api/admin/users');
  const list = Array.isArray(users.data) ? users.data : [];
  const superUser = list.find(u => u.username === 'administrator');

  out.superFlag = superUser?.super === true;

  /* ---------- 接口层：三类操作都被拒 ---------- */

  out.demoteByOther = (await api(otherToken, `/api/admin/users/${superUser.id}/role`, {
    role: 'student',
  }, 'POST', dangerHeaders('ROLE', 'pass1234'))).status;
  out.deleteByOther = (await api(otherToken, `/api/admin/users/${superUser.id}`, null, 'DELETE', dangerHeaders('DELETE', 'pass1234'))).status;
  out.resetByOther = (await api(otherToken, `/api/admin/users/${superUser.id}/password`, {}, 'POST', dangerHeaders('RESET', 'pass1234'))).status;

  /* 自己也不能降自己 */
  out.demoteBySelf = (await api(token, `/api/admin/users/${superUser.id}/role`, {
    role: 'student',
  }, 'POST', dangerHeaders('ROLE', ADMIN_PASS))).status;

  /* ---------- 批量 ---------- */

  /*
   * 用**另一个管理员**的 token 做批量 —— 超管自己操作会先命中
   * 「不能修改自己」那条守卫，测不到「跳过超管」这条。
   */
  const bulk = await api(otherToken, '/api/admin/users/bulk', {
    ids: [superUser.id], role: 'student',
  }, 'POST', dangerHeaders('ROLE', 'pass1234'));
  out.bulkStatus = bulk.status;
  out.bulkFailedReason = bulk.data?.failed?.[0]?.error || '';

  const bulkDel = await api(otherToken, '/api/admin/users/bulk-delete', { ids: [superUser.id] }, 'POST', dangerHeaders('DELETE', 'pass1234'));
  out.bulkDelStatus = bulkDel.status;
  out.bulkDelReason = bulkDel.data?.failed?.[0]?.error || '';

  /* 超管还活着 */
  const after = await api(token, '/api/admin/users');
  out.stillAlive = (after.data || []).some(u => u.username === 'administrator');

  /* ---------- 界面层 ---------- */

  const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 980 });

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(400);
  await page.evaluate((t) => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
    sessionStorage.setItem('pyexam_token', t);
  }, token);
  await page.goto(BASE + '/admin.html#overview', { waitUntil: 'domcontentloaded' });
  await sleep(2600);

  await page.evaluate(() => document.querySelector('.nav-item[data-view="users"]')?.click());
  await sleep(1600);

  out.ui = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('#userTable tbody tr')];
    const superRow = rows.find(r => r.textContent.includes('超级管理员'));
    if (!superRow) return { found: false };
    return {
      found: true,
      hasTag: !!superRow.querySelector('.tag-super'),
      buttons: [...superRow.querySelectorAll('button')].map(b => b.textContent.trim()),
      /* 超管行的勾选框应禁用 */
      checkboxDisabled: superRow.querySelector('input.bulk-check')?.disabled,
    };
  });

  /* 账号详情弹层 */
  await page.evaluate(() => document.getElementById('userBadge')?.click());
  await sleep(800);
  out.acct = await page.evaluate(() => {
    const tag = document.querySelector('#acctList .acct-role');
    return { text: tag?.textContent, isSuper: tag?.classList.contains('is-super') };
  });

  /* 页头徽章：文字和圆点颜色 */
  out.badge = await page.evaluate(() => {
    const b = document.getElementById('userBadge');
    return { text: b?.textContent?.trim(), isSuper: b?.classList.contains('is-super') };
  });

  await browser.close();
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  superFlag: out.superFlag === true,

  /* 其他管理员的操作全被拒 */
  demoteByOther403: out.demoteByOther === 403,
  deleteByOther403: out.deleteByOther === 403,
  resetByOther403: out.resetByOther === 403,
  demoteBySelf403: out.demoteBySelf === 403,

  /* 批量跳过并说明 */
  bulkSkipsSuper: out.bulkStatus === 200 && /超级管理员/.test(out.bulkFailedReason || ''),
  bulkDeleteSkips: out.bulkDelStatus === 200 && /超级管理员/.test(out.bulkDelReason || ''),
  stillAlive: out.stillAlive === true,

  /* 界面 */
  uiShowsSuperTag: out.ui?.found === true && out.ui?.hasTag === true,
  uiNoActionButtons: out.ui?.found === true && out.ui?.buttons?.every(label=>!/(删除|重置|降为|设为|禁用)/.test(label)) === true,
  uiCheckboxDisabled: out.ui?.checkboxDisabled === true,
  acctShowsSuper: out.acct?.text === '超级管理员' && out.acct?.isSuper === true,

  /* 页头徽章显示「· 超级管理员」而不是「· 管理员」 */
  badgeTextSuper: /· 超级管理员/.test(out.badge?.text || ''),
  badgeDotSuper: out.badge?.isSuper === true,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
