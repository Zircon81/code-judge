/**
 * 免责声明确认闸门。
 *
 * 首次访问必须同意才能使用；同意后不再打扰。
 *
 * 这条验的不只是「弹窗出现」——
 * 更要确认「不同意就不能用」和「同意过一次不会反复问」。
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (8550 + Math.floor(Math.random() * 10));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'solutions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}
fs.writeFileSync(path.join(DATA_TEST, 'users.json'), '[]', 'utf8');
fs.writeFileSync(path.join(DATA_TEST, 'submissions.json'), '[]', 'utf8');
fs.writeFileSync(path.join(DATA_TEST, 'exams.json'), '[]', 'utf8');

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

const out = {};
let browser = null;

try {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1200, height: 900 });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(2000);

  /* ① 首次访问：闸门出现，且它盖在登录闸门之上 */
  out.first = await page.evaluate(() => {
    const gate = document.getElementById('termsGate');
    const accept = document.getElementById('termsAccept');
    const body = document.getElementById('termsBody');

    return {
      visible: !!gate && !gate.hidden,
      zIndex: gate ? Number(getComputedStyle(gate).zIndex) : 0,
      /* 正文是从页脚克隆的，应该有若干条目 */
      itemCount: body ? body.querySelectorAll('.disclaimer-list li').length : 0,
      /* 同意按钮初始必须是禁用的 */
      acceptDisabled: !!accept && accept.disabled,
      /* 没有「关闭」类的逃生出口 */
      closeButtons: [...(gate?.querySelectorAll('button') || [])]
        .map(b => (b.textContent || '').trim())
        .filter(t => /关闭|取消|稍后|跳过/.test(t)),
      /* 页脚里也确实有一份同样的条款 */
      footerItems: document.querySelectorAll('#disclaimerCol .disclaimer-list li').length,
      /* 页面公示的条款版本，供后续与同意记录比对 */
      version: (document.getElementById('disclaimerVer')?.textContent || '').trim(),
    };
  });

  /* 页面公示版本号，作为「同意记录是否带当前版本」的比对基准 */
  out.pageVersion = out.first?.version || '';

  /* ② 点「不同意」：闸门不该消失 */
  await page.evaluate(() => document.getElementById('termsDecline')?.click());
  await sleep(300);

  out.declined = await page.evaluate(() => {
    const gate = document.getElementById('termsGate');
    return {
      stillVisible: !!gate && !gate.hidden,
      tip: (document.getElementById('termsTip')?.textContent || '').trim(),
      warned: document.getElementById('termsTip')?.classList.contains('is-warn'),
    };
  });

  /* ③ 勾选后同意按钮解锁 */
  await page.evaluate(() => {
    const cb = document.getElementById('termsAgree');
    cb.checked = true;
    cb.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await sleep(200);

  out.afterCheck = await page.evaluate(() => ({
    acceptDisabled: document.getElementById('termsAccept')?.disabled,
  }));

  /* ④ 点同意：闸门关闭并写入记录 */
  await page.evaluate(() => document.getElementById('termsAccept')?.click());
  await sleep(600);

  out.accepted = await page.evaluate(() => {
    const gate = document.getElementById('termsGate');
    let rec = null;
    try { rec = JSON.parse(localStorage.getItem('pyexam:terms') || 'null'); } catch { rec = null; }
    return {
      hidden: !!gate && gate.hidden,
      version: rec?.version || '',
      hasTimestamp: Number(rec?.at) > 0,
      bodyUnlocked: !document.body.classList.contains('terms-open'),
    };
  });

  /* ⑤ 刷新：不该再问一次 */
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(2000);

  out.reloaded = await page.evaluate(() => {
    const gate = document.getElementById('termsGate');
    return { hidden: !!gate && gate.hidden };
  });
} catch (e) {
  out.fatal = e.message;
} finally {
  try { if (browser) await browser.close(); } catch { /* 忽略 */ }
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

out.verdict = {
  /* 首次访问就拦住 */
  gateOnFirstVisit: out.first?.visible === true,

  /* 压在登录闸门（100）之上，否则会先要求登录再谈条款 */
  aboveAuthGate: (out.first?.zIndex ?? 0) > 100,

  /* 条款正文不是空壳 */
  hasClauses: (out.first?.itemCount ?? 0) >= 9,
  footerAlsoHasClauses: (out.first?.footerItems ?? 0) >= 9,

  /* 同意按钮默认禁用 —— 必须主动勾选 */
  acceptStartsDisabled: out.first?.acceptDisabled === true,
  acceptUnlocksAfterCheck: out.afterCheck?.acceptDisabled === false,

  /* 不同意：闸门不消失，并给出说明 */
  declineKeepsGate: out.declined?.stillVisible === true,
  declineExplains: /无法使用/.test(out.declined?.tip || ''),

  /* 同意：关闭 + 留下带版本号和时间的记录 */
  acceptCloses: out.accepted?.hidden === true,
  /*
   * 版本号跟着声明一起走 —— 改了条款就要涨，否则用户不会被要求重新同意。
   *
   * 判据不写死具体版本：从页脚的 #disclaimerVer 读出当前版本，
   * 与同意记录里的版本比对。这样调整条款版本只需改 terms.js 与页面，
   * 不必再回来改测试（写死时每升一次版本这条就失败一次）。
   */
  recordsVersion: !!out.pageVersion
    && out.accepted?.version === out.pageVersion,
  recordsTimestamp: out.accepted?.hasTimestamp === true,
  unlocksScroll: out.accepted?.bodyUnlocked === true,

  /* 刷新后不再打扰 */
  persistsAcrossReload: out.reloaded?.hidden === true,
};
out.verdict.allOk = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allOk) process.exitCode = 1;
