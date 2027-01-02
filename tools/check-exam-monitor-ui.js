/**
 * 后台「监考与查重」实时监控界面回归：
 *   ① 学生进入考试后，监考面板显示在线/已进入/当前题/设备与无操作状态
 *   ② 第二端（不同浏览器标识）进入触发多端记录，面板每 5 秒自动刷新后显示多端提示与事件
 *   ③ 监考筛选（多端/在线/未进入）生效
 *   ④ 宽屏与窄屏无横向溢出，无脚本错误
 * 用法：node tools/check-exam-monitor-ui.js
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { rmSync, mkdirSync, copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5401 + Math.floor(Math.random() * 80));
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'test-monitor-admin';
const UA_CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const UA_FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 Firefox/132.0';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

rmSync(DATA_TEST, { recursive: true, force: true });
mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'solutions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
  if (existsSync(src)) copyFileSync(src, path.join(DATA_TEST, f));
}
writeFileSync(path.join(DATA_TEST, 'users.json'), '[]', 'utf8');
writeFileSync(path.join(DATA_TEST, 'submissions.json'), '[]', 'utf8');

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1', ADMIN_PASSWORD: PASS,
    PYEXAM_DATA_DIR: DATA_TEST, PYEXAM_DISABLE_DOCKER: '1', PYEXAM_TEST_MODE: '1',
    PYEXAM_AI_WARMUP: '0', SECURITY_GEO_LOOKUP: '0',
  },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

const api = async (token, p, body, extraHeaders = {}, method) => {
  const r = await fetch(BASE + p, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...extraHeaders },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let data = null;
  try { data = await r.json(); } catch { /* ignore */ }
  return { status: r.status, data };
};

