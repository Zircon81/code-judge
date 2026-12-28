/**
 * 后台发布考试界面：专题勾选 → 发布 → 列表出现 → 删除。
 * 用法：node tools/check-publish-ui.js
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
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5031);
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'test-admin-pass';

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

await rm(DATA_TEST, { recursive: true, force: true });

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: PASS, PYEXAM_DATA_DIR: DATA_TEST,
  },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

const sleep = ms => new Promise(r => setTimeout(r, ms));
const out = {};
const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu', '--mute-audio'] });

try {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    if (/机考训练/.test(log)) break;
    if (child.exitCode !== null) break;
  }
  await sleep(700);

  const page = await browser.newPage();
  await page.setViewport({width:1440,height:940});
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !m.text().includes('favicon')) errors.push('console: ' + m.text()); });
  page.on('dialog', d => d.accept());

  await page.evaluateOnNewDocument(() => {
    localStorage.setItem('pyexam:terms', JSON.stringify({version:'1.4',at:Date.now()}));
  });
  // 登录
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await page.type('#authUser', 'administrator');
  await page.type('#authPass', PASS);
  await page.click('#authSubmit');
  await sleep(2200);

  // 进后台
  await page.goto(BASE + '/admin.html#publish', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelectorAll('#newExamScope .q-cb').length > 0,
    { timeout: 20000 });
  await sleep(600);

  out.form = await page.evaluate(() => ({
    scopeCount: document.querySelectorAll('#newExamScope .q-cb').length,
    topics: [...document.querySelectorAll('#newExamScope .scope-name')].map(s => s.textContent),
    topicCount: document.querySelectorAll('#newExamScope .topic-cb').length,
    startValue: document.getElementById('newExamStart').value,
    hasPublishBtn: !!document.getElementById('publishExamBtn'),
    info: document.getElementById('newExamScopeInfo').textContent,
  }));

  // 折叠/展开：点名称应收起题目列表，且不影响勾选
  out.collapse = await page.evaluate(() => {
    const head = document.querySelector('#newExamScope .scope-head');
    const name = head.querySelector('.scope-name');
    const list = document.querySelector('#newExamScope .scope-questions');
    const arrow = head.querySelector('.scope-arrow');

    name.click();
    const collapsed = list.hidden;
    const arrowText = arrow.textContent;
    const expandedAttr = head.getAttribute('aria-expanded');
    const checkedWhileCollapsed = document.querySelectorAll('#newExamScope .q-cb:checked').length;

    name.click();
    return {
      collapsed,
      arrowText,
      expandedAttr,
      checkedWhileCollapsed,
      expandedAgain: !list.hidden,
      finalArrow: arrow.textContent,
    };
  });

  // 点专题勾选框：整组全选
  await page.evaluate(() => {
    const cbs = [...document.querySelectorAll('#newExamScope .topic-cb')];
    cbs[0].click();
    cbs[1].click();
  });
  out.picked = await page.evaluate(() => ({
    info: document.getElementById('newExamScopeInfo').textContent,
    checkedCount: document.querySelectorAll('#newExamScope .q-cb:checked').length,
    topicsChecked: [...document.querySelectorAll('#newExamScope .topic-cb')].filter(c => c.checked).length,
    counters: [...document.querySelectorAll('#newExamScope .scope-count')].slice(0, 2).map(s => s.textContent),
  }));

  // 逐题取消一题：应变成 19 题，且该专题变 indeterminate
  out.afterUncheckOne = await page.evaluate(() => {
    const first = document.querySelector('#newExamScope .q-cb');
    first.click();
    const head = document.querySelector('#newExamScope .topic-cb');
    return {
      info: document.getElementById('newExamScopeInfo').textContent,
      checkedCount: document.querySelectorAll('#newExamScope .q-cb:checked').length,
      headIndeterminate: head.indeterminate,
      headChecked: head.checked,
    };
  });

  // 批量选择已验证。发布流程只跑一道题，避免整批参考解验收超时。
  await page.click('#scopeNoneBtn');
  await page.type('#scopeSearch','b01 两数');
  await page.click('#scopeAllBtn');
  const selected = await page.$$eval('#newExamScope .q-cb:checked', inputs => inputs.map(el => el.value));
  if (selected.length !== 1 || selected[0] !== 'b01') throw new Error('全选匹配项范围错误');
  // 改名字与时长后发布
  await page.evaluate(() => {
    document.getElementById('newExamTitle').value = 'UI 发布测试';
    document.getElementById('newExamDuration').value = '1800000';
  });
  await page.click('#publishExamBtn');
  await page.waitForFunction(() => !document.getElementById('publishExamBtn').disabled, { timeout: 90000 });
  const failure = await page.$eval('#publishStatus', el => el.classList.contains('bad') && el.textContent);
  if (failure) throw new Error(failure);
  await page.click('.nav-item[data-view="exams"]');
  await page.waitForSelector('#examTable tbody tr');

  out.afterPublish = await page.evaluate(() => ({
    statusText: document.getElementById('publishStatus').textContent,
    statusClass: document.getElementById('publishStatus').className,
    rows: [...document.querySelectorAll('#examTable tbody tr')].map(tr =>
      [...tr.children].slice(0, 3).map(td => td.textContent.trim())),
  }));

  // 删除刚发布的（进行中不能删，先收卷）
  await page.evaluate(async () => {
    const rows = [...document.querySelectorAll('#examTable tbody tr')];
    const target = rows.find(r => r.textContent.includes('UI 发布测试'));
    const btns = [...target.querySelectorAll('button')];
    const collect = btns.find(b => b.textContent === '收卷');
    if (collect) collect.click();
  });
  await sleep(2000);

  await page.evaluate(async () => {
    const rows = [...document.querySelectorAll('#examTable tbody tr')];
    const target = rows.find(r => r.textContent.includes('UI 发布测试'));
    if (!target) return;
    const del = [...target.querySelectorAll('button')].find(b => b.textContent === '删除');
    if (del) del.click();
  });
  await sleep(1800);

  out.afterDelete = await page.evaluate(() => ({
    rows: document.querySelectorAll('#examTable tbody tr').length,
    stillThere: [...document.querySelectorAll('#examTable tbody tr')].some(r => r.textContent.includes('UI 发布测试')),
  }));

  out.errors = errors;
} catch (e) {
  out.fatal = e.stack;
  process.exitCode = 1;
} finally {
  await browser.close();
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

console.log(JSON.stringify(out, null, 1));
