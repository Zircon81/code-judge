/**
 * 解题提示在两种模式下的可见性。
 *
 *   ① 练习模式：题面的「解题提示」和判题失败后的建议都显示
 *   ② 考试模式：两者都不显示
 *
 * 这两处在考试里都等于泄题 —— 提示说的是「怎么做」，
 * 判题建议说的是「你错在哪」，考生看到就失去区分度。
 *
 * 用法：node tools/check-hint-by-mode.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (6021);
const BASE = 'http://127.0.0.1:' + PORT;
const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');
const sleep = ms => new Promise(r => setTimeout(r, ms));

await rm(DATA_TEST, { recursive: true, force: true });
const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT),
    HTTPS: '0',
    HOST: '127.0.0.1',
    ADMIN_PASSWORD: 'test-admin-pass',
    PYEXAM_DATA_DIR: DATA_TEST,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
const out = {};

try {
  for (let i = 0; i < 140; i++) {
    await sleep(300);
    if (/机考训练 IDE/.test(log)) break;
  }
  await sleep(1000);

  const page = await browser.newPage();
  await page.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  await page.setViewport({ width: 1320, height: 1000 });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 90)));

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);

  await page.click('#tabRegister');
  await sleep(200);
  await page.type('#authUser', 'stu_hint');
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');
  await sleep(7500);

  const judgeFail = async () => {
    await page.evaluate(() => {
      const el = document.getElementById('source');
      el.value = 'print(0)';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.click('#judgeBtn');
    await page.waitForFunction(() => {
      const s = document.getElementById('stateBadge')?.textContent || '';
      return /组通过|全部通过|错误|超时/.test(s);
    }, { timeout: 60000 });
  };

  /* ---- ① 练习模式 ---- */

  out.practice = await page.evaluate(() => {
    const hintBox = document.getElementById('hintBox');
    return {
      inExam: document.body.classList.contains('is-exam'),
      hintBoxExists: !!hintBox,
      hintBoxHidden: hintBox ? hintBox.hidden : null,
      hintText: (document.getElementById('qHint')?.textContent || '').slice(0, 30),
    };
  });

  await judgeFail();

  out.practiceResult = await page.evaluate(() => ({
    notes: Array.from(document.querySelectorAll('#results .note'))
      .map(n => n.textContent.trim().slice(0, 40)),
  }));

  /* ---- ② 考试模式（加 body.is-exam 后切题触发重渲染）---- */

  await page.evaluate(() => {
    document.body.classList.add('is-exam');
    const sel = document.getElementById('qSelect');
    sel.selectedIndex = (sel.selectedIndex + 1) % sel.options.length;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await sleep(1400);

  out.exam = await page.evaluate(() => {
    const hintBox = document.getElementById('hintBox');
    return {
      inExam: document.body.classList.contains('is-exam'),
      hintBoxHidden: hintBox ? hintBox.hidden : null,
      hintDisplay: hintBox ? getComputedStyle(hintBox).display : null,
    };
  });

  await judgeFail();

  out.examResult = await page.evaluate(() => ({
    notes: Array.from(document.querySelectorAll('#results .note'))
      .map(n => n.textContent.trim().slice(0, 40)),
  }));

  /* ---- 断言 ---- */

  const practiceHintShown = out.practice.hintBoxHidden === false;
  const practiceNoteShown = out.practiceResult.notes.some(t => t && !t.startsWith('本次估算分'));
  const examHintHidden = out.exam.hintBoxHidden === true || out.exam.hintDisplay === 'none';
  const examNoteGone = !out.examResult.notes.some(t => t && !t.startsWith('本次估算分'));

  out.verdict = {
    practiceHintShown,
    practiceNoteShown,
    examHintHidden,
    examNoteGone,
    allOk: practiceHintShown && practiceNoteShown && examHintHidden && examNoteGone,
  };

  out.errors = errs;
  console.log(JSON.stringify(out, null, 1));
} catch (e) {
  out.fatal = e.message;
  console.log(JSON.stringify(out, null, 1));
  process.exitCode = 1;
} finally {
  await browser.close().catch(() => {});
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}
