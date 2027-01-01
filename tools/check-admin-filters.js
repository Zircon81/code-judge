/**
 * 后台的结构化筛选项。
 *
 * 验两处：
 *   题库   —— 专题 / 难度 / 状态三个下拉，以及和文本搜索的交集
 *   考试   —— 文本 + 状态
 *
 * 关键不是「下拉能选」，而是**筛出来的行数对得上真实数据**：
 * 一个永远返回全部的下拉，界面上看起来完全正常。
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9050 + Math.floor(Math.random() * 10));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const ADMIN_PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}
for (const f of ['users.json', 'submissions.json', 'exams.json', 'drafts.json']) {
  fs.writeFileSync(path.join(DATA_TEST, f), '[]', 'utf8');
}

/* 真值：直接读题库算出来，用来对照页面上的行数 */
const bank = JSON.parse(fs.readFileSync(path.join(DATA_TEST, 'questions.json'), 'utf8'));
const qs = Array.isArray(bank) ? bank : bank.questions;

const truth = {
  total: qs.length,
  hard: qs.filter(q => q.level === '困难').length,
  upperMid: qs.filter(q => q.difficulty >= 60 && q.difficulty <= 70).length,
  easy: qs.filter(q => q.level === '简单').length,
  topics: [...new Set(qs.map(q => q.topic))].length,
  /* 取第一个专题，用它验「按专题筛」 */
  firstTopic: qs[0].topic,
  firstTopicCount: qs.filter(q => q.topic === qs[0].topic).length,
};

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: ADMIN_PASS, PYEXAM_DATA_DIR: DATA_TEST, PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});

