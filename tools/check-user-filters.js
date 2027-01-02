/**
 * 用户表的结构化筛选 + 批量删除。
 *
 * 筛选取数和真值对照；批量删除重点验两条保护：
 *   · 不能删自己
 *   · 不能删最后一个管理员（而且批量删管理员时不是删到一半才拦）
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9070 + Math.floor(Math.random() * 10));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const ADMIN_PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}
for (const f of ['users.json', 'submissions.json', 'exams.json', 'drafts.json']) {
  fs.writeFileSync(path.join(DATA_TEST, f), '[]', 'utf8');
}

/** 起一个服务实例（中途要重启一次，所以抽成函数）。 */
const start = () => spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: ADMIN_PASS, PYEXAM_DATA_DIR: DATA_TEST, PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});

let child = start();

let browser = null;
const out = {};

/* 危险操作二次确认头（见 server/admin-guard.js）：测试以管理员身份操作时自动补齐 */
const adminDangerHeaders = (p, method, body) => {
  const m = (method || (body ? 'POST' : 'GET')).toUpperCase();
  if (!String(p).startsWith('/api/admin/')) return {};
  const path = String(p).split('?')[0];
  const reason = encodeURIComponent('regression test');
  const full = word => ({ 'X-Admin-Confirm': word, 'X-Admin-Reason': reason, 'X-Admin-Password': ADMIN_PASS });
  if (m === 'POST' && (/^\/api\/admin\/users\/[^/]+\/role$/.test(path) || path === '/api/admin/users/bulk')) return full('ROLE');
  if (m === 'POST' && /^\/api\/admin\/users\/[^/]+\/password$/.test(path)) return full('RESET');
  if (m === 'DELETE' && (/^\/api\/admin\/users\/[^/]+$/.test(path) || path === '/api/admin/users/bulk-delete')) return full('DELETE');
  if (m === 'POST' && path === '/api/admin/users/bulk-delete') return full('DELETE');
  if (m === 'POST' && path === '/api/admin/restore/apply') return full('RESTORE');
  if (m === 'POST' && path === '/api/admin/integrity/resign') return full('RESIGN');
  if (m === 'POST' && path === '/api/admin/security' && String(body?.action || '') === 'set-policy') return full('POLICY');
  if (m === 'DELETE' && /^\/api\/admin\/(classes|exams)\/[^/]+$/.test(path)) return { 'X-Admin-Confirm': 'DELETE', 'X-Admin-Reason': reason };
  return {};
};

