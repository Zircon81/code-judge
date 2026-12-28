/**
 * 考试期间的入口禁用清单。
 *
 * 这类「该禁的没禁」很难靠端到端测：要真起一场考试、等倒计时、
 * 再逐个点按钮。而漏禁的后果是侧信道 —— 学生能绕道看到别的题。
 *
 * 所以这里做两件事：
 *   ① 静态检查 EXAM_LOCKED 覆盖了所有「能跳出当前这套题」的入口
 *   ② 确认这些按钮的 id 在 HTML 里真实存在（拼错了等于没禁）
 */
import fs from 'node:fs';

const out = {};

const mainSrc = fs.readFileSync('public/js/main.js', 'utf8');
const htmlSrc = fs.readFileSync('public/index.html', 'utf8');
const uiSrc = fs.readFileSync('public/js/ui.js', 'utf8');

/* 从源码里把 EXAM_LOCKED 的 id 抠出来 */
const block = mainSrc.match(/const EXAM_LOCKED = \[([\s\S]*?)\];/);
const lockedIds = block
  ? [...block[1].matchAll(/\['(\w+)'/g)].map(m => m[1])
  : [];

/*
 * 必须被禁用的入口。
 *
 * 判据是「这个东西能不能让人离开当前这套题」：
 *   · 三个组卷按钮 —— 会组出另一套题
 *   · 我的卷子     —— 存档里是别的题号
 *   · 收藏列表     —— 每行都有「跳转」
 *   · 学习面板     —— 错题本 + 卷子存档
 *   · 考试中心     —— 历史成绩能展开看答案
 */
const REQUIRED = [
  'selfPaperBtn',
  'mockPaperBtn',
  'retryPaperBtn',
  'savedPapersBtn',
  'favListBtn',
  'studyBtn',
  'myResultBtn',
  'rankBtn',
  /* 账号相关：改昵称/改密码的入口，以及会清会话的退出 */
  'userBadge',
  'logoutBtn',
  /* 题目旁的收藏开关 */
  'favBtn',
  /* 搜题框：能翻出「不在这一页」的题 */
  'qSearch',
  /*
   * 按状态筛选（全部 / 未做 / 已做）。
   *
   * 注意这里**没有** qSelect / prevBtn / nextBtn ——
   * 题单内的移动是正常答题行为，不该禁。
   */
  'qFilter',
];

out.lockedIds = lockedIds;
out.required = REQUIRED;

out.verdict = {
  /* 清单存在且解析成功 */
  listParsed: lockedIds.length > 0,

  /* 该禁的都禁了 */
  coversAll: REQUIRED.every(id => lockedIds.includes(id)),

  /* 清单里的 id 在 HTML 里都真实存在（拼错的话等于白禁） */
  idsExistInHtml: lockedIds.every(id => htmlSrc.includes(`id="${id}"`)),

  /*
   * 禁用后要能恢复。
   *
   * 只有 `disabled = true` 没有对应的恢复逻辑的话，
   * 考完试这些按钮会一直是灰的 —— 比不禁止更糟。
   */
  restoresAfterExam: mainSrc.includes("b.dataset.examLocked === '1'")
    && mainSrc.includes('delete b.dataset.examLocked'),

  /* 禁用理由要写在 title 上，否则学生不知道为什么点不动 */
  everyLockHasTip: (() => {
    const rows = block ? [...block[1].matchAll(/\['\w+',\s*'([^']+)'\]/g)] : [];
    return rows.length === lockedIds.length && rows.every(r => r[1] && r[1].length >= 6);
  })(),

  /*
   * 专题栏按题单渲染。
   *
   * 考试期间题单只覆盖两三个专题，其余会显示成 0/0。
   * 每一处 renderTopics 都必须走 barTopics()，漏一处就会出现
   * 「有的地方按题单、有的地方按全量」的错位。
   *
   * 数量从 3 变 4：applyMode 里补了一次重画 ——
   * 启动顺序是 loadTopic → applyMode，画专题栏时 mode 还是 practice，
   * 不重画的话刷新后会一直显示全量专题。
   */
  topicBarScoped: (mainSrc.match(/ui\.renderTopics\(barTopics\(\)/g) || []).length >= 4,

  /*
   * 考试期间专题栏合成一个临时专题，用考试名命名。
   *
   * 原来只是「过滤掉没有题的专题」，结果一张跨专题的卷子会显示成
   * 「并查集 0/1」「综合模拟 0/1」这种碎片 —— 学生看到的是零散的
   * 知识点，而不是「这是同一场考试的题」。
   */
  scopeOnlyInExam: /function barTopics\(\)[\s\S]{0,120}if \(!isExamLike\(\)\) return state\.topics;/
    .test(mainSrc),
  examTopicSynthesized: /EXAM_TOPIC_KEY/.test(mainSrc)
    && /name: state\.exam\?\.title \|\| '本次考试'/.test(mainSrc),
  /* 统计也按整份题单算，不是按原始专题 */
  examStatsWholePaper: /m\[EXAM_TOPIC_KEY\] = \{\s*total: state\.allQuestions\.length/.test(mainSrc),
  /* 虚拟专题不落盘，否则下次练习模式会读到它 */
  examTopicNotPersisted: /if \(key !== EXAM_TOPIC_KEY\) localStorage\.setItem/.test(mainSrc),

  /*
   * 渲染路径上不能把禁用状态冲掉。
   *
   * 之前 `favBtn.disabled = !question` 每渲染一次就重写一次，
   * 表现是「刚进考试时是灰的，翻一题又能点了」。
   * 凡是在 render 里设 disabled 的地方，都得带上考试判断。
   */
  renderKeepsLock: /favBtn\.disabled = !question \|\| isExamLike\(\)/.test(mainSrc),

  /*
   * 考试期间题单不按专题切分。
   *
   * 题单是跨专题的一组题，按当前专题过滤的话，
   * 学生在某个专题里只看得到其中几道，题号「共 N 题」也是错的。
   */
  examListNotSplitByTopic: /state\.questions = isExamLike\(\)\s*\?\s*state\.allQuestions\.slice\(\)/
    .test(mainSrc),

  /*
   * 考试期间的「已通过」单独计算。
   *
   * 原来只是「不显示」——那等于把本场做对的题也一起藏了，
   * 学生做完一道看不到任何反馈。现在是换一个集合：
   * 练习用历史累计（state.solved），考试用本场（state.examSolved）。
   */
  examSolvedIsSeparate: /examSolved: new Set\(\)/.test(
    fs.readFileSync('public/js/state.js', 'utf8'),
  ),
  solvedSwitchByMode: /function solvedForUi\(\)[\s\S]{0,120}isExamLike\(\) \? state\.examSolved : state\.solved/
    .test(mainSrc),
  /* 判题通过时按模式记到不同集合 */
  passRecordedByMode: /if \(isExamLike\(\)\) \{\s*state\.examSolved\.add\(question\.id\);/
    .test(mainSrc),
  /* 进入考试时清空，避免上一场的残留 */
  examSolvedClearedOnEnter: /if \(effective === 'exam' && state\.mode !== 'exam'\) \{\s*state\.examSolved\.clear\(\);/
    .test(mainSrc),
  /* 考试期间不同步服务端的历史通过记录 */
  skipServerSolvedInExam: /if \(state\.serverOnline && !isExamLike\(\)\)/.test(mainSrc),

  /*
   * 题号下拉、上一题、下一题**不禁**。
   *
   * 这几项曾经被加进禁用清单，理由是「防止跳题」—— 那是过度限制：
   * 考试要拦的是「离开这份题单」（换专题、换卷子、看答案），
   * 不是「在题单内移动」。考场上需要回头看第 3 题、需要先做会的那道。
   *
   * 列表本身已经是题单（loadTopic 在考试模式下不做专题过滤），
   * 所以放开这些不会让人跳到考纲外的题上。
   */
  inPaperNavStaysUsable: !REQUIRED.includes('qSelect')
    && !REQUIRED.includes('prevBtn')
    && !REQUIRED.includes('nextBtn'),

  /* 下拉在三处渲染路径里都不该被禁 */
  selectNeverDisabled: !/select\.disabled = isExamLike\(\)/.test(mainSrc)
    && !/select\.disabled = exam;/.test(uiSrc)
    && !/select\.disabled = select\.dataset\.examLocked/.test(uiSrc),

  /* 但按状态筛选仍然禁 —— 它借的是练习阶段的记录 */
  filterStillLocked: lockedIds.includes('qFilter'),

  /*
   * 「交卷」按钮要求「在考试中」**且**「已经点过进入」。
   *
   * 这一条改过两次，方向相反，值得写清原因：
   *
   *   第一版  按 guard.active → 刷新后丢全屏，按钮变回「进入考试」，
   *           而倒计时还在走，学生困惑「为什么让我再进一次」
   *   第二版  只按 state.mode  → 考试一发布就写「交卷」，
   *           但学生没进全屏、粘贴拦截也没开，等于无监管状态下交卷
   *   现在    两个条件都要  → 未进入时显示「进入考试」，
   *           点了之后才变「交卷」
   *
   * 所以「刷新后显示进入考试」现在是**正确行为**，不是 bug。
   */
  ctaRequiresEntered: mainSrc.includes("const entered = inExam && guard.active && $('examLock').dataset.entered === '1';")
    && /btn\.textContent = entered \? '交卷' : '进入考试';/.test(mainSrc),

  /*
   * 刷新后要补回事件拦截。
   *
   * 不补的话，刷新一次就能绕过粘贴拦截与切屏检测，
   * 而「交卷」按钮还在 —— 学生以为仍在监考下。
   */
  reguardAfterRefresh: /if \(inExam && !wasGuarded\) guard\.start\(state\.exam\?\.id\+':'\+state\.user\?\.id\);/.test(mainSrc),
};
out.verdict.allOk = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allOk) process.exitCode = 1;
