/**
 * 名单 CSV 的编码识别：UTF-8 和 GBK 都要能读对。
 *
 * 中文 Excel「另存为 CSV」默认就是 GBK，直接按 UTF-8 读会乱码
 * （「软件1班」变成「杞欢1鐝」）。所以前端要自己探测编码。
 *
 * 这里用 puppeteer 的 uploadFile 上传两种编码的文件，
 * 断言预览框里都出现正确的中文。
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9410 + Math.floor(Math.random() * 10));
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

/* 两个临时文件：一个 UTF-8、一个 GBK，内容都是「软件1班」 */
const utf8File = path.join(ROOT, 'tools', '.tmp-utf8.csv');
const gbkFile = path.join(ROOT, 'tools', '.tmp-gbk.csv');

const utf8Content = '用户名,姓名,初始密码,班级\nenc_u1,编码学生,abc12345,软件1班\n';
const gbkContent = '用户名,姓名,初始密码,班级\nenc_u2,编码学生2,abc12345,软件1班\n';

fs.writeFileSync(utf8File, utf8Content, 'utf8');

/* 把 GBK 文本按字节写：Node 没有 GBK encoder，用 TextEncoder 先转 UTF-8，
 * 但「软件1班」的 GBK 字节是固定的，直接对整行做字节替换不可靠 ——
 * 这里用一个稳妥办法：对每个中文字符查表。
 * 只有「软、件、班、编、码、学、生」这几个字，字节硬编码。 */
const gbkMap = {
  '用': 'D3C3', '户': 'BBA7', '名': 'C3FB', '姓': 'D0D5', '初': 'B3F5', '始': 'CABC',
  '密': 'C3DC', '码': 'C2EB', '班': 'B0E0', '级': 'BCB6', '编': 'B1E0', '学': 'D1A7',
  '生': 'C9FA', '软': 'C8ED', '件': 'BCFE',
};
function toGbk(text) {
  const bytes = [];
  for (const ch of text) {
    const code = ch.codePointAt(0);
    if (code < 0x80) { bytes.push(code); continue; }
    const hex = gbkMap[ch];
    if (!hex) throw new Error('缺 GBK 字节表项: ' + ch);
    bytes.push(parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16));
  }
  return Buffer.from(bytes);
}
fs.writeFileSync(gbkFile, toGbk(gbkContent));

try {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const login = await fetch(BASE + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'administrator', password: ADMIN_PASS }),
  }).then(r => r.json());

  const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 980 });

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(400);
  await page.evaluate((t) => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
    sessionStorage.setItem('pyexam_token', t);
  }, login.token);

  await page.goto(BASE + '/admin.html#overview', { waitUntil: 'domcontentloaded' });
  await sleep(2600);
  await page.evaluate(() => document.querySelector('.nav-item[data-view="classes"]')?.click());
  await sleep(1600);
  await page.evaluate(() => document.getElementById('clsImportBtn')?.click());
  await sleep(500);

  /* ① 上传 UTF-8 文件 */
  const fileInput = await page.$('#clsFile');
  await fileInput.uploadFile(utf8File);
  await sleep(600);
  out.utf8Preview = await page.evaluate(() => document.getElementById('clsImportArea')?.value || '');

  /* ② 上传 GBK 文件 */
  await fileInput.uploadFile(gbkFile);
  await sleep(600);
  out.gbkPreview = await page.evaluate(() => document.getElementById('clsImportArea')?.value || '');

  await browser.close();
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
  try { fs.rmSync(utf8File, { force: true }); fs.rmSync(gbkFile, { force: true }); } catch { /* 忽略 */ }
}

const verdict = {
  /* UTF-8 文件里的中文要原样出现 */
  utf8Decoded: out.utf8Preview?.includes('软件1班') === true,
  utf8KeepsUsername: out.utf8Preview?.includes('enc_u1') === true,

  /* GBK 文件里的中文同样要正确 —— 这是本次的核心 */
  gbkDecoded: out.gbkPreview?.includes('软件1班') === true,
  gbkKeepsUsername: out.gbkPreview?.includes('enc_u2') === true,

  /* 没有乱码特征：乱码时会出现一堆 � 或生僻字 */
  noReplacementChars: !/(�|杞|鐝)/.test(out.gbkPreview || ''),
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
