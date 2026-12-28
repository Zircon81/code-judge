/**
 * 验证判题反馈：
 *   ① 公开样例失败时给「输入 / 期望 / 实际」并可展开对比
 *   ② 隐藏测试失败时只给结论与差异位置，不下发输入与期望
 *   ③ traceback 的行号被解析出来并在编辑器里标红
 * 用法：node tools/check-feedback.js
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { rm } from 'node:fs/promises';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (Number(process.env.FEEDBACK_PORT || 4598));
const BASE = 'http://127.0.0.1:' + PORT;

const requireHere = createRequire(import.meta.url);
let puppeteer = null;
try { puppeteer = requireHere('puppeteer'); } catch { /* 向上找 */ }
if (!puppeteer) {
  let dir = ROOT;
  for (let i = 0; i < 6 && !puppeteer; i++) {
    dir = path.dirname(dir);
    try { puppeteer = createRequire(path.join(dir, 'package.json'))('puppeteer'); } catch { /* 下一级 */ }
  }
}
if (!puppeteer) throw new Error('未找到 puppeteer');

/*
 * 隔离数据目录：runner 按序号分配，脚本自己负责清空。
 * 之前这里删的是旧的共享 data-test/submissions.json，隔离目录里的
 * 账号会跨轮残留 —— 第二轮起 register 返回 409、拿不到 token、判题 401。
 */
const DATA_DIR = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
await rm(DATA_DIR, { recursive: true, force: true });

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PYEXAM_DATA_DIR: DATA_DIR, ADMIN_PASSWORD: 'test-admin-pass', PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1' },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let browser = null;