let browser = null;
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

  /* 造三场考试：一场进行中（默认发布就是进行中）、两场不可能 —— 只能有一场同时进行 */
  await api(token, '/api/exam/start', {
    title: '筛选测试考试',
    questionIds: qs.slice(0, 2).map(q => q.id),
    durationMs: 3600000,
  });

  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1500, height: 940 });

  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 140)));

  await page.goto(BASE + '/admin.html', { waitUntil: 'domcontentloaded' });
  await sleep(600);
  await page.evaluate((t) => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
    sessionStorage.setItem('pyexam_token', t);
  }, token);

  /* ---------------- 题库 ---------------- */
  await page.goto(BASE + '/admin.html#questions', { waitUntil: 'domcontentloaded' });
  await sleep(3200);

  const rows = () => page.evaluate(() => document.querySelectorAll('#qTable tbody tr').length);
  const setSel = async (id, val) => {
    await page.evaluate((i, v) => {
      const el = document.getElementById(i);
      if (!el) return;
      el.value = v;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, id, val);
    await sleep(280);
  };

  out.pageSize = await rows();
  await page.setViewport({width:390,height:840});
  await sleep(400);
  out.mobileFits = await page.evaluate(() => {
    const el = document.querySelector('.bank-frame');
    return el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth;
  });
  await page.setViewport({width:1500,height:940});
  await sleep(400);
  await page.click('#bankMetrics [data-quick="hard"]');
  out.hardCount = await page.$eval('#qCount', el => parseInt(el.textContent, 10));
  await page.click('#bankMetrics [data-quick=""]');
  await page.click('#bankTopics .bank-topic[data-topic]:not(.bank-topic-all)');
  out.sidebar = await page.$eval('#qTopic', el => el.value);
  await page.click('#qReset');
  await page.click('#bankPageCheck');
  await page.click('#bankNext');
  await page.click('#qTable tbody input');
  await page.click('#bankSelected');
  out.selected = await page.evaluate(() => document.querySelector('#qCount').textContent);
  await page.click('#qBulkClear');
  await page.click('#qReset');
  await page.click('.q-title-btn');
  await page.waitForSelector('#qPreview:not([hidden])');
  const preview = async () => {
    await page.waitForFunction(() => document.querySelector('#qPreviewTitle').textContent !== '读取中…', {timeout:3000});
    return page.$eval('#qPreviewTitle', el => el.textContent);
  };
  const first = await preview();
  await page.click('#bankLater');
  out.stepped = first !== await preview();
  await page.click('#qPreviewClose');
  await page.click('#bankList');
  out.table = await page.$eval('#qTable tbody tr', el => getComputedStyle(el).display);
  await setSel('bankSize','0');
  out.qAll = await rows();

  /* 专题下拉：选项数量应等于真实专题数 + 「全部专题」 */
  out.topicOptions = await page.evaluate(() => document.getElementById('qTopic')?.options.length || 0);
  out.topicFilled = out.topicOptions > 1;

  /* 按专题 */
  await setSel('qTopic', truth.firstTopic);
  out.qByTopic = await rows();
  await setSel('qTopic', '');

  /* 按难度 */
  await setSel('qLevel', '困难');
  out.qHard = await rows();
  await setSel('qLevel', '中等偏难');
  out.qUpperMid = await rows();
  await setSel('qLevel', '');

  /* 按状态：全部都是已发布（题库初始状态），所以「未发布」应为 0 */
  await setSel('qState', 'off');
  out.qUnpublished = await rows();
  await setSel('qState', 'on');
  out.qPublished = await rows();
  await setSel('qState', '');

  /*
   * 组合：难度 + 文本。
   *
   * 搜一个必定不存在的词 —— 只要结果是 0 行，就说明
   * 「文本条件」真的叠在「下拉条件」之上，而不是两条各算各的。
   */
  await setSel('qLevel', '困难');
  await page.evaluate(() => {
    const el = document.getElementById('qFilter');
    el.value = '__不存在的关键词__';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await sleep(320);
  out.qCombinedEmpty = await rows();

  /* 清空 */
  await page.evaluate(() => document.getElementById('qReset')?.click());
  await sleep(350);
  out.qAfterReset = await rows();

  /* ---------------- 考试记录 ---------------- */
  await page.goto(BASE + '/admin.html#exams', { waitUntil: 'domcontentloaded' });
  await sleep(2600);

  const eRows = () => page.evaluate(() => document.querySelectorAll('#examTable tbody tr').length);

  out.eAll = await eRows();

  await page.evaluate(() => {
    const el = document.getElementById('examState');
    el.value = 'active';
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await sleep(300);
  out.eActive = await eRows();

  await page.evaluate(() => {
    const el = document.getElementById('examState');
    el.value = 'ended';
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await sleep(300);
  out.eEnded = await eRows();

  /* 恢复 */
  await page.evaluate(() => {
    const el = document.getElementById('examState');
    el.value = '';
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await sleep(300);
  out.eRestored = await eRows();

  out.pageErrors = errs;
} catch (e) {
  out.fatal = e.message;
} finally {
  try { if (browser) await browser.close(); } catch { /* 忽略 */ }
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  noPageErrors: (out.pageErrors || []).length === 0,

  /* 题库 */
  paged: out.pageSize === 12 && out.selected?.startsWith('13 /'),
  quickFilter: out.hardCount === qs.filter(q => q.difficulty >= 90).length,
  sidebar: out.sidebar === truth.firstTopic,
  mobileFits: out.mobileFits,
  previewNavigation: out.stepped,
  tableLayout: out.table === 'table-row',
  loadsAll: out.qAll === truth.total,
  topicDropdownFilled: out.topicFilled === true,
  filtersByTopic: out.qByTopic === truth.firstTopicCount,
  filtersByLevel: out.qHard === truth.hard,
  filtersUpperMid: out.qUpperMid === truth.upperMid,
  filtersByState: out.qUnpublished === 0 && out.qPublished === truth.total,
  combinesWithText: out.qCombinedEmpty === 0,
  resetRestores: out.qAfterReset === truth.total,

  /* 考试记录 */
  examLists: (out.eAll || 0) >= 1,
  examFiltersActive: out.eActive === 1,
  examFiltersEnded: out.eEnded === 0,
  examRestores: out.eRestored === out.eAll,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ truth, ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
