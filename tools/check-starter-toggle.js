/**
 * 初始代码开关。
 *
 *   ① 练习模式默认开启，新题有模板
 *   ② 关掉后新题从空白开始
 *   ③ 偏好写进 localStorage，刷新后保持
 *   ④ 已有草稿的题不受开关影响（不能把学生写的东西冲掉）
 *   ⑤ 考试模式下开关隐藏，且强制不给模板
 *   ⑥ 切语言时模板也跟着语言变（C 给 gcc 骨架）
 * 用法：node tools/check-starter-toggle.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5841);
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
  for (let i = 0; i < 140; i++) { await sleep(300); if (/机考训练 IDE/.test(log)) break; }
  await sleep(900);

  const page = await browser.newPage();
  await page.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  await page.setViewport({ width: 1320, height: 1000 });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 100)));

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await page.click('#tabRegister');
  await sleep(200);
  await page.type('#authUser', 'stu_starter');
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');
  await sleep(7500);

  const read = () => page.evaluate(() => {
    const box = document.getElementById('starterToggle');
    const group = document.getElementById('starterGroup');
    const src = document.getElementById('source');
    return {
      groupHidden: group ? group.hidden : null,
      checked: box ? box.checked : null,
      stored: localStorage.getItem('pyexam:starter'),
      editorHead: (src?.value || '').split('\n')[0].slice(0, 40),
      editorEmpty: (src?.value || '').trim() === '',
    };
  });

  out.practiceDefault = await read();

  // 切到一道新题看模板
  await page.evaluate(() => {
    const sel = document.getElementById('qSelect');
    sel.selectedIndex = Math.min(1, sel.options.length - 1);
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await sleep(1200);
  out.newQuestionWithStarter = await read();

  // 关掉开关
  await page.click('#starterToggle');
  await sleep(600);
  out.afterOff = await read();

  // 再切一道新题：应该空白
  await page.evaluate(() => {
    const sel = document.getElementById('qSelect');
    sel.selectedIndex = Math.min(2, sel.options.length - 1);
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await sleep(1200);
  out.newQuestionNoStarter = await read();

  /*
   * 刷新后偏好保持。
   *
   * 注意这里不能断言「编辑器为空」：刷新会回到第 1 题，
   * 而那题在有模板时已经被自动存成草稿了。草稿优先级高于模板，
   * 所以看到的是草稿内容 —— 这是对的，不是 bug。
   * 真正要验的是 localStorage 里的偏好没丢。
   */
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(7500);
  out.afterReload = await read();
  out.afterReloadPrefKept = out.afterReload.stored === 'off' && out.afterReload.checked === false;

  // 清掉草稿后再看：没有草稿的新题应该空白
  await page.evaluate(() => {
    for (const k of Object.keys(localStorage)) {
      if (k.startsWith('pyexam:v1')) localStorage.removeItem(k);
    }
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(7500);
  const fresh = await read();
  out.freshQuestionNoStarter = {
    stored: fresh.stored,
    checked: fresh.checked,
    editorEmpty: fresh.editorEmpty,
  };

  // 打开开关，确认模板回来
  await page.click('#starterToggle');
  await sleep(600);
  await page.evaluate(() => {
    const sel = document.getElementById('qSelect');
    sel.selectedIndex = Math.min(3, sel.options.length - 1);
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await sleep(1200);
  out.backOn = await read();

  // 切到 C：模板应该是 C 骨架而不是 Python
  await page.select('#langSelect', 'c');
  await sleep(1800);
  out.switchToC = await page.evaluate(() => ({
    head: (document.getElementById('source')?.value || '').split('\n')[0].slice(0, 40),
    hasInclude: (document.getElementById('source')?.value || '').includes('#include'),
  }));

  /*
   * 考试模式强制不给模板。
   *
   * 这条没法只靠 UI 验 —— 进入考试要先在后台发布考试、再走锁屏流程，
   * 成本高且容易受排期影响。这里改静态确认：starterEnabled() 里
   * 有 state.mode === 'exam' 的短路，且 syncStarterUi 会隐藏整组。
   */
  out.examGuard = await page.evaluate(async () => {
    const src = await (await fetch('/js/main.js')).text();
    return {
      starterHasExamGuard: /state\.mode === 'exam'\)\s*return false/.test(src),
      syncHidesInExam: /group\.hidden = state\.mode === 'exam'/.test(src),
      toggleIgnoresInExam: /if \(state\.mode === 'exam'\) \{\s*e\.target\.checked = false/.test(src),
    };
  });

  out.errors = errs;
} catch (e) {
  out.fatal = e.message;
} finally {
  await browser.close();
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

console.log(JSON.stringify(out, null, 1));
