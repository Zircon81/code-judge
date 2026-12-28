/**
 * 管理后台独立「知识库」视图回归（隔离数据 + 无头浏览器）。
 * 验证：侧边栏入口、视图与列表可见、编辑更新版本、版本查看 / 回滚、撤回 / 恢复、
 *       知识问答页签、1440px 与 390px 无横向溢出、无页面错误。
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { SEEDS, SEED_VERSION } from '../server/knowledge-seed.js';

const ROOT = process.cwd();
const DATA = mkdtempSync(path.join(tmpdir(), 'judge-kb-admin-'));
const PORT = Number(process.env.PYEXAM_TEST_PORT) || 5496;
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'kb-admin-ui-pass';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const now = Date.now();
const legacyText = '旧版共享讲义：二分查找与边界处理。';
const c1Text = '高一 1 班专题讲义：动态规划入门与状态转移。';

writeFileSync(path.join(DATA, 'knowledge-seeds.json'), JSON.stringify({ version: SEED_VERSION, removed: SEEDS.map(seed => seed.id) }));
writeFileSync(path.join(DATA, 'classes.json'), JSON.stringify([
  { id: 'c1', name: '高一 1 班', members: [], createdAt: 1 },
  { id: 'c2', name: '高一 2 班', members: [], createdAt: 2 },
]));
writeFileSync(path.join(DATA, 'knowledge.json'), JSON.stringify([
  { id: 'doc-legacy', owner: 'administrator', title: '旧版全校讲义', shared: true, category: '课程讲义',
    createdAt: now - 5000, updatedAt: now - 4000, embedding: 'qwen3-embedding-0.6b-int8-v2',
    content: legacyText, chunks: [{ text: legacyText, vector: '' }] },
  { id: 'doc-c1', owner: 'administrator', title: '高一 1 班专题讲义', shared: true, category: '课程讲义',
    term: '2026-2027-2', scope: 'classes', classIds: ['c1'], status: 'active', version: 2,
    createdAt: now - 3000, updatedAt: now - 2000, embedding: 'qwen3-embedding-0.6b-int8-v2',
    content: c1Text, chunks: [{ text: c1Text, vector: '' }],
    history: [{ version: 1, at: now - 3000, actor: 'administrator', title: '高一 1 班专题讲义',
      category: '课程讲义', term: '2026-2027-1', scope: 'classes', classIds: ['c1'], shared: true, content: c1Text }] },
  { id: 'doc-withdrawn', owner: 'administrator', title: '已撤回讲义', shared: true, category: '课程讲义',
    term: '2026-2027-1', scope: 'school', classIds: [], status: 'withdrawn', withdrawnAt: now - 1500,
    version: 1, createdAt: now - 2500, updatedAt: now - 1500, embedding: 'qwen3-embedding-0.6b-int8-v2',
    content: '撤回前内容', chunks: [{ text: '撤回前内容', vector: '' }] },
]));

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: PASS, PYEXAM_DATA_DIR: DATA, PYEXAM_TEST_MODE: '1', PYEXAM_AI_WARMUP: '0', PYEXAM_DISABLE_DOCKER: '1' },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let serverLog = '';
child.stdout.on('data', chunk => { serverLog += chunk; });
child.stderr.on('data', chunk => { serverLog += chunk; });

let passed = 0;
const failed = [];
const check = (name, cond, detail = '') => {
  if (cond) { passed += 1; console.log('  ✓ ' + name); }
  else { failed.push(name + (detail ? ' — ' + detail : '')); console.error('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
};
const rowAction = (page, label) => page.evaluate(label => {
  const rows = [...document.querySelectorAll('#kbAList .kb-admin-doc')];
  const row = rows.find(item => item.querySelector('strong')?.textContent === '高一 1 班专题讲义');
  const button = row && [...row.querySelectorAll('button')].find(btn => btn.textContent.trim() === label);
  if (!button) return false;
  button.click();
  return true;
}, label);

let browser;
try {
  let ready = false;
  for (let i = 0; i < 80; i++) {
    try { const response = await fetch(BASE + '/api/health'); if (response.ok) { ready = true; break; } } catch { /* 等待启动 */ }
    await sleep(250);
  }
  if (!ready) throw Error('测试服务未就绪：' + serverLog.slice(-600));
  const login = await fetch(BASE + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'administrator', password: PASS }),
  }).then(response => response.json());
  if (!login?.token) throw Error('管理员登录失败');

  const requireHere = createRequire(path.join(ROOT, 'tools/x.js'));
  const puppeteer = requireHere('puppeteer');
  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu', '--no-sandbox', '--mute-audio'] });
  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('dialog', dialog => dialog.accept().catch(() => {}));
  await page.setViewport({ width: 1440, height: 920 });
  await page.evaluateOnNewDocument(token => { try { sessionStorage.setItem('pyexam_token', token); } catch { /* 忽略 */ } }, login.token);
  await page.goto(BASE + '/admin.html#knowledge', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.nav-item[data-view="knowledge"]', { timeout: 20000 });
  await page.waitForFunction(() => {
    const view = document.querySelector('section[data-view="knowledge"]');
    return view && !view.hidden && document.querySelectorAll('#kbAList .kb-admin-doc').length >= 3;
  }, { timeout: 25000 });
  check('侧边栏显示「知识库」入口', await page.evaluate(() => document.querySelector('.nav-item[data-view="knowledge"]')?.textContent.trim() === '知识库'));
  check('后台知识库视图直接可见', await page.evaluate(() => document.querySelector('section[data-view="knowledge"] .card-head strong')?.textContent.trim() === '知识库'));

  const listText = await page.evaluate(() => document.getElementById('kbAList').innerText);
  check('列表展示资料与元信息', listText.includes('旧版全校讲义') && listText.includes('高一 1 班专题讲义')
    && listText.includes('指定班级：高一 1 班') && listText.includes('学期 2026-2027-2') && listText.includes('v2')
    && listText.includes('已撤回讲义') && listText.includes('已撤回'));

  check('点击资料编辑', await rowAction(page, '编辑'));
  await page.waitForFunction(() => document.getElementById('kbATitle')?.value === '高一 1 班专题讲义'
    && [...document.querySelectorAll('#kbAClassPicker input:checked')].some(input => input.value === 'c1'), { timeout: 15000 });
  check('编辑回填学期、范围与适用班级', await page.evaluate(() => document.getElementById('kbATerm').value === '2026-2027-2'
    && document.getElementById('kbAScope').value === 'classes' && document.getElementById('kbAShared').checked));
  await page.evaluate(() => {
    const term = document.getElementById('kbATerm');
    term.value = '2026-2027-3';
    term.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.click('#kbASave');
  await page.waitForFunction(() => {
    const rows = [...document.querySelectorAll('#kbAList .kb-admin-doc')];
    const row = rows.find(item => item.querySelector('strong')?.textContent === '高一 1 班专题讲义');
    return row && row.innerText.includes('学期 2026-2027-3') && row.innerText.includes('v3');
  }, { timeout: 20000 });
  check('后台更新资料版本递增为 v3', true);

  check('打开版本记录', await rowAction(page, '版本记录'));
  await page.waitForSelector('#kbAList .kb-admin-versions .kb-admin-version-row', { timeout: 15000 });
  const versionText = await page.evaluate(() => document.querySelector('#kbAList .kb-admin-versions').innerText);
  check('版本记录列出 v3/v2/v1', versionText.includes('v3（当前）') && versionText.includes('v2') && versionText.includes('v1'));
  await page.evaluate(() => {
    const rows = [...document.querySelectorAll('#kbAList .kb-admin-version-row')];
    const row = rows.find(item => item.innerText.includes('v1'));
    const button = row && [...row.querySelectorAll('button')].find(btn => btn.textContent.trim() === '查看');
    button?.click();
  });
  await page.waitForSelector('#kbAList .kb-admin-version-preview', { timeout: 10000 });
  check('可查看历史版本内容', (await page.evaluate(() => document.querySelector('#kbAList .kb-admin-version-preview').innerText)).includes('2026-2027-1'));
  await page.evaluate(() => {
    const rows = [...document.querySelectorAll('#kbAList .kb-admin-version-row')];
    const row = rows.find(item => item.innerText.includes('v1'));
    const button = row && [...row.querySelectorAll('button')].find(btn => btn.textContent.trim() === '恢复此版本');
    button?.click();
  });
  await page.waitForFunction(() => {
    const rows = [...document.querySelectorAll('#kbAList .kb-admin-doc')];
    const row = rows.find(item => item.querySelector('strong')?.textContent === '高一 1 班专题讲义');
    return row && row.innerText.includes('学期 2026-2027-1') && row.innerText.includes('v4');
  }, { timeout: 20000 });
  check('回滚历史版本生成 v4', true);

  check('点击撤回', await rowAction(page, '撤回'));
  await page.waitForFunction(() => {
    const rows = [...document.querySelectorAll('#kbAList .kb-admin-doc')];
    const row = rows.find(item => item.querySelector('strong')?.textContent === '高一 1 班专题讲义');
    return row && row.innerText.includes('已撤回') && [...row.querySelectorAll('button')].some(btn => btn.textContent.trim() === '恢复');
  }, { timeout: 20000 });
  check('撤回后状态与恢复按钮可见', true);
  check('点击恢复', await rowAction(page, '恢复'));
  await page.waitForFunction(() => {
    const rows = [...document.querySelectorAll('#kbAList .kb-admin-doc')];
    const row = rows.find(item => item.querySelector('strong')?.textContent === '高一 1 班专题讲义');
    return row && !row.innerText.includes('已撤回');
  }, { timeout: 20000 });
  check('恢复后状态正常', true);

  await page.click('#kbATabAsk');
  await page.waitForFunction(() => !document.getElementById('kbAAsk').hidden && document.getElementById('kbAManage').hidden);
  check('知识问答页签与资料筛选可用', await page.evaluate(() => {
    const select = document.getElementById('kbADocument');
    return [...select.options].some(option => option.value === 'doc-c1')
      && !select.querySelector('option[value="doc-withdrawn"]')
      && !!document.getElementById('kbAQuery') && !!document.getElementById('kbAGo');
  }));
  await page.click('#kbATabManage');
  await page.waitForFunction(() => !document.getElementById('kbAManage').hidden);

  await sleep(300);
  const overflow1440 = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check('1440px 无横向溢出', overflow1440 <= 1, String(overflow1440));
  await page.setViewport({ width: 390, height: 844 });
  await sleep(500);
  const mobile = await page.evaluate(() => ({
    pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
    columns: getComputedStyle(document.querySelector('.kb-admin-layout')).gridTemplateColumns.split(' ').length,
  }));
  check('390px 单列且无横向溢出', mobile.pageOverflow <= 1 && mobile.columns === 1, JSON.stringify(mobile));
  check('页面无错误', pageErrors.length === 0, pageErrors.join(' | '));
} catch (error) {
  failed.push(error.message || String(error));
  console.error('后台知识库 UI 回归异常：', error);
} finally {
  try { await browser?.close(); } catch { /* 忽略 */ }
  try { child.kill(); } catch { /* 忽略 */ }
  await sleep(400);
  try { rmSync(DATA, { recursive: true, force: true }); } catch { /* 忽略 */ }
}

if (failed.length) {
  process.exitCode = 1;
  console.error(`\n后台知识库 UI 回归失败 ${failed.length} 项：${failed.join('；')}`);
} else {
  console.log(`\n后台知识库 UI 回归通过：${passed} 项断言`);
}
