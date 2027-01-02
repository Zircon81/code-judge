/**
 * 班级成员列表 + 在线设备的两处显示问题。
 *
 * ① 班里有人被提升为管理员之后，他还留在班级名单里，但已经不在
 *    「学生」集合里。只列学生的话，这个人会凭空消失 ——
 *    表格写着「2 人」，成员的勾选列表里却只有 1 个，
 *    而且计数会显示成「2 / 1 人已选」这种自相矛盾的数。
 *
 * ② 注册、改密码也会签发会话，之前没带设备信息，
 *    于是「在线设备」里出现一堆「未知设备」，看着像被人登录了。
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9500 + Math.floor(Math.random() * 10));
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

  /* 两个学生，先入班，再把其中一个升成管理员 */
  const a = await api(null, '/api/auth/register', { username: 'fix_a', password: 'pass1234' });
  const b = await api(null, '/api/auth/register', { username: 'fix_b', password: 'pass1234' });

  const c = await api(token, '/api/admin/classes', { name: '修复验算班' });
  const cid = c.data?.id;

  await api(token, `/api/admin/classes/${cid}/members`, {
    ids: [a.data?.user?.id, b.data?.user?.id], mode: 'add',
  });

  /* 顺序不能反：先入班，后升管理员 —— 反过来的话服务端不让管理员进班 */
  await api(token, `/api/admin/users/${a.data?.user?.id}/role`, { role: 'admin' }, 'POST');

  /* ---------- 服务端 ---------- */
  const cls = await api(token, '/api/admin/classes');
  const row = (cls.data || []).find(x => x.id === cid);
  out.serverMemberCount = row?.memberCount;

  /* ---------- ① 班级成员列表 ---------- */
  const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 980 });

  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 140)));

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(400);
  await page.evaluate((t) => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
    sessionStorage.setItem('pyexam_token', t);
  }, token);

  await page.goto(BASE + '/admin.html#overview', { waitUntil: 'domcontentloaded' });
  await sleep(2600);
  await page.evaluate(() => document.querySelector('.nav-item[data-view="classes"]')?.click());
  await sleep(1800);

  out.tableCount = await page.evaluate(() => {
    const tr = document.querySelector('#clsTable tbody tr');
    return tr ? tr.querySelectorAll('td')[1]?.textContent.trim() : null;
  });

  await page.evaluate(() => {
    [...document.querySelectorAll('#clsTable tbody tr button')]
      .find(x => x.textContent.trim() === '成员')?.click();
  });
  await sleep(900);

  out.memberPanel = await page.evaluate(() => ({
    countText: document.getElementById('clsMembersCount')?.textContent || '',
    rows: [...document.querySelectorAll('#clsMemberList .asg-who-item')].map(r => ({
      name: r.querySelector('.asg-who-name')?.textContent,
      status: r.querySelector('.asg-who-active')?.textContent,
      checked: r.querySelector('input')?.checked,
    })),
  }));

  /* ---------- ② 在线设备 ---------- */
  await page.evaluate(() => document.getElementById('userBadge')?.click());
  await sleep(900);
  await page.evaluate(() => document.getElementById('acctDevices')?.setAttribute('open', ''));
  await sleep(400);

  out.device = await page.evaluate(() => ({
    hasSection: !!document.getElementById('acctDevices'),
    countText: document.getElementById('acctDeviceCount')?.textContent || '',
    rows: [...document.querySelectorAll('.acct-device')].map(r => ({
      name: r.querySelector('b')?.textContent || '',
      fontSize: r.querySelector('b') ? getComputedStyle(r.querySelector('b')).fontSize : '',
    })),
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

const names = (out.memberPanel?.rows || []).map(r => r.name);
const countText = out.memberPanel?.countText || '';

const verdict = {
  noPageErrors: (out.pageErrors || []).length === 0,

  /* 服务端：2 人（含已升管理员的那位） */
  serverCountsBoth: out.serverMemberCount === 2,
  tableShowsTwo: /2 人/.test(out.tableCount || ''),

  /* ① 成员列表要列出两个人，包括那个已经变成管理员的 */
  memberListShowsBoth: names.length === 2,
  includesPromotedAdmin: names.includes('fix_a'),
  labelsPromotedAdmin: (out.memberPanel?.rows || [])
    .some(r => r.name === 'fix_a' && /管理员/.test(r.status || '')),

  /* 计数不再出现「N / M」的分数形式 */
  countIsPlain: /^已选 \d+ 人$/.test(countText.trim()),
  countMatchesRows: countText.includes('已选 2 人'),

  /* ② 后台账号弹层也要有设备区块 */
  adminHasDeviceSection: out.device?.hasSection === true,
  deviceHasRows: (out.device?.rows || []).length >= 1,
  /* 字号统一在 13px —— 之前同一份列表里两种大小 */
  deviceFontUnified: (out.device?.rows || []).every(r => r.fontSize === '13px'),
  /* 不再出现「未知设备」这种吓人的措辞 */
  noScaryUnknownName: (out.device?.rows || []).every(r => !/^未知设备/.test(r.name)),
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
