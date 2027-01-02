/**
 * 离线工作台云同步端到端回归（真实服务 + 隔离数据目录 + 无头浏览器）。
 * 覆盖：未登录拦截、快照校验、乐观并发 409、跨设备合并（草稿 / 成绩 / 记忆卡）、
 *       冲突策略「保留两份」与冲突记录、在线恢复自动同步、服务端密文存储、多用户隔离与审计。
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';

const ROOT = process.cwd();
const DATA = mkdtempSync(path.join(tmpdir(), 'judge-offline-sync-'));
const PASS = 'offline-sync-admin-pass';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}
const PORT = await freePort();
const BASE = 'http://127.0.0.1:' + PORT;
const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: PASS, PYEXAM_DATA_DIR: DATA, PYEXAM_TEST_MODE: '1', PYEXAM_AI_WARMUP: '0', PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let serverLog = '';
child.stdout.on('data', chunk => { serverLog += chunk; });
child.stderr.on('data', chunk => { serverLog += chunk; });

const results = [];
const check = (name, cond, detail = '') => {
  results.push({ name, ok: !!cond, detail });
  console.log((cond ? '  ✓ ' : '  ✗ ') + name + (cond || !detail ? '' : ' — ' + detail));
};
async function api(pathname, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(BASE + pathname, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let data = null;
  try { data = await response.json(); } catch { /* 忽略非 JSON */ }
  return { status: response.status, data };
}
const snapshotOf = async token => {
  const res = await api('/api/offline-sync', { token });
  return res;
};

