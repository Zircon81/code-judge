/**
 * 草稿独立性：3 道题 × 3 种语言 = 9 份草稿，两两之间不能串。
 *
 * 逐个写入唯一标记，再逐个读回校验；最后刷新页面整体复核一次。
 * 用法：node tools/check-draft-matrix.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5497);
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

const LANGS = ['python', 'c', 'cpp'];
const out = {};
const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
try {
  for (let i = 0; i < 120; i++) { await sleep(300); if (/机考训练/.test(log)) break; }
  await sleep(700);

  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 950 });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));

  /* 条款闸门盖在登录卡片之上，不先同意则注册点击不生效 */
  await page.evaluateOnNewDocument(() => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
  });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await page.click('#tabRegister');
  await sleep(200);
  await page.type('#authUser', 'stu_matrix');
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');
  await sleep(3000);

  const setCode = async text => {
    // 按当前生效的编辑器选可点击区域：Monaco / CodeMirror / textarea
  const editorSelector = await page.evaluate(() => {
    if (document.querySelector('#editorBox .monaco-editor')) return '#editorBox .monaco-editor';
    if (document.querySelector('#editorBox .cm-content')) return '#editorBox .cm-content';
    return '#source';
  });
  await page.click(editorSelector);;
    await page.keyboard.down('Control');
    await page.keyboard.press('KeyA');
    await page.keyboard.up('Control');
    await page.keyboard.type(text);
    await sleep(350);
  };
  const readCode = () => page.evaluate(() => document.getElementById('source').value);
  const pickQuestion = async index => {
    await page.evaluate(i => {
      const sel = document.getElementById('qSelect');
      sel.value = String(i);
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }, index);
    await sleep(700);
  };

  // 前 3 道题 × 3 语言，各写一个唯一标记
  const marks = {};
  for (let qi = 0; qi < 3; qi++) {
    await pickQuestion(qi);
    for (const lang of LANGS) {
      await page.select('#langSelect', lang);
      await sleep(600);
      const tag = `MK_Q${qi}_${lang.toUpperCase()}`;
      await setCode(tag);
      marks[`${qi}:${lang}`] = tag;
    }
  }

  const readDrafts = () => page.evaluate(() => {
    const k = Object.keys(localStorage).find(x => /^pyexam:/.test(x) && !/:topic$/.test(x));
    if (!k) return null;
    try { return JSON.parse(localStorage.getItem(k))?.drafts || null; } catch { return null; }
  });
  out.stored = await readDrafts();

  // 逐个读回
  out.readBack = {};
  for (let qi = 0; qi < 3; qi++) {
    await pickQuestion(qi);
    for (const lang of LANGS) {
      await page.select('#langSelect', lang);
      await sleep(600);
      const v = await readCode();
      out.readBack[`${qi}:${lang}`] = v.trim() === marks[`${qi}:${lang}`];
    }
  }

  // 刷新后再验一遍
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(3000);
  out.afterReload = {};
  for (let qi = 0; qi < 3; qi++) {
    await pickQuestion(qi);
    for (const lang of LANGS) {
      await page.select('#langSelect', lang);
      await sleep(600);
      const v = await readCode();
      out.afterReload[`${qi}:${lang}`] = v.trim() === marks[`${qi}:${lang}`];
    }
  }

  const all = v => Object.values(v).every(Boolean);
  out.summary = {
    storedKeys: out.stored ? Object.keys(out.stored).filter(k => /:/.test(k)).length : 0,
    allReadBack: all(out.readBack),
    allAfterReload: all(out.afterReload),
    failures: [...Object.entries(out.readBack), ...Object.entries(out.afterReload)]
      .filter(([, ok]) => !ok).map(([k]) => k),
  };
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
  /* 读回与刷新后必须覆盖 3 题 × 3 语言；不依赖某个固定存储键名 */
  draftsNine: Object.keys(out.readBack || {}).length === 9,
  readBack: out.summary?.allReadBack === true,
  afterReload: out.summary?.allAfterReload === true,
  noPageErrors: (out.errors || []).length === 0,
  noFatal: !out.fatal,
};
out.verdict.allPass = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out.readBack || {}, null, 0));
console.log('刷新后:', JSON.stringify(out.afterReload || {}, null, 0));
console.log('存储的草稿:', JSON.stringify(out.stored, null, 1));
console.log('汇总:', JSON.stringify(out.summary || out, null, 1));
console.log('判定:', JSON.stringify(out.verdict));
if (!out.verdict.allPass) process.exitCode = 1;
