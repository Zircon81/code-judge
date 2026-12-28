/**
 * 端到端验证：起服务 → 用真实浏览器走一遍完整流程。
 * 用法：node tools/verify.js
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { ensureLogin } from './_login.js';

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
  env: { ...process.env, PYEXAM_DATA_DIR: path.join(ROOT, 'data-test'), ADMIN_PASSWORD: 'test-admin-pass', PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1' },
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

async function main() {
  const health = await waitServer();
  const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu', '--mute-audio'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 1000 });

  const errors = [];
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !m.text().includes('favicon')) errors.push('console: ' + m.text()); });

  const out = { health: { python: health.python, questions: health.questions } };

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  // 有账号体系后，未登录时页面停在登录闸门，题目下拉永远是空的
  await ensureLogin(page);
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
    return s.includes('Accepted') || s.includes('通过');
  }, { timeout: 60000 });

  out.judge = await page.evaluate(() => ({
    state: document.getElementById('stateBadge').textContent,
    summary: document.querySelector('#results strong')?.textContent,
    rows: document.querySelectorAll('#results .test').length,
    passRows: document.querySelectorAll('#results .pass').length,
    source: document.getElementById('judgeSource').textContent,
    progress: document.getElementById('progressBar').style.width,
    firstOption: document.getElementById('qSelect').options[0].textContent,
  }));

  // 切到下一题再切回，草稿应保留
  await page.click('#nextBtn');
  await page.waitForFunction(() => document.getElementById('qTitle').textContent !== '', { timeout: 5000 });
  const secondTitle = await page.$eval('#qTitle', el => el.textContent);

  await page.click('#prevBtn');
  await page.waitForFunction(() => document.getElementById('qSelect').value === '0', { timeout: 5000 });
  out.draftKept = await page.$eval('#source', el => el.value.includes('a + b'));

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

  // 历史
  await page.click('#refreshHistory');
  await sleep(1200);
  out.history = await page.evaluate(() => ({
    metric: document.getElementById('historyMetric').textContent,
    rows: document.querySelectorAll('#historyList .history-row').length,
  }));

  // 错误代码应判 WA/RE
  // 上一轮判题后界面自动切到了「结果」页签，编辑器被隐藏，判题按钮点不到。
  // 先切回「代码」再改代码、再判 —— 这也是真实用户的操作顺序。
  await page.evaluate(() => {
    const tab = document.querySelector('.work-tab[data-work="code"]');
    if (tab) tab.click();
  });
  await sleep(300);

  await page.evaluate(() => {
    document.getElementById('source').value = 'print(0)';
    document.getElementById('source').dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.click('#judgeBtn');
  await page.waitForFunction(() => {
    const s = document.getElementById('stateBadge').textContent;
    return s.includes('通过') && !s.includes('Accepted');
  }, { timeout: 60000 });
  out.wrong = await page.evaluate(() => ({
    state: document.getElementById('stateBadge').textContent,
    failRows: document.querySelectorAll('#results .fail').length,
  }));

  // 刷新后草稿应恢复
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelectorAll('#qSelect option').length > 0, { timeout: 15000 });
  out.afterReload = await page.evaluate(() => ({
    value: document.getElementById('source').value,
    solvedMark: document.getElementById('qSelect').options[0].textContent.startsWith('✓'),
  }));

  out.errors = errors;
  console.log(JSON.stringify(out, null, 1));

  await browser.close();
  return errors.length ? 1 : 0;
}

let code = 1;
try {
  code = await main();
} catch (e) {
  console.error('VERIFY FAIL:', e.message);
  console.error(serverLog.split('\n').slice(-12).join('\n'));
} finally {
  child.kill();
}
process.exit(code);