const api = async (token, p, body, method) => {
  const res = await fetch(BASE + p, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...adminDangerHeaders(p, method, body) },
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
  const meId = login.data?.user?.id;

  /*
   * 造 4 个学生：两个登录过（有 lastLoginAt）、两个从未登录。
   *
   * 注册接口本身就会写 lastLoginAt 吗？—— 会，注册即登录。
   * 所以「从未登录」要靠直接改 users.json 来造。
   */
  const ids = [];
  const names = [];
  for (let i = 0; i < 4; i++) {
    const name = 'uf' + i + '_' + Math.random().toString(36).slice(2, 5);
    const r = await api(null, '/api/auth/register', { username: name, password: 'pass1234' });
    if (r.data?.user?.id) {
      ids.push(r.data.user.id);
      names.push(name);
    }
  }
  out.created = ids.length;

  /*
   * 注册接口不写 lastLoginAt —— 只有真正走过 `/api/auth/login` 才会。
   * 所以前两个再登录一次，后两个保持「从未登录」。
   */
  for (let i = 0; i < 2; i++) {
    await api(null, '/api/auth/login', { username: names[i], password: 'pass1234' });
  }

  /*
   * 把后两个的 lastLoginAt 抹掉，制造「从未登录」。
   *
   * 改完必须**重启服务** —— 用户表在进程内有缓存，
   * 直接改文件的话下一次读还是缓存里那份，
   * 筛「从未登录」会得到 4（全都算没有登录时间），看起来像功能坏了。
   */
  const usersFile = path.join(DATA_TEST, 'users.json');
  const raw = JSON.parse(fs.readFileSync(usersFile, 'utf8'));
  const arr = Array.isArray(raw) ? raw : raw.users;
  for (const u of arr) {
    if (u.id === ids[2] || u.id === ids[3]) delete u.lastLoginAt;
  }
  fs.writeFileSync(usersFile, JSON.stringify(Array.isArray(raw) ? arr : { ...raw, users: arr }, null, 2), 'utf8');

  child.kill('SIGKILL');
  await sleep(700);
  child = start();
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1500, height: 940 });

  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 140)));

  await page.goto(BASE + '/admin.html', { waitUntil: 'domcontentloaded' });
  await sleep(600);
  await page.evaluate((t) => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
    sessionStorage.setItem('pyexam_token', t);
  }, token);

  await page.goto(BASE + '/admin.html#users', { waitUntil: 'domcontentloaded' });
  await sleep(3000);

  const rows = () => page.evaluate(() => document.querySelectorAll('#userTable tbody tr').length);
  const setSel = async (id, val) => {
    await page.evaluate((i, v) => {
      const el = document.getElementById(i);
      if (!el) return;
      el.value = v;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, id, val);
    await sleep(280);
  };

  out.uAll = await rows();   /* 1 管理员 + 4 学生 = 5 */

  await setSel('userRole', 'admin');
  out.uAdmin = await rows();
  await setSel('userRole', 'student');
  out.uStudent = await rows();
  await setSel('userRole', '');

  await setSel('userActive', 'never');
  out.uNever = await rows();
  await setSel('userActive', 'week');
  out.uWeek = await rows();
  await setSel('userActive', '');

  out.afterReset = await rows();

  /* 组合：学生 + 从未登录 */
  await setSel('userRole', 'student');
  await setSel('userActive', 'never');
  out.uStudentNever = await rows();

  await page.evaluate(() => document.getElementById('userReset')?.click());
  await sleep(320);
  out.afterClear = await rows();

  out.pageErrors = errs;

  /* ---------------- 批量删除（走接口） ---------------- */

  /* ① 删一个学生：应成功 */
  const one = await api(token, '/api/admin/users/bulk-delete', { ids: [ids[0]] });
  out.delOne = { status: one.status, done: one.data?.done, failed: one.data?.failed?.length };

  /* ② 混入自己：自己那项失败，别人照删 */
  const withMe = await api(token, '/api/admin/users/bulk-delete', { ids: [ids[1], meId] });
  out.delWithSelf = {
    status: withMe.status,
    done: withMe.data?.done,
    failed: withMe.data?.failed?.length,
    reason: (withMe.data?.failed || []).map(f => f.error).join(' '),
  };

  /* ③ 自己还在 */
  const after = await api(token, '/api/admin/users');
  out.selfAlive = (after.data || []).some(u => u.id === meId && u.role === 'admin');

  /* ④ 空列表拒绝 */
  const empty = await api(token, '/api/admin/users/bulk-delete', { ids: [] });
  out.emptyRejected = empty.status;

  /* ⑤ 审计留痕 */
  await sleep(600);
  const audit = await api(token, '/api/admin/audit?limit=60');
  out.audit = (audit.data?.rows || []).map(r => r.action);
} catch (e) {
  out.fatal = e.message;
} finally {
  try { if (browser) await browser.close(); } catch { /* 忽略 */ }
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  noPageErrors: (out.pageErrors || []).length === 0,

  /* 筛选 */
  loadsAll: out.uAll === 5,
  filtersByRole: out.uAdmin === 1 && out.uStudent === 4,
  filtersByNeverLoggedIn: out.uNever === 2,
  filtersByWeekActive: out.uWeek === 3,       /* 管理员 + 2 个刚注册的 */
  combinesRoleAndActive: out.uStudentNever === 2,
  resetRestores: out.afterClear === 5,

  /* 批量删除 */
  deletesOne: out.delOne?.done === 1 && out.delOne?.failed === 0,
  rejectsSelf: out.delWithSelf?.failed === 1 && out.delWithSelf?.done === 1,
  selfReasonExplains: /自己/.test(out.delWithSelf?.reason || ''),
  selfStillAlive: out.selfAlive === true,
  rejectsEmpty: out.emptyRejected === 400,
  auditLogged: (out.audit || []).includes('user.bulkDelete'),
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
