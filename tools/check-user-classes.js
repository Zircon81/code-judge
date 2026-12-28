/**
 * 用户列表显示所属班级 + 名单文件上传。
 *
 * 两部分：
 *   · 接口层 —— GET /api/admin/users 给每个用户附上 classes
 *   · 交互层 —— 用户表出现「班级」列；班级页能选 .csv 文件读入预览
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9400 + Math.floor(Math.random() * 10));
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

  /* 两个学生，一个进班、一个不进 */
  const mk = async (name) => {
    const r = await api(null, '/api/auth/register', { username: name, password: 'pass1234' });
    return { id: r.data?.user?.id, name };
  };
  const inClass = await mk('uc_in_' + Math.random().toString(36).slice(2, 5));
  const outClass = await mk('uc_out_' + Math.random().toString(36).slice(2, 5));

  const c = await api(token, '/api/admin/classes', { name: '归属测试班' });
  await api(token, `/api/admin/classes/${c.data?.id}/members`, { ids: [inClass.id], mode: 'add' });

  /* ---------- 接口层：users 带 classes ---------- */

  const users = await api(token, '/api/admin/users');
  const list = Array.isArray(users.data) ? users.data : [];

  const inU = list.find(u => u.id === inClass.id);
  const outU = list.find(u => u.id === outClass.id);

  out.inHasClasses = Array.isArray(inU?.classes);
  out.inClassName = inU?.classes?.[0]?.name;
  out.outClassesEmpty = Array.isArray(outU?.classes) && outU?.classes.length === 0;
  out.adminClassesEmpty = (list.find(u => u.username === 'administrator')?.classes || []).length === 0;

  /* ---------- 交互层：用户表 + 文件上传 ---------- */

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
  }, token);

  await page.goto(BASE + '/admin.html#overview', { waitUntil: 'domcontentloaded' });
  await sleep(2600);

  /* 用户表：点导航 */
  await page.evaluate(() => document.querySelector('.nav-item[data-view="users"]')?.click());
  await sleep(1600);

  out.userTable = await page.evaluate(() => ({
    headers: [...document.querySelectorAll('#userTable thead th')].map(th => th.textContent.trim()),
    hasClassCol: [...document.querySelectorAll('#userTable thead th')].some(th => th.textContent.trim() === '班级'),
    rows: document.querySelectorAll('#userTable tbody tr').length,
  }));

  /* 班级页：文件上传 */
  await page.evaluate(() => document.querySelector('.nav-item[data-view="classes"]')?.click());
  await sleep(1600);

  await page.evaluate(() => document.getElementById('clsImportBtn')?.click());
  await sleep(500);

  /* 造一个临时 csv 文件，通过 file input 上传 */
  const csvPath = path.join(ROOT, 'tools', '.tmp-roster-upload.csv');
  fs.writeFileSync(csvPath, '用户名,姓名,初始密码,班级\nfile_stu,文件学生,abc12345,文件班\n', 'utf8');

  const fileInput = await page.$('#clsFile');
  await fileInput.uploadFile(csvPath);
  await sleep(800);

  out.upload = await page.evaluate(() => ({
    preview: document.getElementById('clsImportArea')?.value || '',
    hasContent: (document.getElementById('clsImportArea')?.value || '').includes('file_stu'),
  }));

  /* 点导入，确认文件内容真的能落地 */
  await page.evaluate(() => document.getElementById('clsImportGo')?.click());
  await sleep(2000);

  const clsAfter = await api(token, '/api/admin/classes');
  out.fileClassCreated = (clsAfter.data || []).some(x => x.name === '文件班');
  const usersAfter = await api(token, '/api/admin/users');
  out.fileUserCreated = (usersAfter.data || []).some(x => x.username === 'file_stu');

  out.pageErrors = errs;

  await browser.close();
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
  try { fs.rmSync(path.join(ROOT, 'tools', '.tmp-roster-upload.csv'), { force: true }); } catch { /* 忽略 */ }
}

const verdict = {
  noPageErrors: (out.pageErrors || []).length === 0,

  /* 接口层：users 带 classes */
  inClassHasClasses: out.inHasClasses === true,
  classNameCorrect: out.inClassName === '归属测试班',
  outOfClassEmpty: out.outClassesEmpty === true,
  adminNoClasses: out.adminClassesEmpty === true,

  /* 用户表出现「班级」列 */
  classColumnExists: out.userTable?.hasClassCol === true,

  /* 文件上传读入预览 */
  filePreviewFilled: out.upload?.hasContent === true,

  /* 文件内容真的能导入 */
  fileClassCreated: out.fileClassCreated === true,
  fileUserCreated: out.fileUserCreated === true,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
