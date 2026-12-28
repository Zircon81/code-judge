/**
 * 考试期间三处题数必须一致。
 *
 * 截图里出现过：左侧专题卡片写「模拟考试 0/2」，题号写「第 1 题 / 共 1 题」，
 * 底部写「通过 0 / 1」。同一个页面三个数字，用户会以为题库丢了题。
 *
 * 根因是两处：
 *   ① restorePaper 在 applyMode 之前跑，把上次练习的卷子盖到题单上
 *   ② loadTopic 在 applyMode 之前跑，按「上次记住的专题」过滤了题单
 *
 * 这条测试真的起一场考试、刷新页面，再把三处数字读出来。
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (8300 + Math.floor(Math.random() * 20));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'solutions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}

/* 题单挑两道「不同专题」的题 —— 这正是按专题过滤会漏题的场景 */
const bank = JSON.parse(fs.readFileSync(path.join(DATA_TEST, 'questions.json'), 'utf8'));
const list = Array.isArray(bank) ? bank : bank.questions;

const byTopic = new Map();
for (const q of list) {
  if (!byTopic.has(q.topic)) byTopic.set(q.topic, q);
}
const picked = [...byTopic.values()].slice(0, 2);
const qA = picked[0];
const qB = picked[1];

const now = Date.now();
fs.writeFileSync(path.join(DATA_TEST, 'users.json'), '[]', 'utf8');
fs.writeFileSync(path.join(DATA_TEST, 'submissions.json'), '[]', 'utf8');
fs.writeFileSync(path.join(DATA_TEST, 'exams.json'), JSON.stringify([{
  id: 'exam_counts',
  title: '模拟考试',
  questionIds: [qA.id, qB.id],
  startAt: now - 60000,
  endsAt: now + 3600000,
  durationMs: 3600000,
  createdBy: 'admin',
  createdAt: now - 120000,
  answers: {},
  submitted: {},
  violations: {},
}], null, 2), 'utf8');

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: 'test-admin-pass',
    PYEXAM_DATA_DIR: DATA_TEST,
    PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});

const out = {};
const rnd = () => Math.random().toString(36).slice(2, 6);
let browser = null;

try {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 900 });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(600);

  /* 注册并登录（考试期间注册也允许，这里只是拿个学生账号） */
  const reg = await page.evaluate(async () => {
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'cnt_' + Math.random().toString(36).slice(2, 6), password: 'pass1234' }),
    });
    const data = await res.json().catch(() => null);
    if (data?.token) sessionStorage.setItem('pyexam_token', data.token);
    return { status: res.status, hasToken: !!data?.token };
  });
  out.register = reg;

  /*
   * 先制造一个「上次练习的卷子」。
   *
   * 这正是 bug 的触发条件：localStorage 里留着 selfPaper，
   * boot 时 restorePaper 会把它盖到考试题单上。
   */
  await page.evaluate(() => {
    localStorage.setItem('pyexam:selfPaper', JSON.stringify({
      ids: ['sz01'],
      name: '上次的自测卷',
      createdAt: Date.now(),
    }));
    /* 也留一个上次的专题，验证「按专题过滤」这条路径 */
    localStorage.setItem('pyexam:topic', 'dsu');
  });

  /* 重新进页面，让 boot 走完整流程 */
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(2600);

  out.counts = await page.evaluate(() => {
    const pair = text => {
      const m = (text || '').match(/(\d+)\s*\/\s*(\d+)/);
      return m ? { done: Number(m[1]), total: Number(m[2]) } : null;
    };

    /* 类名照抄 ui.js：题号是 .qi-pos，进度是 #progressLabel */
    const pos = document.querySelector('.qi-pos')?.textContent || '';
    const posM = pos.match(/共\s*(\d+)\s*题/);

    return {
      /* 专题卡片右上角：0/2 */
      topicCount: pair(document.querySelector('.topic-tab .tt-count')?.textContent),
      /* 题号：第 1 题 / 共 2 题 */
      posTotal: posM ? Number(posM[1]) : null,
      posText: pos.trim(),
      /* 底部进度：通过 0 / 2 */
      progress: pair(document.getElementById('progressLabel')?.textContent),
      /* 下拉里实际有几条 */
      optionCount: document.querySelectorAll('#qSelect option').length,
      labelRaw: (document.getElementById('progressLabel')?.textContent || '').trim(),
      /* 是否真的在考试模式 */
      isExam: !!document.querySelector('.exam-bar:not([hidden])'),
      topicName: (document.querySelector('.topic-tab .tt-name')?.textContent || '').trim(),
    };
  });
} catch (e) {
  out.fatal = e.message;
} finally {
  try { if (browser) await browser.close(); } catch { /* 忽略 */ }
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const total = out.counts?.posTotal;
const topicTotal = out.counts?.topicCount?.total;
const optCount = out.counts?.optionCount;

const progressTotal = out.counts?.progress?.total;

out.verdict = {
  /* 真在考试模式 —— 否则下面几条测的是练习页，毫无意义 */
  inExamMode: out.counts?.isExam === true,

  /* 题单两题，四处数字都必须报 2 */
  topicSaysTwo: topicTotal === 2,
  positionSaysTwo: total === 2,
  listSaysTwo: optCount === 2,
  progressSaysTwo: progressTotal === 2,

  /* 四处一致（这才是用户看到的东西） */
  allAgree: topicTotal === total && total === optCount
    && progressTotal === total,

  /* 专题名是考试标题，不是上次记住的 'dsu' */
  topicNamedAfterExam: /模拟考试/.test(out.counts?.topicName || ''),
};
out.verdict.allOk = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allOk) process.exitCode = 1;
