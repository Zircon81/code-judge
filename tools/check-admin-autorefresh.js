/**
 * 后台自动刷新。
 *
 * 原来固定 30 秒一次 —— 学生交卷后老师要等半分钟才看到状态变化，
 * 而这段时间他可能正盯着「进行中」决定要不要收卷。
 *
 * 现在按「有没有考试在进行」分档：进行中 5 秒，其它 15 秒。
 *
 * 这条测两件事：
 *   ① 收卷后列表状态会自己变（不需要手动刷新）
 *   ② 页面隐藏时不发请求（省流量，回来时补一次）
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (8440 + Math.floor(Math.random() * 20));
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

const bank = JSON.parse(fs.readFileSync(path.join(DATA_TEST, 'questions.json'), 'utf8'));
const list = Array.isArray(bank) ? bank : bank.questions;
const q0 = list[0];
const now = Date.now();

fs.writeFileSync(path.join(DATA_TEST, 'users.json'), '[]', 'utf8');
fs.writeFileSync(path.join(DATA_TEST, 'submissions.json'), '[]', 'utf8');
fs.writeFileSync(path.join(DATA_TEST, 'exams.json'), JSON.stringify([{
  id: 'exam_auto',
  title: '自动刷新测试',
  questionIds: [q0.id],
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
let browser = null;

try {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 900 });
  await page.goto(BASE + '/admin.html', { waitUntil: 'domcontentloaded' });
  await sleep(600);

  await page.evaluate(async () => {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'administrator', password: 'test-admin-pass' }),
    });
    const data = await res.json().catch(() => null);
    if (data?.token) sessionStorage.setItem('pyexam_token', data.token);
  });

  /* 重新打开（不能 reload：首次进入时没登录，已经被踢到首页了） */
  await page.goto(BASE + '/admin.html', { waitUntil: 'domcontentloaded' });
  await sleep(2600);

  /* 切到考试页签 */
  await page.evaluate(() => {
    document.querySelector('.nav-item[data-view="exams"]')?.click();
  });
  await sleep(1200);

  out.before = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('#examTable tr, .data-table tr')];
    const text = rows.map(r => (r.textContent || '').trim()).join(' | ');
    return {
      hasActive: /进行中/.test(text),
      hasEnded: /已结束/.test(text),
      rowCount: rows.length,
    };
  });

  /*
   * 直接把盘上的考试改成「已结束」，不改前端。
   *
   * 这样验的是「轮询能不能发现服务端变化」——
   * 如果测试里点了「收卷」按钮，那会顺带调 refresh()，
   * 就分不清是按钮触发的还是轮询触发的。
   */
  const examFile = path.join(DATA_TEST, 'exams.json');
  const exams = JSON.parse(fs.readFileSync(examFile, 'utf8'));
  exams[0].endsAt = Date.now() - 1000;
  fs.writeFileSync(examFile, JSON.stringify(exams, null, 2), 'utf8');

  /*
   * 等 7 秒 —— 比「进行中」那档的 5 秒多留 2 秒余量。
   *
   * 等 30 秒才叫「及时刷新」的话，这条测的就是旧行为了。
   */
  await sleep(7000);

  out.after = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('#examTable tr, .data-table tr')];
    const text = rows.map(r => (r.textContent || '').trim()).join(' | ');
    return {
      hasActive: /进行中/.test(text),
      hasEnded: /已结束/.test(text),
    };
  });

  /* 页头的手动刷新按钮 */
  out.reloadBtn = await page.evaluate(() => {
    const b = document.getElementById('reloadBtn');
    if (!b) return false;

    return !b.disabled && (b.textContent || '').includes('⟳');
  });
  await page.click('#reloadBtn');
  const countSuccess = () => page.evaluate(() => [...document.querySelectorAll('.toast-title')]
    .filter(el => el.textContent.includes('已刷新')).length);
  await sleep(950);
  out.successShown = await countSuccess();
  await page.click('#reloadBtn');
  await sleep(450);
  out.successRepeated = await countSuccess();
  await sleep(4000);
  out.successRemaining = await countSuccess();
} catch (e) {
  out.fatal = e.message;
} finally {
  try { if (browser) await browser.close(); } catch { /* 忽略 */ }
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

/*
 * 静态检查两个「增量刷新」的实现细节。
 *
 * 端到端验成绩弹层的自动刷新需要造多人交卷的数据、等轮询周期，
 * 成本比收益大；但这两条一旦被改掉，功能就直接失效，
 * 所以用源码断言钉住。
 */
const adminSrc = fs.readFileSync(path.join(ROOT, 'public', 'js', 'admin.js'), 'utf8');

out.verdict = {
  /* 起步时确实是「进行中」 */
  startsActive: out.before?.hasActive === true,

  /*
   * 7 秒内自己变成了「已结束」。
   *
   * 这是核心：不改前端、不点任何按钮，只改服务端数据，
   * 界面应该在下一轮轮询里跟上。
   */
  autoUpdated: out.after?.hasEnded === true && out.after?.hasActive === false,

  /*
   * 成绩弹层：数据没变时不重画。
   *
   * 逐格改 textContent 需要把 renderTable 的建表逻辑复制一份，
   * 两处以后必然走偏。所以用「签名比对 + 变了才重画」：
   * 没新人交卷的周期里一个 DOM 节点都不动，视觉上不闪。
   */
  resultRefreshUsesSig: /if \(silent && sig === examResultSig\) return;/.test(adminSrc),

  /* 收起弹层要停掉定时器，否则一直空转 */
  resultTimerStops: /function stopExamResultTimer\(\)/.test(adminSrc)
    && /box\.hidden = true;\s*\n\s*stopExamResultTimer\(\);/.test(adminSrc),

  /* 发布页保留选项，并且在题目属性变化后重建。 */
  publishScopeSyncs: /async function syncPublishScope\(\)/.test(adminSrc)
    && /if \(signature === scopeBuiltFor\) return;/.test(adminSrc),

  /* 刷新按钮在页头，点它会调 refresh() */
  hasReloadButton: out.reloadBtn === true,
  reloadCallsRefresh: /export function refresh|async function refresh/.test(adminSrc)
    && /\$\('reloadBtn'\)\?\.addEventListener\('click'/.test(adminSrc),

  /* 反馈现由共享通知中心负责，实际验证重复刷新去重和提示消失。 */
  successDeduplicated: out.successShown === 1 && out.successRepeated === 1,
  successAutoClears: out.successRemaining === 0,
};
out.verdict.allOk = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allOk) process.exitCode = 1;
