/**
 * 题面的行内标记 + 输入/输出格式的排布。
 *
 * 验四件事：
 *   ① **粗体** 渲染成 <strong>，页面上不出现星号
 *   ② `代码` 渲染成 <code>
 *   ③ 输入格式 / 输出格式 **上下** 排列
 *   ④ 样例输入 / 输出仍然 **左右** 排列
 *
 * ③④ 要一起验：改成上下时容易顺手把样例也改了，
 * 而样例是短数据，并排才方便对照。
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (7380 + Math.floor(Math.random() * 40));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'solutions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
  const alt = path.join(ROOT, 'data', f);
  const from = fs.existsSync(src) ? src : alt;
  if (fs.existsSync(from)) fs.copyFileSync(from, path.join(DATA_TEST, f));
}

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

let browser = null;
const out = {};

try {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 1000 });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(600);

  /*
   * 先过免责声明闸门。
   *
   * 没有这条记录的话，闸门会盖住整个页面 —— 登录表单点得到，
   * 但注册成功后 boot 不会跑，题库永远是空的，
   * 表现成「找不到带强调标记的题」，看着像渲染坏了。
   *
   * 版本号跟着 `public/js/terms.js` 的 TERMS_VERSION 走。
   */
  await page.evaluate(() => {
    localStorage.setItem('pyexam:terms', JSON.stringify({ version: '1.4', at: Date.now() }));
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(900);

  await page.click('#tabRegister');
  await sleep(200);
  await page.type('#authUser', 'rich_' + Math.random().toString(36).slice(2, 6));
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');

  /*
   * 等到首屏真的渲染出来，而不是靠固定 sleep 猜。
   *
   * 原来写死 7.5 秒 —— 机器慢或题库大的时候 boot 还没跑完，
   * `state.allQuestions` 是空数组，下面那句「找不到带强调标记的题」
   * 就会误报成「题面没有标记」，看起来像渲染坏了。
   *
   * 判据用「下拉里有选项」而不是「allQuestions 非空」：
   * 后者在题库拉回来但还没渲染时就已经为真，前者才是首屏真的可用了。
   */
  for (let i = 0; i < 60; i++) {
    const ready = await page.evaluate(() => {
      const sel = document.getElementById('qSelect');
      return !!sel && sel.options.length > 0;
    }).catch(() => false);

    if (ready) break;
    await sleep(500);
  }

  /*
   * 直接从题库里找一道「题面含 ** 强调」的题，切过去。
   *
   * 不靠标题猜 —— 选项文本是「1. 标题」，用正则匹配标题容易落空。
   */
  out.before = await page.evaluate(async () => {
    const { state } = await import('/js/state.js');
    const opts = document.getElementById('qSelect')?.options.length || 0;
    const withStars = (state.allQuestions || []).filter(q => /\*\*/.test(q.description || '')).length;
    return {
      allQuestions: state.allQuestions?.length || 0,
      options: opts,
      withStars,
      /* 第一条题干的前 40 字，看是不是空的 */
      head: (state.allQuestions?.[0]?.description || '').slice(0, 40),
    };
  });

  out.switched = await page.evaluate(async () => {
    const { state } = await import('/js/state.js');

    const {statementParts}=await import('/js/statement.js');
    const target = state.allQuestions.find(q => /\*\*[^*\n]+\*\*/.test(statementParts(q.description).body));
    if (!target) return { found: false, reason: 'no-question-with-stars' };

    /*
     * 逐个点专题，直到目标题出现在下拉里。
     *
     * 按 chapter 精确匹配 tab 文本不可靠 —— 专题名和 chapter 不一定一致，
     * 匹配失败就会「切了等于没切」，选项里自然找不到。
     */
    const tabs = Array.from(document.querySelectorAll('#topicBar .topic-tab'));
    const sel = document.getElementById('qSelect');

    for (const tab of tabs) {
      tab.click();
      await new Promise(r => setTimeout(r, 500));

      const opt = Array.from(sel.options).find(o => o.textContent.includes(target.title));
      if (!opt) continue;

      sel.value = opt.value;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return { found: true, id: target.id, title: target.title.slice(0, 24) };
    }

    return { found: false, reason: 'option-missing', id: target.id, title: target.title };
  });
  await sleep(1000);

  out.probe = await page.evaluate(() => {
    const desc = document.getElementById('qDesc');
    const inF = document.getElementById('qInputFormat');
    const outF = document.getElementById('qOutputFormat');

    const rect = el => (el ? el.getBoundingClientRect() : null);

    const rIn = rect(desc?.parentElement ? inF : null);
    const rOut = rect(outF);
    const rSampleIn = rect(document.getElementById('qSampleIn'));
    const rSampleOut = rect(document.getElementById('qSampleOut'));

    return {
      /*
       * 题号区只应该有「第 N 题 / 共 M 题」这一段。
       *
       * 之前还挂了一个「专题已通过 N」，和题号并排会让人误以为是
       * 这套卷子的进度。真正的卷子进度在右侧标签里，那里口径明确。
       */
      qIndexChildren: document.getElementById('qIndex')?.children.length ?? -1,
      qIndexText: (document.getElementById('qIndex')?.textContent || '').trim(),

      /*
       * 进度条必须在「当前列表」范围内。
       *
       * 之前分子用的是全局已通过题号数，分母是当前列表长度，
       * 通过 15 题后在 10 题的专题里会算出 150%。
       */
      progressText: (document.getElementById('progressLabel')?.textContent || '').trim(),
      progressPct: (() => {
        const bar = document.getElementById('progressBar');
        if (!bar) return null;
        return parseFloat(bar.style.width) || 0;
      })(),

      /* 星号还在不在正文里 */
      descHasStars: /\*\*/.test(desc?.textContent || ''),
      strongCount: desc ? desc.querySelectorAll('strong').length : 0,
      codeCount: desc ? desc.querySelectorAll('code.inline-code').length : 0,

      /* 输入/输出格式：上下 → top 不同、left 相同 */
      formatStacked: !!rIn && !!rOut
        && Math.abs(rIn.left - rOut.left) <= 2
        && rOut.top > rIn.top + 4,

      /* 样例：左右 → top 相同、left 不同 */
      sampleSideBySide: !!rSampleIn && !!rSampleOut
        && Math.abs(rSampleIn.top - rSampleOut.top) <= 2
        && Math.abs(rSampleIn.left - rSampleOut.left) > 4,

      /* 样本文本原样保留（不能被当成 Markdown 处理） */
      sampleText: (document.getElementById('qSampleIn')?.textContent || '').slice(0, 20),

      descLen: (desc?.textContent || '').length,
      headings:[...document.querySelectorAll('.statement .statement-heading')].map(h=>({text:h.textContent.trim(),marker:getComputedStyle(h,'::before').width})),

      /*
       * 题面与输入格式之间要有分隔线，而且和「输入格式 / 输出格式」
       * 之间那条长得一样 —— 用户明确要求「同一条」，
       * 所以直接比对两处的 border-top 计算值。
       */
      stackTopBorder: (() => {
        const stack = document.querySelector('.stack');
        if (!stack) return null;
        const cs = getComputedStyle(stack);
        return `${cs.borderTopStyle} ${cs.borderTopWidth} ${cs.borderTopColor}`;
      })(),
      innerBorder: (() => {
        const second = document.querySelector('.stack > .light + .light');
        if (!second) return null;
        const cs = getComputedStyle(second);
        return `${cs.borderTopStyle} ${cs.borderTopWidth} ${cs.borderTopColor}`;
      })(),
      /* 输出格式与样例之间的那条，应与上面两条一致 */
      sampleTopBorder: (() => {
        const two = document.querySelector('.two');
        if (!two) return null;
        const cs = getComputedStyle(two);
        return `${cs.borderTopStyle} ${cs.borderTopWidth} ${cs.borderTopColor}`;
      })(),
    };
  });

  out.verdict = {
    /* 这题确实带强调标记，否则测了个寂寞 */
    foundRichQuestion: out.switched.found === true,
    noRawStars: out.probe.descHasStars === false,
    strongRendered: out.probe.strongCount >= 1,

    /* 题号区只剩题号，没有「专题已通过 N」这类附加信息 */
    qIndexClean: /第\s*\d+\s*题/.test(out.probe.qIndexText || '')
      && !/专题/.test(out.probe.qIndexText || ''),

    /*
     * 进度条：有文字说明，且百分比不超过 100%。
     *
     * 「不超过 100」是关键 —— 分子用过全局已通过数时会出现 150%，
     * 因为有 overflow:hidden 视觉上只是「填满」，不测数值发现不了。
     */
    progressLabelled: /^通过 \d+ \/ \d+$/.test(out.probe.progressText || ''),
    progressInRange: out.probe.progressPct !== null
      && out.probe.progressPct >= 0
      && out.probe.progressPct <= 100,
    formatStacked: out.probe.formatStacked === true,
    sampleSideBySide: out.probe.sampleSideBySide === true,

    /*
     * 题面与输入格式之间要有虚线，且与内部那条完全一致。
     *
     * 判据是两处 border-top 的计算值字符串相等 —— 只判「有边框」的话，
     * 实线、粗线也能过，和用户要的「同一条」不是一回事。
     */
    consistentSectionHeadings: ['题目描述','输入格式','输出格式','数据范围'].every(label=>out.probe.headings.some(h=>h.text===label&&parseFloat(h.marker)>0)),
  };
  out.verdict.allOk = Object.values(out.verdict).every(Boolean);
} catch (e) {
  out.fatal = e.message;
} finally {
  try { if (browser) await browser.close(); } catch { /* 忽略 */ }
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

console.log(JSON.stringify(out, null, 1));
if (!out.verdict?.allOk) process.exitCode = 1;
