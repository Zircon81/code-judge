/**
 * 学习面板的错题本。
 *
 * 修掉的核心缺陷：`listReviews` 原来用 `history.reverse()` 回放提交，
 * 隐含假设 readSubmissions 返回新到旧。但它根本没排序 ——
 * JSON 后端按文件数组顺序，SQLite 后端按查询顺序。
 *
 * 顺序一旦反了，会先处理「订正通过」再处理「做错」，
 * 状态最后被改回 correction，于是所有错题永远停在待订正：
 * 三日复习从不安排，到期复习与复习已通过两态从不出现。
 *
 * 验收：
 *   A. 回放顺序与存储顺序无关：打乱 submissions 数组，结果必须相同
 *   B. 四态齐全：due / correction / scheduled / mastered
 *   C. 到期判定：订正满三日才转 due
 *   D. 复习题命中后转 mastered
 *   E. 前端：chip 计数、筛选、徽标与色条
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const DIR = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (10120 + Math.floor(Math.random() * 8));
const BASE = 'http://127.0.0.1:' + PORT;
const ADMIN_PASS = 'test-admin-pass';
const DAY = 86400000;
const sleep = ms => new Promise(r => setTimeout(r, ms));

const out = {};

fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, 'public', 'data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DIR, f));
}
for (const f of ['users.json', 'submissions.json', 'exams.json', 'drafts.json', 'classes.json',
  'assignments.json', 'papers.json', 'notes.json', 'favorites.json', 'tags.json']) {
  fs.writeFileSync(path.join(DIR, f), '[]', 'utf8');
}

let child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: ADMIN_PASS, PYEXAM_DATA_DIR: DIR, PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});

const api = async (token, p, body) => {
  const res = await fetch(BASE + p, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const t = await res.text();
  try { return { status: res.status, data: JSON.parse(t) }; } catch { return { status: res.status, data: null }; }
};

const waitUp = async () => {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) return; } catch { /* 等 */ }
  }
};

const restart = async () => {
  child.kill('SIGKILL');
  await sleep(900);
  child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
      ADMIN_PASSWORD: ADMIN_PASS, PYEXAM_DATA_DIR: DIR, PYEXAM_DISABLE_DOCKER: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  await waitUp();
};

