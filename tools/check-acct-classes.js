/**
 * 账号详情弹层显示所属班级。
 *
 * 学生端（main.js）和管理端（admin.js）各有一份账号详情渲染，
 * 两处都要出现「班级」行。学生端多一层：classes 是 boot 异步补的，
 * 补齐前打开弹层要显示「读取中」并自动重画。
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9420 + Math.floor(Math.random() * 10));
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
    username: 'acct_' + Math.random().toString(36).slice(2, 5), password: 'pass1234',
  });
  const stuToken = stu.data?.token;

  const c = await api(token, '/api/admin/classes', { name: '详情测试班' });
  await api(token, `/api/admin/classes/${c.data?.id}/members`, { ids: [stu.data?.user?.id], mode: 'add' });

  const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 980 });

  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 150)));

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(400);
  await page.evaluate((t) => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
    sessionStorage.setItem('pyexam_token', t);
  }, stuToken);

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(3400);

  /* 学生端：打开账号详情弹层 */
  await page.evaluate(() => document.getElementById('userBadge')?.click());
  await sleep(900);

  out.student = await page.evaluate(() => {
    const modal = document.getElementById('acctModal');
    const rows = [...(modal?.querySelectorAll('#acctList dt') || [])].map(dt => dt.textContent.trim());
    const labels = [...(modal?.querySelectorAll('#acctList dt, #acctList dd') || [])].map(e => e.textContent.trim());
    return {
      open: modal && !modal.hidden,
      hasClassRow: rows.some(t => t === '班级'),
      idx: rows.indexOf('班级'),
      value: rows.indexOf('班级') >= 0 ? labels[rows.indexOf('班级') * 2 + 1] : '',
    };
  });

  /* 管理端 */
  await page.evaluate((t) => { sessionStorage.setItem('pyexam_token', t); }, token);
  await sleep(150);
  await page.goto(BASE + '/admin.html#overview', { waitUntil: 'domcontentloaded' });
  await sleep(2600);
  await page.evaluate(() => document.getElementById('userBadge')?.click());
  await sleep(900);

  out.admin = await page.evaluate(() => {
    const modal = document.getElementById('acctModal');
    const labels = [...(modal?.querySelectorAll('#acctList dt, #acctList dd') || [])].map(e => e.textContent.trim());
    const rows = [...(modal?.querySelectorAll('#acctList dt') || [])].map(dt => dt.textContent.trim());
    return {
      hasClassRow: rows.some(t => t === '班级'),
      idx: rows.indexOf('班级'),
      value: rows.indexOf('班级') >= 0 ? labels[rows.indexOf('班级') * 2 + 1] : '',
    };
  });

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

  studentModalOpens: out.student?.open === true,
  studentHasClassRow: out.student?.hasClassRow === true,
  studentShowsClassName: out.student?.value === '详情测试班',

  adminHasClassRow: out.admin?.hasClassRow === true,
  adminValueFilled: (out.admin?.value || '').length > 0,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
