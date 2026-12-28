/**
 * 批量导入：模板导出 / 题库导出 / 文件导入。
 *   ① 导出模板：下载到的 JSON 合法、含示例题、字段齐全
 *   ② 导出题库：60 题、每题带 tests
 *   ③ 选文件：把 JSON 读进编辑框、显示题数
 *   ④ 文件内题号重复会被拦下
 *   ⑤ 导入成功 / 重复 id 被拒
 * 用法：node tools/check-import-file.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5521);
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
  for (let i = 0; i < 120; i++) { await sleep(300); if (/机考训练/.test(log)) break; }
  await sleep(700);

  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 950 });
  const errs = [];
  page.on('pageerror', e => errs.push('pageerror: ' + e.message));
  page.on('console', m => {
    if (m.type() !== 'error') return;
    if (m.text().includes('favicon')) return;
    /* 导入校验失败会返回 400，这是被测行为本身，不算页面异常 */
    if (m.text().includes('400')) return;
    errs.push('console: ' + m.text().slice(0, 90));
  });

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(800);
  await page.evaluate(async pass => {
    const r = await fetch('/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'administrator', password: pass }),
    });
    const d = await r.json();
    if (d.token) sessionStorage.setItem('pyexam_token', d.token);
  }, PASS);

  await page.goto(BASE + '/admin.html#import', { waitUntil: 'domcontentloaded' });
  await sleep(2600);

  // ① 导出模板：拦下载，把 blob 内容捞出来
  out.template = await page.evaluate(async () => {
    let captured = null;
    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.download) {
        const u = this.href;
        captured = { name: this.download, url: u };
        return;   // 不真的下载
      }
      return origClick.call(this);
    };

    document.getElementById('importTemplateBtn').click();
    await new Promise(r => setTimeout(r, 400));
    HTMLAnchorElement.prototype.click = origClick;

    if (!captured) return { ok: false };
    const text = await (await fetch(captured.url)).text();
    // 去掉可能存在的 BOM
    const clean = text.replace(/^\uFEFF/, '');
    let parsed = null;
    try { parsed = JSON.parse(clean); } catch { parsed = null; }
    const first = Array.isArray(parsed) ? parsed[0] : null;
    return {
      ok: !!parsed,
      name: captured.name,
      count: Array.isArray(parsed) ? parsed.length : 0,
      fields: first ? Object.keys(first) : [],
      hasTests: !!(first && Array.isArray(first.tests) && first.tests.length),
    };
  });

  // ② 导出题库
  out.exportAll = await page.evaluate(async () => {
    let captured = null;
    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.download) { captured = { name: this.download, url: this.href }; return; }
      return origClick.call(this);
    };
    document.getElementById('importExportBtn').click();
    await new Promise(r => setTimeout(r, 1500));
    HTMLAnchorElement.prototype.click = origClick;

    if (!captured) return { ok: false };
    const text = (await (await fetch(captured.url)).text()).replace(/^\uFEFF/, '');
    let parsed = null;
    try { parsed = JSON.parse(text); } catch { parsed = null; }
    const arr = Array.isArray(parsed) ? parsed : (parsed && parsed.questions) || [];
    return {
      ok: arr.length > 0,
      name: captured.name,
      count: arr.length,
      allHaveTests: arr.every(q => Array.isArray(q.tests) && q.tests.length > 0),
      sampleHasDesc: arr[0] ? typeof arr[0].description === 'string' : false,
    };
  });

  // ③ 选文件：构造 File 塞给 input
  out.fileLoad = await page.evaluate(async () => {
    const items = [
      { id: 'impA01', topic: 'basics', chapter: '基础语法与输入输出', title: '文件导入测试题', score: 12, tests: [{ input: '1 2', expected: '3' }] },
      { id: 'impA02', topic: 'basics', chapter: '基础语法与输入输出', title: '文件导入测试题二', score: 12, tests: [{ input: '2 3', expected: '5' }] },
    ];
    const file = new File([JSON.stringify(items)], 'my-questions.json', { type: 'application/json' });
    const dt = new DataTransfer();
    dt.items.add(file);
    const input = document.getElementById('importFile');
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));

    await new Promise(r => setTimeout(r, 600));
    return {
      boxHasContent: document.getElementById('importBox').value.includes('impA01'),
      fileName: document.getElementById('importFileName').textContent,
      status: document.getElementById('importStatus').textContent,
    };
  });

  // ④ 重复题号会被提示
  out.dupInFile = await page.evaluate(async () => {
    const items = [
      { id: 'dup', topic: 'basics', title: 'A', tests: [{ input: '1', expected: '1' }] },
      { id: 'dup', topic: 'basics', title: 'B', tests: [{ input: '2', expected: '2' }] },
    ];
    const file = new File([JSON.stringify(items)], 'dup.json', { type: 'application/json' });
    const dt = new DataTransfer();
    dt.items.add(file);
    const input = document.getElementById('importFile');
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(r => setTimeout(r, 600));
    return {
      status: document.getElementById('importStatus').textContent,
      isBad: document.getElementById('importStatus').className.includes('bad'),
    };
  });

  // ⑤ 真的导入
  /* 上一步的重复文件校验后，页面会把 input 清空；等它清完再塞新文件 */
  await sleep(1500);
  await page.evaluate(() => {
    const items = [{ id: 'impA01', topic: 'basics', chapter: '基础语法与输入输出', title: '导入成功题', score: 12, tests: [{ input: '1 2', expected: '3' }] }];
    const file = new File([JSON.stringify(items)], 'ok.json', { type: 'application/json' });
    const dt = new DataTransfer();
    dt.items.add(file);
    const input = document.getElementById('importFile');
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.waitForFunction(() => document.getElementById('importBox').value.includes('impA01'), { timeout: 8000 })
    .catch(() => {});
  await sleep(300);
  await page.click('#importBtn');
  await sleep(1500);
  out.afterImport = await page.evaluate(() => ({
    status: document.getElementById('importStatus').textContent,
    ok: document.getElementById('importStatus').className.includes('ok'),
  }));

  out.bankHasImport = await page.evaluate(async () => {
    const token = sessionStorage.getItem('pyexam_token');
    const r = await fetch('/api/questions', { headers: token ? { Authorization: 'Bearer ' + token } : {} });
    const list = await r.json();
    return Array.isArray(list) && list.some(q => q.id === 'impA01');
  });

  out.errors = errs;
} catch (e) {
  out.fatal = e.message;
} finally {
  await browser.close().catch(() => {});
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

out.verdict = {
  templateExport: out.template?.ok === true
    && /\.json$/.test(out.template?.name || '')
    && out.template?.hasTests === true
    && (out.template?.fields || []).includes('id')
    && (out.template?.fields || []).includes('tests'),
  bankExport: out.exportAll?.ok === true
    && out.exportAll?.count >= 190
    && out.exportAll?.allHaveTests === true
    && out.exportAll?.sampleHasDesc === true,
  fileLoad: out.fileLoad?.boxHasContent === true
    && /my-questions\.json/.test(out.fileLoad?.fileName || ''),
  duplicateRejected: out.dupInFile?.isBad === true
    && /重复/.test(out.dupInFile?.status || ''),
  importSucceeded: out.afterImport?.ok === true
    && /导入/.test(out.afterImport?.status || ''),
  noPageErrors: (out.errors || []).length === 0,
  noFatal: !out.fatal,
};
out.verdict.allPass = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allPass) process.exitCode = 1;
