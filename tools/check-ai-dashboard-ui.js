/**
 * 阶段 9.3 看板 2.0 界面与接口回归（隔离数据 + 无头浏览器）。
 * 验证：预警提示、评测批次表、批次对比、导入旧评测报告按钮、导出接口、
 *       批次查询 / 对比 / 导入接口、审计记录、1440px 与 390px 无横向溢出、无页面错误。
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const ROOT = process.cwd();
const DATA = mkdtempSync(path.join(tmpdir(), 'judge-dashboard-ui-'));
const PORT = Number(process.env.PYEXAM_TEST_PORT) || 5498;
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'dash-ui-admin-pass';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const now = Date.now();

writeFileSync(path.join(DATA, 'ai-usage.json'), JSON.stringify({
  days: {
    '2026-12-26': {
      requests: 4, tokens: 420,
      users: { 'u-1': { name: '测试学生', requests: 4, tokens: 420 } },
      tasks: { hint: 4 }, models: { advanced: 4 },
    },
  },
  overrides: { 'u-1': { fiveHourRequests: 100, fiveHourTokens: 1000 } },
  windows: { 'u-1': { fiveHour: { requests: 90, tokens: 500, resetAt: now + 3600000 } } },
}), 'utf8');
writeFileSync(path.join(DATA, 'ai-activity.json'), JSON.stringify([
  { kind: 'assistant', model: 'advanced', modelLabel: 'Qwen3.5-9B', task: 'hint', status: 503, ms: 120, reason: '模型忙', at: now - 500 },
  { kind: 'assistant', model: 'advanced', modelLabel: 'Qwen3.5-9B', task: 'hint', status: 503, ms: 120, reason: '模型忙', at: now - 400 },
  { kind: 'assistant', model: 'advanced', modelLabel: 'Qwen3.5-9B', task: 'report', status: 200, ms: 16000, at: now - 300 },
  { kind: 'coder', model: 'deepseek-coder-v2', modelLabel: 'DeepSeek-Coder-V2-Lite', task: 'complete', status: 200, ms: 900, at: now - 200 },
  { kind: 'assistant', model: 'advanced', modelLabel: 'Qwen3.5-9B', task: 'free', status: 200, ms: 1100, at: now - 100 },
]), 'utf8');
writeFileSync(path.join(DATA, 'ai-eval-batches.json'), JSON.stringify({
  version: 1,
  batches: [
    { id: 'ev-b', at: '2026-12-26T10:00:00.000Z', createdAt: now - 1000, source: 'api', kind: 'benchmark', label: '基准 B', sourceKey: 'ui:b',
      models: [{ model: 'advanced', label: 'Qwen3.5-9B', cases: 29, meanScore: 96, passRate: 0.95, avgMs: 9000 }] },
    { id: 'ev-a', at: '2026-12-25T10:00:00.000Z', createdAt: now - 2000, source: 'api', kind: 'benchmark', label: '基准 A', sourceKey: 'ui:a',
      models: [{ model: 'advanced', label: 'Qwen3.5-9B', cases: 29, meanScore: 90, passRate: 0.8, avgMs: 12000 }] },
  ],
}), 'utf8');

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

  const requireHere = createRequire(path.join(ROOT, 'tools/x.js'));
  const puppeteer = requireHere('puppeteer');
  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu', '--no-sandbox', '--mute-audio'] });
  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.setViewport({ width: 1440, height: 920 });
  await page.evaluateOnNewDocument(t => { try { sessionStorage.setItem('pyexam_token', t); } catch { /* 忽略 */ } }, token);
  await page.goto(BASE + '/admin.html#system', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#aiManagement [data-ai-tab="usage"]', { timeout: 20000 });
  await page.evaluate(() => document.querySelector('#aiManagement [data-ai-tab="usage"]').click());
  await page.waitForSelector('#aiUsage .ai-batch-card .ai-batch-table tbody tr', { timeout: 30000 });
  await page.waitForFunction(() => document.querySelectorAll('#aiUsage .ai-batch-table tbody tr').length >= 2);

  const alertText = await page.evaluate(() => document.getElementById('aiUsage').innerText);
  const batchTableText = await page.evaluate(() => document.querySelector('#aiUsage .ai-batch-table')?.innerText || '');
  const compareText = await page.evaluate(() => document.querySelector('#aiUsage .ai-batch-compare-result')?.innerText || '');
  check('看板展示失败率 / 慢请求 / 配额预警', alertText.includes('调用失败率偏高') && alertText.includes('慢请求偏多') && alertText.includes('用户配额使用预警')
    && alertText.includes('90%') && alertText.includes('测试学生'));
  check('评测批次表展示批次与模型字段', alertText.includes('评测批次归档') && batchTableText.includes('基准 A') && batchTableText.includes('基准 B')
    && batchTableText.includes('Qwen3.5-9B') && batchTableText.includes('96') && batchTableText.includes('95%') && batchTableText.includes('9,000'), batchTableText.slice(0, 260));
  check('默认批次对比展示均分 / 达标率 / 耗时差值', compareText.includes('+6') && compareText.includes('+15') && compareText.includes('-3,000'), compareText);
  const compareSelects = await page.evaluate(() => ({
    base: document.getElementById('aiBatchBase')?.value,
    compare: document.getElementById('aiBatchCompare')?.value,
    baseOptions: document.getElementById('aiBatchBase')?.options.length || 0,
  }));
  check('批次对比选择框默认基准较早、对比最新', compareSelects.base === 'ev-a' && compareSelects.compare === 'ev-b' && compareSelects.baseOptions === 2, JSON.stringify(compareSelects));
  check('导出与刷新控件存在', await page.evaluate(() => {
    const card = document.querySelector('#aiUsage .ai-batch-card');
    return !!card && ['导入旧评测报告', '导出 JSON', '导出 CSV'].every(label => [...card.querySelectorAll('button')].some(btn => btn.textContent.trim() === label));
  }));

  // 点击「导入旧评测报告」→ 追加 6 个批次
  await page.evaluate(() => {
    const card = document.querySelector('#aiUsage .ai-batch-card');
    const btn = [...card.querySelectorAll('button')].find(item => item.textContent.trim() === '导入旧评测报告');
    btn?.click();
  });
  await page.waitForFunction(() => document.querySelectorAll('#aiUsage .ai-batch-table tbody tr').length >= 8, { timeout: 30000 });
  const importedText = await page.evaluate(() => document.getElementById('aiUsage').innerText);
  check('界面导入旧评测报告后批次增加', importedText.includes('旧评测报告') && importedText.includes('专项编程'));

  await sleep(300);
  const overflow1440 = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check('1440px 无横向溢出', overflow1440 <= 1, String(overflow1440));
  await page.setViewport({ width: 390, height: 844 });
  await sleep(500);
  const mobile = await page.evaluate(() => ({
    pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
    selects: [...document.querySelectorAll('#aiUsage .ai-batch-controls .ai-batch-select')].map(item => Math.round(item.getBoundingClientRect().width)),
  }));
  check('390px 无横向溢出且对比选择框纵向堆叠', mobile.pageOverflow <= 1 && mobile.selects.length >= 2, JSON.stringify(mobile));
  check('浏览器无页面错误', pageErrors.length === 0, pageErrors.join(' | '));

  // 接口回归
  const auth = { Authorization: 'Bearer ' + token };
  const listRes = await fetch(BASE + '/api/admin/ai-eval-batches?model=advanced&limit=50', { headers: auth });
  const list = await listRes.json();
  check('批次查询接口按模型过滤', listRes.status === 200 && list.total >= 5 && list.items.length === list.total
    && list.items.every(batch => batch.models.some(item => item.model === 'advanced')) && !list.items.some(batch => batch.kind === 'rag'), JSON.stringify({ total: list.total, kinds: list.items.map(item => item.kind) }));
  const idA = list.items.find(batch => batch.label === '基准 A')?.id;
  const idB = list.items.find(batch => batch.label === '基准 B')?.id;
  const cmpRes = await fetch(BASE + '/api/admin/ai-eval-batches', {
    method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'compare', ids: [idA, idB] }),
  });
  const cmp = await cmpRes.json();
  check('批次对比接口返回差值', cmpRes.status === 200 && cmp.deltas.some(item => item.model === 'advanced' && item.meanScoreDelta === 6 && item.passRateDelta === 15 && item.avgMsDelta === -3000));
  const exportRes = await fetch(BASE + '/api/admin/ai-eval-batches/export?format=csv&ids=' + encodeURIComponent(idA), { headers: auth });
  const csvText = await exportRes.text();
  check('CSV 导出接口字段与看板一致', exportRes.status === 200
    && csvText.split(/\r?\n/)[0] === '评测时间,来源,类型,批次名称,模型,用例数,均分,达标率(%),平均耗时(ms)'
    && csvText.includes('Qwen3.5-9B') && csvText.includes('80%'));
  const jsonRes = await fetch(BASE + '/api/admin/ai-eval-batches/export?format=json&ids=' + encodeURIComponent(idA), { headers: auth });
  const jsonText = await jsonRes.text();
  let jsonOk = false;
  try { const data = JSON.parse(jsonText); jsonOk = Array.isArray(data.columns) && data.count === 1 && data.rows[0].model === 'Qwen3.5-9B'; } catch { /* 忽略 */ }
  check('JSON 导出接口返回列定义与数据行', jsonRes.status === 200 && jsonOk);
  const importAgain = await fetch(BASE + '/api/admin/ai-eval-batches', {
    method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'import-legacy' }),
  }).then(response => response.json());
  check('重复导入旧报告幂等跳过', importAgain.imported === 0 && importAgain.skipped === 6 && importAgain.total === 8);
  const invalidRes = await fetch(BASE + '/api/admin/ai-eval-batches', {
    method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'archive', batch: { models: [] } }),
  });
  const invalid = await invalidRes.json();
  check('空批次归档返回 400', invalidRes.status === 400 && /至少需要/.test(invalid.error || ''));
  const dashRes = await fetch(BASE + '/api/admin/ai-dashboard?days=7', { headers: auth });
  const dash = await dashRes.json();
  check('看板接口返回批次 / 配额 / 预警', dashRes.status === 200 && dash.batches.total === 8 && dash.quota.total === 1 && Array.isArray(dash.warnings) && dash.warnings.length >= 3);
  const auditRes = await fetch(BASE + '/api/admin/audit?limit=50', { headers: auth }).then(response => response.json());
  const auditText = JSON.stringify(auditRes.rows || []);
  check('审计记录包含导入 / 导出事件', auditText.includes('ai.eval.import') && auditText.includes('ai.eval.export'));
} catch (error) {
  failed.push(error.message || String(error));
  console.error('看板 2.0 UI 回归异常：', error);
} finally {
  try { await browser?.close(); } catch { /* 忽略 */ }
  try { child.kill(); } catch { /* 忽略 */ }
  await sleep(400);
  try { rmSync(DATA, { recursive: true, force: true }); } catch { /* 忽略 */ }
}

if (failed.length) {
  process.exitCode = 1;
  console.error(`\n看板 2.0 UI 回归失败 ${failed.length} 项：${failed.join('；')}`);
} else {
  console.log(`\n看板 2.0 UI 回归通过：${passed} 项断言`);
}