let browser;
try {
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try { const response = await fetch(BASE + '/api/health'); if (response.ok) { ready = true; break; } } catch { /* 等待 */ }
    await sleep(250);
  }
  if (!ready) throw Error('测试服务未就绪：' + serverLog.slice(-600));

  /* ---------- 1. 接口层：登录、鉴权、校验与并发 ---------- */
  const unauth = await api('/api/offline-sync');
  check('未登录读取同步数据返回 401', unauth.status === 401);
  const login = await api('/api/auth/login', { method: 'POST', body: { username: 'administrator', password: PASS } });
  const token = login.data?.token;
  check('管理员登录成功', login.status === 200 && !!token);
  const adminId = login.data?.user?.id;
  const emptyPull = await snapshotOf(token);
  check('首次读取返回空快照', emptyPull.status === 200 && emptyPull.data.exists === false && emptyPull.data.revision === 0 && emptyPull.data.snapshot === null);

  const baseSnap = {
    kind: 'code-judge-offline-workspace', version: 2, exportedAt: Date.now(), deviceId: 'dev-api-test',
    drafts: { version: 3, activeId: 'draft-demo', drafts: [{ id: 'draft-demo', title: '接口演示草稿', language: 'python', code: 'print("secret-code-123")', createdAt: 1, updatedAt: Date.now() }], deleted: [] },
    quiz: { version: 2, history: [], stats: { answered: 0, correct: 0, byCategory: {}, wrongBook: {}, favorites: [] }, session: null },
    cards: { version: 1, progress: {}, history: [], lastSessionAt: 0 },
  };
  const badPush = await api('/api/offline-sync', { method: 'POST', token, body: { action: 'push', baseRevision: 0, deviceId: 'dev-api-test', snapshot: { kind: 'wrong', version: 2 } } });
  check('非法快照被拒绝（400）', badPush.status === 400 && /快照|版本|无效/.test(badPush.data?.error || ''), JSON.stringify(badPush.data));
  const missingDevice = await api('/api/offline-sync', { method: 'POST', token, body: { action: 'push', baseRevision: 0, snapshot: baseSnap } });
  check('缺少设备标识被拒绝（400）', missingDevice.status === 400, JSON.stringify(missingDevice.data));
  const firstPush = await api('/api/offline-sync', { method: 'POST', token, body: { action: 'push', baseRevision: 0, deviceId: 'dev-api-test', snapshot: baseSnap } });
  check('首次推送写入云端版本 1', firstPush.status === 200 && firstPush.data.revision === 1 && firstPush.data.ok === true, JSON.stringify(firstPush.data));
  const pulled = await snapshotOf(token);
  check('读取云端快照内容一致', pulled.status === 200 && pulled.data.exists === true && pulled.data.revision === 1
    && pulled.data.snapshot?.drafts?.drafts?.[0]?.title === '接口演示草稿' && pulled.data.deviceId === 'dev-api-test');
  const stale = await api('/api/offline-sync', { method: 'POST', token, body: { action: 'push', baseRevision: 0, deviceId: 'dev-api-test', snapshot: baseSnap } });
  check('过期版本推送返回 409 与当前快照', stale.status === 409 && stale.data.conflict === true && stale.data.revision === 1
    && stale.data.snapshot?.drafts?.drafts?.[0]?.code === 'print("secret-code-123")', JSON.stringify(stale.data).slice(0, 240));
  const dataFile = path.join(DATA, 'offline-sync.json');
  const rawFile = existsSync(dataFile) ? readFileSync(dataFile, 'utf8') : '';
  check('同步数据文件加密保存且不含明文草稿', rawFile.length > 0 && /"payload":\s*"/.test(rawFile) && !rawFile.includes('接口演示草稿')
    && !rawFile.includes('secret-code-123'), rawFile.slice(0, 160));
  const unknownAction = await api('/api/offline-sync', { method: 'POST', token, body: { action: 'noop' } });
  check('未知同步动作返回 400', unknownAction.status === 400);

  // 用户隔离
  const register = await api('/api/auth/register', { method: 'POST', body: { username: 'offline_student_b', password: 'student-pass-1234' } });
  const stuToken = register.data?.token;
  check('注册另一测试用户', register.status === 200 && !!stuToken);
  const otherPull = await snapshotOf(stuToken);
  check('其他用户看不到管理员的同步快照', otherPull.status === 200 && otherPull.data.exists === false && otherPull.data.revision === 0);
  const otherPush = await api('/api/offline-sync', { method: 'POST', token: stuToken, body: { action: 'push', baseRevision: 0, deviceId: 'dev-student', snapshot: baseSnap } });
  check('其他用户可独立推送自己的快照', otherPush.status === 200 && otherPush.data.revision === 1);
  const uiReg = await api('/api/auth/register', { method: 'POST', body: { username: 'offline_sync_ui', password: 'ui-pass-1234' } });
  const uiToken = uiReg.data?.token;
  check('注册浏览器同步测试用户', uiReg.status === 200 && !!uiToken);

  /* ---------- 2. 浏览器：离线数据生成、手动同步与跨设备合并 ---------- */
  const requireHere = createRequire(path.join(ROOT, 'tools/x.js'));
  const puppeteer = requireHere('puppeteer');
  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu', '--no-sandbox'] });
  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('dialog', dialog => dialog.accept().catch(() => {}));
  await page.setViewport({ width: 1440, height: 1000 });
  await page.evaluateOnNewDocument(authToken => {
    try {
      if (!location.protocol.startsWith('http')) return;
      sessionStorage.setItem('pyexam_token', authToken);
      if (!sessionStorage.getItem('offline-sync-seeded')) {
        sessionStorage.setItem('offline-sync-seeded', '1');
        localStorage.removeItem('code-judge:offline-drafts');
        localStorage.removeItem('code-judge:offline-quiz');
        localStorage.removeItem('code-judge:offline-cards');
        localStorage.removeItem('code-judge:offline-sync-base');
        localStorage.removeItem('code-judge:offline-sync-meta');
        localStorage.removeItem('code-judge:offline-conflicts');
        localStorage.setItem('code-judge:offline-settings', JSON.stringify({ version: 1, conflictPolicy: 'both', autoSync: false, updatedAt: Date.now() }));
      }
    } catch { /* 忽略 */ }
  }, uiToken);
  await page.goto(BASE + '/offline.html', { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => {
    const gate = document.getElementById('offlineGate');
    return gate && !gate.hidden && document.getElementById('offlineGateTitle');
  }, { timeout: 8000 });
  await page.type('#offlinePassphrase', 'offline-sync-pass-1');
  await page.type('#offlinePassphraseConfirm', 'offline-sync-pass-1');
  await page.click('#offlineGateSubmit');
  await page.waitForFunction(() => !document.getElementById('offlineMain')?.hidden, { timeout: 8000 });
  await page.evaluate(async () => {
    const vault = await import('/js/offline-vault.js');
    window.__storeJson = key => { const raw = vault.readRaw(key); if (raw === null || raw === undefined || raw === '') return null; try { return JSON.parse(raw); } catch { return null; } };
  });
  await sleep(350);
  await page.waitForSelector('#offlineTabSync');

  // 在离线工作台生成本机草稿
  await page.click('#offlineCode');
  await page.type('#offlineCode', 'print("local-first")');
  await page.type('#offlineTitle', '本机草稿甲');
  await sleep(950);
  const localDraft = await page.evaluate(() => window.__storeJson('code-judge:offline-drafts'));
  check('浏览器本机草稿已保存', localDraft?.drafts?.length === 1 && localDraft.drafts[0].title === '本机草稿甲', JSON.stringify(localDraft).slice(0, 160));

  await page.click('#offlineTabSync');
  await page.waitForSelector('#offlineSyncNow');
  await page.click('#offlineSyncNow');
  await page.waitForFunction(() => document.getElementById('offlineSyncStatus')?.textContent.includes('同步完成'), { timeout: 20000 });
  const afterFirstSync = await page.evaluate(() => ({
    status: document.getElementById('offlineSyncStatus')?.textContent || '',
    text: document.getElementById('offlineSync').innerText,
    dotHidden: document.getElementById('offlineTabSyncDot')?.hidden,
    meta: window.__storeJson('code-judge:offline-sync-meta'),
    base: window.__storeJson('code-judge:offline-sync-base'),
  }));
  const serverAfter1 = await snapshotOf(uiToken);
  check('手动同步上传本机草稿并记录版本与指纹', afterFirstSync.status.includes('同步完成（云端版本 1）') && afterFirstSync.meta?.revision === 1
    && afterFirstSync.meta?.lastSyncedAt > 0 && afterFirstSync.meta?.fingerprint?.length > 4 && afterFirstSync.dotHidden === true
    && serverAfter1.data.revision === 1 && serverAfter1.data.snapshot?.drafts?.drafts?.some(item => item.title === '本机草稿甲'),
    JSON.stringify({ status: afterFirstSync.status, meta: afterFirstSync.meta, rev: serverAfter1.data.revision }).slice(0, 260));
  check('同步页展示上次同步时间与云端版本', afterFirstSync.text.includes('已同步') && afterFirstSync.text.includes('云端版本 1') && afterFirstSync.text.includes('上次同步'), afterFirstSync.text.slice(0, 220));

  // 模拟第二台设备：基于 rev1 增加云端草稿、自测成绩与记忆卡进度后推送 rev2
  const server2 = serverAfter1.data;
  const deviceB = JSON.parse(JSON.stringify(server2.snapshot));
  const now = Date.now();
  deviceB.drafts.drafts.push({ id: 'draft-remote-b', title: '云端草稿乙', language: 'python', code: 'print("from-cloud")', createdAt: now, updatedAt: now });
  deviceB.quiz.history.push({ at: now, total: 10, correct: 9, percent: 90, category: '全部', mode: 'normal', ms: 5000 });
  deviceB.quiz.stats.answered = 10;
  deviceB.quiz.stats.correct = 9;
  deviceB.quiz.stats.byCategory = { cbasics: { answered: 10, correct: 9 } };
  deviceB.quiz.stats.favorites = ['q-c01'];
  deviceB.cards.progress['f-c01'] = { box: 3, dueAt: now + 3 * 86400000, reviews: 1, lapses: 0, lastResult: 'good', updatedAt: now };
  deviceB.deviceId = 'dev-second';
  const pushB = await api('/api/offline-sync', { method: 'POST', token: uiToken, body: { action: 'push', baseRevision: server2.revision, deviceId: 'dev-second', snapshot: deviceB } });
  check('第二台设备推送云端更新（版本 2）', pushB.status === 200 && pushB.data.revision === 2, JSON.stringify(pushB.data));

  // 浏览器再次同步：应合并云端新增内容并推送 rev4
  await page.click('#offlineSyncNow');
  await page.waitForFunction(() => (document.getElementById('offlineSyncStatus')?.textContent || '').includes('云端版本 3'), { timeout: 20000 });
  const afterMerge = await page.evaluate(() => ({
    status: document.getElementById('offlineSyncStatus')?.textContent || '',
    text: document.getElementById('offlineSync').innerText,
    drafts: window.__storeJson('code-judge:offline-drafts'),
    quiz: window.__storeJson('code-judge:offline-quiz'),
    cards: window.__storeJson('code-judge:offline-cards'),
  }));
  const serverAfter4 = await snapshotOf(uiToken);
  check('二次同步合并云端草稿、成绩、收藏与记忆卡进度', afterMerge.status.includes('接收 1 份草稿') && afterMerge.status.includes('合并 1 条成绩')
    && afterMerge.status.includes('合并 1 张记忆卡进度')
    && afterMerge.drafts.drafts.some(item => item.title === '本机草稿甲') && afterMerge.drafts.drafts.some(item => item.title === '云端草稿乙')
    && afterMerge.quiz.history.some(item => item.correct === 9 && item.total === 10)
    && afterMerge.quiz.stats.favorites.includes('q-c01') && afterMerge.cards.progress['f-c01']?.box === 3
    && serverAfter4.data.revision === 3 && serverAfter4.data.snapshot.drafts.drafts.length === 2,
    JSON.stringify({ status: afterMerge.status, rev: serverAfter4.data.revision }).slice(0, 280));
  check('同步页统计反映合并后的本机数据', afterMerge.text.includes('2 份') && afterMerge.text.includes('1 条') && afterMerge.text.includes('10 题') && afterMerge.text.includes('1 张'), afterMerge.text.slice(0, 240));
  // 草稿页签已刷新为合并后的两份草稿
  await page.evaluate(() => document.getElementById('offlineTabDrafts').click());
  await page.waitForFunction(() => document.getElementById('offlineDraftList')?.innerText.includes('云端草稿乙'));
  const draftListText = await page.evaluate(() => document.getElementById('offlineDraftList').innerText);
  check('合并后草稿列表同时展示本机与云端草稿', draftListText.includes('本机草稿甲') && draftListText.includes('云端草稿乙'), draftListText.slice(0, 160));

  /* ---------- 3. 冲突：同一草稿双边修改 -> 保留两份并记录 ---------- */
  const base4 = await snapshotOf(uiToken);
  const sharedDraft = base4.data.snapshot.drafts.drafts.find(item => item.title === '本机草稿甲');
  // 浏览器本机修改同名草稿
  await page.evaluate(() => { const item = [...document.querySelectorAll('#offlineDraftList .pwa-draft-item')].find(node => node.innerText.includes('本机草稿甲')); item?.querySelector('.pwa-draft-open')?.click(); });
  await page.waitForFunction(() => document.getElementById('offlineTitle')?.value === '本机草稿甲');
  await page.evaluate(() => { const area = document.getElementById('offlineCode'); area.value = 'print("local-edit")'; area.dispatchEvent(new Event('input', { bubbles: true })); });
  await sleep(850);
  // 另一设备修改同一 id 草稿并推送
  const deviceC = JSON.parse(JSON.stringify(base4.data.snapshot));
  const remoteShare = deviceC.drafts.drafts.find(item => item.id === sharedDraft.id);
  remoteShare.code = 'print("remote-edit")';
  remoteShare.title = '本机草稿甲';
  remoteShare.updatedAt = Date.now() + 5000;
  deviceC.deviceId = 'dev-third';
  const pushC = await api('/api/offline-sync', { method: 'POST', token: uiToken, body: { action: 'push', baseRevision: base4.data.revision, deviceId: 'dev-third', snapshot: deviceC } });
  check('第三台设备推送冲突版本', pushC.status === 200 && pushC.data.revision === base4.data.revision + 1, JSON.stringify(pushC.data));

  await page.click('#offlineTabSync');
  await page.waitForSelector('#offlineSyncNow');
  await page.click('#offlineSyncNow');
  await page.waitForFunction(() => (document.getElementById('offlineSyncStatus')?.textContent || '').includes('冲突'), { timeout: 20000 });
  const afterConflict = await page.evaluate(() => ({
    status: document.getElementById('offlineSyncStatus')?.textContent || '',
    conflicts: window.__storeJson('code-judge:offline-conflicts'),
    drafts: window.__storeJson('code-judge:offline-drafts'),
    rows: document.querySelectorAll('#offlineSync .pwa-conflict-row').length,
    text: document.getElementById('offlineSync').innerText,
  }));
  const localDraftAfter = afterConflict.drafts.drafts.find(item => item.id === sharedDraft.id);
  const copyDraft = afterConflict.drafts.drafts.find(item => item.id !== sharedDraft.id && item.title.includes('云端副本'));
  check('冲突按策略保留两份草稿并记录冲突', localDraftAfter?.code === 'print("local-edit")' && copyDraft?.code === 'print("remote-edit")'
    && copyDraft.title === '本机草稿甲（云端副本）' && afterConflict.conflicts?.length === 1
    && afterConflict.conflicts[0].resolution === 'both' && afterConflict.status.includes('处理 1 项冲突'),
    JSON.stringify({ status: afterConflict.status, conflicts: afterConflict.conflicts }).slice(0, 260));
  check('同步页冲突卡片展示详情', afterConflict.rows === 1 && afterConflict.text.includes('冲突记录（1）') && afterConflict.text.includes('保留两份') && afterConflict.text.includes('云端副本'), afterConflict.text.slice(0, 220));
  // 移除冲突记录
  await page.evaluate(() => document.querySelector('#offlineSync .pwa-conflict-row button')?.click());
  await sleep(150);
  const afterDismiss = await page.evaluate(() => ({ rows: document.querySelectorAll('#offlineSync .pwa-conflict-row').length, conflicts: window.__storeJson('code-judge:offline-conflicts') }));
  check('可移除冲突记录', afterDismiss.rows === 0 && afterDismiss.conflicts.length === 0, JSON.stringify(afterDismiss));

  /* ---------- 4. 恢复联网自动同步 ---------- */
  await page.click('#offlineSyncAuto');
  await sleep(120);
  const autoEnabled = await page.evaluate(() => window.__storeJson('code-judge:offline-settings')?.autoSync);
  check('可在同步页开启恢复联网自动同步', autoEnabled === true);
  // 新建一份本机草稿后模拟网络恢复事件
  await page.evaluate(() => document.getElementById('offlineTabDrafts').click());
  await page.click('#offlineNew');
  await page.waitForFunction(() => document.getElementById('offlineCode')?.value === '');
  await page.evaluate(() => { const area = document.getElementById('offlineCode'); area.value = 'print("auto-sync-draft")'; area.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.type('#offlineTitle', '自动同步草稿');
  await sleep(850);
  const beforeOnlineRev = (await snapshotOf(uiToken)).data.revision;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForFunction(revision => {
    const meta = window.__storeJson('code-judge:offline-sync-meta');
    return meta && meta.revision > revision;
  }, { timeout: 20000 }, beforeOnlineRev);
  const afterOnline = await snapshotOf(uiToken);
  check('恢复联网事件触发自动同步并上传新草稿', afterOnline.data.revision > beforeOnlineRev
    && afterOnline.data.snapshot.drafts.drafts.some(item => item.title === '自动同步草稿')
    && afterOnline.data.snapshot.drafts.drafts.some(item => item.title.includes('云端副本')),
    JSON.stringify({ beforeOnlineRev, after: afterOnline.data.revision, drafts: afterOnline.data.snapshot?.drafts?.drafts?.map(item => item.title) }));

  /* 管理员云端快照未被 UI 用户同步影响 */
  const adminFinal = await snapshotOf(token);
  check('不同用户的云端快照互相隔离', adminFinal.data.revision === 1
    && adminFinal.data.snapshot?.drafts?.drafts?.[0]?.title === '接口演示草稿', JSON.stringify({ rev: adminFinal.data.revision }).slice(0, 120));

  /* ---------- 5. 审计与浏览器错误 ---------- */
  const audit = await api('/api/admin/audit?limit=100', { token });
  const auditText = JSON.stringify(audit.data?.rows || audit.data || []);
  check('同步写入审计日志 offline.sync.push', auditText.includes('offline.sync.push'), auditText.slice(0, 200));
  check('浏览器无页面脚本错误', pageErrors.length === 0, pageErrors.join(' | '));

  const failed = results.filter(item => !item.ok);
  console.log(`\n离线同步端到端回归通过：${results.length - failed.length}/${results.length} 项断言`);
  if (failed.length) process.exitCode = 1;
} catch (error) {
  console.error('离线同步端到端回归异常：', error);
  console.error('server log tail:', serverLog.slice(-1200));
  process.exitCode = 1;
} finally {
  try { await browser?.close(); } catch { /* 忽略 */ }
  try { child.kill(); } catch { /* 忽略 */ }
  await sleep(400);
  try { rmSync(DATA, { recursive: true, force: true }); } catch { /* 忽略 */ }
}
