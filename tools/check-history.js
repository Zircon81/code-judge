/**
 * 提交历史的端到端链路：判题 → 服务端落库 → 列表出现记录。
 *
 * 这个脚本原本还覆盖「看源码 / 载入 / 删除」，但那三项已由
 * check-history-ui.js 和 check-history-fold.js 分别验证，重复且更脆弱
 * （按钮文案一改就失效）。这里只留最关键的一条：判完题，记录真的存在。
 *
 * 修过的两个坑：
 *
 *   ① 原先提交的代码是 `n = int(input())`，用例有标准输入而这里没给，
 *      运行时 EOFError，判题永远等不到终态，60 秒后超时。
 *   ② 超时抛错后 catch 只打印不重抛，finally 也没关浏览器 ——
 *      Puppeteer 进程还活着，Node 不退出，表现为「跑三分钟没输出」。
 *
 * 现在：代码不读输入、判据只看「判题结束」、browser 提到外层并在
 * finally 里一定关闭。
 *
 * 用法：node tools/check-history.js
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (4571);
const BASE = 'http://127.0.0.1:' + PORT;
const requireHere = createRequire(import.meta.url);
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

const puppeteer = requireHere('puppeteer');
let browser = null;
let page = null;

try {
  for (let i = 0; i < 140; i++) {
    await sleep(300);
    if (/机考训练 IDE/.test(log)) break;
  }
  await sleep(1200);

  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu', '--mute-audio'] });
  page = await browser.newPage();
  await page.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  await page.setViewport({ width: 1320, height: 1000 });

  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => {
    if (m.type() === 'error' && !m.text().includes('favicon')) errors.push('console: ' + m.text());
  });
  page.on('dialog', d => d.accept());

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);

  // 历史按用户隔离，先登录
  await page.click('#tabRegister');
  await sleep(200);
  await page.type('#authUser', 'stu_hist');
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');
  await sleep(7500);

  await page.waitForFunction(
    () => document.querySelectorAll('#qSelect option').length > 0,
    { timeout: 15000 },
  );

  const out = {};

  /*
   * 提交一段能跑完、但不读标准输入的错误答案。
   *
   * 这里验的是「记录有没有产生」，和答对与否无关；
   * 用 input() 会因没有标准输入而阻塞，是之前卡死的根因。
   */
  const marker = '# HISTORY-MARK ' + Date.now();
  await page.evaluate(m => {
    const el = document.getElementById('source');
    el.value = m + '\nprint(0)';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, marker);

  await page.click('#judgeBtn');

  // 等判题进入终态（通过 或 未通过都算结束），不要求必须通过
  await page.waitForFunction(() => {
    const s = document.getElementById('stateBadge')?.textContent || '';
    return /组通过|全部通过|未通过|错误|超时/.test(s);
  }, { timeout: 60000 });

  out.state = await page.evaluate(() => document.getElementById('stateBadge').textContent);

  // 刷新历史
  await page.click('#refreshHistory');
  await page.waitForFunction(
    () => document.querySelectorAll('#historyList .history-row').length > 0,
    { timeout: 15000 },
  );

  out.list = await page.evaluate(() => ({
    rows: document.querySelectorAll('#historyList .history-row').length,
    metric: document.getElementById('historyMetric').textContent,
    tools: Array.from(document.querySelectorAll('#historyList .history-row .tiny'))
      .map(b => b.textContent).slice(0, 3),
  }));

  /*
   * 服务端确实落了盘。
   *
   * 注意要带 Authorization：登录接口返回的是 token（Set-Cookie 是清 cookie），
   * 裸 fetch 不带 token 会直接 401 —— 这不是产品缺陷，是访问方式不对。
   * 之前 verify.js 里那条 401 就是这么来的。
   */
  out.serverRecords = await page.evaluate(async () => {
    // token 存在 sessionStorage 的 pyexam_token（见 public/js/api.js），
    // 不是 localStorage —— 读错位置会直接 401。
    const token = sessionStorage.getItem('pyexam_token') || '';

    // 路径是 /api/submissions（服务端 route === 'submissions'），
    // 写成 /api/history 会 404
    const r = await fetch('/api/submissions', {
      headers: token ? { Authorization: 'Bearer ' + token } : {},
    });
    if (!r.ok) return 'HTTP ' + r.status + '（token ' + (token ? '有' : '无') + '）';

    const d = await r.json();
    if (Array.isArray(d)) return d.length;
    if (Array.isArray(d?.records)) return d.records.length;
    return JSON.stringify(d).slice(0, 60);
  });

  out.errors = errors;
  out.marker = marker;
  console.log(JSON.stringify(out, null, 1));
} catch (e) {
  console.error('CHECK FAIL:', e.message);

  // 把页面当前状态打出来 —— 只说 "Waiting failed" 根本没法定位
  try {
    if (page) {
      const state = await page.evaluate(() => ({
        stateBadge: document.getElementById('stateBadge')?.textContent || '(无)',
        historyRows: document.querySelectorAll('#historyList .history-row').length,
        historyMetric: document.getElementById('historyMetric')?.textContent || '(无)',
        firstRow: (document.querySelector('#historyList .history-row')?.textContent || '').slice(0, 60),
      }));
      console.error('页面状态: ' + JSON.stringify(state));
    }
  } catch { /* 诊断失败就算了 */ }

  console.error(log.split('\n').slice(-8).join('\n'));
  process.exitCode = 1;
} finally {
  // 浏览器必须关：不关的话 Puppeteer 进程还在，Node 不退出
  if (browser) await browser.close().catch(() => {});
  try { child.kill(); } catch { /* 已退出 */ }
  await sleep(400);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}