let browser;
let exitCode = 0;
try {
  let ready = false;
  for (let i = 0; i < 120; i++) {
    await sleep(250);
    try { if ((await fetch(BASE + '/api/health')).ok) { ready = true; break; } } catch { /* waiting */ }
  }
  if (!ready) throw new Error('服务未就绪：' + log.slice(-400));

  const admin = await api(null, '/api/auth/login', { username: 'administrator', password: PASS });
  assert.equal(admin.status, 200);
  const adminToken = admin.data.token;
  const username = 'monitor_' + Math.random().toString(36).slice(2, 7);
  const reg = await api(null, '/api/auth/register', { username, password: 'monitor1234' });
  assert.equal(reg.status, 200, JSON.stringify(reg.data));
  const studentToken = reg.data.token;
  const studentId = reg.data.user.id;

  const bank = JSON.parse(readFileSync(path.join(DATA_TEST, 'questions.json'), 'utf8'));
  const list = Array.isArray(bank) ? bank : bank.questions;
  const published = list.filter(q => q.published !== false);
  const q0 = published[0] || list[0];
  const q1 = published[1] || q0;
  const started = await api(adminToken, '/api/exam/start', {
    title: '监考界面实时测试', durationMs: 10 * 60 * 1000, questionIds: [q0.id, q1.id],
  });
  assert.equal(started.status, 200, JSON.stringify(started.data));
  const examId = started.data.exam.id;

  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu', '--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });

  // 学生端：进入考试，产生在线心跳
  const stuCtx = await browser.createBrowserContext();
  const stu = await stuCtx.newPage();
  await stu.setViewport({ width: 1280, height: 900 });
  const stuErrors = [];
  stu.on('pageerror', e => stuErrors.push(e.message));
  await stu.evaluateOnNewDocument(token => {
    sessionStorage.setItem('pyexam_token', token);
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
    // 模拟浏览器屏幕共享：用 canvas 流代替真实屏幕，验证投屏采集与上传链路
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 640; canvas.height = 360;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#1f2937'; ctx.fillRect(0, 0, 640, 360);
      ctx.fillStyle = '#e5e7eb'; ctx.font = 'bold 28px sans-serif'; ctx.fillText('TEST SCREEN', 24, 60);
      ctx.fillStyle = '#34d399'; ctx.fillRect(24, 100, 300, 140);
      const stream = typeof canvas.captureStream === 'function' ? canvas.captureStream(2) : new MediaStream();
      const media = { getDisplayMedia: async () => stream };
      try { Object.defineProperty(navigator, 'mediaDevices', { value: media, configurable: true }); }
      catch { try { navigator.mediaDevices.getDisplayMedia = async () => stream; } catch { /* ignore */ } }
    } catch { /* 无 canvas 捕获时跳过投屏模拟 */ }
  }, studentToken);
  await stu.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await stu.waitForSelector('#examEnterBtn', { visible: true, timeout: 20000 });
  await stu.click('#examEnterBtn');
  await stu.waitForFunction(() => document.getElementById('examLock')?.dataset.entered === '1', { timeout: 12000 });
  await stu.click('#examScreenBtn');
  await stu.waitForFunction(() => document.getElementById('examScreenBtn')?.dataset.state === 'live', { timeout: 10000 });
  await sleep(600);
  // 切到下一题：触发每题时间段记录（上一题结束、新题开始）
  if (q1.id !== q0.id) {
    await stu.click('#nextQBtn');
    await sleep(700);
  }

  // 后台：打开考试记录的监考复核
  const admCtx = await browser.createBrowserContext();
  const adm = await admCtx.newPage();
  await adm.setViewport({ width: 1360, height: 900 });
  const errors = [];
  adm.on('pageerror', e => errors.push(e.message));
  adm.on('console', m => { if (m.type() === 'error' && !m.text().includes('favicon')) errors.push(m.text()); });
  await adm.evaluateOnNewDocument(token => {
    sessionStorage.setItem('pyexam_token', token);
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
  }, adminToken);
  await adm.goto(BASE + '/admin.html#exams', { waitUntil: 'domcontentloaded' });
  await adm.waitForSelector('#examTable button', { visible: true, timeout: 20000 });
  await adm.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('#examTable button')).find(b => b.textContent.trim() === '监考复核');
    if (!btn) throw new Error('未找到监考复核按钮');
    btn.click();
  });
  await adm.waitForSelector('.exam-monitor[open] .monitor-sim', { visible: true, timeout: 20000 });
  await adm.waitForFunction(() => document.querySelector('.exam-monitor summary')?.textContent.includes('在线 1'), { timeout: 10000 });
  await adm.waitForFunction(() => document.querySelector('.exam-monitor summary')?.textContent.includes('投屏中 1'), { timeout: 12000 });
  await adm.waitForFunction(() => {
    const img = document.querySelector('.exam-monitor .monitor-screen-img');
    return img && img.complete && img.naturalWidth > 0;
  }, { timeout: 15000 });

  const first = await adm.evaluate((uid) => {
    const panel = document.querySelector('.exam-monitor');
    return {
      summary: panel.querySelector('summary').textContent.replace(/\s+/g, ' ').trim(),
      listText: panel.querySelector('.monitor-list').textContent.replace(/\s+/g, ' ').trim(),
      detailText: panel.querySelector('.monitor-detail').textContent.replace(/\s+/g, ' ').trim(),
      presence: panel.querySelector('.monitor-presence')?.textContent || '',
      timeline: panel.querySelector('.monitor-timeline')?.innerText || '',
      timelineRows: panel.querySelectorAll('.monitor-timeline-row').length,
      screenText: panel.querySelector('.monitor-screen-head')?.textContent || '',
      screenImg: (() => { const img = panel.querySelector('.monitor-screen-img'); return img ? { w: img.naturalWidth, h: img.naturalHeight } : null; })(),
      filterOptions: Array.from(panel.querySelectorAll('select[aria-label="监考筛选"] option')).map(o => o.value),
      uid,
    };
  }, studentId);
  assert.ok(first.summary.includes('在线 1'), '监考标题应显示 1 人在线：' + first.summary);
  assert.ok(first.summary.includes('已进入 1'), '监考标题应显示 1 人已进入：' + first.summary);
  assert.ok(first.listText.includes(username), '考生列表应显示考生');
  assert.ok(first.listText.includes('在线'), '考生列表应标记在线：' + first.listText);
  assert.ok(first.presence.includes('实时状态：在线'), '详情应展示实时在线状态：' + first.presence);
  assert.ok(first.presence.includes('已进入考试'), '详情应展示已进入考试：' + first.presence);
  assert.ok(first.presence.includes('当前题'), '详情应展示当前题目：' + first.presence);
  assert.ok(first.presence.includes('Chrome'), '详情应展示浏览器/设备：' + first.presence);
  assert.ok(/已答 0 \/ 2 题/.test(first.detailText), '详情应显示已答题数：' + first.detailText.slice(0, 160));
  assert.ok(first.timeline.includes('答题时间线'), '详情应显示答题时间线：' + first.timeline);
  assert.equal(first.timelineRows, q1.id !== q0.id ? 2 : 1, '切题后每题应有一条作答时间段');
  assert.ok(/\d{2}:\d{2}:\d{2} → (\d{2}:\d{2}:\d{2}|至今)/.test(first.timeline), '每题应显示精确到秒的起止时间：' + first.timeline);
  assert.ok(first.timeline.includes('作答中'), '当前题应标记作答中：' + first.timeline);
  assert.ok(first.screenText.includes('实时投屏中'), '详情应显示投屏状态：' + first.screenText);
  assert.ok(first.screenImg && first.screenImg.w > 0 && first.screenImg.h > 0, '投屏画面应加载成功：' + JSON.stringify(first.screenImg));
  assert.deepEqual(first.filterOptions, ['all', 'pending', 'linked', 'idle', 'none', 'forced', 'online', 'entered', 'notentered', 'conflict', 'geo', 'sharing']);

  // 点击投屏画面放大，Esc 关闭
  const zoomed = await adm.evaluate(async () => {
    document.querySelector('.exam-monitor .monitor-screen-img').click();
    await new Promise(r => setTimeout(r, 250));
    const img = document.querySelector('.monitor-screen-zoom img');
    const opened = !!document.querySelector('.monitor-screen-zoom') && !!img && img.naturalWidth > 0;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await new Promise(r => setTimeout(r, 120));
    return { opened, closed: !document.querySelector('.monitor-screen-zoom') };
  });
  assert.equal(zoomed.opened, true, '点击投屏画面应打开放大浮层');
  assert.equal(zoomed.closed, true, '按 Esc 应关闭放大浮层');

  // 第二端（不同浏览器标识）进入 -> 服务端记录多端事件，面板不点刷新、靠 5 秒自动刷新出现
  const beat = await api(studentToken, '/api/exam/presence', {
    examId, sessionId: 'sess-monitor-0002', questionId: q0.id,
    entered: true, fullscreen: true, hidden: false, idleSec: 0,
  }, { 'User-Agent': UA_FIREFOX });
  assert.equal(beat.status, 200, JSON.stringify(beat.data));
  assert.equal(beat.data.conflict, true, '第二端应触发多端检测：' + JSON.stringify(beat.data));

  await adm.waitForFunction(() => {
    const text = document.querySelector('.exam-monitor')?.textContent || '';
    return text.includes('多端/多窗口 1') && text.includes('多端同时进入考试');
  }, { timeout: 16000, polling: 500 });

  const second = await adm.evaluate(() => {
    const panel = document.querySelector('.exam-monitor');
    return {
      summary: panel.querySelector('summary').textContent.replace(/\s+/g, ' ').trim(),
      presence: panel.querySelector('.monitor-presence')?.textContent || '',
      detail: panel.querySelector('.monitor-detail').textContent.replace(/\s+/g, ' ').trim(),
      updated: panel.querySelector('.rec-actions .note')?.textContent || '',
      alert: panel.querySelector('.monitor-presence.is-alert') !== null,
      overflowWide: document.documentElement.scrollWidth - innerWidth,
    };
  });
  assert.ok(second.summary.includes('多端/多窗口 1'), '自动刷新后标题应显示多端 1：' + second.summary);
  assert.ok(second.presence.includes('2 个会话进入') || second.detail.includes('2 个会话进入'), '详情应显示两个会话同时进入：' + second.presence);
  assert.ok(second.alert, '多端状态应以警示样式显示');
  assert.ok(second.updated.includes('自动刷新') || second.updated.includes('最后刷新'), '工具栏应显示刷新状态：' + second.updated);

  // 筛选：多端只保留该考生；未进入过滤掉
  const filters = await adm.evaluate(async () => {
    const panel = document.querySelector('.exam-monitor');
    const select = panel.querySelector('select[aria-label="监考筛选"]');
    const pick = async value => {
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise(r => setTimeout(r, 120));
      return {
        list: panel.querySelector('.monitor-list').textContent.replace(/\s+/g, ' ').trim(),
        detail: panel.querySelector('.monitor-detail').textContent.replace(/\s+/g, ' ').trim(),
      };
    };
    const conflict = await pick('conflict');
    const notEntered = await pick('notentered');
    const online = await pick('online');
    await pick('all');
    return { conflict, notEntered, online };
  });
  assert.ok(filters.conflict.list.includes(username), '多端筛选应保留该考生');
  assert.ok(filters.notEntered.list === '' || filters.notEntered.detail.includes('没有符合条件'), '未进入筛选应无结果：' + filters.notEntered.list);
  assert.ok(filters.online.list.includes(username), '在线筛选应保留该考生');

  // 手动刷新监考不应冲掉规则表单里未保存的编辑（老师可能改到一半先去看考生）
  const rulesKept = await adm.evaluate(async () => {
    const panel = document.querySelector('.exam-monitor');
    const rules = panel.querySelector(':scope > details');
    if (!rules) return { missing: true };
    rules.open = true;
    const limit = rules.querySelector('input[type=number]');
    const before = limit.value;
    limit.value = '9';
    limit.dispatchEvent(new Event('input', { bubbles: true }));
    const refreshBtn = Array.from(panel.querySelectorAll('button')).find(b => b.textContent.trim() === '刷新监考');
    refreshBtn.click();
    await new Promise(r => setTimeout(r, 1100));
    const after = rules.querySelector('input[type=number]')?.value;
    const kept = rules.isConnected && after === '9';
    rules.open = false;
    return { missing: false, before, after, kept };
  });
  assert.equal(rulesKept.kept, true, '刷新监考不应清掉规则表单里未保存的编辑：' + JSON.stringify(rulesKept));

  // 实时连接：旧连接的 close 晚到不应触发幽灵重连；换令牌应重连到新令牌
  const rtPage = await browser.newPage();
  await rtPage.goto(BASE + '/offline.html', { waitUntil: 'domcontentloaded' });
  const rtResult = await rtPage.evaluate(async () => {
    const instances = [];
    class FakeWS {
      constructor(url, protocols) { this.url = url; this.protocols = protocols || []; this.listeners = {}; this.readyState = 1; instances.push(this); }
      addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
      emit(type, event) { for (const fn of this.listeners[type] || []) fn(event); }
      close() { this.readyState = 3; this.closed = true; }
    }
    FakeWS.OPEN = 1;
    window.WebSocket = FakeWS;
    const realtime = await import('/js/realtime.js?probe=' + Date.now());
    realtime.startRealtime('token-a');
    const first = instances.length;
    const a = instances[0];
    realtime.stopRealtime();
    realtime.startRealtime('token-b');
    const second = instances.length;
    const b = instances[1];
    a.emit('close', {});
    await new Promise(r => setTimeout(r, 1700));
    const afterLateClose = instances.length;
    realtime.startRealtime('token-c');
    await new Promise(r => setTimeout(r, 120));
    const lastUrl = instances[instances.length - 1]?.url || '';
    const lastProtocols = instances[instances.length - 1]?.protocols || [];
    const total = instances.length;
    realtime.stopRealtime();
    return { first, second, afterLateClose, total, lastUrl, lastProtocols, closedB: !!b.closed };
  });
  await rtPage.close();
  assert.equal(rtResult.first, 1, '首次连接应建立一个 WebSocket');
  assert.equal(rtResult.second, 2, '重新登录应建立新连接');
  assert.equal(rtResult.afterLateClose, 2, '旧连接的 close 晚到不应触发幽灵重连：' + JSON.stringify(rtResult));
  assert.ok(rtResult.closedB, '切换令牌前应关闭旧连接');
  assert.ok(rtResult.lastProtocols.includes('auth.token-c') && !rtResult.lastUrl.includes('token='), '换令牌应通过子协议重连到新令牌：' + JSON.stringify(rtResult));

  // 窄屏适配
  await adm.setViewport({ width: 390, height: 900 });
  await sleep(400);
  const mobile = await adm.evaluate(() => {
    const panel = document.querySelector('.exam-monitor');
    const r = panel.getBoundingClientRect();
    return { overflow: document.documentElement.scrollWidth - innerWidth, width: Math.round(r.width), viewport: innerWidth };
  });
  assert.ok(mobile.overflow <= 2, '窄屏不应横向溢出：' + mobile.overflow);
  assert.deepEqual(errors, [], '后台页面不应有脚本错误：' + errors.join(' | '));
  assert.deepEqual(stuErrors, [], '学生页面不应有脚本错误：' + stuErrors.join(' | '));

  console.log(JSON.stringify({
    ok: true,
    summary: second.summary,
    presence: second.presence,
    autoRefreshUpdated: second.updated,
    mobile,
    rulesKept,
    realtime: rtResult,
  }));
} catch (error) {
  console.error(error);
  exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  try { child.kill('SIGKILL'); } catch { /* ignore */ }
  await sleep(250);
  try { rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* ignore */ }
  if (exitCode) process.exitCode = exitCode;
}
