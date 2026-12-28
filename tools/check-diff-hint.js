/**
 * 「第 N 个字符起不同」只在答案错误时出现。
 *
 * 背景：这个提示原本对所有未通过的用例都下发，于是运行错误也会显示
 * 「第 1 个字符起不同」—— 可程序是崩的，输出压根不是答案，
 * 拿它跟期望值比字符毫无意义，只会把人往「格式对不对」上引。
 *
 * 这里造两种提交：
 *   · 抛异常       → 每个点都是 RE，不应出现字符差异提示
 *   · 输出错值     → 每个点都是 WA，隐藏点应出现字符差异提示
 *
 * 用法：node tools/check-diff-hint.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (6031);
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
  await page.type('#authUser', 'stu_diff');
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');
  await sleep(7500);

  /** 提交一段代码，等到判题结束。 */
  const submit = async code => {
    await page.evaluate(c => {
      const el = document.getElementById('source');
      el.value = c;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }, code);

    /*
     * 用 evaluate 直接点，不用 page.click：
     * 判题结束后按钮可能被状态条或滚动位置挡住，
     * page.click 会因为「不可点击」直接抛错。
     */
    await page.evaluate(() => document.getElementById('judgeBtn').click());

    await page.waitForFunction(() => {
      const s = document.getElementById('stateBadge')?.textContent || '';
      return /组通过|全部通过|错误|超时/.test(s);
    }, { timeout: 60000 });
    await sleep(700);
  };

  /** 读结果区每个测试点的状态与是否带字符差异提示。 */
  const readCases = async () => page.evaluate(() => (
    Array.from(document.querySelectorAll('#results .case-item')).map(item => {
      const row = item.querySelector('.test');
      const statusEl = row?.querySelector('.pass, .fail');
      const diff = row?.querySelector('.case-diff');
      return {
        label: row?.querySelector('span')?.textContent || '',
        status: statusEl?.textContent?.trim() || '',
        hasDiff: !!diff,
        diffText: diff?.textContent || '',
      };
    })
  ));

  /* ---- ① 运行错误：不该出现字符差异提示 ---- */
  await submit('raise RuntimeError("boom")');
  out.re = {
    state: await page.evaluate(() => document.getElementById('stateBadge')?.textContent),
    cases: await readCases(),
  };

  /* ---- ② 答案错误：隐藏点应出现提示 ---- */
  await sleep(5500); // 等待同题提交冷却窗口结束。
  await submit('print(999)');
  out.wa = {
    state: await page.evaluate(() => document.getElementById('stateBadge')?.textContent),
    cases: await readCases(),
  };

  /* ---- 断言 ---- */

  const reCases = out.re.cases;
  const waCases = out.wa.cases;

  /*
   * 「第 N 个字符起不同」已经完全移除 —— 不分状态、不分公开还是隐藏。
   *
   * 之前的断言是「答案错误时隐藏用例应该有提示」，
   * 现在反过来了：任何用例都不该出现这段文字。
   */
  const allCases = [...reCases, ...waCases];
  const noDiffAnywhere = allCases.every(c => !c.hasDiff);

  out.verdict = {
    noDiffAnywhere,
    // 全部 RE
    reAllErrors: reCases.length > 0 && reCases.every(c => c.status === '运行错误'),
    // RE 时一个提示都没有
    reNoDiff: reCases.every(c => !c.hasDiff),
    // WA 时隐藏点有提示（第 2 个点起）
    // WA 时公开样例仍走「对比」而不是这个提示
    waPublicNoDiff: waCases[0] ? !waCases[0].hasDiff : false,
  };
  out.verdict.allOk = out.verdict.noDiffAnywhere
    && out.verdict.reAllErrors
    && out.verdict.reNoDiff
    && out.verdict.waPublicNoDiff;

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
