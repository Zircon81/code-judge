/**
 * 题库的统计列与排序。
 *
 * ① 通过率：从提交记录算出来，没人做过时是 `null` 而不是 0
 * ② 引用：这道题被哪些作业/考试用过 —— 下架前要知道波及面
 * ③ 排序：按通过率升序能把「最难的题」排到最前
 *
 * 判据要能区分「没人做过」和「做了但没人做对」，这是最容易搞混的一处。
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9520 + Math.floor(Math.random() * 10));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const ADMIN_PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, 'public', 'data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}
for (const f of ['users.json', 'submissions.json', 'exams.json', 'drafts.json', 'classes.json']) {
  fs.writeFileSync(path.join(DATA_TEST, f), '[]', 'utf8');
}

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: ADMIN_PASS, PYEXAM_DATA_DIR: DATA_TEST, PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});

const out = {};
const api = async (token, p, body, method) => {
  const res = await fetch(BASE + p, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
};

try {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const login = await api(null, '/api/auth/login', { username: 'administrator', password: ADMIN_PASS });
  const token = login.data?.token;

  const stu = await api(null, '/api/auth/register', { username: 'qs_a', password: 'pass1234' });
  const stuId = stu.data?.user?.id;

  /*
   * 造提交记录，三种题型各一个代表：
   *   b01 —— 4 次提交 4 次通过（100%，偏简单）
   *   b02 —— 4 次提交 1 次通过（25%，偏难）
   *   b03 —— 从没提交过（null，不是 0%）
   */
  const now = Date.now();
  const subs = [];
  const push = (qid, all, i) => subs.push({
    id: 'qs' + qid + i, ts: now - i * 1000, userId: stuId, questionId: qid,
    passed: all ? 4 : 2, total: 4, score: all ? 100 : 50, all,
    ms: 100, codeLength: 10, scope: 'practice', runs: 1,
  });

  for (let i = 0; i < 4; i++) push('b01', true, i);
  push('b02', true, 0);
  for (let i = 1; i < 4; i++) push('b02', false, i);

  fs.writeFileSync(path.join(DATA_TEST, 'submissions.json'), JSON.stringify(subs, null, 2), 'utf8');

  /* 一份作业引用 b01，一份考试引用 b02 */
  await api(token, '/api/admin/assignments', {
    title: '引用 b01 的作业', questionIds: ['b01'], dueAt: now + 864e5,
  });
  await api(token, '/api/exam/start', {
    title: '引用 b02 的考试', questionIds: ['b02'], durationMs: 600000,
  });

  /* ---------- 接口层 ---------- */
  const qs = await api(token, '/api/admin/questions');
  const list = qs.data?.questions || [];
  const byId = Object.fromEntries(list.map(q => [q.id, q]));

  out.b01 = byId.b01 ? { rate: byId.b01.passRate, attempts: byId.b01.attempts, refs: byId.b01.refs } : null;
  out.b02 = byId.b02 ? { rate: byId.b02.passRate, attempts: byId.b02.attempts, refs: byId.b02.refs } : null;
  out.b03 = byId.b03 ? { rate: byId.b03.passRate, attempts: byId.b03.attempts, refs: byId.b03.refs } : null;

  /* ---------- 界面层 ---------- */
  const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 1000 });

  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 140)));

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(400);
  await page.evaluate((t) => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
    sessionStorage.setItem('pyexam_token', t);
  }, token);

  await page.goto(BASE + '/admin.html#overview', { waitUntil: 'domcontentloaded' });
  await sleep(2600);
  await page.evaluate(() => document.querySelector('.nav-item[data-view="questions"]')?.click());
  await sleep(1800);

  out.headers = await page.evaluate(() => [...document.querySelectorAll('#qTable thead th')]
    .map(th => th.textContent.trim()));

  out.rowSample = await page.evaluate(() => {
    const tr = [...document.querySelectorAll('#qTable tbody tr')].find(r => r.textContent.includes('BASICS-INTEGER-SUM'));
    if (!tr) return null;
    const cells = [...tr.querySelectorAll('td')];
    return {
      rate: tr.querySelector('.q-rate')?.textContent,
      rateEmpty: tr.querySelector('.q-rate')?.classList.contains('is-empty'),
      rateEasy: tr.querySelector('.q-rate')?.classList.contains('is-easy'),
      refs: tr.querySelector('.q-refs')?.textContent,
      refsTitle: tr.querySelector('.q-refs')?.title || '',
    };
  });

  out.neverAttempted = await page.evaluate(() => {
    const tr = [...document.querySelectorAll('#qTable tbody tr')].find(r => r.textContent.includes('BASICS-CIRCLE-AREA'));
    if (!tr) return null;
    const rate = tr.querySelector('.q-rate');
    return { text: rate?.textContent, isEmpty: rate?.classList.contains('is-empty') };
  });

  /* 排序：按通过率升序，b02（25%）应排在 b01（100%）前面 */
  await page.select('#qSort', 'rate-asc');
  await sleep(1600);

  out.sortedFirst = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('#qTable tbody tr')];
    const idOf = tr => tr.querySelectorAll('td')[1]?.textContent.trim();
    return rows.slice(0, 3).map(idOf);
  });

  /* ---------- 标题列的对齐 ---------- */
  await page.click('#bankList');
  out.titleAlign = await page.evaluate(() => {
    const tr = document.querySelector('#qTable tbody tr');
    if (!tr) return null;
    const tds = [...tr.querySelectorAll('td')];
    const btn = tr.querySelector('.q-title-btn');
    if (!btn || !tds[2]) return null;

    const r = btn.getBoundingClientRect();
    const c = tds[2].getBoundingClientRect();

    return {
      /* 标题按钮左右是否居中于单元格中心 */
      offset: Math.round((r.left + r.width / 2) - (c.left + c.width / 2)),
      align: getComputedStyle(btn).textAlign,
      otherAlign: tds[1] ? getComputedStyle(tds[1]).textAlign : '',
    };
  });

  /* ---------- 预览弹层 ---------- */
  await page.evaluate(() => document.querySelector('#qTable tbody tr .q-title-btn')?.click());
  await sleep(1100);

  out.preview = await page.evaluate(() => {
    const box = document.querySelector('.q-preview-box');
    const body = document.getElementById('qPreviewBody');
    const head = document.querySelector('.q-preview-head');
    const x = document.getElementById('qPreviewClose');
    const metaTags = [...(body?.querySelectorAll('.q-preview-meta .q-preview-tag') || [])]
      .map(t => t.textContent);

    return {
      open: !!box,
      width: box ? Math.round(box.getBoundingClientRect().width) : 0,
      stickyHead: head ? getComputedStyle(head).position : '',
      headHeight: head ? Math.round(head.getBoundingClientRect().height) : 0,
      /* 顶栏标题是题名，不是「题目预览 · b01」那种废话 */
      headTitle: document.getElementById('qPreviewTitle')?.textContent || '',
      headSub: document.getElementById('qPreviewSub')?.textContent || '',
      /* 关闭按钮是图标，不是文字按钮 */
      closeIsIcon: !!x?.querySelector('svg') && x.textContent.trim() === '',
      closeShape: x ? getComputedStyle(x).borderRadius : '',
      /* 元信息条不再重复顶栏里已有的字段 */
      metaTags,
      monoLimits: !!body?.querySelector('.q-preview-text.is-mono'),
      ioCols: body?.querySelector('.q-preview-io')
        ? getComputedStyle(body.querySelector('.q-preview-io')).gridTemplateColumns.split(' ').length
        : 0,
    };
  });

  /* 窄屏：样例改单列、提示改竖排、弹层铺满 */
  await page.setViewport({ width: 480, height: 900 });
  await sleep(500);

  out.narrow = await page.evaluate(() => {
    const box = document.querySelector('.q-preview-box');
    const io = document.getElementById('qPreviewBody')?.querySelector('.q-preview-io');
    const hint = document.getElementById('qPreviewBody')?.querySelector('.q-preview-hint');
    return {
      fullWidth: box ? Math.round(box.getBoundingClientRect().width) >= window.innerWidth - 2 : false,
      ioCols: io ? getComputedStyle(io).gridTemplateColumns.split(' ').length : 0,
      hintColumn: hint ? getComputedStyle(hint).flexDirection === 'column' : false,
      bodyClipX: getComputedStyle(document.body).overflowX,
    };
  });

  await page.setViewport({ width: 1600, height: 1000 });
  await sleep(300);

  out.pageErrors = errs;
  await browser.close();
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  noPageErrors: (out.pageErrors || []).length === 0,

  /* 通过率算对了 */
  rate100: out.b01?.rate === 100 && out.b01?.attempts === 4,
  rate25: out.b02?.rate === 25 && out.b02?.attempts === 4,
  /* 没人做过是 null，不是 0 —— 这两件事不一样 */
  neverAttemptedIsNull: out.b03?.rate === null && out.b03?.attempts === 0,

  /* 引用关系 */
  assignmentRefFound: (out.b01?.refs || []).some(r => r.kind === 'assignment'),
  examRefFound: (out.b02?.refs || []).some(r => r.kind === 'exam'),
  noRefsWhenUnused: (out.b03?.refs || []).length === 0,

  /* 界面 */
  hasRateColumn: out.headers?.includes('通过率') === true,
  hasRefColumn: out.headers?.includes('引用') === true,
  rendersRate: out.rowSample?.rate === '100%',
  marksEasy: out.rowSample?.rateEasy === true,
  rendersRefCount: out.rowSample?.refs === '1',
  refTooltipHasTitle: /引用 b01 的作业/.test(out.rowSample?.refsTitle || ''),
  rendersDashWhenUnattempted: out.neverAttempted?.text === '—' && out.neverAttempted?.isEmpty === true,

  /* 排序生效：25% 排在 100% 前面 */
  sortPutsHardestFirst: out.sortedFirst?.[0] === 'BASICS-CELSIUS-TO-FAHRENHEIT',

  /* 标题列和其他列一样居中：「居中」要靠 offset ≈ 0 判断，
     只看 text-align 的话，一个 padding 不对称的实现也能过 */
  titleCentered: Math.abs(out.titleAlign?.offset ?? 999) <= 1,
  titleAlignInherits: out.titleAlign?.align === out.titleAlign?.otherAlign,

  /* 预览弹层 */
  previewOpens: out.preview?.open === true,
  previewIsWide: (out.preview?.width || 0) >= 820,
  previewHeadSticky: out.preview?.stickyHead === 'sticky',
  limitsAreMono: out.preview?.monoLimits === true,
  /* 宽屏下样例是两列 */
  ioIsTwoCols: out.preview?.ioCols === 2,

  /* 顶栏：高度紧凑、标题是题名、关闭是图标 */
  headIsCompact: (out.preview?.headHeight || 999) <= 64,
  headShowsTitleNotLabel: (out.preview?.headTitle || '').length > 0
    && !/^题目预览/.test(out.preview?.headTitle || ''),
  /*
   * 副标题形如「b02 · 简单 · 10 分」。
   *
   * 不写死 b01 —— 前面切过「按通过率升序」，第一行已经不是 b01 了；
   * 写死题号会让这条断言变成「排序没生效」的误报。
   */
  headSubHasIdAndLevel: /^BASICS-CELSIUS-TO-FAHRENHEIT\b/.test(out.preview?.headSub || '')
    && /简单|中等|困难/.test(out.preview?.headSub || ''),
  closeIsIconButton: out.preview?.closeIsIcon === true,
  closeIsRound: out.preview?.closeShape === '50%',

  /* 元信息条不重复顶栏已有的字段 —— 同一屏里出现两遍会让人以为是两组数 */
  metaNoDuplicateId: !(out.preview?.metaTags || []).includes('BASICS-CELSIUS-TO-FAHRENHEIT'),
  metaNoDuplicateLevel: !(out.preview?.metaTags || []).includes('简单'),
  metaKeepsTopic: (out.preview?.metaTags || []).some(t => t.includes('基础语法')),

  /* 窄屏响应式 */
  narrowFullWidth: out.narrow?.fullWidth === true,
  narrowIoOneCol: out.narrow?.ioCols === 1,
  narrowHintStacked: out.narrow?.hintColumn === true,
  narrowNoHorizontalScroll: out.narrow?.bodyClipX === 'clip',
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
