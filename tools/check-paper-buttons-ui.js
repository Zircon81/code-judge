/**
 * 三个组卷入口：自测 / 真题 / 错题重练。
 *
 * 验的是「入口能不能用」和「标签会不会串」——
 * 三种卷子共用 state.selfPaper，如果标签不区分模式，
 * 学生看到「自测 1 / 10」会以为真题卷也是 10 题。
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const requireHere = createRequire(import.meta.url);
const puppeteer = requireHere('puppeteer');

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (6280 + Math.floor(Math.random() * 100));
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
    PORT: String(PORT),
    HTTPS: '0',
    HOST: '127.0.0.1',
    ADMIN_PASSWORD: 'test-admin-pass',
    PYEXAM_DATA_DIR: DATA_TEST,
    PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});

let browser = null;
let page = null;
const out = {};

try {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try {
      const r = await fetch(BASE + '/api/health');
      if (r.ok) break;
    } catch { /* 还没起 */ }
  }

  browser = await puppeteer.launch({ headless: true, args: ['--disable-gpu', '--mute-audio'] });
  page = await browser.newPage();
  await page.evaluateOnNewDocument(()=>localStorage.setItem('pyexam:terms',JSON.stringify({version:'1.4',at:Date.now()})));
  await page.setViewport({ width: 1360, height: 960 });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await sleep(900);

  await page.click('#tabRegister');
  await sleep(200);
  await page.type('#authUser', 'stu_pbtn_' + Math.random().toString(36).slice(2, 6));
  await page.type('#authPass', 'pass1234');
  await page.click('#authSubmit');
  await sleep(7500);

  out.buttons = await page.evaluate(() => {
    const ids = ['selfPaperBtn', 'mockPaperBtn', 'retryPaperBtn'];
    return ids.map(id => {
      const el = document.getElementById(id);
      return {
        id,
        exists: !!el,
        visible: !!el && !el.hidden && el.offsetParent !== null,
        text: (el?.textContent || '').trim(),
        disabled: !!el?.disabled,
      };
    });
  });

  /* 点真题卷 → 先弹预览，确认后才进入 */
  await page.evaluate(() => document.getElementById('mockPaperBtn').click());
  await page.waitForSelector('#paperOptsGo',{visible:true});await page.click('#paperOptsGo');
  await sleep(1500);
  await page.waitForSelector('#ppStart',{visible:true,timeout:30000});await page.click('#ppStart');
  await sleep(1800);

  out.afterMock = await page.evaluate(() => ({
    // 标签现在是「文字 + 进度条 + 计数」三块，textContent 会拼在一起。
    // 只取 .spt-text 才是「真题 1 / 6」那一段。
    tag: (document.querySelector('#selfPaperTag .spt-text')?.textContent || '').trim(),
    tagVisible: !(document.getElementById('selfPaperTag')?.hidden ?? true),
    // 状态提示写在页头的 stateBadge 上（见 ui.setStatus）
    status: (document.getElementById('stateBadge')?.textContent || '').trim().slice(0, 80),

    /* ---- 本轮新增的三条 ---- */

    // ① 进入考试模式：body 上有 is-exam
    isExamBody: document.body.classList.contains('is-exam'),
    // ② 模式徽标跟着变
    modeBadge: (document.getElementById('modeBadge')?.textContent || '').trim(),
    // ③ 题目确实刷新了：题号分母应该是 6（卷子题数），不是整个专题的题数
    qIndex: (document.getElementById('qIndex')?.textContent || '').trim(),
    // ④ 考试模式下题面提示应隐藏
    hintHidden: document.getElementById('hintBox')?.hidden ?? null,
    // ⑤ 专题栏置灰：body 上有 paper-active，且实际透明度降下来了
    paperActiveClass: document.body.classList.contains('paper-active'),
    topicBarOpacity: (() => {
      const bar = document.getElementById('topicBar');
      return bar ? Number(getComputedStyle(bar).opacity) : null;
    })(),
    topicBarTitle: (document.getElementById('topicBar')?.title || '').slice(0, 30),

    /*
     * 考试模式下不许出现参考答案。
     *
     * 光看 hidden 不够 —— 之前的问题正是「hidden 被 renderSolution 改回 false」，
     * 所以同时检查代码块文本是否为空：DOM 里留着答案，开个开发者工具就能抄。
     */
    solutionHidden: document.getElementById('solutionBox')?.hidden ?? null,
    solutionCodeLen: (document.getElementById('solutionCode')?.textContent || '').length,

    /*
     * 提交历史整块隐藏。
     *
     * 那块里每条都能展开看源码、还有「回填到编辑器」——
     * 考试时翻出来抄一遍就完事了。除了卡片隐藏，
     * 列表也必须为空：DOM 里留着内容，开发者工具照样能取。
     */
    historyHidden: document.getElementById('historyCard')?.hidden ?? null,
    historyRows: document.querySelectorAll('#historyList .history-row').length,

    /*
     * 进度条：卷子期间要能看到「通过几道 / 共几道」。
     * 判题通过时 state.solved 会更新，标签跟着重算。
     */
    progressBar: !!document.querySelector('#selfPaperTag .spt-bar'),
    progressNum: (document.querySelector('#selfPaperTag .spt-num')?.textContent || '').trim(),

    /*
     * 三个「开始一套新的」按钮在卷子期间**也要可见**。
     *
     * 我一度把它们藏起来（理由是「已经在卷子里了」），
     * 但学生做到一半想换一套时就得先找地方退出，很别扭。
     * 「随时能换」比「界面清爽」重要。
     */
    startBtnsVisible: ['selfPaperBtn', 'mockPaperBtn', 'retryPaperBtn']
      .every(id => document.getElementById(id)?.hidden !== true),
    swapVisible: document.getElementById('swapQuestionBtn')?.hidden === false,
    saveVisible: document.getElementById('savePaperBtn')?.hidden === false,
  }));

  /* 点自测：同样先预览，确认后题数变成 10 */
  await page.evaluate(() => document.getElementById('selfPaperBtn').click());
  await page.waitForSelector('#paperOptsGo',{visible:true});await page.click('#paperOptsGo');
  await sleep(1500);
  await page.waitForSelector('#ppStart',{visible:true,timeout:30000});await page.click('#ppStart');
  await sleep(1800);

  out.afterSelf = await page.evaluate(() => ({
    // 标签现在是「文字 + 进度条 + 计数」三块，textContent 会拼在一起。
    // 只取 .spt-text 才是「真题 1 / 6」那一段。
    tag: (document.querySelector('#selfPaperTag .spt-text')?.textContent || '').trim(),
    isExamBody: document.body.classList.contains('is-exam'),
    modeBadge: (document.getElementById('modeBadge')?.textContent || '').trim(),
    qIndex: (document.getElementById('qIndex')?.textContent || '').trim(),
  }));

  /* 点错题重练（新用户没有错题） */
  await page.evaluate(() => document.getElementById('retryPaperBtn').click());
  if(await page.$eval('#paperOpts',node=>!node.hidden))await page.click('#paperOptsGo');
  await sleep(2000);

  out.afterRetry = await page.evaluate(() => ({
    // 标签现在是「文字 + 进度条 + 计数」三块，textContent 会拼在一起。
    // 只取 .spt-text 才是「真题 1 / 6」那一段。
    tag: (document.querySelector('#selfPaperTag .spt-text')?.textContent || '').trim(),
    status: (document.getElementById('stateBadge')?.textContent || '').trim().slice(0, 80),
    // 错题重练是复习，不该把界面切成考试
    isExamBody: document.body.classList.contains('is-exam'),
    modeBadge: (document.getElementById('modeBadge')?.textContent || '').trim(),
  }));

  const allExist = out.buttons.every(b => b.exists && b.visible);
  const tagIsMock = /^真题\s+\d+\s*\/\s*6$/.test(out.afterMock.tag);
  const retryHint = /错题/.test(out.afterRetry.status);

  /* 点一个专题：应该退出卷子、专题栏恢复 */
  await page.evaluate(() => {
    const tab = document.querySelector('#topicBar .topic-tab');
    if (tab) tab.click();
  });
  await sleep(1200);

  out.afterTopic = await page.evaluate(() => ({
    paperActiveClass: document.body.classList.contains('paper-active'),
    topicBarOpacity: (() => {
      const bar = document.getElementById('topicBar');
      return bar ? Number(getComputedStyle(bar).opacity) : null;
    })(),
    isExamBody: document.body.classList.contains('is-exam'),
    modeBadge: (document.getElementById('modeBadge')?.textContent || '').trim(),
    // 退出卷子后历史卡片应该回来
    historyHidden: document.getElementById('historyCard')?.hidden ?? null,
  }));

  out.verdict = {
    threeButtons: allExist,
    mockTagFormat: tagIsMock,
    /* 点真题后标签前缀必须是「真题」而不是「自测」 */
    mockTagNotSelf: !out.afterMock.tag.startsWith('自测'),
    retryFriendlyHint: retryHint,

    /* ---- 本轮要求：进考试模式 + 题目刷新 ---- */

    /* ① 真题卷要把界面切到考试状态 */
    mockEntersExam: out.afterMock.isExamBody === true,
    mockBadgeExam: out.afterMock.modeBadge === '考试模式',

    /*
     * ② 题目真的刷新了。
     *
     * 题号实际文本是「第 1 题 / 共 6 题　已完成 0 题」，
     * 分母 6 就是卷子题数。之前分母是整个专题的题数
     * （那时候卷子只生成了个标签，题目列表根本没换）。
     */
    mockQuestionSwapped: /共\s*6\s*题/.test(out.afterMock.qIndex || ''),
    /* ③ 考试模式下题面提示必须藏起来 */
    mockHidesHint: out.afterMock.hintHidden === true,

    /* ④ 自测卷同样进考试模式，题数 10 */
    selfEntersExam: out.afterSelf.isExamBody === true,
    selfBadgeExam: out.afterSelf.modeBadge === '考试模式',
    selfQuestionSwapped: /共\s*10\s*题/.test(out.afterSelf.qIndex || ''),

    /*
     * ⑤ 没有错题时不覆盖当前卷子。
     *
     * 这是有意为之：点了「错题重练」却因为没记录而失败，
     * 不该把学生正在做的卷子也一起清掉。
     * 所以 afterRetry 的 tag 仍然停在上一套卷子上。
     */
    retryKeepsCurrentPaper: out.afterRetry.tag === out.afterSelf.tag,

    /* ⑥ 卷子期间专题栏置灰 */
    paperBarDimmed: out.afterMock.paperActiveClass === true
      && out.afterMock.topicBarOpacity !== null
      && out.afterMock.topicBarOpacity < 0.6,
    /* 置灰时给个说明，别让人以为是坏了 */
    paperBarHinted: /专题/.test(out.afterMock.topicBarTitle || ''),

    /* ⑦ 点专题 → 退出卷子，一切恢复 */
    topicClickExitsPaper: out.afterTopic.paperActiveClass === false
      && out.afterTopic.topicBarOpacity === 1
      && out.afterTopic.isExamBody === false
      && out.afterTopic.modeBadge === '练习模式',

    /*
     * ⑧ 考试模式下参考答案必须藏起来，且 DOM 里不留内容。
     *
     * 判据是「隐藏 且 代码块为空」：
     * 只判 hidden 的话，答案仍留在 DOM 里，开发者工具一看就有。
     */
    examHidesSolution: out.afterMock.solutionHidden === true
      && out.afterMock.solutionCodeLen === 0,

    /*
     * ⑨ 考试期间不能看提交历史 —— 这条才是「不能抄代码」的正面堵口。
     *
     * 判据是「卡片隐藏 且 列表为空」：
     * 只隐藏卡片的话，DOM 里还留着记录和源码，开发者工具一取就有。
     */
    examHidesHistory: out.afterMock.historyHidden === true
      && out.afterMock.historyRows === 0,

    /* ⑩ 退出卷子后历史要回来，否则相当于功能坏了 */
    historyBackAfterExit: out.afterTopic.historyHidden === false,

    /* ⑪ 进度条 + 计数 */
    showsProgress: out.afterMock.progressBar === true
      && /^\d+\/\d+$|^✓$/.test(out.afterMock.progressNum || ''),

    /* ⑫ 卷子期间所有入口都在：三个「开始新的」+ 换一道 + 存档 */
    allButtonsReachable: out.afterMock.startBtnsVisible === true
      && out.afterMock.swapVisible === true
      && out.afterMock.saveVisible === true,
  };
  out.verdict.allOk = Object.values(out.verdict).every(Boolean);
} catch (e) {
  out.fatal = e.message;
} finally {
  try { if (browser) await browser.close(); } catch { /* 已关闭 */ }
  try { child.kill('SIGKILL'); } catch { /* 已退出 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用中 */ }
}

console.log(JSON.stringify(out, null, 1));
if (!out.verdict?.allOk) process.exitCode = 1;
