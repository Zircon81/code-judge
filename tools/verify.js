/**
 * 端到端验证：起服务 → 用真实浏览器走一遍完整流程。
 * 用法：node tools/verify.js
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { ensureLogin } from './_login.js';
import assert from 'node:assert/strict';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.VERIFY_PORT || 4588);
const BASE = 'http://127.0.0.1:' + PORT;

// 验证脚本是开发工具，不把 puppeteer 写进项目依赖：
// 优先用本目录已装的，否则从当前目录逐级向上找（本项目可能被放进别的仓库里）。
const requireHere = createRequire(import.meta.url);
let puppeteer = null;
try {
  puppeteer = requireHere('puppeteer');
} catch { /* 继续向上找 */ }
if (!puppeteer) {
  let dir = ROOT;
  for (let i = 0; i < 6 && !puppeteer; i++) {
    dir = path.dirname(dir);
    try {
      puppeteer = createRequire(path.join(dir, 'package.json'))('puppeteer');
    } catch { /* 试下一级 */ }
  }
}
if (!puppeteer) throw new Error('未找到 puppeteer：请在本项目或任一上级目录执行 npm i puppeteer');

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env, PYEXAM_TEST_MODE: '1', PYEXAM_DATA_DIR: path.join(ROOT, 'data-test'),
    ADMIN_PASSWORD: 'test-admin-pass', PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});
let serverLog = '';
child.stdout.on('data', d => { serverLog += d; });
child.stderr.on('data', d => { serverLog += d; });

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function waitServer() {
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    try {
      const res = await fetch(BASE + '/api/health');
      if (res.ok) return await res.json();
    } catch { }
    if (child.exitCode !== null) break;
  }
  throw new Error('服务未启动\n' + serverLog);
}

let browser;
let page;
let stage = '启动服务';