try {
  await waitUp();

  const stu = await api(null, '/api/auth/register', { username: 'rev_t', password: 'pass1234' });
  const token = stu.data?.token;
  const uid = stu.data?.user?.id;

  const Q = JSON.parse(fs.readFileSync(path.join(DIR, 'questions.json'), 'utf8'));
  const list = Array.isArray(Q) ? Q : Q.questions;
  const basics = list.filter(q => q.topic === (list[0]?.topic || 'basics'));
  const [q1, q2, q3, q4] = basics;

  const now = Date.now();
  const mk = (qid, ts, all, idx) => ({
    id: 'x' + idx,
    userId: uid,
    questionId: qid,
    ts,
    passed: all ? 5 : 2,
    total: 5,
    score: all ? 100 : 40,
    all,
    language: 'python',
    code: '',
    verdict: all ? 'AC' : 'WA',
  });

  /*
   * 四种情形：
   *   q1  12 天前错 → 9 天前对     订正满三日 → due
   *   q2  2 天前错，未订正          → correction
   *   q3  2 天前错 → 1 天前对      订正未满三日 → scheduled
   *   q4  20 天前错 → 18 天前对 → 复习题通过 → mastered
   */
  let base = [
    mk(q1.id, now - 12 * DAY, false, 0),
    mk(q1.id, now - 9 * DAY, true, 1),
    mk(q2.id, now - 2 * DAY, false, 2),
    mk(q3.id, now - 2 * DAY, false, 3),
    mk(q3.id, now - 1 * DAY, true, 4),
    mk(q4.id, now - 20 * DAY, false, 5),
    mk(q4.id, now - 18 * DAY, true, 6),
  ];

  const SUB = path.join(DIR, 'submissions.json');
  fs.writeFileSync(SUB, JSON.stringify(base, null, 2), 'utf8');
  await restart();

  const r1 = await api(token, '/api/mistakes');
  const rows1 = r1.data?.reviews || [];
  const stateOf = (rows, qid) => rows.find(r => r.questionId === qid)?.state || '';

  out.firstOrder = rows1.map(r => `${r.questionId}:${r.state}`);
  out.q1State = stateOf(rows1, q1.id);
  out.q2State = stateOf(rows1, q2.id);
  out.q3State = stateOf(rows1, q3.id);
  out.q4State = stateOf(rows1, q4.id);

  /* 到期时间应约等于「订正时间 + 3 天」 */
  const q1row = rows1.find(r => r.questionId === q1.id);
  out.q1DueDelta = q1row?.dueAt ? Math.round((q1row.dueAt - (now - 9 * DAY)) / DAY) : -1;
  out.q1HasFollowUp = !!q1row?.followUpId;
  out.q1FollowUpDiffers = q1row?.followUpId !== q1.id;

  /* A. 顺序无关：把数组彻底打乱再读一次 */
  const shuffled = [...base].reverse();
  fs.writeFileSync(SUB, JSON.stringify(shuffled, null, 2), 'utf8');
  await restart();

  const r2 = await api(token, '/api/mistakes');
  const rows2 = r2.data?.reviews || [];
  out.secondOrder = rows2.map(r => `${r.questionId}:${r.state}`);
  out.orderInvariant = JSON.stringify(
    rows1.map(r => [r.questionId, r.state]).sort(),
  ) === JSON.stringify(
    rows2.map(r => [r.questionId, r.state]).sort(),
  );

  /* E. 界面 */
  const browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1100, height: 950 });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 160)));

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);
  await page.evaluate((t) => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
    sessionStorage.setItem('pyexam_token', t);
  }, token);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(3200);

  await page.evaluate(() => document.getElementById('studyBtn')?.click());
  await sleep(900);
  await page.evaluate(() => {
    const tab = [...document.querySelectorAll('.study-tab')].find(b => (b.textContent || '').includes('错题'));
    tab?.click();
  });
  await sleep(1600);

  out.ui = await page.evaluate(() => {
    const qa = s => [...document.querySelectorAll(s)];
    return {
      chips: qa('.review-chip').map(x => x.textContent.trim()),
      entries: qa('.review-entry').length,
      badges: qa('.review-badge').map(x => x.textContent.trim()),
      entryClasses: qa('.review-entry').map(x => x.className),
      duePrimary: !!document.querySelector('.review-entry.is-due .tiny.is-primary'),
      reasonSelects: qa('.review-reason').length,
    };
  });

  /* 点「到期复习」chip，只应剩那一类 */
  await page.evaluate(() => {
    const chip = [...document.querySelectorAll('.review-chip')].find(c => (c.textContent || '').includes('到期复习'));
    chip?.click();
  });
  await sleep(400);

  out.filtered = await page.evaluate(
    () => [...document.querySelectorAll('.review-entry')].map(x => x.className.replace('review-entry is-', '')),
  );

  /* 再点「全部」，回到四条 */
  await page.evaluate(() => {
    const chip = [...document.querySelectorAll('.review-chip')].find(c => (c.textContent || '').includes('全部'));
    chip?.click();
  });
  await sleep(400);

  out.afterAll = await page.evaluate(() => document.querySelectorAll('.review-entry').length);

  out.pageErrors = errs;
  await browser.close();
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  noFatal: !out.fatal,
  noPageErrors: (out.pageErrors || []).length === 0,

  /* B. 四态齐全 */
  dueState: out.q1State === 'due',
  correctionState: out.q2State === 'correction',
  scheduledState: out.q3State === 'scheduled',
  masteredState: out.q4State === 'mastered',
  fourStatesPresent: new Set([out.q1State, out.q2State, out.q3State, out.q4State]).size === 4,

  /* C. 到期时间约为订正后三日 */
  dueAfterThreeDays: out.q1DueDelta === 3,
  /* 复习题不能是原题本身，否则「复习」只是重做一遍 */
  followUpIsAnother: out.q1HasFollowUp === true && out.q1FollowUpDiffers === true,

  /* A. 与存储顺序无关 —— 修复的核心 */
  orderInvariant: out.orderInvariant === true,

  /* E. 界面 */
  chipCount: out.ui?.chips?.length === 5,
  chipHasAllFour: ['到期复习', '待订正', '等待复习', '复习已通过']
    .every(t => (out.ui?.chips || []).some(c => c.includes(t))),
  fourEntries: out.ui?.entries === 4,
  badgesMatch: (out.ui?.badges || []).length === 4,
  entryStated: (out.ui?.entryClasses || []).filter(c => /is-(due|correction|scheduled|mastered)/.test(c)).length === 4,
  dueHasPrimaryButton: out.ui?.duePrimary === true,
  reasonSelectPerEntry: out.ui?.reasonSelects === 4,

  /* 筛选 */
  filterDueOnly: JSON.stringify(out.filtered) === JSON.stringify(['due']),
  filterAllRestores: out.afterAll === 4,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
