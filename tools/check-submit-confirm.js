/**
 * 交卷二次确认。
 *
 * 原来是 `window.confirm('确认交卷？')` —— 一行字，学生点「确定」时
 * 什么都没核对。现在要弹层里摆出剩余时间和未通过题数。
 *
 * 验四件事：
 *   ① 点「交卷」先弹层，不直接交
 *   ② 弹层里有实际信息（不是空壳）
 *   ③ 「继续作答」关掉后仍在考试
 *   ④ 「确认交卷」才真的交
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (8380 + Math.floor(Math.random() * 20));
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
const picked = [...new Map(list.map(q => [q.topic, q])).values()].slice(0, 2);
const now = Date.now();

fs.writeFileSync(path.join(DATA_TEST, 'users.json'), '[]', 'utf8');
fs.writeFileSync(path.join(DATA_TEST, 'submissions.json'), '[]', 'utf8');
fs.writeFileSync(path.join(DATA_TEST, 'exams.json'), JSON.stringify([{
  id: 'exam_submit',
  title: '交卷确认测试',
  questionIds: picked.map(q => q.id),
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
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(600);

  const me = await page.evaluate(async () => {
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'sub_' + Math.random().toString(36).slice(2, 6),
        password: 'pass1234',
      }),
    });
    const data = await res.json().catch(() => null);
    if (data?.token) sessionStorage.setItem('pyexam_token', data.token);
    return { id: data?.user?.id || '', token: data?.token || '' };
  });

  /*
   * 把应考人改成「我 + 一个不会交卷的幽灵」。
   *
   * 原因：这场考试原本不指定应考人，于是「全体学生」就是名单，
   * 而测试里只有一个学生 —— 他一交卷，整场就满足了「全部交卷」
   * 提前结束，题库随之恢复，等待遮罩自然不该出现。
   * 那样就验不到遮罩了。
   *
   * 加一个不存在的 id 之后，`submitted` 里永远没有它，
   * 整场保持 active，遮罩才会出现 —— 这才是要测的场景：
   *  **我交了，但别人还在考。**
   */
  if (me.id) {
    fs.writeFileSync(path.join(DATA_TEST, 'exams.json'), JSON.stringify([{
      id: 'exam_submit',
      title: '交卷确认测试',
      questionIds: picked.map(q => q.id),
      startAt: now - 60000,
      endsAt: now + 3600000,
      durationMs: 3600000,
      createdBy: 'admin',
      createdAt: now - 120000,
      participants: [me.id, 'ghost_never_submits'],
      answers: {},
      submitted: {},
      violations: {},
    }], null, 2), 'utf8');
  }

  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(2600);

  /* 进入考试 */
  await page.evaluate(() => document.getElementById('examEndBtn')?.click());
  await sleep(1200);

  /*
   * 「进入考试」的判据是考试条已显示。
   *
   * 不查 lock.hidden —— 那个属性在 applyMode 之后还会被
   * loadTopic / loadQuestion 的 UI 刷新再动一次，
   * 而且真正的「已进入」标记是 lock.dataset.entered。
   * 考试条可见就已经证明进考试模式了。
   */
  out.entered = await page.evaluate(() => {
    const bar = document.getElementById('examBar');
    return !!bar && !bar.hidden;
  });

  /* ① 点交卷 —— 应该弹层，不是直接交 */
  await page.evaluate(() => document.getElementById('examEndBtn')?.click());
  await sleep(600);

  out.modal = await page.evaluate(() => {
    const m = document.getElementById('submitModal');
    const dts = [...document.querySelectorAll('#submitList dt')]
      .map(d => d.textContent.trim());
    const dds = [...document.querySelectorAll('#submitList dd')]
      .map(d => d.textContent.trim());

    return {
      visible: !!m && !m.hidden,
      labels: dts,
      values: dds,
      warnText: (document.getElementById('submitWarn')?.textContent || '').trim(),
      warnVisible: document.getElementById('submitWarn')?.hidden === false,
    };
  });

  /* ② 弹层期间不该已经交卷 */
  out.stillInExam = await page.evaluate(
    () => !document.querySelector('.exam-bar')?.hidden,
  );

  /* ③ 点「继续作答」：关掉，仍在考试 */
  await page.evaluate(() => document.getElementById('submitCancel')?.click());
  await sleep(400);

  out.afterCancel = await page.evaluate(() => ({
    modalHidden: document.getElementById('submitModal')?.hidden === true,
    stillExam: !document.querySelector('.exam-bar')?.hidden,
  }));

  /* ④ 再打开，模拟一次交卷失败：按钮要恢复可点、界面仍在考试态，随后能重试成功 */
  await page.evaluate(() => document.getElementById('examEndBtn')?.click());
  await sleep(500);
  await page.evaluate(() => {
    const real = window.fetch;
    window.__realFetch = real;
    let failed = false;
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : (input?.url || '');
      if (!failed && url.includes('/exam/finish')) {
        failed = true;
        return new Response(JSON.stringify({ error: '模拟交卷失败' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return real(input, init);
    };
  });
  await page.evaluate(() => document.getElementById('submitNow')?.click());
  await sleep(800);
  out.afterFail = await page.evaluate(() => ({
    stillExam: !document.querySelector('.exam-bar')?.hidden,
    status: (document.getElementById('stateBadge')?.textContent || '').trim(),
    submitDisabled: document.getElementById('submitNow')?.disabled === true,
    modalHidden: document.getElementById('submitModal')?.hidden === true,
  }));
  await page.evaluate(() => { if (window.__realFetch) window.fetch = window.__realFetch; });

  await page.evaluate(() => document.getElementById('examEndBtn')?.click());
  await sleep(400);
  out.afterReopen = await page.evaluate(() => ({
    modalVisible: document.getElementById('submitModal')?.hidden === false,
    submitDisabled: document.getElementById('submitNow')?.disabled === true,
  }));
  await page.evaluate(() => document.getElementById('submitNow')?.click());
  await sleep(2200);

  out.afterSubmit = await page.evaluate(() => {
    const bar = document.querySelector('.exam-bar');
    const topic = document.querySelector('.topic-tab .tt-name');
    const pos = document.querySelector('.qi-pos')?.textContent || '';
    const opts = [...document.querySelectorAll('#qSelect option')].map(o => o.textContent);

    /*
     * 状态栏的 id 是 `stateBadge`，不是 `status`；
     * 成绩单画在 `#results`（showExamSummary 的 container 默认值）。
     * 两个 id 都写错的话，读到的是空字符串 —— 看起来像「没刷新」。
     */
    const res = document.getElementById('results');

    return {
      examBarHidden: !!bar?.hidden,
      hasSummary: !!res && !res.hidden && res.textContent.trim().length > 0,
      status: (document.getElementById('stateBadge')?.textContent || '').trim(),

      /*
       * 交卷后必须回到练习态。
       *
       * 只验「考试条消失」不够 —— 那只能说明模式变了，
       * 题目列表可能还停在考试题单上（题号「共 2 题」、专题叫「模拟考试」）。
       */
      topicName: (topic?.textContent || '').trim(),
      posText: pos.trim(),
      optionCount: opts.length,
      /* 下拉里不该再有考试题单的那几道 */
      stillExamPapers: opts.length > 0 && opts.every(o => /^\d+\. /.test(o)) && opts.length <= 2,
    };
  });
/*
 * 刷新页面：交卷状态必须还在。
 *
 * 服务端的整场考试窗口还开着（endsAt 在一小时后），
 * 所以 /api/mode 依然返回 mode: 'exam'。如果前端只看这个字段，
 * 刷新一次就又变回考试中 —— 还能继续作答、还能再交一次。
 */
await page.reload({ waitUntil: 'domcontentloaded' });
await sleep(2600);

out.afterReload = await page.evaluate(() => {
  const bar = document.querySelector('.exam-bar');
  const wait = document.getElementById('submitWait');
  const clock = document.getElementById('waitClock');

  /* 等待遮罩里不能有任何「关闭 / 取消 / 返回」的按钮 */
  const closers = wait
    ? [...wait.querySelectorAll('button')]
      .map(b => (b.textContent || '').trim())
      .filter(t => /关闭|取消|返回|退出|继续/.test(t))
    : [];

  return {
    examBarHidden: !!bar?.hidden,
    status: (document.getElementById('stateBadge')?.textContent || '').trim(),
    /* 进入考试的锁屏不该出现，否则等于要求再「进入考试」一次 */
    lockHidden: !!document.getElementById('examLock')?.hidden,

    /* 交卷后等待锁屏 */
    waitVisible: !!wait && !wait.hidden,
    waitClock: (clock?.textContent || '').trim(),
    waitMeta: (document.getElementById('waitMeta')?.textContent || '').trim(),
    waitClosers: closers,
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

out.verdict = {
  enteredExam: out.entered === true,

  /* ① 弹层出现，且此刻还没交卷 */
  showsModal: out.modal?.visible === true,
  notYetSubmitted: out.stillInExam === true,

  /* ② 信息不是空壳 */
  hasAllRows: (out.modal?.labels || []).length >= 6,
  reportsTotal: (out.modal?.values || []).some(v => /\d+\s*题/.test(v)),

  /*
   * 分数。
   *
   * 两个口径分别验：试卷总分、已通过可得。
   * 只验「有个数字」不够 —— 实现里只写一行「总分 45 分」也能过，
   * 但学生看不出「我现在拿到多少」。
   */
  showsFullScore: (out.modal?.labels || []).includes('试卷总分'),
  showsGotScore: (out.modal?.labels || []).includes('已通过可得'),
  scoreIsNumber: (() => {
    const i = (out.modal?.labels || []).indexOf('试卷总分');
    if (i < 0) return false;
    const v = out.modal?.values?.[i] || '';
    return /^\d+\s*分$/.test(v) && Number(v.replace(/\D/g, '')) > 0;
  })(),

  /* 「未通过 N 题（合计 M 分）」的警示条要出现（两题都没做） */
  warnsUnfinished: out.modal?.warnVisible === true
    && /\d+\s*道题未通过/.test(out.modal?.warnText || '')
    && /合计\s*\d+\s*分/.test(out.modal?.warnText || ''),

  /* ③ 取消后回到考试 */
  cancelCloses: out.afterCancel?.modalHidden === true,
  cancelKeepsExam: out.afterCancel?.stillExam === true,

  /* ④ 确认后才交 */
  confirmSubmits: out.afterSubmit?.examBarHidden === true
    || /已交卷|自动交卷/.test(out.afterSubmit?.status || ''),

  /* ④a 交卷失败要能恢复：仍在考试、有失败提示、按钮重新可点，重试后成功 */
  failKeepsExam: out.afterFail?.stillExam === true,
  failShowsReason: /交卷失败/.test(out.afterFail?.status || '') && /模拟交卷失败/.test(out.afterFail?.status || ''),
  failReenablesButton: out.afterFail?.submitDisabled === false,
  failCanRetry: out.afterReopen?.modalVisible === true && out.afterReopen?.submitDisabled === false,

  /*
   * ⑤ 交卷后题目列表也回到练习态。
   *
   * 这是这次修的问题：只调 applyMode 时考试条会消失，
   * 但 state.questions 仍是考试题单，专题栏还挂着「模拟考试」，
   * 题号写着「共 2 题」—— 看起来像「交了卷但界面没刷新」。
   */
  /* 专题栏不再挂着「模拟考试」，模式确实切回练习了 */
  topicBackToNormal: !/模拟考试/.test(out.afterSubmit?.topicName || ''),

  /*
   * 交卷后给出成绩。
   *
   * 不再要求「题库恢复成完整版」—— 那是错的期望：
   * 交卷只表示自己不再作答，整场考试窗口还在（别人还在考），
   * 服务端会继续只下发题单，否则已交卷的人能把题面传出去。
   *
   * 所以要验的是「学生能确认自己交成功了」：成绩单出现，
   * 或状态栏里报了分数。
   */
  showsResult: out.afterSubmit?.hasSummary === true
    || /\d+\s*\/\s*\d+\s*分/.test(out.afterSubmit?.status || ''),

  /*
   * 题库确实受限时要说明白。
   *
   * 不说的话，学生交完卷发现题目还是那几道，会以为界面卡住了。
   */
  explainsScope: out.afterSubmit?.optionCount === 1
    ? /考试结束后恢复/.test(out.afterSubmit?.status || '')
    : true,

  /*
   * ⑥ 刷新后交卷状态不丢。
   *
   * 这条修的是：交卷只改前端，服务端整场窗口还开着，
   * 刷新后 /api/mode 依旧说 exam，前端又把人拉回考试界面。
   */
  reloadKeepsSubmitted: out.afterReload?.examBarHidden === true,

  /*
   * 交卷后整场没结束 → 锁屏等着。
   *
   * 不能放回题库：我交了，别人还在考，我能看题面就能传答案。
   * 这不是「记一笔违规」能补救的 —— 事后记录拦不住已经发生的事。
   */
  waitShown: out.afterReload?.waitVisible === true,
  /* 倒计时在走（形如 59:23） */
  waitHasClock: /^\d{2}:\d{2}$/.test(out.afterReload?.waitClock || ''),
  /* 没有任何关闭入口 */
  waitNotClosable: (out.afterReload?.waitClosers || []).length === 0,
};
out.verdict.allOk = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allOk) process.exitCode = 1;