async function main() {
  const health = await waitServer();
  stage = '启动浏览器';
  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu', '--mute-audio'] });
  page = await browser.newPage();
  stage = '登录并加载题库';
  await page.setViewport({ width: 1280, height: 1000 });

  const errors = [];
  let checkingAccount = false;
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => {
    if (m.type() !== 'error' || m.text().includes('favicon')) return;
    // 首次运行时 ensureLogin 先试登录，再注册。只有这个探测允许 401。
    if (checkingAccount && m.location().url === BASE + '/api/auth/login' && m.text().includes('401')) return;
    // 判题进度在任务完成后按契约返回 404；在途轮询可能刚好撞上进度记录被删除的窗口。
    if (m.location().url.includes('/api/judge/progress/') && m.text().includes('404')) return;
    errors.push('console: ' + m.text() + ' ' + m.location().url);
  });

  const out = { health: { python: health.python, questions: health.questions } };

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  // 有账号体系后，未登录时页面停在登录闸门，题目下拉永远是空的
  checkingAccount = true;
  await ensureLogin(page);
  checkingAccount = false;
  if (await page.$('#termsGate:not([hidden])')) {
    await page.click('#termsAgree');
    await page.click('#termsAccept');
  }
  await page.waitForFunction(() => document.querySelectorAll('#qSelect option').length > 0, { timeout: 20000 });
  // 高亮走 requestAnimationFrame，等两帧后再断言，否则读到的是渲染前的空节点
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

  out.boot = await page.evaluate(() => ({
    options: document.querySelectorAll('#qSelect option').length,
    title: document.getElementById('qTitle').textContent,
    chapter: document.getElementById('qChapter').textContent,
    sampleOut: document.getElementById('qSampleOut').textContent.slice(0, 20),
    lineNumbers: document.getElementById('lineNumbers').textContent.split('\n').length,
    highlightSpan: document.querySelectorAll('#highlight span').length,
    server: document.getElementById('serverBadge').textContent,
    progressWidth: document.getElementById('progressBar').style.width,
  }));

  stage = '正确代码判题';
  // 第 1 题：写入正确解并判题
  await page.evaluate(() => {
    document.getElementById('source').value =
      'a, b = map(int, input().split())\n' +
      'print(a + b)';
    document.getElementById('source').dispatchEvent(new Event('input', { bubbles: true }));
  });

  await page.click('#judgeBtn');
  await page.waitForFunction(() => {
    const s = document.getElementById('stateBadge').textContent;
    return s === '全部通过';
  }, { timeout: 60000 });
  const nextSubmissionAt = Date.now() + 5000;

  out.judge = await page.evaluate(() => ({
    state: document.getElementById('stateBadge').textContent,
    summary: document.querySelector('#results strong')?.textContent,
    rows: document.querySelectorAll('#results .test').length,
    passRows: document.querySelectorAll('#results .pass').length,
    source: document.getElementById('judgeSource').textContent,
    progress: document.getElementById('progressBar').style.width,
    firstOption: document.getElementById('qSelect').options[0].textContent,
  }));

  assert.ok(out.judge.rows > 0 && out.judge.passRows === out.judge.rows);
  stage = '切题与草稿恢复';
  await page.click('.work-tab[data-work="code"]');
  // 切到下一题再切回，草稿应保留
  await page.click('#nextBtn');
  await page.waitForFunction(title => document.getElementById('qTitle').textContent !== title,
    { timeout: 5000 }, out.boot.title);

  await page.click('#prevBtn');
  await page.waitForFunction(() => document.getElementById('qSelect').value === '0', { timeout: 5000 });
  out.draftKept = await page.$eval('#source', el => el.value.includes('a + b'));

  assert.ok(out.draftKept);
  stage = '样例试运行';
  // 试运行：用样例输入
  await page.click('#restoreBtn');
  await page.click('#runBtn');
  await page.waitForFunction(() => {
    const t = document.getElementById('stdout').textContent;
    return t && t !== '（尚未运行）';
  }, { timeout: 20000 });
  out.run = await page.evaluate(() => ({
    stdout: document.getElementById('stdout').textContent.trim(),
    exit: document.getElementById('exitCode').textContent,
    judgeSource: document.getElementById('judgeSource').textContent,
  }));

  assert.equal(out.run.stdout, out.boot.sampleOut.trim());
  stage = '提交历史';
  // 历史
  await page.click('#refreshHistory');
  await page.waitForSelector('#historyList .history-row', { timeout: 10000 });
  out.history = await page.evaluate(() => ({
    metric: document.getElementById('historyMetric').textContent,
    rows: document.querySelectorAll('#historyList .history-row').length,
  }));

  stage = '错误代码判题';
  // 错误代码应判 WA/RE
  // 上一轮判题后界面自动切到了「结果」页签，编辑器被隐藏，判题按钮点不到。
  // 先切回「代码」再改代码、再判 —— 这也是真实用户的操作顺序。
  await page.click('.work-tab[data-work="code"]');

  await page.evaluate(() => {
    document.getElementById('source').value = 'print(0)';
    document.getElementById('source').dispatchEvent(new Event('input', { bubbles: true }));
  });
  // 普通账号的同题判题有 5 秒冷却，切题和试运行耗时计入间隔。
  await sleep(Math.max(0, nextSubmissionAt - Date.now()));
  await page.click('#judgeBtn');
  await page.waitForFunction(() => {
    const s = document.getElementById('stateBadge').textContent;
    return s.includes('组通过') && document.querySelectorAll('#results .fail').length > 0;
  }, { timeout: 60000 });
  out.wrong = await page.evaluate(() => ({
    state: document.getElementById('stateBadge').textContent,
    failRows: document.querySelectorAll('#results .fail').length,
  }));

  stage = '刷新后恢复草稿';
  // 刷新后草稿应恢复
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#qSelect option:checked')?.textContent.endsWith('已通过')
    && document.getElementById('source').value.trim() === 'print(0)', { timeout: 15000 });
  out.afterReload = await page.evaluate(() => ({
    value: document.getElementById('source').value,
    solvedMark: document.getElementById('qSelect').selectedOptions[0].textContent.endsWith('已通过'),
  }));

  out.errors = errors;
  console.log(JSON.stringify(out, null, 1));

  assert.equal(out.afterReload.value.trim(), 'print(0)');
  assert.ok(out.afterReload.solvedMark);
  return errors.length ? 1 : 0;
}

let code = 1;
try {
  code = await main();
} catch (e) {
  console.error('VERIFY FAIL:', stage, e.message);
  if (page) {
    console.error(await page.evaluate(() => ({
      status: document.getElementById('stateBadge')?.textContent,
      question: document.getElementById('qTitle')?.textContent,
      termsOpen: document.body.classList.contains('terms-open'),
      workView: document.body.dataset.workView,
    })).catch(() => '页面不可用'));
  }
  console.error(serverLog.split('\n').slice(-12).join('\n'));
} finally {
  child.kill();
  await browser?.close();
}
process.exit(code);
