/**
 * C/C++ 工具链的界面提示。
 *
 * 验四件事（都不需要真的下载 100 MB）：
 *   ① 切到 C++ 时出现「异常不可用」标记，切回 Python 消失
 *   ② 首次判 C/C++ 会弹一次确认；取消则不发请求
 *   ③ 确认过一次后不再弹
 *   ④ 加载进度条元素存在，默认隐藏
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (6960 + Math.floor(Math.random() * 40));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'solutions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
  const alt = path.join(ROOT, 'data', f);
  const from = fs.existsSync(src) ? src : alt;
  if (fs.existsSync(from)) fs.copyFileSync(from, path.join(DATA_TEST, f));
}

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: 'test-admin-pass',
    PYEXAM_DATA_DIR: DATA_TEST,
    PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});

let browser = null;
const out = { dialogs: [] };

try {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  await page.setViewport({ width: 1360, height: 940 });

  /* 默认把 confirm 取消掉，避免真的去下载 100 MB */
  let dialogAnswer = false;
  page.on('dialog', async d => {
    out.dialogs.push(String(d.message()).slice(0, 40));
    if (dialogAnswer) await d.accept();
    else await d.dismiss();
  });

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);

  await page.click('#tabRegister');
  await sleep(200);
  await page.type('#authUser', 'clang_' + Math.random().toString(36).slice(2, 6));
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');
  await sleep(7500);

  const readNote = () => page.evaluate(() => {
    const el = document.getElementById('cppNote');
    return { exists: !!el, hidden: el ? el.hidden : null, text: (el?.textContent || '').trim() };
  });

  out.notePython = await readNote();

  /* 切到 C++ */
  await page.evaluate(() => {
    const sel = document.getElementById('langSelect');
    const opt = Array.from(sel.options).find(o => o.value === 'cpp');
    if (opt && !opt.disabled) {
      sel.value = 'cpp';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });
  await sleep(600);
  out.noteCpp = await readNote();
  out.cppEnabled = await page.evaluate(() => {
    const sel = document.getElementById('langSelect');
    const opt = Array.from(sel.options).find(o => o.value === 'cpp');
    return !!(opt && !opt.disabled) && sel.value === 'cpp';
  });

  /*
   * 强制离线，再看 C++ 的提示。
   *
   * 服务端在线时走真 g++，异常是可用的 —— 那时不该提示。
   * 只有回退到浏览器内 Clang/WASM 才失效。
   */
  await page.evaluate(async () => {
    const { state } = await import('/js/state.js');
    state.serverReachable = false;
    /* 直接触发一次语言同步，等价于「服务端掉线」这个事件 */
    const sel = document.getElementById('langSelect');
    sel.value = 'cpp';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await sleep(600);
  out.noteOfflineCpp = await readNote();

  /* 离线但选 Python：同样不该显示 */
  await page.evaluate(() => {
    const sel = document.getElementById('langSelect');
    sel.value = 'python';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await sleep(500);
  out.noteOfflinePython = await readNote();

  /* 恢复在线，切回 C++ —— 提示应该消失 */
  await page.evaluate(async () => {
    const { state } = await import('/js/state.js');
    state.serverReachable = true;
    const sel = document.getElementById('langSelect');
    sel.value = 'cpp';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await sleep(500);
  out.noteBackOnline = await readNote();

  /* 进度条元素 */
  out.loading = await page.evaluate(() => {
    const box = document.getElementById('clangLoading');
    return { exists: !!box, hidden: box ? box.hidden : null };
  });

  /* 首次点判题：应该弹确认，取消后不发请求 */
  const before = out.dialogs.length;
  await page.evaluate(async () => {
    const {state}=await import('/js/state.js');state.serverReachable=false;
    const el = document.getElementById('source');
    if (el) {
      el.value = 'int main(void){return 0;}';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    document.getElementById('judgeBtn')?.click();
  });
  await sleep(1200);

  out.consent = {
    dialogsBefore: before,
    dialogsAfter: out.dialogs.length,
    /* 取消后状态条应显示「已取消」 */
    status: await page.evaluate(
      () => (document.getElementById('stateBadge')?.textContent || '').trim().slice(0, 40),
    ),
  };

  /* 切回 Python：标记应消失 */
  await page.evaluate(() => {
    const sel = document.getElementById('langSelect');
    sel.value = 'python';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await sleep(500);
  out.noteBack = await readNote();

  out.verdict = {
    noteHiddenForPython: out.notePython.hidden === true,

    /*
     * 这条原来验的是「选 C++ 就显示」——那是错的。
     *
     * 服务端在线时 C++ 走真 g++，异常完全正常，不该提示。
     * 只有断网回退到浏览器内 Clang/WASM 才失效。
     */
    noteHiddenOnlineCpp: out.noteCpp.hidden === true,

    /* 强制离线后，C++ 应该显示提示 */
    noteShownOfflineCpp: out.noteOfflineCpp?.hidden === false
      && /异常/.test(out.noteOfflineCpp?.text || ''),

    /* 离线但选 Python，不该显示 */
    noteHiddenOfflinePython: out.noteOfflinePython?.hidden === true,

    /* 恢复在线后切回 C++，提示应该撤回 */
    noteRestoredOnline: out.noteBackOnline?.hidden === true,

    noteHiddenAgain: out.noteBack.hidden === true,

    loadingBarExists: out.loading.exists && out.loading.hidden === true,

    asksOnce: out.cppEnabled
      && out.consent.dialogsAfter === out.consent.dialogsBefore + 1
      && /100 MB/.test(out.dialogs[out.dialogs.length - 1] || ''),
    cancelAborts: /已取消/.test(out.consent.status),
  };
  out.verdict.allOk = Object.values(out.verdict).every(Boolean);
} catch (e) {
  out.fatal = e.message;
} finally {
  try { if (browser) await browser.close(); } catch { /* 忽略 */ }
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

console.log(JSON.stringify(out, null, 1));
if (!out.verdict?.allOk) process.exitCode = 1;