async function main() {
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { }
  }

  const out = {};

  /*
   * 先登录。
   *
   * /api/judge 需要身份（未登录返回 401 的 {error}），
   * 而认证已经从 Cookie 改成 Bearer token ——
   * 之前这里直接打接口，拿到的是 401 对象，
   * 于是 bad.cases 是 undefined，报 "Cannot read properties of undefined"。
   */
  const reg = await (await fetch(BASE + '/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'stu_feedback', password: 'pass1234' }),
  })).json();

  const authHeaders = {
    'Content-Type': 'application/json',
    ...(reg.token ? { Authorization: 'Bearer ' + reg.token } : {}),
  };

  // 后端契约：直接用 API 看字段
  const bad = await (await fetch(BASE + '/api/judge', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ questionId: 'b01', code: 'print(0)' }),
  })).json();

  if (!Array.isArray(bad.cases)) {
    out.fatal = '判题接口没有返回 cases（' + JSON.stringify(bad).slice(0, 120) + '）';
    console.log(JSON.stringify(out, null, 1));
    return;
  }

  const first = bad.cases[0];
  const second = bad.cases[1];
  out.api = {
    total: bad.cases.length,
    sampleVisible: first.visible,
    sampleHasInput: typeof first.input === 'string',
    sampleHasExpected: typeof first.expected === 'string',
    sampleHasActual: typeof first.stdout === 'string',
    hiddenVisible: second.visible,
    hiddenHasInput: 'input' in second,
    hiddenHasExpected: 'expected' in second,
    hiddenHasActual: 'stdout' in second,
    hiddenFirstDiff: second.firstDiff,
  };

  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu', '--mute-audio'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => {
    if (m.type() !== 'error') return;
    /* favicon 等资源 404 与反馈功能无关，不计入页面异常 */
    if (m.text().includes('404')) return;
    errors.push('console: ' + m.text());
  });

  /*
   * 条款闸门盖在登录卡片之上；同时把注册拿到的 Bearer token 直接塞进
   * sessionStorage —— 否则页面停在登录态，题号下拉永远是空的，用例卡死。
   */
  await page.evaluateOnNewDocument(token => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
    sessionStorage.setItem('pyexam_token', token);
  }, reg.token);
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelectorAll('#qSelect option').length > 0, { timeout: 15000 });

  // 界面：提交错误答案
  // 上面刚用同一账号对 b01 判过一次，浏览器里再交会撞 5 秒同题冷却，先等过去
  await sleep(5400);
  await page.evaluate(() => {
    const el = document.getElementById('source');
    el.value = 'print(0)';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.click('#judgeBtn');
  await page.waitForFunction(() => document.querySelectorAll('#results .test').length > 1, { timeout: 60000 });

  out.uiRows = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('#results .case-item'));
    return rows.slice(0, 3).map(w => ({
      text: w.querySelector('.test span')?.textContent,
      hasToggle: !!Array.from(w.querySelectorAll('button')).find(b => b.textContent === '对比'),
      hasDiff: !!w.querySelector('.case-diff'),
      diffText: w.querySelector('.case-diff')?.textContent || null,
      detailHidden: w.querySelector('.case-detail')?.hidden ?? null,
    }));
  });

  // 展开公开样例的对比
  out.expanded = await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('#results button')).find(b => b.textContent === '对比');
    if (!btn) return { error: '找不到对比按钮' };
    btn.click();
    const detail = document.querySelector('#results .case-detail');
    const cells = Array.from(detail.querySelectorAll('.label')).map(l => l.textContent);
    const values = Array.from(detail.querySelectorAll('.case-log')).map(p => p.textContent.slice(0, 40));
    return { hidden: detail.hidden, cells, values, btnNow: btn.textContent };
  });

  // 错误行标记
  await page.evaluate(() => {
    const el = document.getElementById('source');
    el.value = 'a = 1\nb = 2\nprint(a / 0)\n';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.click('#runBtn');
  await page.waitForFunction(() => {
    const t = document.getElementById('stderr').textContent;
    return t.includes('Traceback') || t.includes('ZeroDivision');
  }, { timeout: 30000 });
  await sleep(300);

  out.errorLine = await page.evaluate(() => {
    const mark = document.querySelector('.error-line');
    return {
      display: getComputedStyle(mark).display,
      top: mark.style.top,
      stderrHasLine3: document.getElementById('stderr').textContent.includes('line 3'),
    };
  });

  // 正确代码不应留下错误行
  await page.evaluate(() => {
    const el = document.getElementById('source');
    el.value = 'print(1)';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.click('#runBtn');
  await page.waitForFunction(() => document.getElementById('exitCode').textContent === '0', { timeout: 20000 });
  await sleep(300);
  out.errorCleared = await page.evaluate(() => getComputedStyle(document.querySelector('.error-line')).display);

  // 当前行高亮
  out.activeLine = await page.evaluate(() => {
    const mark = document.querySelector('.active-line');
    return { exists: !!mark, top: mark?.style.top, visible: getComputedStyle(mark).display !== 'none' };
  });

  out.errors = errors;

  out.verdict = {
    hiddenTestsNotLeaked: out.api?.sampleVisible === true
      && out.api?.hiddenVisible === false
      && out.api?.hiddenHasInput === false
      && out.api?.hiddenHasExpected === false,
    publicSampleShown: out.api?.sampleHasInput === true
      && out.api?.sampleHasExpected === true
      && out.api?.sampleHasActual === true,
    toggleOnlyOnPublic: out.uiRows?.[0]?.hasToggle === true
      && out.uiRows?.[1]?.hasToggle === false,
    diffExpands: out.expanded?.hidden === false
      && (out.expanded?.cells || []).includes('输入')
      && (out.expanded?.values || []).some(v => typeof v === 'string' && v.trim()),
    tracebackLineParsed: out.errorLine?.stderrHasLine3 === true,
    activeLineVisible: out.activeLine?.visible === true,
    noPageErrors: (out.errors || []).length === 0,
    noFatal: !out.fatal,
  };
  out.verdict.allPass = Object.values(out.verdict).every(Boolean);

  console.log(JSON.stringify(out, null, 1));
  if (!out.verdict.allPass) process.exitCode = 1;
}

try {
  await main();
} catch (e) {
  console.error('FAIL:', e.message);
  console.error(log.split('\n').slice(-10).join('\n'));
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  child.kill();
}
