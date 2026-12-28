/**
 * 阶段 9.4 附件摘要工作台界面回归（隔离数据 + 无头浏览器，不调用模型）。
 * 验证：摘要区来源附件 / 字符预算 / 状态提示、人工编辑保存与重载可见、
 *       “仅保留摘要”开关与设置持久化、390px 无横向溢出、无页面错误。
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { createRequire } from 'node:module';

const ROOT = process.cwd();
const DATA = mkdtempSync(path.join(tmpdir(), 'judge-summary-ui-'));
const PORT = Number(process.env.PYEXAM_TEST_PORT) || 5499;
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'summary-ui-admin-pass';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const hashOf = text => createHash('sha256').update(String(text)).digest('hex').slice(0, 16);
const now = Date.now();
const mainText = 'def main():\n    print("hi")\n';
const notesText = '笔记正文：二分查找需要注意左右边界。';
const files = [
  { name: 'main.py', format: 'py', kind: 'code', kindLabel: '代码', chars: mainText.length, text: mainText,
    summary: '模型摘要：打印 hi 的示例函数。', summaryHash: hashOf(mainText), summaryTried: true, summaryAttempts: 0,
    summarySource: 'model', summaryUpdatedAt: now - 1000 },
  { name: 'notes.txt', format: 'txt', kind: 'text', kindLabel: '文本', chars: notesText.length, text: notesText,
    summaryTried: false },
  { name: 'legacy.md', format: 'md', kind: 'markdown', kindLabel: 'Markdown', chars: 20, text: 'legacy source text',
    summary: '过期旧摘要', summaryHash: '0000000000000000', summaryTried: true, summaryAttempts: 1, summarySource: 'model' },
];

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
let browser;
try {
  let ready = false;
  for (let i = 0; i < 80; i++) {
    try { const response = await fetch(BASE + '/api/health'); if (response.ok) { ready = true; break; } } catch { /* 等待 */ }
    await sleep(250);
  }
  if (!ready) throw Error('测试服务未就绪：' + serverLog.slice(-600));
  const login = await fetch(BASE + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'administrator', password: PASS }),
  }).then(response => response.json());
  const token = login?.token;
  if (!token) throw Error('管理员登录失败');
  const me = await fetch(BASE + '/api/auth/me', { headers: { Authorization: 'Bearer ' + token } }).then(response => response.json());
  const ownerId = me?.user?.id;
  if (!ownerId) throw Error('无法读取管理员编号');

  writeFileSync(path.join(DATA, 'ai-chats.json'), JSON.stringify([{
    id: 'chat-ui-summary', owner: ownerId, title: '附件摘要测试', titleSource: 'manual', createdAt: now - 5000, updatedAt: now - 1000,
    pinned: false, archived: false, archivedAt: null, summary: '', summaryCount: 0, summaryUpdatedAt: null,
    settings: { task: 'free' },
    messages: [
      { id: 'm-user', role: 'user', text: '请分析附件', at: now - 2000, task: 'free', strength: 'standard', files: JSON.stringify(files) },
      { id: 'm-ai', role: 'assistant', text: '已收到附件。', at: now - 1000, model: 'advanced', strength: 'standard', ms: 200 },
    ],
  }]), 'utf8');

  const requireHere = createRequire(path.join(ROOT, 'tools/x.js'));
  const puppeteer = requireHere('puppeteer');
  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu', '--no-sandbox', '--mute-audio'] });
  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.setViewport({ width: 1440, height: 920 });
  await page.evaluateOnNewDocument(t => {
    try {
      sessionStorage.setItem('pyexam_token', t);
      localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
    } catch { /* 忽略 */ }
  }, token);

  const openSummaryChat = async () => {
    await page.waitForSelector('#openAIHub', { timeout: 20000 });
    await page.evaluate(() => document.getElementById('openAIHub').click());
    await page.waitForSelector('#aiStudio[open]', { timeout: 15000 });
    await page.waitForFunction(() => [...document.querySelectorAll('.studio-topic-main')].some(btn => btn.textContent.includes('附件摘要测试')), { timeout: 20000 });
    await page.evaluate(() => {
      const btn = [...document.querySelectorAll('.studio-topic-main')].find(item => item.textContent.includes('附件摘要测试'));
      btn?.click();
    });
    await page.waitForSelector('#aiStudio .studio-msg-files .studio-msg-file', { timeout: 20000 });
  };

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await openSummaryChat();

  const filesText = await page.evaluate(() => document.querySelector('#aiStudio .studio-msg-files').innerText);
  check('摘要区展示来源附件与字符预算', filesText.includes('来源附件：main.py') && filesText.includes('摘要 17/300 字')
    && filesText.includes('来源附件：notes.txt') && filesText.includes('摘要 0/300 字')
    && filesText.includes('来源附件：legacy.md'));
  check('摘要区展示模型生成 / 失效 / 未生成状态', filesText.includes('模型生成') && filesText.includes('摘要已失效，待重算')
    && filesText.includes('尚未生成摘要') && filesText.includes('回退原文前 600 字摘录') && filesText.includes('原文已保留'));
  check('失效摘要不展示旧内容', !filesText.includes('过期旧摘要'));

  // 人工编辑 main.py 摘要
  await page.evaluate(() => {
    const row = [...document.querySelectorAll('.studio-msg-file')].find(item => item.innerText.includes('main.py'));
    const button = row && [...row.querySelectorAll('button')].find(item => item.textContent.trim() === '编辑');
    button?.click();
  });
  await page.waitForSelector('.studio-msg-file-editor', { timeout: 10000 });
  const editorLimit = await page.evaluate(() => document.querySelector('.studio-msg-file-editor').maxLength);
  check('编辑器限制 300 字', editorLimit === 300, String(editorLimit));
  const editedText = '人工编辑摘要：main.py 读取输入并打印问候语。';
  await page.evaluate(value => {
    const editor = document.querySelector('.studio-msg-file-editor');
    editor.value = value;
    editor.dispatchEvent(new Event('input', { bubbles: true }));
  }, editedText);
  const counterText = await page.evaluate(() => document.querySelector('.studio-msg-file-counter')?.textContent || '');
  check('编辑字数实时计数', counterText.startsWith(String(editedText.length) + '/300'), counterText);
  await page.evaluate(() => {
    const button = [...document.querySelectorAll('.studio-msg-file-edit-actions button')].find(item => item.textContent.trim() === '保存摘要');
    button?.click();
  });
  await page.waitForFunction(value => {
    const row = [...document.querySelectorAll('.studio-msg-file')].find(item => item.innerText.includes('main.py'));
    return row && row.innerText.includes(value) && row.innerText.includes('人工编辑');
  }, { timeout: 20000 }, editedText);
  check('保存后列表与状态更新为人工编辑', (await page.evaluate(() => document.getElementById('studioStatus').textContent)).includes('已保存'));

  // 重载页面后仍可见编辑后的摘要
  await page.reload({ waitUntil: 'domcontentloaded' });
  await openSummaryChat();
  const reloadedText = await page.evaluate(() => document.querySelector('#aiStudio .studio-msg-files').innerText);
  check('消息重载后编辑摘要仍可见', reloadedText.includes(editedText) && reloadedText.includes('人工编辑'));

  // “仅保留摘要”开关与持久化
  const checkedDefault = await page.evaluate(() => document.getElementById('studioSummaryOnly').checked);
  check('仅保留摘要默认开启', checkedDefault === true);
  await page.evaluate(() => {
    const box = document.getElementById('studioSummaryOnly');
    box.checked = false;
    box.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.waitForFunction(() => document.getElementById('studioStatus').textContent.includes('同时带入附件摘要与原文摘录'), { timeout: 10000 });
  const settingsAfter = await fetch(BASE + '/api/chat', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify({ action: 'get', id: 'chat-ui-summary' }),
  }).then(response => response.json());
  check('关闭仅保留摘要写入话题设置', settingsAfter?.chat?.settings?.summaryOnly === false);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await openSummaryChat();
  check('重载后仅保留摘要开关保持关闭', await page.evaluate(() => document.getElementById('studioSummaryOnly').checked === false));

  // 摘要以密文落盘且原文保留
  const rawRows = JSON.parse(readFileSync(path.join(DATA, 'ai-chats.json'), 'utf8'));
  const rawMsg = rawRows[0].messages.find(message => message.id === 'm-user');
  check('消息附件与摘要仍为密文存储', typeof rawMsg.files === 'string' && rawMsg.files.startsWith('enc:'));

  // 390px 布局检查
  await page.setViewport({ width: 390, height: 844 });
  await page.evaluate(() => {
    const box = document.querySelector('#aiStudio .studio-msg-files');
    if (box) box.open = true;
  });
  await sleep(400);
  const mobile = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    studioOverflow: document.querySelector('#aiStudio')?.scrollWidth - document.querySelector('#aiStudio')?.clientWidth,
  }));
  check('390px 无横向溢出', mobile.overflow <= 1 && mobile.studioOverflow <= 1, JSON.stringify(mobile));
  check('浏览器无页面错误', pageErrors.length === 0, pageErrors.join(' | '));
} catch (error) {
  failed.push(error.message || String(error));
  console.error('附件摘要 UI 回归异常：', error);
} finally {
  try { await browser?.close(); } catch { /* 忽略 */ }
  try { child.kill(); } catch { /* 忽略 */ }
  await sleep(400);
  try { rmSync(DATA, { recursive: true, force: true }); } catch { /* 忽略 */ }
}

if (failed.length) {
  process.exitCode = 1;
  console.error(`\n附件摘要 UI 回归失败 ${failed.length} 项：${failed.join('；')}`);
} else {
  console.log(`\n附件摘要 UI 回归通过：${passed} 项断言`);
}
