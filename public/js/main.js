import {attachBalance,mountBalance} from './ai-balance.js';
import {VIOLATION_LABEL} from './conduct-labels.js';
import { questionCode } from './question-codes.js';
import { checkModeling, modelingApplies } from './oop-analyze.js';
/**
 * 启动与流程编排：把状态、渲染、执行、判题串起来。
 * 所有 DOM 绑定集中在这里，其他模块保持可测试的纯逻辑。
 */
import { pending, retryMessage, installNavigator } from './experience.js';
import { CONFIG } from './config.js';
import {
  notify, setContext as setNotifyContext, syncPref as syncNotifyPref,
} from './notify.js';
import { mountNotifyCenter } from './notify-ui.js';
import { getSetting, setSetting, syncSettings, resetPending, onSettingsChange } from './settings.js';
import { startRealtime, stopRealtime } from './realtime.js';
import { hasAcceptedTerms, requireTerms } from './terms.js';
import { state, loadLocal, saveLocal, saveLocalSoon, flushLocal, currentQuestion, draftFor, getDraft, setDraft, stdinFor, scopedKey } from './state.js';
import { markDifficulty, optionLabel, matchesQuestion } from './statement.js';
import * as api from './api.js';
import { createEditor } from './editor.js';
import { createCodeMirrorEditor } from './editor-cm.js';
import { createMonacoEditor } from './editor-monaco.js';
import { createRunner } from './runner.js';
import {
  runOnce, judgeQuestion, normalize, extractErrorLine, setClangStateHandler,
} from './judge.js';
import * as ui from './ui.js';
import { createExamGuard } from './exam-guard.js';
import { startExamPresence } from './exam-presence.js';
import { createExamScreen } from './exam-screen.js';
import { bindTheme } from './theme.js';
import { learningReport } from './learning-report.js';
import { mountSiteInfo } from './site-info.js';
import { collectSecuritySignals, installSecurityTracker } from './security-signals.js';

// 主题按钮与首屏主题在这里接管（<head> 内联脚本已先设好初值）
bindTheme();
// 页脚「使用帮助 / 免责声明」弹窗与条款正文（条款闸门共用同一份声明）
mountSiteInfo();
/* 安全信号采集：只记录环境特征与交互统计，不读取输入内容 */
installSecurityTracker();

const { $ } = ui;

/* ---------------- 组件实例 ---------------- */

let editor = createEditor({
  textarea: $('source'),
  highlight: $('highlight'),
  lineNumbers: $('lineNumbers'),
  cursorPos: $('cursorPos'),
  suggestBox: $('suggestBox'),
});

const runner = createRunner({ onStatus: ui.setRuntime });

/* ---------------- 交互锁 ---------------- */

/**
 * 判题期间锁住交互，结束后解锁。
 *
 * 注意：这里**只反映「忙不忙」**，不掺考试状态。
 *
 * 曾经加过一个「考试期间恒锁」的集合，把题号下拉和上一题 / 下一题
 * 也算进去了 —— 那是过度限制：考场上学生需要回头看第 3 题、
 * 或者先去做会的那道，禁掉切题等于把人钉死在一道题上。
 *
 * 考试要限制的是「离开这份题单」（换专题、换卷子、看答案），
 * 不是「在题单内移动」。
 */
function setBusy(busy) {
  state.busy = busy;

  for (const id of ['runBtn', 'judgeBtn', 'nextQBtn', 'qSelect', 'prevBtn', 'nextBtn']) {
    const el = $(id);
    if (el) el.disabled = busy;
  }
}

/* ---------------- 题目切换 ---------------- */

/** 首次进入时不要回存草稿：那时编辑器还是空的，会把上次保存的草稿覆盖成空串。 */
let questionLoaded = false;

/**
 * 编辑器里当前这份代码属于哪个语言。
 *
 * 切语言时要先把内容存回「它自己的语言」名下，再换成新语言的内容。
 * 否则刚写的 C 代码会被存成 Python 的草稿，两边都脏。
 */
let draftLang = 'python';

/* ---------------- 初始代码开关 ---------------- */

/**
 * 是否给新题预填初始代码。
 *
 * 练习时有人喜欢从空文件开始默写，有人希望有个骨架直接填 —— 做成开关。
 * 考试模式**强制关闭**：所有考生从空白开始，这是公平性的一部分，
 * 不提供切换入口，也不读这个偏好。
 */
const STARTER_KEY = 'pyexam:starter';

/**
 * 当前是否处于「考试」状态。
 *
 * 有两种来源：
 *   state.mode === 'exam'  服务端下发的正式考试
 *   state.paperExam        自测卷 / 真题卷（本地发起）
 *
 * 两者对学生的要求完全一致 —— 不给答案、不给提示、不给判题建议、
 * 不给初始代码、不给提交历史。区别只在「有没有交卷和倒计时」，
 * 那是流程差异，不影响「什么能看」。
 *
 * 所以判断「能不能看某样东西」时一律用这个函数，
 * 不要直接判 state.mode —— 之前就是漏掉了卷子这种情况，
 * 结果考试里能看到参考答案。
 */
function isExamLike() {
  return state.mode === 'exam' || state.paperExam;
}

function starterEnabled() {
  // 考试（含卷子）强制关闭初始代码：所有人都从空白开始
  if (isExamLike()) return false;
  return getSetting(STARTER_KEY) !== 'off';
}

function setStarterEnabled(on) {
  setSetting(STARTER_KEY, on ? 'on' : 'off');
  syncStarterUi();

  // 当前题如果没有草稿，立即套用新设置（有草稿就不动，别毁掉学生写的东西）
  const q = currentQuestion();
  if (q && getDraft(q.id, draftLang) === null) {
    editor.setValue(starterFor(q, draftLang));
  }
}

/** 开关的可见性与勾选状态。考试模式下整组隐藏。 */
function syncStarterUi() {
  const group = $('starterGroup');
  const box = $('starterToggle');
  if (!group || !box) return;

  group.hidden = isExamLike();
  box.checked = starterEnabled();
  // 考试里没有这个开关，同步把 title 说清楚（调试时能看到原因）
  group.title = isExamLike() ? '考试模式不提供初始代码' : '';
}

/**
 * 某语言下这道题的初始模板。
 *
 * 题库只存了一份 Python 版 starter，其余语言给最小可运行骨架 ——
 * 直接把 Python 模板塞进 C 编辑器，学生看到的第一行就是语法错误。
 *
 * 开关关闭或处于考试模式时返回空串，编辑器从空白开始。
 */
function starterFor(question, lang) {
  if (!starterEnabled()) return '';

  if (lang === 'python') return question.starter || '';
  if (lang === 'c') return '#include <stdio.h>\n\nint main(void) {\n    \n    return 0;\n}\n';
  if (lang === 'cpp') return '#include <iostream>\n\nint main() {\n    \n    return 0;\n}\n';
  return '';
}

/**
 * 答案缓存的 key：题目 + 语言。
 *
 * 只用题号做 key 时，切到 C 后读到的还是刚缓存的 Python 答案 ——
 * 界面上「参考答案」写着 Python 代码，而编辑器标题是 main.c。
 */
function solutionKey(id, lang) {
  return `${id}:${lang || 'python'}`;
}

function loadQuestion(index) {
  if (index < 0 || index >= state.questions.length) return;
  const previous = questionLoaded ? currentQuestion() : null;
  if (previous) {
    setDraft(previous.id, draftLang, editor.getValue());
    state.stdinDrafts[previous.id] = $('stdin').value;
  }
  questionLoaded = true;

  state.current = index;
  const question = state.questions[index];
  if (state.mode === 'exam' && state.exam) examPresence?.setQuestion?.(question.id);

  // 切题保持当前语言：草稿与模板都按这个语言取
  const lang = currentLang();
  draftLang = lang;

  /*
   * 提示要按语言取，所以**必须**在 renderQuestion 之前设好 ——
   * 那个函数里就把三级提示渲染出来了，
   * 放后面的话第一屏显示的是上一次的语言。
   */
  ui.setHintLang(lang);

  /* 换到不在当前作业题单里的题时，作业上下文自动失效 */
  syncAssignmentContext(question.id);

  ui.renderQuestion(question, index, state.questions.length, state.solved);
  const draft = getDraft(question.id, lang);
  editor.setValue(draft !== null ? draft : starterFor(question, lang));
  $('stdin').value = stdinFor(question.id) ?? question.sampleInput ?? '';

  $('nextQBtn').textContent = index === state.questions.length - 1 ? '返回第一题 ↺' : '下一题 →';

  /*
   * 记住「上次做到哪」。
   *
   * 存题号而不是下标 —— 下标会随筛选和题库增删错位。
   * 刷新、重启后能回到同一道题，而不是永远从第 1 题开始。
   */
  state.lastQuestionId = question.id;
  saveLocalSoon();

  // 换题时更新「自测 x / n」的位置提示
  if (typeof setSelfPaperTag === 'function') setSelfPaperTag();

  // 换题时先把上一题待保存的笔记落盘，再重写输入框（否则防抖期间切题会串题）
  flushNoteSave();
  // 收藏状态、笔记内容、性能画像都要跟着换题
  renderPersonal(question);

  ui.resetConsole();

  /*
   * 考试模式下参考答案整块不渲染。
   *
   * 这里必须同时看两个标记：
   *   state.mode === 'exam'  正式考试（服务端下发的）
   *   state.paperExam        自测卷 / 真题卷（本地发起的）
   *
   * 之前只判了前者，而卷子考试是刻意不改 state.mode 的（改了会去调交卷接口），
   * 结果卷子期间照样走 else 分支，把参考答案连同复杂度、思路、难度说明
   * 一起渲染了出来 —— 等于把答案摆在面前。
   *
   * 整块不渲染而不是渲染完再藏起来：renderSolution 内部会把 hidden 改回 false，
   * 先藏后渲染等于没藏。
   */
  if (isExamLike()) {
    // renderSolution 内部还有一层拦截，这里提前挡住，连提示文案都不显示
    $('solutionBox').hidden = true;
    $('solutionBox').open = false;
    ui.renderSolution(question, null);
  } else {
    ui.renderSolution(question, state.solutions[solutionKey(question.id, currentLang())] || null);
    $('solutionBox').open = false;
  }
  ui.setStatus('尚未运行');
  // 换题回到「代码」：停在上一次的结果页会让人以为结果没了
  setWorkView('code');
  loadQuestionStats(question, true);
  saveLocalSoon();
}

/* ---------------- 试运行 ---------------- */

async function handleRun() {
  if (state.busy) return;

  // C/C++ 首次要下载工具链，先确认一次
  if (!ensureClangConsent(currentLang())) {
    ui.setStatus('已取消：C/C++ 需要下载工具链', 'warn');
    return;
  }

  setBusy(true);
  ui.setStatus('试运行中…', 'busy');
  $('results').hidden = true;

  /*
   * 记下这次运行对应的题目、语言与输入。
   * 试运行/编译可能要几秒，期间学生可能切题或换语言；返回时界面已经
   * 不是原来那份代码，就不能把旧题的输出、标准答案和错误行标到新题上。
   */
  const submittedQuestion = currentQuestion();
  const submittedLang = currentLang();
  const submittedStdin = $('stdin').value;

  try {
    const result = await runOnce(editor.getValue(), submittedStdin, runner, submittedLang, state.mode === 'exam');
    if (currentQuestion()?.id !== submittedQuestion?.id || currentLang() !== submittedLang) {
      ui.setStatus('上一题试运行完成（已切换题目或语言），未在当前题目显示输出', '');
      return;
    }
    ui.showOutput(result);
    // 来源行要跟着语言走，不能永远写「服务端 Python」
    ui.showJudgeSource(result.source, result.language || submittedLang);

    // 试运行的输出同样在控制台里，桌面端不切过去就看不到
    if (window.matchMedia('(min-width: 1080px)').matches) setWorkView('result');

    // traceback 里带行号时，直接在编辑器里标出来
    editor.setErrorLine(extractErrorLine(result.err));

    const question = submittedQuestion;
    const stdinNow = submittedStdin;
    const expected = expectedFor(question, stdinNow);

    /*
     * 自定义输入时**不显示标准答案**，并且要把上一次留下的那块清掉 ——
     * 否则跑一次样例、再改输入跑一次，屏幕上还挂着上一组答案，
     * 会让人以为那就是本次的期望输出。
     *
     * 为什么自定义输入不给答案：那等于一个标准答案查询器，
     * 学生枚举输入就能把整张表抄出来硬编码过关。
     */
    ui.renderExpected(expected, stdinNow);

    const correct = result.exit === 0 && expected !== null && normalize(result.out) === normalize(expected);

    /*
     * 状态条用中文。
     *
     * 这里原来写的是英文：`Time Limit Exceeded` / `Runtime Error` /
     * `Wrong Answer`。界面上别处全是中文（「全部通过」「3 / 5 组通过」
     * 「运行超时」），只有这一处突然冒出英文，看起来像没做完的翻译。
     *
     * 之前改过「Accepted · 全部通过」，但只改了通过那一支 ——
     * 失败的三支还是英文，于是学生看到的就是一个红的 Wrong Answer。
     */
    ui.setStatus(
      result.exit === 124 ? '运行超时'
        : result.exit !== 0 ? '运行出错'
          : expected === null ? '执行完成'
            : correct ? '样例通过' : '答案错误',
      result.exit === 0 && correct ? 'ok' : 'bad'
    );
  } catch (err) {
    ui.setStatus('环境不可用', 'bad');
    $('stderr').textContent = String(err && err.message || err);
  } finally {
    setBusy(false);
  }
}

/**
 * 「这个输入对应的标准答案」——**只认样例输入，其余一律返回 null**。
 *
 * 原来的写法是「在 tests 里找，找到就给」：
 *
 *   const hit = question.tests.find(t => t.input === stdin);
 *   if (hit) return hit.expected;
 *
 * 那等于给了一个标准答案查询器：学生随便填输入，只要撞上某个测试点，
 * 就能拿到它的期望输出。对输入空间小的题（比如 n ≤ 100），
 * 枚举一遍就能把整张答案表抄出来，直接硬编码过关。
 *
 * 现在只有「原样不动地跑样例」时才给答案 —— 那是题面里白纸黑字写着的，
 * 本来就是公开信息。自己造的数据，对不对要自己判断，
 * 这也正是练习该干的事。
 */
function expectedFor(question, stdin) {
  if (!question) return null;
  if (stdin === question.sampleInput) return question.sampleOutput;
  return null;
}

/* ---------------- 正式判题 ---------------- */

let judgeController=null;
$('cancelJudgeBtn')?.addEventListener('click',()=>judgeController?.abort());

async function handleJudge() {
  if (state.busy) return;
  const question = currentQuestion();
  if (!question) return;

  // 同 handleRun：C/C++ 首次要下载工具链
  if (!ensureClangConsent(currentLang())) {
    ui.setStatus('已取消：C/C++ 需要下载工具链', 'warn');
    return;
  }

  setBusy(true);
  const controller=new AbortController();judgeController=controller;
  const cancel=$('cancelJudgeBtn');
  cancel.hidden=isExamLike()||(!state.serverOnline&&!(currentLang()!=='python'&&state.serverReachable));
  ui.setStatus('正在提交…', 'busy');
  const area = $('results');
  area.hidden = false;
  area.replaceChildren();

  try {
    const submittedCode=editor.getValue(),submittedQuestion=question,submittedLanguage=currentLang(),submittedUser=state.user?.id;
    const result = await judgeQuestion(submittedCode, submittedQuestion, runner, progress => {
      const stages = {
        waiting: '正在提交…',
        queued: '正在排队…',
        preparing: '正在准备运行环境…',
        compiling: '正在编译…',
      };
      const detail = progress.index ? `正在判题 · 测试 ${progress.index} / ${progress.total}` : '正在判题…';
      ui.setStatus(stages[progress.phase] || detail, 'busy');
    }, submittedLanguage, isExamLike(), currentAssignmentId(),controller.signal);

    if (state.mode === 'exam') examPresence?.touch?.();

    /*
     * 判题过程中学生可能切了题或换了语言（目录、收藏、专题卡仍可点击）。
     * 结果始终属于提交时的题目与语言：成绩照常记录，但界面只在前台仍是
     * 同一题、同一语言时才渲染，避免把上一题的结论、错误行或参考答案
     * 写到当前题目上。
     */
    const sameTarget = currentQuestion()?.id === submittedQuestion.id && currentLang() === submittedLanguage;

    // 面向对象 / 类设计题：服务端已附建模自检则直接使用；离线回退时用共享静态分析现算
    const modeling = result.modeling || (!isExamLike() && modelingApplies(submittedQuestion)
      ? checkModeling(submittedCode, submittedLanguage, {
        description: submittedQuestion.description || '', topic: submittedQuestion.topic || submittedQuestion.chapter || '', questionId: submittedQuestion.id,
      })
      : null);
    if (sameTarget) ui.renderJudgeResults(result, submittedQuestion, modeling);
    if(!isExamLike()&&submittedUser&&submittedUser===state.user?.id){
      state.judgeReview={userId:submittedUser,questionId:submittedQuestion.id,code:submittedCode,language:submittedLanguage,result:{passed:result.passed,total:result.total,all:result.all,score:result.score,source:result.source,sampleOnly:!!result.sampleOnly,ms:result.ms,cases:(result.cases||[]).map(item=>({status:item.status,passed:!!item.passed,ms:item.ms})),error:String(result.compileError||result.firstRun?.err||'').slice(0,500)}};
      if (sameTarget) {
        const review=document.createElement('button');review.type='button';review.className='btn small judge-review-action';review.textContent='基于本次判题进行 AI 评审';
        review.onclick=()=>{if(!allowPracticeAI())return;document.dispatchEvent(new CustomEvent('ai-studio:open',{detail:{task:'code-review',prefill:'请基于当前题目、编辑器代码与最近一次判题结果进行 AI 代码评审：指出问题、边界风险与改进建议。'}}));};
        if(allowPracticeAI())area.append(review);
      }
      document.dispatchEvent(new CustomEvent('practice-judged'));
    }

    // 状态条只说结论，不再重复「通过」两个字：
    // 原来写 'Accepted · 全部通过'，下面还有一行「通过 4 / 4 组」，
    // 同一屏里「通过」出现三次。
    const head = result.sampleOnly
      ? (result.all ? '公开样例通过，完整判题需连接服务端' : '公开样例未通过')
      : result.all ? '全部通过' : `${result.passed} / ${result.total} 组通过`;

    if (sameTarget) {
      // 判完直接切到「结果」页签：桌面端两栏叠放，切过去就看得见，
      // 又不像自动滚动那样把编辑器的视野带走。
      // 窄屏没有页签（两个区块上下堆叠），退回滚动到结果区。
      if (window.matchMedia('(min-width: 1080px)').matches) {
        setWorkView('result');
      } else {
        const results = $('results');
        if (results && results.getBoundingClientRect().top > window.innerHeight - 80) {
          results.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }

      ui.showJudgeSource(result.source, result.language || submittedLanguage);
      if (result.firstRun) ui.showOutput(result.firstRun);
      // 全部通过就没有错误行；否则取第 1 个测试点的 traceback
      editor.setErrorLine(result.all ? 0 : extractErrorLine(result.firstRun?.err));
      // 服务端会把「同题同码同结论」的重复判题合并进上一条，不新增记录。
      // 这件事不需要告诉学生：他刚点了判题、也看到了结果，再补一句
      // 「与最近一次相同，未重复记录」只会让人怀疑是不是没生效。
      ui.setStatus(head, result.all ? 'ok' : 'bad');
    } else {
      ui.setStatus(`上一题（${questionCode(submittedQuestion.id)}）判题完成：${head}`, result.all ? 'ok' : 'bad');
    }

    /*
     * 判题结果进通知。
     *
     * 这里原来有个 `if (document.hidden)` —— 只在切走时发，
     * 理由是「状态条已经显示结果了，再弹一条是重复」。
     *
     * 但那样一来，通知系统在**日常使用中完全隐形**：
     * 判题时人都看着屏幕，考试提醒要等考试，违规要等违规 ——
     * 一天下来一条通知都收不到，看起来就像「这个功能没做」。
     *
     * 现在改成始终记录，但降低打扰：
     *   · 页面可见 → 轻提示（4 秒自消），文案比状态条多带题目名与耗时
     *   · 页面切走 → 状态条看不见，通知自动升档并带提示音
     *
     * 文案刻意不复述状态条那句「全部通过」——
     * 状态条是结论，这里补的是「哪道题、跑了多久」。
     */
    {
      const name = `${questionCode(submittedQuestion.id)} ${submittedQuestion.title || ''}`.trim();
      const ms = Number.isFinite(result.ms) ? ` · ${result.ms} ms` : '';
      const detail = result.sampleOnly ? head : result.all
        ? `${result.total} 组全过${ms}`
        : `${result.passed} / ${result.total} 组通过${ms}`;

      notify('judge.done', {
        title: name,
        body: detail,
        key: 'judge-' + Date.now(),
        tone: result.all ? 'ok' : 'down',
        /* 页面在后台时 dedupe 放宽：同一道题连判两次也只播一次 */
        dedupeMs: document.hidden ? 4000 : 0,
      });
    }

    if (result.all && !result.sampleOnly) {
      /*
       * 记到哪个集合，取决于现在是不是在考试。
       *
       * 考试期间只记本场（examSolved）—— 记进 state.solved 的话，
       * 这道题会落盘、还会进排行榜的「通过数」，
       * 而考试题的通过应该由交卷后的成绩来认定，不是答对一次就算。
       */
      if (isExamLike()) {
        state.examSolved.add(submittedQuestion.id);
      } else {
        state.solved.add(submittedQuestion.id);
      }
      // 通过时服务端会顺带把参考答案带回来，缓存起来免得再请求一次（按提交时的语言存）
      if (result.solution) state.solutions[solutionKey(submittedQuestion.id, submittedLanguage)] = result.solution;
      if (sameTarget) {
        ui.refreshSolvedLabels(state.questions, solvedForUi());
        ui.renderTopics(barTopics(), state.topic, topicStats(), next => loadTopic(next));
        // 考试模式不给答案，也不该把答案框重新显示出来
        if (state.mode !== 'exam') {
          ui.renderSolution(submittedQuestion, state.solutions[solutionKey(submittedQuestion.id, submittedLanguage)] || null);
        }
      }
      saveLocal();
    }

    // 判题会改变本题统计（通过人数、提交次数），顺手刷一下
    loadQuestionStats(submittedQuestion);
    // 隔离方式也可能刚变过（比如用户中途启动了 Docker）
    refreshIsolation();
    // 考试期间历史接口整体关闭，不请求就不会在控制台留下 403
    if (state.serverOnline && state.mode !== 'exam') refreshHistory();
  } catch (err) {
    const reason = controller.signal.aborted
      ? '已取消判题等待，可刷新提交记录确认是否已完成。'
      : err?.name === 'AbortError'
      ? '等待判题结果超时，请检查网络后重试'
      : String(err?.message || err);
    if (currentQuestion()?.id === question.id) {
      ui.setStatus(reason, controller.signal.aborted?'warn':'bad');
      const p = document.createElement('p');
      p.className = 'note';
      p.textContent = reason;
      area.append(p);
    }
  } finally {
    cancel.hidden=true;judgeController=null;
    setBusy(false);
  }
}

/* ---------------- 历史 ---------------- */

const HISTORY_SUBMISSIONS_PAGE_SIZE = 20;
let historySubmissionPage = 0;
let historySubmissionRequest = 0;
let historyObserver;
function scheduleHistory() {
  if (isExamLike() || !state.serverReachable) return;
  if (!window.IntersectionObserver) return refreshHistory();
  historyObserver ??= new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) refreshHistory();
  }, {rootMargin: '280px'});
  historyObserver.observe($('historyCard'));
}

async function refreshHistory(page = 0) {
  historyObserver?.disconnect();
  /*
   * 考试期间不拉历史。
   *
   * 卡片在 applyMode 里已经隐藏了，这里再挡一次请求：
   *   · 正式考试服务端会 403，拉一次只是白白报错
   *   · 卷子的历史接口是通的，拉了之后数据就进了内存 ——
   *     虽然界面不显示，但「回填到编辑器」的逻辑还在，
   *     只要有人手动调一下就能把代码灌进去
   *
   * 所以干脆不请求。离开考试时 applyMode 会重新拉。
   */
  if (isExamLike()) return;

  const requestId = ++historySubmissionRequest;
  const pages = $('historyPages');
  if (!state.serverReachable) {
    pages.hidden = true;
    ui.renderHistory([]);
    return;
  }
  const finish = pending($('historyList'));
  try {
    const list = await api.getSubmissions(HISTORY_SUBMISSIONS_PAGE_SIZE + 1, '', page * HISTORY_SUBMISSIONS_PAGE_SIZE);
    if (requestId !== historySubmissionRequest || isExamLike()) return;
    historySubmissionPage = page;
    const hasNext = list.length > HISTORY_SUBMISSIONS_PAGE_SIZE;
    pages.hidden = page === 0 && !hasNext;
    $('historyPrevious').disabled = page === 0;
    $('historyNext').disabled = !hasNext;
    list.length = Math.min(list.length, HISTORY_SUBMISSIONS_PAGE_SIZE);
    ui.renderHistory(list, {
      load: id => api.getSubmission(id),
      questionVersionOf: id => state.questions.find(q => q.id === id)?.version || '',
      apply(record) {
        const index = state.questions.findIndex(q => q.id === record.questionId);
        if (index < 0 || !record.code) return;
        loadQuestion(index);
        editor.setValue(record.code);
        ui.setStatus(
          record.codeTruncated
            ? '已回填，但源码超过 64 KiB 被截断，后半段缺失'
            : '已回填 ' + questionCode(record.questionId) + ' 的提交代码',
          record.codeTruncated ? 'bad' : 'ok'
        );
        editor.focus();
      },
      async remove(record) {
        try {
          await api.deleteSubmission(record.id);
        } catch (err) {
          ui.setStatus('删除失败：' + err.message, 'bad');
        }
        refreshHistory();
      },
    });
  } catch {
    if (requestId !== historySubmissionRequest || isExamLike()) return;
    pages.hidden = true;
    $('historyMetric').textContent = '记录暂不可用';
    retryMessage($('historyList'), '读取提交历史失败', () => refreshHistory(page));
  } finally {
    finish();
  }
}

/* ---------------- 启动 ---------------- */

async function detectServer() {
  try {
    const health = await api.getHealth();
    const reachable = !!health;
    const hasPython = !!(health && health.python);

    // 两件事要分开判断：
    //   「服务端是否可达」决定徽标文案；
    //   「服务端是否带 Python」决定判题走哪条路。
    // 之前把两者混用一个布尔量，导致服务端活着但没 Python 时显示成「服务端离线」。
    state.serverOnline = reachable && hasPython;
    state.serverReachable = reachable;
    ui.setServer(reachable, health);

    // 服务端通了就能用真 g++，C++ 的异常提示要跟着撤掉
    syncCppNote();

    if (hasPython) {
      // 支持三种语言之后，这里不能只写 Python —— 从语言下拉里取实际可用的那些。
      // 徽标本身保持简短，完整信息放 title，避免把页头挤出边界。
      const names = readyLangNames();
      ui.setRuntime('内核就绪 · ' + names, 'ok');
      const badge = $('runtimeBadge');
      if (badge) badge.title = '服务端可用语言：' + names;
    } else {
      ui.setRuntime('内核待加载 · 浏览器', '');
    }
    return health;
  } catch {
    state.serverOnline = false;
    state.serverReachable = false;
    ui.setServer(false);
    ui.setRuntime('内核待加载 · 浏览器', '');

    // 掉线了：如果当前是 C++，得提示异常会失效
    syncCppNote();
    return null;
  }
}

/**
 * 刷新判题隔离方式。
 *
 * Docker 可能在服务运行期间被启动或关掉，而页头的徽标只在页面加载时
 * 取过一次。判题前后各刷一次，让显示和实际用的路径对得上 ——
 * 尤其是「Docker 是刚启动的」这种情况，用户需要看到它自己切回来了。
 *
 * 失败静默：这只是状态展示，拿不到就保持原样，不该打断判题。
 */
async function refreshIsolation() {
  try {
    const health = await api.getHealth();
    if (health && health.isolation) ui.setIsolation(health.isolation);
  } catch { /* 离线时保持原样 */ }
}

/**
 * 界面上该显示「已通过」的题号集合。
 *
 * 练习模式用历史累计（state.solved）；
 * 考试模式只用本场（state.examSolved）——
 * 把练习阶段的记录摆在考场上，等于告诉学生「这题你做过」。
 */
function solvedForUi() {
  return isExamLike() ? state.examSolved : state.solved;
}

/**
 * 考试期间专题栏用的虚拟 key。
 *
 * 真实专题的 key 来自 topics.json，这个不可能撞上。
 */
const EXAM_TOPIC_KEY = '__exam__';

/**
 * 进入考试前看的那个专题。
 *
 * 交卷后要回到这里 —— 不然学生考完就被丢到 topics[0]，
 * 而他本来在看的是「动态规划」。
 */
let preExamTopic = '';

/**
 * 专题栏要显示的专题。
 *
 * 练习模式原样返回。
 *
 * 考试期间不显示原始专题，而是**合成一个以考试名命名的临时专题**。
 *
 * 为什么不再按原始专题分组：一张卷子的题是从多个专题里挑的，
 * 按原样显示会变成「并查集 0/1」「综合模拟 0/1」这种碎片 ——
 * 学生看到的是零散的知识点，而不是「这是同一场考试的题」。
 * 考场上真正关心的只有整份卷子的进度。
 */
function barTopics() {
  if (!isExamLike()) return state.topics;

  return [{
    key: EXAM_TOPIC_KEY,
    name: state.exam?.title || '本次考试',
    icon: '📝',
    level: '',
    description: '本次考试的全部题目',
  }];
}

function topicStats() {
  const m = {};

  /*
   * 考试期间只有虚拟专题，统计按整份题单算 ——
   * 不必再为每个原始专题建条目（那些已经不显示了）。
   */
  if (isExamLike()) {
    m[EXAM_TOPIC_KEY] = {
      total: state.allQuestions.length,
      solved: state.allQuestions.filter(q => state.examSolved.has(q.id)).length,
    };
    return m;
  }

  for (const t of state.topics) m[t.key] = { total: 0, solved: 0 };
  for (const q of state.allQuestions) {
    if (!m[q.topic]) m[q.topic] = { total: 0, solved: 0 };
    m[q.topic].total += 1;
    if (state.solved.has(q.id)) m[q.topic].solved += 1;
  }
  return m;
}

/** 切换专题：先保存当前编辑内容，再重建列表并载入该专题第一题。 */
function loadTopic(key, { fromBoot = false } = {}) {
  /*
   * 换专题 = 回到自由刷题，退出作业上下文。
   *
   * 不退出的话，学生从作业点进去、再点左侧专题换成「动态规划」，
   * 后面做的题仍会被记进那份作业 —— 而其中大部分不在题单里，
   * 服务端会拒掉（返回 400），学生看到的是「判题失败」。
   */
  asgContext = null;

  /*
   * 考试期间只有一个虚拟专题，传什么 key 都归到它上面。
   *
   * 不这么做的话，启动时 `loadTopic(startKey)` 会用 localStorage 里
   * 上次练习留下的真实专题名，而那个 key 不在虚拟专题里 ——
   * 被下面那行校验挡掉，结果是题一道都加载不出来。
   */
  const realKey = isExamLike() ? EXAM_TOPIC_KEY : key;

  if (realKey !== EXAM_TOPIC_KEY && !state.topics.some(t => t.key === realKey)) return;
  key = realKey;

  /*
   * 正式考试期间不许切专题。
   *
   * 这是最直接的一条侧信道：专题栏就在题号上方，
   * 点一下就换成别的专题的题 —— 等于考场上翻书。
   *
   * 守卫放在函数入口而不是只禁用按钮：专题栏有多个渲染入口
   * （启动、切题、刷新统计），任何一个漏掉都会留下缺口。
   * 只在「真的要换一个不同专题」时拦，重复点当前专题不算。
   */
  if (!fromBoot && isExamLike() && key !== state.topic && key !== EXAM_TOPIC_KEY) {
    ui.setStatus('正式考试期间不能切换专题', 'warn');
    return;
  }

  const previous = currentQuestion();
  if (previous) {
    setDraft(previous.id, draftLang, editor.getValue());
    state.stdinDrafts[previous.id] = $('stdin').value;
  }

  /*
   * 切专题 = 退出当前卷子。
   *
   * 卷子会把 state.questions 换成它自己的题，而这里马上要按专题重新过滤。
   * 如果不清掉卷子标记，题号会显示「真题 3 / 6」但列表已经变成整个专题，
   * 位置标签和实际内容对不上。
   *
   * 卷子内容本身不清（selfPaper 留着，方便再点一次接着做），
   * 只退出卷子的「考试」状态。
   */
  if (state.paperExam) {
    state.paperExam = false;
    if (state.mode !== 'exam') {
      const badge = $('modeBadge');
      if (badge) {
        badge.textContent = '练习模式';
        badge.className = 'mode-badge';
      }
      document.body.classList.remove('is-exam');
    }
  }

  /*
   * 退出卷子：专题栏恢复正常，卷子本身也清掉。
   *
   * 以前这里只清 paperActive、留着 selfPaper（「方便再点一次接着做」）。
   * 现在有了刷新恢复逻辑，留着就会打架：
   * 切到「图论」专题后刷新，restorePaper 又把卷子盖回去，
   * 题目列表变成卷子的，专题却显示图论。
   *
   * 想接着做就在「我的卷子」里存档过，那是另一条路径。
   *
   * fromBoot 时不清 —— 启动流程里 loadTopic 只是初始化专题列表，
   * 紧接着 restorePaper 要把卷子盖上去。在这里清掉的话，
   * 卷子永远恢复不了。
   */
  if (!fromBoot && (state.paperActive || state.selfPaper)) {
    state.paperActive = false;
    state.selfPaper = null;
    syncPaperBar();
  }

  /*
   * 退出卷子后把提交历史放回来。
   *
   * 这里不走 applyMode —— 它只在模式切换时调用，
   * 而点专题并不是模式切换。手动恢复这两样即可：
   * 卡片可见性 + 重新拉一次列表。
   *
   * 如果当前在正式考试中（state.mode === 'exam'），
   * refreshHistory 内部会早退，卡片也保持隐藏。
   */
  const historyCard = $('historyCard');
  if (historyCard) historyCard.hidden = isExamLike();
  if (!fromBoot) scheduleHistory();

  /*
   * 重新算一次卷子相关的按钮显隐。
   *
   * setSelfPaperTag 会按「当前是否在卷子里」决定显示哪组按钮：
   * 卷子期间只留「换一道 / 存档」，退出后要恢复「自测 / 真题 / 错题」。
   * 不调这一下的话，退出卷子后那三个按钮会一直是隐藏的。
   */
  setSelfPaperTag();

  state.topic = key;
  /*
   * 考试期间不按专题切分。
   *
   * 题单是一组跨专题的题（比如「基础语法」两道 +「综合模拟」十三道），
   * 按当前专题过滤的话，学生在「基础语法」里只看得到两道，
   * 剩下十三道在别处 —— 题号「第 1 题 / 共 2 题」也是错的。
   *
   * 考试就该把整份题单当成一个列表，顺序由出卷人定。
   */
  state.questions = isExamLike()
    ? state.allQuestions.slice()
    : state.allQuestions.filter(q => q.topic === key)
      .sort((a,b) => (a.difficulty ?? 101) - (b.difficulty ?? 101));
  state.current = 0;
  // 换专题后第一题不该继承上一题的编辑器内容
  questionLoaded = false;

  // 换专题时清掉搜索与筛选：否则新专题可能一道都不匹配，
  // 用户会看到「没有匹配的题目」却不知道是上一个专题留下的条件在起作用。
  const search = $('qSearch');
  if (search) search.value = '';
  const filter = $('qFilter');
  if (filter) filter.value = 'all';

  ui.renderTopics(barTopics(), key, topicStats(), next => loadTopic(next));
  ui.renderQuestionList(state.questions, solvedForUi(), { examMode: isExamLike() });

  /*
   * 进度标签要跟着列表重建。
   *
   * 「通过 0 / N」的 N 来自这个列表的长度，而进度是在
   * refreshSolvedLabels 里算的 —— renderQuestionList 只画下拉。
   *
   * 原来这里漏了这一句，重建列表后标签还停在上一次的数字上：
   * 考试中刷新页面，题号写着「共 2 题」，底部却是「通过 0 / 1」。
   */
  ui.refreshSolvedLabels(state.questions, solvedForUi());

  /*
   * 回到上次那道题。
   *
   * 优先看「记录下来的题号」还在不在当前列表里（切了专题就不在了）；
   * 不在就回第一题。按题号找而不是按下标，避免题库变化后跳错。
   */
  if (state.questions.length) {
    const idx = state.lastQuestionId
      ? state.questions.findIndex(q => q.id === state.lastQuestionId)
      : -1;
    loadQuestion(idx >= 0 ? idx : 0);
  }

  /*
   * 考试的虚拟专题不落盘。
   *
   * 存进去之后，下次以练习模式进来会读到 `__exam__`，
   * 而那不在 topics 里 —— 启动逻辑会悄悄退回第一个专题，
   * 用户会发现自己「上次看的专题没了」。不存反而干净。
   */
  try {
    /*
     * 两处都写。
     *
     * `scopedKey() + ':topic'` 是按用户隔离的本地位置（读起来快、离线可用）；
     * settings 里那份是「跟账号走」的权威副本 —— 换设备登录后靠它记住上次看的专题。
     *
     * 考试虚拟专题两处都不写：它不是真实专题，落盘后练习模式会读到它。
     */
    if (key !== EXAM_TOPIC_KEY) localStorage.setItem(scopedKey() + ':topic', key);
    if (key !== EXAM_TOPIC_KEY) setSetting('lastTopic', key);
  } catch { /* 隐私模式忽略 */ }
}

/** 把登录用户显示到页头，并按角色放出后台入口。 */
function applyUser(user) {
  state.user = user;
  mountBalance(user);

  /*
   * 通知偏好与服务端对齐。
   *
   * 放在这里而不是 boot 里 —— 登录、boot 发现已登录、改密码后重登
   * 都会走 applyUser，一处覆盖三条路径。
   *
   * 服务端存的是权威副本：localStorage 按 origin 隔离，
   * 服务器重启后地址一变，浏览器就当成另一个站点、本地那份读不到。
   */
  syncNotifyPref(user?.id || '').catch(() => null);

  /*
   * 用户设置（主题、字号、分栏比例……）与服务端对齐。
   *
   * 这些以前只存 localStorage，换设备就没了、同一台机器换账号还串味。
   * 服务端按 userId 存权威副本，现在跟账号走。
   */
  syncSettings().catch(() => null);

  const badge = $('userBadge');
  badge.hidden = false;
  /*
   * 页头显示昵称，不显示用户名。
   *
   * 用户名是登录凭据，摆在屏幕上被旁人看到就等于泄露一半。
   * 昵称缺失时回退到用户名 —— 老数据不会出现空徽标。
   */
  const shown = user.nickname || user.username;
  const suffix = user.super ? ' · 超级管理员' : user.role === 'admin' ? ' · 管理员' : '';
  badge.textContent = shown + suffix;
  badge.title = [
    user.nickname ? `用户名：${user.username}` : '',
    user.super ? '超级管理员：最高权限，保留账号' : '',
    '点击修改昵称（每月一次）',
  ].filter(Boolean).join('\n');
  badge.classList.add('is-clickable');
  /*
   * 圆点按身份换色：超管金色、管理员橙、学生蓝。
   * 三个 class 互斥，先清再设 —— 用户不会刷新页面就换号，但 boot 会被重复调用。
   */
  badge.classList.toggle('is-super', !!user.super);
  badge.classList.toggle('is-admin', !user.super && user.role === 'admin');

  /* 账号弹层的绑定要等 `state.user` 有值，放这里最合适 */
  bindAccountModal();
  const isAdmin = user.role === 'admin';
  $('adminLink').hidden = !isAdmin;
  /*
   * 学习面板对学生和管理员都显示。
   *
   * 之前按角色隐藏，理由是「管理员用后台」。但管理员同时也是使用者 ——
   * 他可能想自己练几道题、看看错题本。按角色砍功能会让人以为界面坏了
   * （实测就是这样：管理员登录后找不到「考试中心」和「学习」，
   * 看起来像是漏渲染）。
   */
  $('studyBtn').hidden = false;
  // 收藏和排行榜对所有登录用户开放，同样不按角色裁剪
  $('favListBtn').hidden = false;
  $('rankBtn').hidden = false;
}

/**
 * 未登录时只显示登录闸门，不加载题库。
 * @param {string} [reason] 有值时显示为错误提示（如会话失效），首次打开不传
 */
function showGate(reason = '') {
  mountBalance(null);
  $('authGate').hidden = false;
  const status = $('authStatus');
  /* 被服务端强制下线（环境异常/会话失效）后刷新回来的提示 */
  if (!reason) {
    try {
      reason = sessionStorage.getItem('pyexam:authNotice') || '';
      sessionStorage.removeItem('pyexam:authNotice');
    } catch { reason = ''; }
  }
  if (reason) {
    status.hidden = false;
    status.className = 'status bad';
    status.textContent = reason;
  } else {
    status.hidden = true;
    status.textContent = '';
    status.className = 'status';
  }
  pendingChallenge = null;
  if ($('authChallengeField')) $('authChallengeField').hidden = true;
  if ($('authChallengeAnswer')) $('authChallengeAnswer').value = '';
  const userInput = $('authUser');
  if (userInput && !userInput.value) userInput.value = api.lastUsername ? api.lastUsername() : '';
  const rememberBox = $('authRemember');
  if (rememberBox) rememberBox.checked = api.rememberEnabled ? api.rememberEnabled() : true;
  userInput.focus();
}

let pendingChallenge = null;

async function submitAuth(mode) {
  const username = $('authUser').value.trim();
  const password = $('authPass').value;
  const status = $('authStatus');
  const btn = $('authSubmit');

  if (!username || !password) {
    status.hidden = false;
    status.className = 'status bad';
    status.textContent = '请填写用户名与密码';
    return;
  }

  btn.disabled = true;
  status.hidden = false;
  status.className = 'status busy';
  status.textContent = mode === 'register' ? '正在注册…' : '正在登录…';

  const step = (text, kind = 'busy') => {
    status.hidden = false;
    status.className = 'status ' + kind;
    status.textContent = text;
  };

  try {
    step(mode === 'register' ? '正在注册…' : '正在登录…');

    /*
     * 注册时带上昵称（可以留空，服务端会回退成用户名）。
     * 登录不需要 —— 昵称不是凭据。
     */
    const nickname = mode === 'register'
      ? ($('authNick')?.value || '').trim()
      : '';

    const remember = $('authRemember') ? !!$('authRemember').checked : true;
    if (api.setRememberEnabled) api.setRememberEnabled(remember);
    /* 异常登录反制：服务端要求安全验证时，把挑战令牌与答案一并提交 */
    const challenge = pendingChallenge
      ? { token: pendingChallenge, answer: ($('authChallengeAnswer')?.value || '').trim() }
      : null;
    const signals = collectSecuritySignals();
    const totp = ($('authTotpCode')?.value || '').trim();
    const result = mode === 'register'
      ? await api.register(username, password, nickname, remember, signals)
      : await api.login(username, password, $('authResetField').hidden ? undefined : $('authNewPassword').value, remember, challenge, signals, totp);

    if (!result || !result.user) {
      throw new Error('服务端返回的内容里没有用户信息');
    }
    if (api.rememberUsername) api.rememberUsername(username);
    pendingChallenge = null;
    if ($('authChallengeField')) $('authChallengeField').hidden = true;
    if ($('authChallengeAnswer')) $('authChallengeAnswer').value = '';
    if ($('authTotpField')) $('authTotpField').hidden = true;
    if ($('authTotpCode')) $('authTotpCode').value = '';

    // 关键：先把界面切过去，再加载数据。
    // 之前是「等 boot() 全部跑完才算登录成功」，而 boot 里任何一步失败
    // （题库 401、网络抖动）都会把界面打回登录页 —— 登录明明已经成功了。
    $('authNewPassword').value = '';
    $('authResetField').hidden = true;
    $('authNewPassword').required = false;
    applyUser(result.user);
    $('authGate').hidden = true;
    status.hidden = true;
    status.textContent = '';
    status.className = 'status';

    // 数据加载与登录解耦：失败只影响内容区，不再退回登录页
    try {
      await boot({ user: result.user });
    } catch (err) {
      ui.setStatus('已登录，但初始化失败：' + (err && err.message || err), 'bad');
    }
    /* 安全提醒：异地/新设备/代理网络/远程环境登录或刚通过安全验证时展示在状态栏 */
    if (result.security && result.security.notice) {
      ui.setStatus('安全提醒：' + result.security.notice, 'warn');
    }
    /* 登录后上报一次环境遥测：操控（自动化/合成事件）与远程/虚拟环境检测；高风险会被强制下线 */
    try {
      const telemetry = await api.securityTelemetry({ signals: collectSecuritySignals(), context: 'app' });
      if (telemetry && telemetry.warning) ui.setStatus('安全提醒：' + telemetry.warning, 'warn');
    } catch (telemetryError) {
      if (telemetryError?.data?.code === 'AUTOMATION_DETECTED' || telemetryError?.data?.code === 'ENVIRONMENT_BLOCKED' || telemetryError?.status === 401) {
        try { sessionStorage.setItem('pyexam:authNotice', telemetryError?.data?.error || '检测到异常环境，已强制下线，请重新登录'); } catch { /* 忽略 */ }
        try { await api.logout(); } catch { /* 忽略 */ }
        location.reload();
        return;
      }
    }
  } catch (err) {
    /*
     * 前缀要跟着模式走。
     *
     * 原来不管哪种模式都写「登录失败」—— 注册时昵称被占用，
     * 屏幕上显示的是「登录失败：这个昵称已经有人在用了」，
     * 学生第一反应是「我密码错了？」。
     */
    if (err?.data?.code === 'SECURITY_CHALLENGE') {
      const challenge = err.data.challenge || {};
      pendingChallenge = challenge.token || null;
      const field = $('authChallengeField');
      const question = $('authChallengeQuestion');
      const answer = $('authChallengeAnswer');
      if (field) field.hidden = !pendingChallenge;
      if (question) {
        question.textContent = (challenge.question || '请完成安全验证')
          + (Array.isArray(err.data.reasons) && err.data.reasons.length
            ? '（' + err.data.reasons.slice(0, 2).join('；') + '）' : '');
      }
      if (answer) { answer.value = ''; answer.focus(); }
      step(err.message || '请完成安全验证', 'warn');
      return;
    }
    if (mode === 'login' && err?.data?.code === 'PASSWORD_RESET_REQUIRED') {
      $('authResetField').hidden = false;
      $('authNewPassword').required = true;
      $('authNewPassword').focus();
      step(err.message, 'warn');
      return;
    }
    if (mode === 'login' && err?.data?.code === 'TOTP_REQUIRED') {
      const field = $('authTotpField');
      if (field) field.hidden = false;
      const input = $('authTotpCode');
      if (input) { if (err?.data?.error?.includes('不正确')) input.value = ''; input.focus(); }
      step(err.message || '请输入两步验证码或恢复码', 'warn');
      return;
    }
    const prefix = mode === 'register' ? '注册失败：' : '登录失败：';
    step(prefix + (err && err.message || err), 'bad');
  } finally {
    // 无论成功失败都要复位按钮：之前成功后直接 return，
    // 按钮一直 disabled、状态停在"正在登录…"，看起来就像卡死。
    btn.disabled = false;
  }
}

let authMode = 'login';

function bindAuth() {
  /**
   * 登录 / 注册两种模式的字段差异。
   *
   * 昵称只在注册时填 —— 登录时摆一个「昵称」输入框会让人以为要用昵称登录。
   * 「用户名注册后不可修改」这句也只对注册的人有意义。
   */
  function syncAuthMode(mode) {
    const isReg = mode === 'register';
    pendingChallenge = null;
    if ($('authChallengeField')) $('authChallengeField').hidden = true;
    if ($('authChallengeAnswer')) $('authChallengeAnswer').value = '';
    if ($('authTotpField')) $('authTotpField').hidden = true;
    if ($('authTotpCode')) $('authTotpCode').value = '';
    $('authResetField').hidden = true;
    $('authNewPassword').required = false;
    $('authNewPassword').value = '';

    const nickField = $('authNickField');
    if (nickField) nickField.hidden = !isReg;

    const userNote = $('authUserNote');
    if (userNote) userNote.hidden = !isReg;

    const btn = $('authSubmit');
    if (btn) btn.textContent = isReg ? '注册' : '登录';

    const pass = $('authPass');
    if (pass) {
      pass.autocomplete = isReg ? 'new-password' : 'current-password';
      // 切模式时把密码恢复成密文，避免明文留在屏幕上
      pass.type = 'password';
    }

    const eye = $('authPassToggle');
    if (eye) {
      eye.setAttribute('aria-pressed', 'false');
      eye.setAttribute('aria-label', '显示密码');
    }
  }

  $('tabLogin').addEventListener('click', () => {
    authMode = 'login';
    $('tabLogin').classList.add('is-active');
    $('tabRegister').classList.remove('is-active');
    syncAuthMode('login');
  });
  $('tabRegister').addEventListener('click', () => {
    authMode = 'register';
    $('tabRegister').classList.add('is-active');
    $('tabLogin').classList.remove('is-active');
    syncAuthMode('register');
  });
  /*
   * 密码显示切换。
   *
   * 输错时不用整段重打 —— 尤其密码框里都是圆点，错一个字符
   * 根本不知道自己错在哪。
   *
   * 只切 input 的 type，不复制值：复制容易在自动填充时丢同步。
   * 同时同步 aria-pressed 和 aria-label，读屏用户能知道当前是明文还是密文。
   */
  const passInput = $('authPass');
  const eyeBtn = $('authPassToggle');
  if (passInput && eyeBtn) {
    eyeBtn.addEventListener('click', () => {
      const shown = passInput.type === 'text';
      passInput.type = shown ? 'password' : 'text';
      eyeBtn.setAttribute('aria-pressed', shown ? 'false' : 'true');
      eyeBtn.setAttribute('aria-label', shown ? '显示密码' : '隐藏密码');
      // 保持焦点在输入框，方便继续打字
      passInput.focus();
      const end = passInput.value.length;
      try { passInput.setSelectionRange(end, end); } catch { /* 某些类型不支持 */ }
    });

  }
  /* 切模式时的密码复位由 syncAuthMode 统一处理，这里不再单独绑一次 */

  const rememberBox = $('authRemember');
  if (rememberBox) {
    rememberBox.addEventListener('change', () => {
      if (api.setRememberEnabled) api.setRememberEnabled(rememberBox.checked);
    });
  }

  $('authForm').addEventListener('submit', e => {
    e.preventDefault();
    submitAuth(authMode);
  });
  const exportBtn = $('acctExport');
  if (exportBtn) exportBtn.addEventListener('click', async () => {
    exportBtn.disabled = true;
    try {
      const data = await api.privacyExport();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `code-judge-privacy-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      if ($('acctNote')) $('acctNote').textContent = '个人数据已导出为 JSON 文件。';
    } catch (err) {
      if ($('acctNote')) $('acctNote').textContent = '导出失败：' + (err?.message || '未知错误');
    } finally { exportBtn.disabled = false; }
  });
  const deleteBtn = $('acctDelete');
  if (deleteBtn) deleteBtn.addEventListener('click', async () => {
    if (!window.confirm('确定注销当前账号？\n注销后账号将被匿名化，成绩与提交记录保留，个人资料、草稿、笔记、收藏与 AI 对话将被清除，且无法恢复。')) return;
    const password = window.prompt('请输入当前账号密码以确认注销：');
    if (!password) return;
    const confirm = window.prompt('请输入 DELETE 以最终确认注销：');
    if (!confirm) return;
    deleteBtn.disabled = true;
    try {
      await api.privacyDelete(password, confirm.trim().toUpperCase());
      try { api.clearAuth?.(); } catch { /* 忽略 */ }
      window.alert('账号已注销并匿名化，即将退出登录。');
      location.reload();
    } catch (err) {
      window.alert('注销失败：' + (err?.message || '未知错误'));
      deleteBtn.disabled = false;
    }
  });
  $('logoutBtn').addEventListener('click', async () => {
    /* 先断开实时连接：它带着 token，登出后不该继续挂着 */
        stopRealtime();

        /*
        * 清掉待推送的设置改动。
        *
        * 换账号登录后 pending 里可能还留着上一个人的改动 ——
        * 推上去会把新账号的设置覆盖成别人的。
        */
        resetPending();

        try { await api.logout(); } catch { /* 即使失败也按已登出处理 */ }
        location.reload();
        });
}

/**
 * @param {{user?: object}} [options] 刚登录成功时传入用户对象，跳过二次校验。
 *
 * 为什么要有这个参数：登录接口返回 200 就已经确认了身份，
 * 再调一次 /api/auth/me 只是多一个可能失败的环节。之前正是这次校验失败，
 * 把刚登录成功的用户又打回登录页 —— 而登录请求本身明明成功了，界面上却看不出原因。
 */
/**
 * 页脚校区位置与天气。
 *
 * 由后台设置校区地址并调用腾讯位置服务解析；未配置或接口失败时保持隐藏，
 * 不阻塞登录与首屏。
 */
async function loadCampusInfo() {
  const el = $('campusInfo');
  if (!el) return;
  try {
    const info = await api.getCampusLocation();
    if (!info?.configured) { el.hidden = true; return; }
    const parts = [];
    if (info.name || info.address) parts.push('校区：' + (info.name || info.address));
    const region = [info.province, info.city, info.district].filter(Boolean).join(' ');
    if (region) parts.push(region);
    const w = info.weather;
    if (w) {
      const weather = [w.weather, Number.isFinite(Number(w.temperature)) ? w.temperature + '℃' : ''].filter(Boolean).join(' ');
      if (weather) parts.push(weather);
    }
    el.textContent = parts.join(' · ');
    el.hidden = false;
  } catch {
    el.hidden = true;
  }
}

async function boot({ user = null } = {}) {
  // 先确认登录状态：未登录时连题库都不该加载
  let me = user ? { user } : null;

  let authExpired = false;
  let networkBlocked = false;
  if (!me) {
    const hadToken = !!api.getToken();
    try {
      me = await api.getMe();
    } catch (err) {
      me = null;
      if (hadToken && err && err.status === 401) {
        // 记住的会话已经过期、被管理员踢下线或改过密码：清掉持久令牌，回到登录页。
        if (api.clearAuth) api.clearAuth();
        authExpired = true;
      } else if (hadToken) {
        networkBlocked = true;
      }
    }
  }

  if (!me || !me.user) {
    // 已经登录过却又失去会话，说明令牌过期或被清；给个明确提示，别让人以为点不动
    showGate(authExpired ? '登录状态已失效，请重新登录。'
      : networkBlocked ? '暂时无法连接服务器，请检查网络后重试。'
      : state.user ? '登录状态已失效，请重新登录。' : '');
    return;
  }
  applyUser(me.user);
  // 确认已登录后才隐藏闸门，避免"先隐藏再被 boot 打回"的闪烁
  $('authGate').hidden = true;
  loadCampusInfo();

  /*
   * 补一次 /me，把「我属于哪些班」拿回来。
   *
   * 登录响应里没有 classes（publicUser 不含它），只有 /me 会带。
   * 而 boot 在登录成功时会直接用登录响应的 user、跳过 getMe ——
   * 不补的话「我属于哪个班」永远是空。
   *
   * 异步补，不挡首屏 —— 班级只在打开学习面板时用到。
   */
  if (user) api.getMe()
    .then(m => {
      if (m?.user?.classes && state.user) {
        state.user = { ...state.user, classes: m.user.classes };
      }
    })
    .catch(() => null);
  /* 通知偏好的同步在 applyUser 里统一做，这里不重复。 */

  loadLocal();
  editorUpgrade ??= upgradeEditor();
  // Start independent requests together, but always restore drafts before mounting a question.
  const catalog = Promise.all([api.getStaticTopics(), api.getQuestions()])
    .then(data => ({ data }), error => ({ error }));

  /*
   * 再从服务端补一次草稿。
   *
   * localStorage 是按 origin 隔离的：重启后地址一变
   * （localhost ↔ 127.0.0.1、端口改动、局域网 IP 变化），
   * 浏览器就当成另一个站点，本地草稿全部看不见 —— 用户以为代码丢了。
   *
   * 合并规则是「本地优先」：只补本地没有的条目。
   * 本地有说明这台机器上更新过，不该被服务端的旧版本盖掉。
   */
  try {
    const remote = await api.getDrafts();
    if (remote && typeof remote === 'object') {
      let filled = 0;
      let stdinFilled = 0;
      for (const [key, val] of Object.entries(remote)) {
        if (!val || typeof val !== 'object') continue;
        /*
         * 服务端草稿键是 `qid:lang`，而本地 stdin 按题号存
         * （`state.stdinDrafts[qid]`，stdin 与语言无关）。
         * 之前直接拿带语言后缀的 key 写 stdin，导致跨 origin / 换设备
         * 恢复时输入框读不到服务端那份，还是显示样例输入。
         */
        const qid = key.includes(':') ? key.slice(0, key.lastIndexOf(':')) : key;
        if (val.stdin && qid && !state.stdinDrafts[qid]) {
          state.stdinDrafts[qid] = val.stdin;
          stdinFilled++;
        }
        if (state.drafts[key] !== undefined) continue;   // 本地已有，不动
        state.drafts[key] = typeof val.code === 'string' ? val.code : '';
        filled++;
      }
      if (filled || stdinFilled) {
        /* 补进来的立刻落回本地，下次不再依赖网络 */
        saveLocal();
        const q = currentQuestion();
        if (q) {
          if (filled) {
            const d = getDraft(q.id, draftLang);
            if (typeof d === 'string' && d) editor.setValue(d);
          }
          const s = stdinFor(q.id);
          if (s !== null) $('stdin').value = s;
        }
      }
    }
  } catch { /* 拉不到就只用本地，不影响使用 */ }

  let questions = [];
  let topics = [];
  try {
    const result = await catalog;
    if (result.error) throw result.error;
    [topics, questions] = result.data;
    if (!topics.length) throw new Error('没有可用专题');
  } catch (err) {
    ui.setStatus('题库加载失败', 'bad');
    $('qTitle').textContent = '无法读取题库';
    retryMessage($('qDesc'), String(err.message || err), () => location.reload());
    return;
  } finally {
    document.querySelector('.q-card .ux-start')?.remove();
  }

  state.allQuestions = questions;
  state.topics = topics;
  state.offlineJudgeable = questions.every(q => Array.isArray(q.tests) && q.tests.length);

  /*
   * 上次看的专题。
   *
   * 先看 settings 里「跟账号走」的那份（换设备登录也能接上），
   * 没有再退回本地老位置（`scopedKey() + ':topic'`）——
   * 老位置是按用户隔离的，升级后第一次登录前读到的就是它。
   */
  let saved = getSetting('lastTopic', null);
  if (!saved) {
    try { saved = localStorage.getItem(scopedKey() + ':topic'); } catch { /* 忽略 */ }
  }
  const startKey = topics.some(t => t.key === saved) ? saved : topics[0].key;
  // fromBoot：这次调用只负责把专题列表铺开，别清掉待恢复的卷子
  loadTopic(startKey, { fromBoot: true });

  await detectServer();

  /*
   * 后端在线时同步一次服务端已通过的题目，本地记录与会话状态保持一致。
   *
   * 考试期间跳过：服务端记的是历史累计，同步进来之后
   * 考场上会冒出「已通过」——那正是要避免的。
   */
  if (state.serverOnline && !isExamLike()) {
    try {
      const stats = await api.getStats();
      for (const [qid, info] of Object.entries(stats.byQuestion || {})) {
        if (info.solved) state.solved.add(qid);
      }
      ui.refreshSolvedLabels(state.questions, solvedForUi());
      // 从服务端同步到历史通过状态后，专题进度条也要跟着更新
      ui.renderTopics(barTopics(), state.topic, topicStats(), next => loadTopic(next));
      // 收藏与笔记：一次拉全，之后切题不再请求
      loadPersonalData();
    } catch { /* 统计失败不影响使用 */ }
  }

  /*
   * 先对齐模式，再恢复卷子。
   *
   * 顺序反了会出问题：restorePaper 要根据「现在是不是考试」
   * 决定该不该把上次的卷子盖回来，而 state.mode 是 applyMode 设的。
   *
   * 原来的顺序（restorePaper → applyMode）导致考试中刷新时，
   * 上次练习的卷子被盖到题单上 —— 表现是专题卡片写着「共 2 题」，
   * 题号却显示「第 1 题 / 共 1 题」，两处对不上。
   */
  try {
    const modeInfo = await api.getMode();
    if (modeInfo.mode === 'exam' && state.user?.role !== 'admin') {
      state.allQuestions = await api.getQuestions(modeInfo.exam.id);
    }
    applyMode(modeInfo.mode, modeInfo.exam);

    /*
     * 考试模式下重建题目列表。
     *
     * 上面那次 loadTopic 是在 applyMode 之前跑的，那时 state.mode 还是
     * 'practice'，所以 state.questions 被按「上次记住的专题」过滤过 ——
     * 题单里其它专题的题全被滤掉了，题号会显示「共 1 题」，
     * 而左侧专题卡片按题单统计写着「共 2 题」，两处对不上。
     *
     * fromBoot 为真：只重建列表，不清待恢复的卷子状态。
     */
    if (isExamLike()) loadTopic(EXAM_TOPIC_KEY, { fromBoot: true });
  } catch { /* 离线时按练习模式处理 */ }

  /*
   * 作业提醒，两条路并行：
   *
   *   前端补发  打开页面时查一次 —— 覆盖「不在线时错过的临界点」
   *   服务端推送  WebSocket —— 覆盖「页面开着但时间到了」这个空档
   *
   * 两套都读同一份服务端标记（data/reminders.json 由服务端写，
   * 前端那套走 localStorage），所以不会重复弹。
   */
  checkAssignmentReminders().catch(() => null);

  /* 实时连接：没有 token 就不连，未登录用户不需要 */
  try {
    const token = sessionStorage.getItem('pyexam_token') || '';
    if (token) startRealtime(token);
  } catch { /* 存储不可用时跳过 */ }

  /*
   * 刷新后把卷子恢复回来。
   *
   * loadTopic 会把 state.questions 重建为「整个专题的题」，
   * 而卷子只包含其中一部分 —— 不恢复的话会出现
   * 「题号写着第 1 / 共 10 题，标签却写着真题卷 6 题」，
   * 下一题会走到卷子以外的题目上去。
   *
   * 放在同步 solved 之后：这样进度条一上来就是对的。
   * 放在 applyMode 之后：考试期间它会自己跳过（见函数内部）。
   */
  restorePaper();

  /*
   * 考试中心常驻显示，不按角色区分。
   *
   * 里面既能进正在进行的考试，也能看历史成绩。管理员此前被隐藏 ——
   * 但管理员也会被安排参加考试（比如自己试跑一场），藏起来只会
   * 让人以为按钮丢了。
   */
  $('myResultBtn').hidden = false;

  ui.setStatus('尚未运行');
}

/* ---------------- 事件绑定 ---------------- */

editor.onChange(() => {
  const q = currentQuestion();
  const code = editor.getValue();
  if (q) {
    setDraft(q.id, draftLang, code);
    /* 和 commonOpts.onChange 保持一致：本地存 + 3 秒防抖推服务端 */
    pushDraftSoon(q.id, draftLang, code, state.stdinDrafts[q.id] || '');
  }
  saveLocalSoon();
});

$('stdin').addEventListener('input', () => {
  const q = currentQuestion();
  if (q) {
    state.stdinDrafts[q.id] = $('stdin').value;
    /* 自定义输入也要进服务端草稿，否则换设备/换地址后只剩代码没有输入 */
    pushDraftSoon(q.id, draftLang, editor.getValue(), $('stdin').value);
  }
  saveLocalSoon();
});

/* ---------------- 保存草稿 ---------------- */

/**
 * 立即保存当前草稿并给出反馈。
 *
 * 平时打字是防抖自动存的，这个按钮/快捷键解决的是「我要确定它存住了」——
 * 比如准备关页面、或者刚粘贴了一大段。
 */
/* 服务端草稿的推送防抖：本地写是 0.6 秒，这里放宽到 3 秒。
 * 定时器按「题目 + 语言」各自保存：切换题目或语言后再输入，不会把上一条待推送的草稿取消掉。 */
const pushTimers = new Map();
/* 还没发出去的草稿内容：页面隐藏/关闭时用 keepalive 立即补发，避免 3 秒内关页丢失 */
const pendingDrafts = new Map();

/**
 * 把当前草稿推一份到服务端。
 *
 * 为什么要推：localStorage 按 origin 隔离，换地址/换浏览器/换设备就没了。
 *
 * 为什么防抖 3 秒：本地写 localStorage 是同步且免费的，服务端是网络请求。
 * 按 0.6 秒的节奏发，一个人打字就能打出几十个请求。
 */
function pushDraftSoon(qid, lang, code, stdin) {
  if (!qid || typeof code !== 'string') return;

  /*
   * 参数在调用时就固定下来，不在定时器里重新读。
   *
   * 之前是延时到点再 `getDraft(currentQuestion().id, draftLang)`，
   * 结果有两次推的是旧内容：编辑器初始化时会 setValue 一次模板，
   * 那次启动的定时器若没被后续输入重置，到点取到的仍是模板 ——
   * 服务端就存下了「用户没写过的代码」。
   */
  const key = qid + ':' + lang;
  if (pushTimers.has(key)) clearTimeout(pushTimers.get(key));
  pendingDrafts.set(key, { qid, lang, code, stdin: stdin || '' });
  const timer = setTimeout(() => {
    pushTimers.delete(key);
    pendingDrafts.delete(key);
    api.putDraft(qid, lang, code, stdin || '').catch(() => null);
  }, CONFIG.draftPushDebounceMs);
  pushTimers.set(key, timer);
}

/** 把还在 3 秒防抖里等待的草稿立即发给服务端（切后台 / 关闭页面时调用）。 */
function flushPendingDrafts() {
  if (!pendingDrafts.size) return;
  for (const [key, entry] of pendingDrafts) {
    const timer = pushTimers.get(key);
    if (timer) clearTimeout(timer);
    pushTimers.delete(key);
    try { api.putDraftKeepalive?.(entry.qid, entry.lang, entry.code, entry.stdin || ''); } catch { /* 忽略 */ }
  }
  pendingDrafts.clear();
}

let savedTimer = null;

function saveDraftNow() {
  const q = currentQuestion();
  if (q) {
    setDraft(q.id, draftLang, editor.getValue());
    state.stdinDrafts[q.id] = $('stdin').value;
  }

  flushLocal();

  /*
   * 手动保存时**立刻**推服务端，不走 3 秒防抖。
   *
   * 用户点「保存」就是想要一个确定的结果：这时候再等 3 秒
   * 才真正落到服务端，遇到「保存完就关页面」就白点了。
   */
  if (q) {
    const key = q.id + ':' + draftLang;
    if (pushTimers.has(key)) {
      clearTimeout(pushTimers.get(key));
      pushTimers.delete(key);
    }
    pendingDrafts.delete(key);
    api.putDraft(q.id, draftLang, editor.getValue(), state.stdinDrafts[q.id] || '')
      .catch(() => null);
  }

  const btn = $('saveBtn');
  if (!btn) return;

  const original = '保存';
  btn.textContent = '已保存';
  btn.classList.add('is-saved');
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => {
    btn.textContent = original;
    btn.classList.remove('is-saved');
  }, 1400);

  ui.setStatus('草稿已保存', 'ok');
}

$('saveBtn').addEventListener('click', saveDraftNow);

/* ---------------- 撤销 / 重做 ---------------- */

$('undoBtn').addEventListener('click', () => {
  editor.focus();
  if (typeof editor.undo === 'function') editor.undo();
});

$('redoBtn').addEventListener('click', () => {
  editor.focus();
  if (typeof editor.redo === 'function') editor.redo();
});

/* ---------------- 升级到 CodeMirror ---------------- */

/**
 * 尝试把自研 textarea 编辑器换成更强的实现。
 *
 * 三级降级：Monaco → CodeMirror 6 → 自研 textarea。
 *
 * 为什么要降级而不是「失败就报错」：教室环境网络和机器差异大，
 * 编辑器打不开就整个用不了。宁可功能少一点，也要能写代码。
 *
 * 三者的接口完全一致（getValue / setValue / onChange / setLanguage …），
 * 所以上层代码不需要知道当前是哪一个。
 */
async function upgradeEditor() {
  const box = $('editorBox');
  if (!box) return;

  /*
   * 骨架屏：Monaco 有 5.6 MB，局域网下要几秒。
   * 没有它的话编辑器区域在这几秒里是一片空白，看起来像坏了。
   *
   * 延迟 150ms 才显示 —— 本地缓存命中时加载可能几十毫秒就完了，
   * 立刻显示反而会闪一下，比不显示更难受。
   */
  const skeleton = $('editorSkeleton');
  const skeletonTimer = setTimeout(() => {
    if (skeleton) skeleton.classList.add('is-on');
  }, 150);

  const hideSkeleton = () => {
    clearTimeout(skeletonTimer);
    if (skeleton) {
      skeleton.classList.remove('is-on');
      skeleton.remove();
    }
  };

  /*
   * 页脚的光标位置。
   *
   * 只有自研 textarea 编辑器（editor.js）会在 paint 里更新它 ——
   * Monaco 和 CodeMirror 都没有，于是升级之后 `Ln 2, Col 12` 就
   * 永远停在升级前那一刻，移动光标也不变。
   *
   * 三套编辑器统一走这个回调，谁在用都能刷新。
   */
  const updateCursorPos = ({ line, col }) => {
    const el = $('cursorPos');
    if (!el) return;
    el.textContent = `Ln ${line}, Col ${col}`;
  };

  const commonOpts = {
    mount: box,
    language: currentLang(),
    fontSize: currentFontSize(),
    onChange: () => {
      const q = currentQuestion();
      const code = editor.getValue();
      if (q) {
        setDraft(q.id, draftLang, code);
        /* 3 秒防抖推一份到服务端，换地址/换设备时能恢复 */
        pushDraftSoon(q.id, draftLang, code, state.stdinDrafts[q.id] || '');
      }
      saveLocalSoon();
    },
    onSave: saveDraftNow,
    onCursor: updateCursorPos,
  };

  /*
   * 只在旧编辑器有内容时搬过去。
   *
   * 无条件 setValue('') 会把「刚被 loadQuestion 填进去的草稿」冲掉 ——
   * upgradeEditor 是异步的，它可能在 boot/loadQuestion 之后才完成，
   * 那时编辑器里已经有内容了，用空串覆盖就等于清空当前题的当前语言草稿。
   */
  const carriedContent = () => editor.getValue();

  let next = null;
  let kind = '';

  // ① Monaco（功能最全，体积也最大）
  try {
    next = await createMonacoEditor(commonOpts);
    if (next) kind = 'monaco';
  } catch (err) {
    console.warn('[editor] Monaco 不可用：', err);
    next = null;
  }

  // ② CodeMirror 6
  if (!next) {
    try {
      next = await createCodeMirrorEditor(commonOpts);
      if (next) kind = 'codemirror';
    } catch (err) {
      console.warn('[editor] CodeMirror 不可用：', err);
      next = null;
    }
  }

  // ③ 都失败：保持自研 textarea，但把「保存」接上，保证按钮不是死的
  if (!next) {
    hideSkeleton();
    if (typeof editor.onSave === 'function') editor.onSave(saveDraftNow);
    return;
  }

  const carried = carriedContent();
  if (carried) next.setValue(carried);

  // 编辑器就绪，撤掉骨架屏。放在 setValue 之后：
  // 先让内容进编辑器，再撤骨架，中间不会露出空白
  hideSkeleton();

  // 换题/切语言时，旧编辑器实例的回调不能再往新实例上写
  editor = next;
  box.classList.add('is-' + kind);
  box.dataset.editorKind = kind;

  // 新实例接管后重新绑定变化回调（三者实现不同，统一走接口）
  next.onChange(() => {
    const q = currentQuestion();
    if (q) setDraft(q.id, draftLang, editor.getValue());
    saveLocalSoon();
  });

  console.info('[editor] 使用 ' + kind + ' 编辑器');
}

// 注意：upgradeEditor 依赖 FONT_KEY / currentFontSize，它们定义在下面，
// 所以调用点放在字号模块之后（模块顶层的 const 在初始化前访问会抛 TDZ 错误）。

/* ---------------- 语言 ---------------- */

/** 当前选择的语言。判题与试运行都从这里取。 */
function currentLang() {
  const sel = $('langSelect');
  return sel && sel.value ? sel.value : 'python';
}

/** 每种语言对应的文件名，编辑器栏要显示。 */
const LANG_FILE = { python: 'main.py', c: 'main.c', cpp: 'main.cpp' };

/**
 * 加载服务端支持的语言。
 * 没装编译器的语言留在列表里但置灰 —— 直接删掉的话，
 * 用户会以为「这平台不支持 C」，而不是「这台机器没装 gcc」。
 */
/** 语言 id → 展示名，用于「内核就绪 · 服务端 Python / C / C++」这类文案。 */
const LANG_LABEL = { python: 'Python', c: 'C', cpp: 'C++' };

/** 当前可用语言的展示名，按下拉里的顺序拼起来。 */
function readyLangNames() {
  const sel = $('langSelect');
  if (!sel) return 'Python';

  const names = [...sel.options]
    .filter(o => o.dataset.serverReady !== '0')
    .map(o => LANG_LABEL[o.value] || o.value);

  return names.length ? names.join(' / ') : 'Python';
}

async function initLanguages() {
  const sel = $('langSelect');
  if (!sel) return;

  try {
    const data = await api.getLanguages();
    const list = (data && data.languages) || [];
    if (!list.length) return;

    sel.replaceChildren();
    for (const lang of list) {
      const opt = document.createElement('option');
      opt.value = lang.id;
      const browserAvailable = lang.id !== 'python' && !lang.ready;
      opt.textContent = browserAvailable ? lang.name + '（浏览器练习）' : lang.name;
      opt.dataset.serverReady = lang.ready ? '1' : '0';
      /*
       * 打标记而不是只设 disabled —— applyMode 会重算禁用状态
       * （考试限定技术栈时要把其它语言关掉），它得知道
       * 「这个本来就跑不了」，否则退考试时会把禁用一起解除。
       */
      opt.dataset.notReady = lang.ready || browserAvailable ? '0' : '1';
      opt.disabled = !lang.ready && !browserAvailable;
      opt.title = lang.hint || lang.version || '';
      sel.append(opt);
    }

    // 选中的那个必须可用
    const first = list.find(l => l.ready);
    if (first) sel.value = first.id;
    syncLangUi();
  } catch { /* 拿不到就保持只有 Python */ }
}

/** 语言变化后更新编辑器栏的文件名，并换回该语言上次的草稿。 */
/**
 * 切换编程语言。
 *
 * 四件事必须一起做，漏一件就会出现「标题写着 main.c、内容是 Python」：
 *   1. 把编辑器里的旧内容存回它自己的语言名下
 *   2. 换文件名
 *   3. 换成新语言的内容（该语言的草稿，或该语言的最小骨架）
 *   4. 答案按语言区分，缓存与已渲染的内容都得作废
 */
/* ---------------- C / C++ 工具链 ---------------- */

const CLANG_ACK_KEY = 'pyexam:clang-ack';

/** 加载期间要置灰的按钮：试运行和判题都会触发下载。 */
const CLANG_GATED_BTNS = ['runBtn', 'judgeBtn'];

/**
 * 置灰 / 恢复。
 *
 * 用 dataset 打标记再恢复，而不是无条件 disabled = false ——
 * 判题过程中按钮本来就是禁用的（setBusy 管的），
 * 加载结束时无脑恢复会把「判题中」的状态一起解掉。
 */
function setClangButtonsDisabled(disabled) {
  for (const id of CLANG_GATED_BTNS) {
    const b = $(id);
    if (!b) continue;

    if (disabled) {
      b.dataset.clangGated = '1';
      b.disabled = true;
    } else if (b.dataset.clangGated === '1') {
      delete b.dataset.clangGated;
      b.disabled = false;
    }
  }
}

/*
 * 接上工具链状态。
 *
 * 首次下载 100 MB，没有反馈的话学生只会看到界面卡住不动，
 * 十几秒后大概率直接刷新掉 —— 而刷新会让下载从头开始。
 */
/** 提示条是什么时候显示的，用来算最短停留时间。 */
let clangShownAt = 0;

/** 提示条最短停留多久（毫秒）。 */
const CLANG_MIN_VISIBLE_MS = 400;

setClangStateHandler(info => {
  const box = $('clangLoading');
  const bar = $('clangLoadingBar');
  const text = $('clangLoadingText');

  if (info.phase === 'start') {
    clangShownAt = Date.now();
    if (box) box.hidden = false;
    if (bar) bar.style.width = '0%';
    if (text) text.textContent = '正在加载 C/C++ 工具链…';
    setClangButtonsDisabled(true);
    return;
  }

  if (info.phase === 'progress') {
    if (box) box.hidden = false;
    if (bar) bar.style.width = `${info.pct}%`;
    if (text) text.textContent = `正在加载 C/C++ 工具链 ${info.pct}%`;
    return;
  }

  if (info.phase === 'ready' || info.phase === 'error') {
    /*
     * 工具链已缓存时，start → ready 可能只隔几十毫秒，
     * 直接隐藏就是一闪而过 —— 比不显示更刺眼，也让人怀疑是不是出错了。
     *
     * 所以至少停留 400ms。按钮立刻恢复，不用陪着等。
     */
    const shownFor = clangShownAt ? Date.now() - clangShownAt : CLANG_MIN_VISIBLE_MS;
    const wait = Math.max(0, CLANG_MIN_VISIBLE_MS - shownFor);

    const hide = () => { if (box) box.hidden = true; };
    if (wait > 0) setTimeout(hide, wait);
    else hide();

    setClangButtonsDisabled(false);
  }
});

/**
 * 首次用 C / C++ 之前确认一次。
 *
 * 浏览器缓存命中后不会再问 —— 用 localStorage 记住就行，
 * 不必每次判题都弹。
 *
 * @param {string} language
 * @returns {boolean} 是否继续
 */
function ensureClangConsent(language) {
  if (language === 'python') return true;

  /*
   * 只有真的要在浏览器里编译时才需要下载工具链。
   *
   * 服务端在线且该语言就绪时，判题走真 gcc/g++，一个字节都不会下载 ——
   * 此时弹「需要下载约 100 MB」既吓人又不实，很多人会在这里取消。
   * 与 syncCppNote 用同一个判据，避免两处口径分叉。
   */
  const offlineCompile = !state.serverReachable
    || $('langSelect')?.selectedOptions[0]?.dataset.serverReady === '0';
  if (!offlineCompile) return true;

  let acked = false;
  try { acked = getSetting(CLANG_ACK_KEY) === '1'; } catch { /* 隐私模式 */ }
  if (acked) return true;

  const ok = window.confirm(
    '首次使用 C / C++ 判题，需要先下载约 100 MB 的编译器工具链。\n\n'
    + '· 只下载一次，之后由浏览器缓存\n'
    + '· 下载期间请不要关闭或刷新页面\n'
    + '· C++ 的异常机制在浏览器里不可用（越界会直接终止）\n\n'
    + '继续吗？',
  );

  if (ok) {
    try { setSetting(CLANG_ACK_KEY, '1'); } catch { /* 忽略 */ }
  }
  return ok;
}

/**
 * 「异常不可用」标签的显隐。
 *
 * 判断条件是「C++ **且** 会走浏览器内执行」——不是「只要选了 C++」。
 *
 * 服务端在线时走真 g++，try/catch、out_of_range 全都正常；
 * 只有断网回退到 Clang/WASM 时，因为 wasm 目标没有 libc++ 的异常运行时、
 * 必须 `-fno-exceptions`，异常才失效。
 *
 * 提示错了比不提示更糟：会让学生以为服务端判题也不支持异常，
 * 从而绕开本来能用的写法。
 *
 * 抽成独立函数是因为它有两个触发点：切语言、服务端连通性变化。
 * 后者不该顺带重载编辑器内容（syncLangUi 会做这件事）。
 *
 * @param {string} [lang] 不传就现读下拉
 */
function syncCppNote(lang = currentLang()) {
  const note = $('cppNote');
  if (!note) return;

  const offlineCompile = !state.serverReachable || $('langSelect')?.selectedOptions[0]?.dataset.serverReady === '0';
  note.hidden = !(lang === 'cpp' && offlineCompile);

  note.title = [
    '当前在浏览器内编译（服务端不可用），C++ 异常无法使用：',
    '· vector::at 越界 → 直接中止，而不是抛 out_of_range',
    '· stoi 遇到非法输入 → 直接中止，而不是抛 invalid_argument',
    '· 栈展开（RAII 析构）在异常路径上不生效',
    '',
    '服务端恢复后会自动切回真 g++，异常就正常了。',
  ].join('\n');
}

function syncLangUi() {
  const lang = currentLang();
  const question = currentQuestion();

  // ① 旧内容先归位
  if (question && draftLang !== lang) {
    setDraft(question.id, draftLang, editor.getValue());
  }

  // ② 文件名
  const name = $('editorFileName');
  if (name) name.textContent = LANG_FILE[lang] || 'main.' + lang;

  syncCppNote(lang);

  // ③ CodeMirror 的语法高亮也要跟着换（textarea 版没有这个概念，判空）
  if (typeof editor.setLanguage === 'function') editor.setLanguage(lang);

  // ③ 换内容
  if (question) {
    const draft = getDraft(question.id, lang);
    // 调试开关：window.__langDebug = true 时打印草稿表，便于排查「切语言丢代码」
    if (typeof window !== 'undefined' && window.__langDebug) {
      console.log('[lang]', { qid: question.id, lang, prev: draftLang, keys: Object.keys(state.drafts).filter(k => k.startsWith(question.id)), got: draft === null ? null : draft.slice(0, 30) });
    }
    draftLang = lang;
    editor.setValue(draft !== null ? draft : starterFor(question, lang));
  } else {
    draftLang = lang;
  }

  // 切语言要落盘：只改内存的话，切走再切回读到的是旧快照
  saveLocalSoon();

  /*
   * 提示跟着换语言。
   *
   * 有 12 道题的「思路 / 关键」在三种语言下是不同的 ——
   * b01 的两数之和，Python 说「整数不会溢出」，C 版要说
   * 「用 long long，int 会溢出」。切到 C 还显示 Python 那句
   * 不只是没用，是错的。
   *
   * 已经展开的级数会保留，不会把人弹回第一级。
   */
  ui.setHintLang(lang);
  ui.refreshHints();

  // ④ 答案：先把当前题的新语言的版本清掉，再决定要不要立刻重画
  const box = $('solutionBox');
  if (question && box && box.open) {
    loadSolution(question, lang);
  }
}

/** 取某题某语言的参考答案并渲染。取不到时给出可读的提示，而不是留一片空白。 */
async function loadSolution(question, lang) {
  const box = $('solutionBox');
  const key = solutionKey(question.id, lang);

  if (Object.prototype.hasOwnProperty.call(state.solutions, key)) {
    ui.renderSolution(question, state.solutions[key]);
    return;
  }

  const finish = pending($('solutionStatus'), 'compact');
  try {
    const data = await api.getSolution(question.id, lang);
    if (isExamLike() || currentQuestion()?.id !== question.id || currentLang() !== lang) return;
    if (data && data.solution) {
      state.solutions[key] = data.solution;
      ui.renderSolution(question, data.solution);
      ui.solutionMessage('', '');
      return;
    }

    // 该语言没有答案：清空代码区，并说明现有的是哪几种
    ui.renderSolution(question, null);
    const have = (data && data.available) || [];
    const head = data?.hint || `这道题还没有 ${String(lang).toUpperCase()} 版的参考答案`;
    ui.solutionMessage(have.length ? `${head}（已有：${have.join(' / ')}）` : head, 'bad');
  } catch (err) {
    if (isExamLike() || currentQuestion()?.id !== question.id || currentLang() !== lang) return;
    ui.renderSolution(question, null);
    ui.solutionMessage('读取参考答案失败：' + (err.message || err), 'bad');
  } finally {
    finish();
  }
}



/**
 * 搜索 / 筛选只重建下拉选项，不改变题目顺序。
 * 重建后要把选中项拉回当前题 —— 否则下拉会跳回第一项，
 * 看起来像「切到了别的题」，但题面还停在原来那道。
 */
function refreshQuestionList() {
  ui.renderQuestionList(state.questions, solvedForUi(), { examMode: isExamLike() });

  const select = $('qSelect');
  const idx = String(state.current);
  const current = state.questions[state.current];

  if (current && !Array.from(select.options).some(opt => opt.value === idx)) {
    const opt = document.createElement('option');
    opt.value = idx;
    opt.textContent = optionLabel(current, state.current, solvedForUi().has(current.id));
    /* 补一条临时选项，同时确保下拉是可点的（考试期间也允许在题单内跳题） */
    select.disabled = false;
    select.append(opt);
  }
  if (current) select.value = idx;
}

// 下拉切题：value 是题目在 state.questions 里的真实下标
let aiVersion=0;
const allowPracticeAI=()=>!isExamLike()&&!state.paperExam&&(state.selfPaper?.mode==='custom'||(!state.paperActive&&!state.selfPaper));
import {mountTutor} from './tutor.js';
/* 唯一 AI 入口：顶部「AI 工作台」；当前题目、代码、光标/选区与运行记录随对话自动带入 */
function aiStudioContext(){
  const q=currentQuestion();
  let code='',cursor=null,selection=null;
  try{
    code=editor.getValue()||'';
    if(editor.selectionOffsets){const [a,z]=editor.selectionOffsets();cursor=a;selection=z>a?[a,z]:null;}
  }catch{/* 编辑器尚未就绪 */}
  const text=id=>{const node=$(id);if(!node)return '';const value=(node.value??node.textContent??'').trim();return /尚未运行/.test(value)?'':value;};
  const stdout=text('stdout').slice(0,220),stderr=text('stderr').slice(0,220);
  const runResult=[stdout?'stdout: '+stdout:'',stderr?'stderr: '+stderr:''].filter(Boolean).join('\n').slice(0,400);
  return {
    view:document.body.classList.contains('is-exam')?'exam':(state.paperActive||state.selfPaper?'paper':'practice'),
    questionId:q?.id||'',questionTitle:q?.title||'',language:currentLang(),
    code:code.slice(0,1800),stdin:($('stdin')?.value||'').slice(0,400),
    cursor,selection,runResult,
  };
}
mountTutor(false,()=>state.user && allowPracticeAI() && !document.body.classList.contains('is-exam'),()=>editor,id=>gotoQuestion(id),aiStudioContext,startCustomPaper);
if($('completeBtn'))$('completeBtn').hidden=true;
attachBalance($('aiPractice'));
const paperBalance=attachBalance($('paperOpts'),{anchor:$('paperOptsAiLabel'),before:true});
async function recommendPractice(mode){
  if(!allowPracticeAI()) return;
  const q=currentQuestion(), output=$('aiPracticeResults'), version=++aiVersion;
  if(!q)return;
  const text=mode==='find'?$('aiQuery').value.trim():(q.title+' '+q.description).replace(/[\u200b-\u200d]/g,'').slice(0,380);
  if(!text){$('aiQuery').focus();return;}
  output.textContent='正在本机检索题库…';
  try{
    const [hits]=await api.semanticQuestions([text]);
    if(version!==aiVersion||!allowPracticeAI()||currentQuestion()?.id!==q.id) return;
    output.replaceChildren();
    for(const hit of hits){
      const item=state.allQuestions.find(x=>x.id===hit.id);
      if(!item||mode!=='find'&&item.id===q.id||mode==='step'&&(item.difficulty<=q.difficulty||state.solved.has(item.id))) continue;
      const b=document.createElement('button');
      b.className='tiny';
      b.textContent=(state.solved.has(item.id)?'已通过 · ':'')+item.title+' · '+item.chapter+' · 难度 '+item.difficulty+'%';
      b.onclick=()=>{if(allowPracticeAI()){ $('aiPractice').close();gotoQuestion(item.id); }};
      output.append(b);
      if(output.childElementCount===6) break;
    }
    if(!output.childElementCount) output.textContent='暂无匹配，试试其他关键词。';
  }catch(error){if(version===aiVersion) output.textContent=error.message;}
}
$('aiFind').onclick=()=>recommendPractice('find');
$('aiQuery').onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing) recommendPractice('find');};
$('aiRelated').onclick=()=>recommendPractice('related');
$('aiStep').onclick=()=>recommendPractice('step');
$('aiPracticeClose').onclick=()=>$('aiPractice').close();
$('aiPractice').addEventListener('close',()=>{aiVersion++;$('aiPracticeResults').replaceChildren();});

$('qSelect').addEventListener('change', e => loadQuestion(Number(e.target.value)));

$('qSearch').addEventListener('input', refreshQuestionList);
$('langSelect').addEventListener('change', syncLangUi);
$('qFilter').addEventListener('change', refreshQuestionList);
// 清空搜索框的 ✕ 按钮不会触发 input 事件（Safari 老版本），补一个
$('qSearch').addEventListener('search', refreshQuestionList);

/* ---------------- 编辑器字号 ---------------- */

/**
 * 字号可在 12–20px 之间调，存在本地。
 *
 * 代码区是 .source 和 .highlight 两层叠加，两边必须同步改 ——
 * 只改一层会让高亮和输入的文字错位，看起来像重影。
 */
const FONT_MIN = 12;
const FONT_MAX = 20;
const FONT_KEY = 'pyexam:font-size';

function currentFontSize() {
  const n = Number(getSetting(FONT_KEY));
  return Number.isFinite(n) && n >= FONT_MIN && n <= FONT_MAX ? n : 14;
}

function applyFontSize(size, persist = true) {
  const clamped = Math.min(FONT_MAX, Math.max(FONT_MIN, size));
  const root = document.getElementById('editorBox');
  if (root) root.style.setProperty('--code-font-size', clamped + 'px');

  if(persist)setSetting(FONT_KEY, String(clamped));

  for (const btn of [$('fontDecBtn'), $('fontIncBtn')]) {
    if (btn) btn.disabled = false;
  }
  if ($('fontDecBtn')) $('fontDecBtn').disabled = clamped <= FONT_MIN;
  if ($('fontIncBtn')) $('fontIncBtn').disabled = clamped >= FONT_MAX;

  // 字号变了，行高与行号位置都要重算。
  // CodeMirror 需要重建主题扩展，textarea 版只需重画。
  if (typeof editor.setFontSize === 'function') editor.setFontSize(clamped);
  else editor.refresh();
}

$('fontDecBtn').addEventListener('click', () => applyFontSize(currentFontSize() - 1));
$('fontIncBtn').addEventListener('click', () => applyFontSize(currentFontSize() + 1));

applyFontSize(currentFontSize());
onSettingsChange(keys=>{if(keys.includes(FONT_KEY))applyFontSize(currentFontSize(),false);});

// 初始代码开关的初始状态（考试模式下的隐藏由 applyMode 负责）
syncStarterUi();

// Keep the native editor available until the authenticated session needs the full editor.
let editorUpgrade;

/* ---------------- 本题统计 ---------------- */

/**
 * 拉取并显示通过率、尝试次数。
 *
 * 只在练习模式显示：考试期间「多少人通过」会成为猜答案的线索。
 * 快速切题时旧请求可能后到，用 questionId 校验后再写入，避免串题。
 */
let statsToken = 0;

async function loadQuestionStats(question, opened = false) {
  const node = $('qStats');
  if (!node) return;

  /*
   * 本题统计（通过人数 / 提交次数）考试期间不显示。
   *
   * 卷子也算 —— 「通过率 12%」这种信息会让人判断「这题很难，先跳过」，
   * 考场上不该有这种参考。
   */
  if (isExamLike() || !question) {
    node.hidden = true;
    return;
  }

  const token = ++statsToken;

  try {
    const data = await api.getQuestionStats(question.id, opened);
    // 期间又切题了，丢弃这次结果
    if (token !== statsToken) return;
    const current = currentQuestion();
    if (!current || current.id !== question.id) return;

    /*
     * 拼成几个独立的 <span>，由 CSS 插分隔点。
     *
     * 原来是一整串纯文本，用全角空格隔开 —— 字号一变就散架，
     * 而且「通过率 100%」和「2 人做过 · 2 人通过」说的是同一件事，
     * 并列摆出来等于重复一遍。现在合并成一条。
     */
    const parts = [];

    if (data.people > 0) {
      parts.push(`${data.people} 人做过 · ${data.solved} 人通过（${data.passRate}%）`);
    } else {
      parts.push('本题还没有人提交过');
    }

    if (data.attempts > 0) parts.push(`累计提交 ${data.attempts} 次`);

    if (data.mine) {
      parts.push(data.mine.all
        ? '我：已通过'
        : `我：最好 ${data.mine.passed}/${data.mine.total} 组`);
    }

    node.replaceChildren();
    for (const text of parts) {
      if (!text) continue;
      const span = document.createElement('span');
      span.textContent = text;
      node.append(span);
    }
    node.hidden = parts.length === 0;
  } catch {
    // 统计拿不到不影响做题，静默隐藏
    if (token === statsToken) node.hidden = true;
  }
}

/* ---------------- 快捷键面板 ---------------- */

/**
 * 底栏默认只显示「运行 / 判题」两个高频操作，其余收进面板。
 *
 * 面板向上浮出，不参与文档流，展开时不会把下面的 stdin 顶下去。
 * 三种关闭方式：再点一次、点别处、按 Esc。
 */
const keysToggle = $('keysToggle');
const keysPanel = $('keysPanel');

if (keysToggle && keysPanel) {
  const setKeysOpen = open => {
    keysPanel.hidden = !open;
    keysToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  };

  keysToggle.addEventListener('click', e => {
    e.stopPropagation();
    setKeysOpen(keysPanel.hidden);
  });

  // 点面板内部不该关闭
  keysPanel.addEventListener('click', e => e.stopPropagation());

  document.addEventListener('click', () => {
    if (!keysPanel.hidden) setKeysOpen(false);
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !keysPanel.hidden) {
      setKeysOpen(false);
      keysToggle.focus();
    }
  });
}

/* ---------------- 搜索折叠（窄屏） ---------------- */

/**
 * 窄屏把搜索框折进一个图标。
 *
 * 展开后搜索框排到最后一行（CSS 的 order），不会把下拉和翻页挤走；
 * 收起时如果里面还有关键词就保留它 —— 否则一收就没法知道当前在筛什么。
 */
$('searchToggle').addEventListener('click', () => {
  const box = $('qSearch');
  const open = box.classList.toggle('is-open');
  $('searchToggle').setAttribute('aria-expanded', open ? 'true' : 'false');

  if (open) {
    box.focus();
    box.select();
  }
});

// 展开状态下按 Esc 收起（有内容时不清空，只收面板）
$('qSearch').addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('qSearch').value) {
    $('qSearch').classList.remove('is-open');
    $('searchToggle').setAttribute('aria-expanded', 'false');
    $('searchToggle').focus();
  }
});

/* ---------------- 代码 / 结果 切换（桌面） ---------------- */

/**
 * 桌面端把「代码」和「结果」叠在同一块位置，只显示一个。
 *
 * 判题结果本来在编辑器下方，首屏看不到；切成 tab 后判完直接跳到结果，
 * 又不会像自动滚动那样把编辑器的视野带走。
 *
 * 窄屏不启用：两个区块上下堆叠，本来就能滚到。
 */
function setWorkView(view) {
  const next = view === 'result' ? 'result' : 'code';
  document.body.dataset.workView = next;

  for (const btn of document.querySelectorAll('.work-tab')) {
    const active = btn.dataset.work === next;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  }
}

for (const btn of document.querySelectorAll('.work-tab')) {
  btn.addEventListener('click', () => setWorkView(btn.dataset.work));
}

// 初始状态：代码
setWorkView('code');
$('prevBtn').addEventListener('click', () => {
  const n = state.questions.length;
  loadQuestion((state.current - 1 + n) % n);
});
$('nextBtn').addEventListener('click', () => {
  const n = state.questions.length;
  loadQuestion((state.current + 1) % n);
});
$('nextQBtn').addEventListener('click', () => {
  const n = state.questions.length;
  loadQuestion((state.current + 1) % n);
});

$('runBtn').addEventListener('click', handleRun);
$('judgeBtn').addEventListener('click', handleJudge);
$('completeBtn').addEventListener('click', () => editor.showSuggestions());
$('resetBtn').addEventListener('click', () => {
  const q = currentQuestion();
  if (!q) return;
  // 用 starterFor 而不是 q.starter：后者只有 Python 版，
  // 在 C 里点重置会塞进一段 Python 代码。
  // 开关关闭时 starterFor 返回空串，等价于「清空」。
  editor.setValue(starterFor(q, draftLang));
  editor.focus();
});

/* 初始代码开关 */
$('starterToggle').addEventListener('change', e => {
  // 考试模式不读这个偏好：即使有人手动改 DOM，也不该生效
  if (isExamLike()) {
    e.target.checked = false;
    return;
  }
  setStarterEnabled(e.target.checked);
});
$('restoreBtn').addEventListener('click', () => {
  const q = currentQuestion();
  if (!q) return;
  $('stdin').value = q.sampleInput ?? '';
  state.stdinDrafts[q.id] = $('stdin').value;
  saveLocalSoon();
});

/* ---------------- 自测卷 ---------------- */

/**
 * 把 localStorage 里记着的卷子恢复到界面上（刷新后用）。
 *
 * 只恢复「题号 → 题目列表」这一段，不重新请求服务端：
 * 卷子内容本来就是确定的，不需要再组一次。
 *
 * 找不到的题跳过（题库可能删过题），一道都不剩就放弃恢复 ——
 * 与其显示一个空卷子，不如回到正常的专题浏览。
 *
 * **考试期间不恢复。** 卷子是练习阶段的产物，考试有自己的一份题单：
 * 盖上去会让 state.questions 变成卷子的那几道，而专题卡片仍按题单
 * 统计，屏幕上出现「专题 共 2 题 / 题号 第 1 题共 1 题」这种对不上的画面。
 *
 * @returns {boolean} 是否恢复成功
 */
function restorePaper() {
  if (isExamLike()) return false;

  const paper = state.selfPaper;
  if (!paper || !Array.isArray(paper.ids) || !paper.ids.length) return false;

  const byId = new Map(state.allQuestions.map(q => [q.id, q]));
  const picked = paper.ids.map(id => byId.get(id)).filter(Boolean);
  if (!picked.length) {
    state.selfPaper = null;
    return false;
  }

  // 题库里已经删掉的那几道，从卷子里剔除，免得位置标签对不上
  if (picked.length !== paper.ids.length) {
    paper.ids = picked.map(q => q.id);
  }

  state.questions = picked;
  state.paperActive = true;
  state.paperExam = paper.mode === 'auto' || paper.mode === 'mock';

  syncPaperBar();
  ui.renderQuestionList(state.questions, solvedForUi(), { examMode: isExamLike() });
  applyMode(state.mode === 'exam' ? 'exam' : 'practice', state.exam);

  loadQuestion(0);
  setSelfPaperTag();
  return true;
}

/**
 * 按规则自动组一套不限时的自测卷。
 *
 * 服务端负责抽题（40% 做过 / 60% 新题，难度 3:4:3，只从学过的专题），
 * 前端只做两件事：把卷子记下来、跳到第一题。
 *
 * 不接管「下一题」按钮的语义 —— 那会把练习题的自然顺序打乱。
 * 卷子顺序记在 state.selfPaper 里，题号旁显示「自测 3 / 10」，
 * 学生按这个提示自己走。
 */
function setSelfPaperTag() {
  const tag = $('selfPaperTag');
  if (!tag) return;

  const paper = state.selfPaper;
  const swapBtn = $('swapQuestionBtn');
  const saveBtn = $('savePaperBtn');

  /*
   * 三个「开始一套新的」按钮**始终可见**。
   *
   * 我上一版把它们在卷子期间藏起来了，理由是「已经在卷子里，不需要再组」。
   * 那是错的：学生做到一半想换一套真题卷，还得先找个地方退出，很别扭。
   * 「随时能换」比「界面清爽」重要。
   */
  const inPaper = !!(paper && paper.ids.length);

  if (!inPaper) {
    tag.hidden = true;
    if (swapBtn) swapBtn.hidden = true;
    if (saveBtn) saveBtn.hidden = true;
    return;
  }

  // 「换一道」和「存档」只在卷子期间出现
  if (swapBtn) swapBtn.hidden = false;
  if (saveBtn) saveBtn.hidden = false;

  const q = currentQuestion();
  const pos = q ? paper.ids.indexOf(q.id) : -1;

  // 三种卷子的标签用不同前缀，否则「真题 3/6」和「自测 3/10」会分不清
  const prefix = paper.mode === 'mock' ? '真题' : paper.mode === 'retry' ? '错题' : paper.mode === 'custom' ? '练习' : '自测';

  /*
   * 进度：这套卷子里已经通过几道。
   *
   * 用 state.solved（本地已通过题号 + 服务端统计同步过的那份），
   * 不额外请求 —— 切题、判题通过时它本来就会更新，
   * 这里跟着重算就行。
   */
  const total = paper.ids.length;
  const done = paper.ids.filter(id => state.solved.has(id)).length;
  const pct = total ? Math.round((done / total) * 100) : 0;

  tag.hidden = false;
  tag.replaceChildren();

  const text = document.createElement('span');
  text.className = 'spt-text';
  text.textContent = pos >= 0
    ? `${prefix} ${pos + 1} / ${total}`
    : `${prefix}卷 ${total} 题`;
  tag.append(text);

  /*
   * 进度条：比「通过 2 / 6」更快被扫到。
   * 全做完时换成对勾，省得再读一遍数字。
   */
  if (total) {
    const bar = document.createElement('span');
    bar.className = 'spt-bar';
    bar.title = `已通过 ${done} / ${total}（${pct}%）`;

    const fill = document.createElement('i');
    fill.style.width = pct + '%';
    if (done === total) fill.classList.add('is-done');

    bar.append(fill);
    tag.append(bar);

    const num = document.createElement('span');
    num.className = 'spt-num';
    num.textContent = done === total ? '✓' : `${done}/${total}`;
    tag.append(num);
  }

  tag.classList.toggle('is-complete', total > 0 && done === total);

  tag.title = [
    paper.mode === 'mock' ? '真题卷：由易到难，不限时'
      : paper.mode === 'retry' ? '错题重练：错得多的排在前面，不限时'
        : paper.mode === 'custom' ? '练习：由 AI 工作台「智能找题」生成的题目列表；保留提示与 AI 入口，随时可以停'
          : '本次自测的题目顺序；不限时，随时可以停',
    `已通过 ${done} / ${total}`,
  ].join('｜');
}

/**
 * 同步专题栏的「置灰」状态。
 *
 * 卷子把 state.questions 换成了自己的题，这时专题栏的高亮已经不代表
 * 当前内容了 —— 一边显示「第 3 / 6 题」，一边把「数据结构」高亮着，
 * 会让人以为还在按专题练习。
 *
 * 只置灰、**不禁用**：点任意专题就是退出卷子、回到该专题。
 * 这是最自然的退出口，真禁用了反而没有出路（只能刷新页面）。
 */
function syncPaperBar() {
  document.body.classList.toggle('paper-active', state.paperActive);

  const bar = $('topicBar');
  if (!bar) return;
  if (state.paperActive) {
    bar.title = '当前在做卷子；点任意专题可退出卷子';
  } else {
    bar.removeAttribute('title');
  }
}

/**
 * 三套卷子的统一入口。
 *
 * 自测 / 真题 / 错题重练只是组卷规则不同，拿到卷子之后的处理完全一样：
 * 记下来 → 跳到第一题 → 更新位置标签。所以共用一段逻辑，
 * 差异全部压在 PRESETS 里。
 */
const PAPER_PRESETS = {
  auto: {
    btn: 'selfPaperBtn',
    label: '发起自测',
    size: 10,
    // 自测卷关心「做过几道、新题几道」，再带上预计耗时
    describe: st => `自测卷已生成：${st.total} 题（做过 ${st.seen ?? 0}、新题 ${st.fresh ?? 0}`
      + (st.estimatedMinutes ? ` · 约 ${st.estimatedMinutes} 分钟` : '') + '）',
  },
  mock: {
    btn: 'mockPaperBtn',
    label: '真题卷',
    size: 6,
    // 真题卷关心难度梯度，报「易 / 中 / 难」各几道
    describe: st => {
      const b = st.byLevel || {};
      const parts = ['简单', '中等', '困难'].filter(k => b[k]).map(k => `${k} ${b[k]}`);
      return `真题卷已生成：${st.total} 题（${parts.join(' · ')}`
        + (st.estimatedMinutes ? ` · 约 ${st.estimatedMinutes} 分钟` : '') + '），由易到难';
    },
  },
  retry: {
    btn: 'retryPaperBtn',
    label: '错题重练',
    size: 10,
    describe: st => `错题卷已生成：${st.total} 题（错题池 ${st.wrongTotal ?? st.total} 道`
      + (st.estimatedMinutes ? ` · 约 ${st.estimatedMinutes} 分钟` : '') + '）',
  },
};

/**
 * 组卷。
 *
 * 分两步走：
 *   ① 首次调用：向服务端要一套 → 弹预览 → 返回，什么都不改
 *   ② 用户点「就做这套」：带着上次的 list / stats 再调一次，直接应用
 *
 * 第二步必须复用第一步的结果 —— 重新调接口会抽出另一套，
 * 预览看到的和真正做的就对不上了。
 *
 * @param {string} mode auto / mock / retry
 * @param {{list?:Array, st?:object, size?:number, levels?:string[]}} [preset]
 *   list/st：已组好的卷子（预览确认后传入）
 *   size/levels：用户在选择面板里定的题量与难度
 */
async function makePaper(mode, preset = {}) {
  const meta = PAPER_PRESETS[mode];
  if (!meta) return;

  if (state.mode === 'exam') {
    ui.setStatus('正式考试期间不能另开卷子', 'warn');
    return;
  }
  if (state.busy) return;

  const btn = $(meta.btn);
  if (!btn) return;
  btn.disabled = true;
  const oldText = btn.textContent;

  try {
    let list = Array.isArray(preset.list) ? preset.list : null;
    let st = preset.st || {};

    if (!list) {
      btn.textContent = '组卷中…';

      /* 用户没指定就用预设值；指定了以用户的为准 */
      const size = Math.max(3, Math.min(30, Number(preset.size) || meta.size));
      const levels = Array.isArray(preset.levels) ? preset.levels : [];

      const data = await api.buildSelfPaper({ mode, size, levels, intelligent:preset.intelligent===true,...(preset.rules?{rules:preset.rules,topics:preset.topics,curve:preset.curve}:{}) });
      list = Array.isArray(data?.questions) ? data.questions : [];
      st = data?.stats || {};

      if (!list.length&&mode==='retry'){
        const feedback=$('paperOptsFeedback');
        feedback.textContent=data?.warnings?.join('；')||'暂无符合条件的错题，请调整难度或先完成练习。';
        $('paperOpts').hidden=false;feedback.hidden=false;
        return;
      }
      if (list.length) {
        // 先给用户看一眼，确认了再进入
        showPaperPreview({ mode, list, st,preset:{...preset,size,levels},warnings:data?.warnings||[] });
        return;
      }
    }

    if (!list.length) {
      /*
       * 错题卷为空是正常状态，不是错误 ——
       * 提示语要让人知道「下一步该做什么」，而不是只报失败。
       */
      ui.setStatus(
        mode === 'retry'
          ? '还没有错题记录，先做几道练习吧'
          : '没能组出卷子，先把基础语法练一练',
        'warn',
      );
      return;
    }

    state.selfPaper = {
      ids: list.map(q => q.id),
      mode,                    // 记住是哪一套，位置标签据此显示不同前缀
      createdAt: Date.now(),
    };

    /*
     * 题目要「刷新」——把当前题目列表换成卷子里的题。
     *
     * 之前只在原列表里 findIndex 找第一题：卷子跨专题时那些题根本不在
     * 当前筛选结果里，findIndex 返回 -1，既不跳转、侧栏也看不到它们，
     * 「下一题」走的还是原来的题库顺序 —— 卷子等于只生成了个标签。
     *
     * 现在直接替换 state.questions，题号显示「第 1 / 6 题」、
     * 侧栏列出这 6 道、「下一题」在卷子内循环。
     */
    const byId = new Map(state.allQuestions.map(q => [q.id, q]));
    const picked = list.map(item => byId.get(item.id)).filter(Boolean);

    if (!picked.length) {
      ui.setStatus('卷子里的题在本地题库里找不到，试试刷新页面', 'bad');
      return;
    }

    state.questions = picked;
    state.paperActive = true;
    syncPaperBar();
    ui.renderQuestionList(state.questions, solvedForUi(), { examMode: isExamLike() });

    /*
     * 自测卷和真题卷按考试对待：隐藏提示、隐藏判题建议、题面不可选中。
     * 错题重练是复习，保持练习模式 —— 那里正需要提示。
     */
    state.paperExam = mode === 'auto' || mode === 'mock';
    applyMode(state.mode === 'exam' ? 'exam' : 'practice', state.exam);

    // 立刻落盘：卷子是「我现在在做这套题」，刷新必须还在
    flushLocal();

    loadQuestion(0);
    setSelfPaperTag();
    ui.setStatus(meta.describe(st), 'ok');
  } catch (err) {
    const message='组卷失败：' + (err?.message || '未知错误');
    ui.setStatus(message, 'bad');
    if(mode==='retry'){const feedback=$('paperOptsFeedback');feedback.textContent=message;$('paperOpts').hidden=false;feedback.hidden=false;}
  } finally {
    btn.disabled = false;
    btn.textContent = oldText || meta.label;
  }
}

/**
 * 用指定题目列表开始一次练习（来自 AI 工作台的「智能找题」结果）。
 * 与自测卷共用 state.selfPaper 记录，但保持练习模式：保留提示与 AI 入口，
 * 方便学生做不出来时继续使用分级提示和助教。
 */
function startCustomPaper(ids, title = '智能找题练习') {
  const wanted = [...new Set((Array.isArray(ids) ? ids : []).map(String))];
  const byId = new Map(state.allQuestions.map(q => [q.id, q]));
  const picked = wanted.map(id => byId.get(id)).filter(Boolean);
  if (!picked.length) { ui.setStatus('这些题目不在当前题库中，可能已下架或未加载', 'bad'); return false; }
  state.selfPaper = { ids: picked.map(q => q.id), mode: 'custom', title: String(title || '智能找题练习').slice(0, 60), createdAt: Date.now() };
  state.questions = picked;
  state.paperActive = true;
  state.paperExam = false;
  syncPaperBar();
  ui.renderQuestionList(state.questions, solvedForUi(), { examMode: isExamLike() });
  applyMode(state.mode === 'exam' ? 'exam' : 'practice', state.exam);
  flushLocal();
  loadQuestion(0);
  setSelfPaperTag();
  ui.setStatus(`已开始练习 ${picked.length} 道题（由智能找题生成）`, 'ok');
  return true;
}

/* ---------------- 组卷预览 ---------------- */

/** 预览里正在展示的那套卷子；点「就做这套」时原样交给 makePaper。 */
let previewing = null;

const PP_MODE_NAME = { auto: '自测卷', mock: '真题卷', retry: '错题卷' };

/**
 * 弹出预览浮层。
 *
 * 不做「预览接口」—— 组一次就是一毫秒的事，多一个接口只是多一次往返。
 * 这里直接拿组装好的结果先展示，确认后才写进 state。
 */
function showPaperPreview({ mode, list, st,preset,warnings=[] }) {
  previewing = { mode, list, st,preset };

  const box = $('paperPreview');
  if (!box) return;

  $('ppTitle').textContent = `${PP_MODE_NAME[mode] || '卷子'}已生成`;
  $('ppSummary').textContent = PAPER_PRESETS[mode].describe(st).replace(/^[^：]*：/, '')+(st.intelligent?' · AI '+st.intelligent.method+(st.intelligent.focus?.length?' · 重点：'+st.intelligent.focus.join('、'):' · 暂无掌握度样本'):'');

  if(st.rules)$('ppSummary').textContent+=' · 难度实际 '+st.rules.actualLevels.join('/')+' · 已练 '+st.rules.actualSeen+'/'+list.length;
  if(warnings.length)$('ppSummary').textContent+=' · '+warnings.join('；');

  /* 统计胶囊：题数、难度分布、专题覆盖、预计耗时 */
  const chips = [];
  if (st.estimatedMinutes) chips.push(`约 ${st.estimatedMinutes} 分钟`);
  if (st.coverage) chips.push(`覆盖 ${st.coverage} 个专题`);
  if (st.seen) chips.push(`做过 ${st.seen}`);
  if (st.fresh) chips.push(`新题 ${st.fresh}`);

  const statsEl = $('ppStats');
  statsEl.replaceChildren();
  for (const text of chips) {
    const chip = document.createElement('span');
    chip.className = 'pp-chip';
    chip.textContent = text;
    statsEl.append(chip);
  }

  /* 题目清单：题号 + 标题 + 难度 */
  const listEl = $('ppList');
  listEl.replaceChildren();
  list.forEach((q, i) => {
    const li = document.createElement('li');

    const idx = document.createElement('span');
    idx.className = 'pp-idx';
    idx.textContent = `${i + 1}.`;

    const name = document.createElement('span');
    name.className = 'pp-name';
    name.textContent = q.title || q.id;

    const lv = document.createElement('span');
    lv.className = 'pp-lv';
    // 难度用颜色区分：扫一眼就能看出这套卷子难在哪
    lv.dataset.lv = q.level || '';
    markDifficulty(lv, q);

    li.append(idx, name, lv);
    listEl.append(li);
  });

  box.hidden = false;
}

function closePaperPreview() {
  const box = $('paperPreview');
  if (box) box.hidden = true;
  previewing = null;
}

$('ppClose')?.addEventListener('click', closePaperPreview);

/* 点遮罩空白处也关掉 —— 但别把点面板内部的算进去 */
$('paperPreview')?.addEventListener('click', e => {
  if (e.target === $('paperPreview')) closePaperPreview();
});

$('ppStart')?.addEventListener('click', () => {
  const p = previewing;
  if (!p) return;
  closePaperPreview();
  // 带着同一份结果进入，不重新组卷
  makePaper(p.mode, { list: p.list, st: p.st });
});

$('ppReroll')?.addEventListener('click', () => {
  const p = previewing;
  if (!p) return;
  closePaperPreview();
  makePaper(p.mode,p.preset||{intelligent:!!p.st.intelligent,size:p.list.length});
});

/* ---------------- 收藏 / 笔记 / 性能画像 ---------------- */

/**
 * 收藏、笔记这几样切题就要跟着换，集中在这里渲染。
 *
 * 都走本地缓存（state.favorites / state.notes），不逐题请求 ——
 * 切一题发三次请求，翻十道题就是三十次，明显卡。
 */
function renderPersonal(question) {
  const favBtn = $('favBtn');
  if (favBtn) {
    const on = !!(question && state.favorites.has(question.id));
    favBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    /*
     * 不带星号。
     *
     * 已收藏和未收藏靠背景色区分（金色底 + 加粗），文案只差一个「已」字 ——
     * 星号在这么小的按钮里占宽度，和旁边的「错题重练」「我的卷子」
     * 摆在一起显得杂。
     */
    favBtn.textContent = on ? '已收藏' : '收藏';
    /*
     * 这里必须重新判断考试状态。
     *
     * 原来只写 `disabled = !question` —— 切一道题就会把 applyMode 设的
     * 禁用状态冲掉，表现是「刚进考试时是灰的，翻一题又能点了」。
     * 禁用不能只在一个入口设置，因为这里每渲染一次就会重写一次。
     */
    favBtn.disabled = !question || isExamLike();
  }

  const noteInput = $('noteInput');
  const solInput = $('solutionInput');
  const rec = question ? state.notes[question.id] : null;

  if (noteInput) {
    noteInput.value = rec?.note || '';
    noteInput.disabled = !question;
  }
  if (solInput) {
    solInput.value = rec?.solution || '';
    solInput.disabled = !question;
  }

  // 换题时把性能画像清掉：那是上一道题的，留着会看错
  const chart = $('profileChart');
  if (chart) {
    chart.hidden = true;
    chart.replaceChildren();
  }
}

/** 启动时拉一次收藏和笔记。失败不阻塞使用，只是没有记录可看。 */
async function loadPersonalData() {
  if (!state.serverOnline) return;
  try {
    const [favs, notes] = await Promise.all([api.getFavorites(), api.getNotes()]);
    state.favorites = new Set(Array.isArray(favs) ? favs : []);
    state.notes = notes && typeof notes === 'object' ? notes : {};
    renderPersonal(currentQuestion());
  } catch { /* 拉不到就空着，不影响做题 */ }
}

$('favBtn')?.addEventListener('click', async () => {
  const question = currentQuestion();
  if (!question || state.busy) return;

  const btn = $('favBtn');
  btn.disabled = true;
  try {
    const r = await api.toggleFavorite(question.id);
    // 以服务端返回为准，不要本地取反 —— 多标签页同时开着时本地会算错
    if (r?.favorited) state.favorites.add(question.id);
    else state.favorites.delete(question.id);
    renderPersonal(question);
    ui.setStatus(r?.favorited ? '已收藏' : '已取消收藏', 'ok');
  } catch (err) {
    ui.setStatus('收藏失败：' + (err?.message || '未知错误'), 'bad');
  } finally {
    btn.disabled = false;
  }
});

/**
 * 笔记自动保存。
 *
 * 防抖 800ms：边打字边发请求既浪费又容易乱序。
 * 只在内容真的变了才发 —— 切题时 renderPersonal 会写 value，
 * 如果不比对就会变成「一切题就保存一次」。
 */
let noteTimer = null;
/**
 * 待保存的笔记快照。
 *
 * 必须把题号、笔记、题解在「输入时」就固定下来：之前只记题号，
 * 800ms 定时器到点才去读输入框 —— 期间切到另一道题，就会把新题的
 * 内容当成旧题的笔记写进服务端，旧题刚输入的文字反而丢掉。
 */
let pendingNote = null;

function saveNoteSnapshot(job, { keepalive = false } = {}) {
  if (!job || !job.questionId || !state.serverOnline) return Promise.resolve();
  const prev = state.notes[job.questionId] || {};
  if ((prev.note || '') === job.note && (prev.solution || '') === job.solution) return Promise.resolve();
  const questionId = job.questionId;
  if (keepalive && typeof api.saveNoteKeepalive === 'function') {
    /* 关页场景来不及等响应，先按本地内容记下，避免同一会话内再读回旧值 */
    const sent = api.saveNoteKeepalive(questionId, job.note, job.solution);
    if (sent) {
      if (!job.note && !job.solution) delete state.notes[questionId];
      else state.notes[questionId] = { note: job.note, solution: job.solution, updatedAt: Date.now() };
      return Promise.resolve();
    }
  }
  return api.saveNote({ questionId, note: job.note, solution: job.solution })
    .then(saved => {
      if (saved && !saved.note && !saved.solution) delete state.notes[questionId];
      else state.notes[questionId] = { note: job.note, solution: job.solution, updatedAt: saved?.updatedAt || Date.now() };
      if (currentQuestion()?.id !== questionId) return;
      const hint = $('notesHint');
      if (hint) {
        hint.textContent = '已保存 ' + new Date().toLocaleTimeString();
        setTimeout(() => { hint.textContent = '切换题目会自动保存'; }, CONFIG.hintToastMs);
      }
    })
    .catch(() => {
      if (currentQuestion()?.id !== questionId) return;
      const hint = $('notesHint');
      if (hint) hint.textContent = '保存失败，检查网络';
    });
}

/** 立即落盘待保存的笔记（切题、隐藏页面或关闭前调用）。 */
function flushNoteSave({ keepalive = false } = {}) {
  if (noteTimer) { clearTimeout(noteTimer); noteTimer = null; }
  const job = pendingNote;
  pendingNote = null;
  return saveNoteSnapshot(job, { keepalive });
}

function scheduleNoteSave(questionId) {
  if (!questionId) return;
  if (noteTimer) { clearTimeout(noteTimer); noteTimer = null; }
  /* 换了题：上一条待保存内容先立即发出，不能被这次输入的防抖取消掉 */
  if (pendingNote && pendingNote.questionId !== questionId) {
    const prev = pendingNote;
    pendingNote = null;
    saveNoteSnapshot(prev);
  }
  const job = {
    questionId,
    note: $('noteInput')?.value ?? '',
    solution: $('solutionInput')?.value ?? '',
  };
  pendingNote = job;
  noteTimer = setTimeout(() => {
    noteTimer = null;
    if (pendingNote === job) pendingNote = null;
    saveNoteSnapshot(job);
  }, 800);
}

$('noteInput')?.addEventListener('input', () => scheduleNoteSave(currentQuestion()?.id));
$('solutionInput')?.addEventListener('input', () => scheduleNoteSave(currentQuestion()?.id));

/**
 * 性能画像。
 *
 * 跑一遍全部测试点，按输入规模排成柱状图。
 * 规模翻十倍、耗时翻一百倍，就是 O(n²) —— 比任何文字解释都直观。
 */
$('profileBtn')?.addEventListener('click', async () => {
  const question = currentQuestion();
  if (!question || state.busy) return;

  const btn = $('profileBtn');
  const chart = $('profileChart');
  btn.disabled = true;
  btn.textContent = '生成中…';

  try {
    const data = await api.profileCode({
      questionId: question.id,
      code: editor.getValue(),
      language: currentLang(),
    });

    const points = Array.isArray(data?.points) ? data.points : [];
    chart.replaceChildren();
    chart.hidden = false;

    if (!points.length) {
      chart.hidden = true;
      ui.setStatus('没有可用的测试点', 'warn');
      return;
    }

    const maxMs = Math.max(...points.map(p => p.ms), 1);

    for (const p of points) {
      const col = document.createElement('div');
      col.className = 'pf-col';

      const ms = document.createElement('span');
      ms.className = 'pf-ms';
      ms.textContent = p.ms >= 1000 ? (p.ms / 1000).toFixed(1) + ' s' : p.ms + ' ms';

      const bar = document.createElement('div');
      bar.className = 'pf-bar';
      // 至少 4px，否则 0ms 的柱子看不见，会以为缺数据
      bar.style.height = Math.max(4, Math.round((p.ms / maxMs) * 64)) + 'px';
      if (p.ms >= 1000) bar.classList.add('is-slow');

      const size = document.createElement('span');
      size.className = 'pf-size';
      size.textContent = `${p.size}B`;

      col.append(ms, bar, size);
      chart.append(col);
    }

    const fastest = points[0].ms;
    const slowest = points[points.length - 1].ms;
    const ratio = fastest > 0 ? (slowest / fastest).toFixed(1) : '—';
    ui.setStatus(
      `最慢 / 最快 = ${ratio} 倍${slowest >= 1000 ? '，已有测试点接近超时' : ''}`,
      slowest >= 1000 ? 'bad' : 'ok',
    );
  } catch (err) {
    chart.hidden = true;
    ui.setStatus('画像失败：' + (err?.message || '未知错误'), 'bad');
  } finally {
    btn.disabled = false;
    btn.textContent = '生成';
  }
});

/* ---------------- 卷子存档 ---------------- */

/**
 * 存档。
 *
 * 存的是题号数组，不是题目快照 —— 题库更新后卷子跟着变，
 * 而不是留着一份可能已经过期的旧题面。
 *
 * 同一个卷子再存一次会更新原来那条（paper.savedId 记住 id），
 * 不会每按一次就多一条。
 */
/**
 * 点页头的用户徽标改昵称。
 *
 * 点徽标打开账号详情：改昵称、改密码。
 *
 * 原来点击直接弹 prompt 改昵称 —— 但加了改密码之后，
 * 一个 prompt 放不下两个入口，只能靠二级 prompt 猜数字，
 * 那比不做还难用。
 *
 * 「重置密码」不在这里：那是管理员的功能（后台用户表里），
 * 学生只能凭旧密码改自己的密码。
 */
let acctBound = false;

/** 距下次可改昵称还有几天（0 表示现在就能改）。 */
function renameWaitDays(user) {
  const last = Number(user?.nicknameChangedAt) || 0;
  if (!last) return 0;
  const wait = 30 * 86400000 - (Date.now() - last);
  return wait > 0 ? Math.ceil(wait / 86400000) : 0;
}

function renderAccountModal() {
  const list = $('acctList');
  const user = state.user;
  if (!list || !user) return;

  list.replaceChildren();

  const row = (label, value, opts = {}) => {
    const dt = document.createElement('dt');
    dt.textContent = label;

    const dd = document.createElement('dd');
    if (opts.fixed) dd.className = 'is-fixed';

    if (opts.role) {
      const tag = document.createElement('span');
      /*
       * 三档身份。超级管理员是保留账号、最高权限，
       * 用金色和普通管理员区分开。
       */
      tag.className = 'acct-role'
        + (opts.super ? ' is-super' : opts.role === 'admin' ? ' is-admin' : '');
      tag.textContent = opts.super ? '超级管理员' : opts.role === 'admin' ? '管理员' : '学生';
      dd.append(tag);
    } else {
      dd.textContent = value || '—';
    }

    list.append(dt, dd);
  };

  row('昵称', user.nickname || user.username);
  row('用户名', user.username, { fixed: true });
  row('角色', '', { role: user.role, super: user.super });

  /*
   * 所属班级。
   *
   * 数据来自 `/api/auth/me` 的 `user.classes` —— boot 时异步补过一次。
   * 如果补齐之前用户就点开了弹层（网络慢时可能），这里显示「读取中」
   * 并在拿到后再渲染一次，而不是永远显示「—」让人以为没班。
   */
  const classes = Array.isArray(user.classes) ? user.classes : null;
  if (classes) {
    row('班级', classes.length ? classes.map(c => c.name).join('、') : '未加入任何班级');
  } else if (user.role !== 'admin') {
    row('班级', '读取中…');
    api.getMe()
      .then(me => {
        if (me?.user?.classes && state.user) {
          state.user = { ...state.user, classes: me.user.classes };
          /* 弹层还开着才重画，关了就不用 */
          const modal = $('acctModal');
          if (modal && !modal.hidden) renderAccountModal();
        }
      })
      .catch(() => null);
  }

  /* 冷却期由按钮的禁用状态表达，列表里不再单列一行（见 admin.js 同处注释） */
  const wait = renameWaitDays(user);

  const note = $('acctNote');
  if (note) {
    note.textContent = '用户名是登录凭据，不支持修改；昵称每月可改一次，密码随时可以改。';
  }

  const renameBtn = $('acctRename');
  if (renameBtn) {
    renameBtn.disabled = wait > 0;
    renameBtn.title = wait > 0 ? `还需 ${wait} 天才能再改` : '每月可改一次';
  }

  /* 设备列表异步加载 —— 它要一次额外请求，不该挡住弹层打开 */
  loadDeviceList().catch(() => null);
}

/**
 * 在线设备列表。
 *
 * 只显示「设备 + 地点 + 最后活跃时间」，不显示令牌本身 ——
 * 会话 id 只给前 8 位，够踢人、也不至于被截图盗用。
 */
async function loadDeviceList() {
  const box = $('acctDeviceList');
  const count = $('acctDeviceCount');
  if (!box) return;

  let data = null;
  try {
    data = await api.mySessions();
  } catch {
    if (count) count.textContent = '';
    return;
  }

  const rows = data?.rows || [];
  if (count) count.textContent = `${rows.length} / ${data?.max || 3}`;

  box.replaceChildren();

  if (!rows.length) {
    const p = document.createElement('p');
    p.className = 'note';
    p.textContent = '没有其他设备在线';
    box.append(p);
    return;
  }

  /**
   * UA → 「Chrome · Windows」这种人话。
   *
   * 拿不到 UA 时返回空串，由调用方决定怎么显示 ——
   * 直接叫「未知设备」会让人以为被入侵，但其实多半只是
   * 那个会话是「记录设备信息」这个功能上线之前建的。
   */
  const prettyUa = (ua) => {
    const s = String(ua || '').trim();
    if (!s) return '';

    /*
     * 连 Mozilla 都不带的 UA（脚本、老客户端）不猜浏览器名 ——
     * 「其他浏览器」这种说法对 `node` 这种 UA 毫无意义。
     */
    if (!/Mozilla|Chrome|Safari|Firefox|Edg|OPR/i.test(s)) return '未知客户端';

    const browser = /Edg\//.test(s) ? 'Edge'
      : /Firefox\//.test(s) ? 'Firefox'
        : /Chrome\//.test(s) ? 'Chrome'
          : /Safari\//.test(s) ? 'Safari'
            : '其他浏览器';
    const os = /Windows/.test(s) ? 'Windows'
      : /iPhone|iPad/.test(s) ? 'iOS'
        : /Android/.test(s) ? 'Android'
          : /Mac OS X/.test(s) ? 'macOS'
            : /Linux/.test(s) ? 'Linux' : '';
    return os ? `${browser} · ${os}` : browser;
  };

  for (const r of rows) {
    const row = document.createElement('div');
    row.className = 'acct-device' + (r.current ? ' is-current' : '');

    const main = document.createElement('div');
    main.className = 'acct-device-main';

    const name = document.createElement('b');
    const ua = prettyUa(r.ua);
    /*
     * 拿不到 UA 时不写「未知设备」—— 那听起来像被人登录了。
     * 实际情况多半是这个会话建于「记录设备信息」上线之前，
     * 或者来自不支持 UA 的客户端。用「未记录设备」+ 登录时间说明白。
     */
    name.textContent = (ua || '未记录设备') + (r.current ? '（本机）' : '');
    if (!ua) name.classList.add('is-unknown');

    const meta = document.createElement('span');
    meta.className = 'note';
    meta.textContent = [
      r.ip ? `IP ${r.ip}.*` : '',
      r.at ? `登录于 ${new Date(r.at).toLocaleString()}` : '',
      /* 单独给一句解释，比让人对着「未记录设备」猜要好 */
      ua ? '' : '这台设备的信息没有记录下来',
    ].filter(Boolean).join(' · ');

    main.append(name, meta);

    /* 本机不给踢人按钮 —— 服务端也会拒，但别让按钮摆在那儿点了报错 */
    if (!r.current) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn small btn-quiet';
      btn.textContent = '下线';
      btn.addEventListener('click', async () => {
        if (!window.confirm('把这台设备登出？它下次操作时需要重新登录。')) return;
        btn.disabled = true;
        try {
          await api.kickMySession(r.id);
          say('已将该设备下线');
          await loadDeviceList();
        } catch (err) {
          say(err.message || '操作失败', 'bad');
          btn.disabled = false;
        }
      });
      row.append(main, btn);
    } else {
      row.append(main);
    }

    box.append(row);
  }
}

function openAccountModal() {
  const modal = $('acctModal');
  if (!modal) return;

  renderAccountModal();
  modal.hidden = false;
  const badge = $('userBadge');
  if (badge) badge.setAttribute('aria-expanded', 'true');
  $('acctClose')?.focus();
}

function closeAccountModal() {
  const modal = $('acctModal');
  if (!modal) return;

  modal.hidden = true;
  const badge = $('userBadge');
  if (badge) {
    badge.setAttribute('aria-expanded', 'false');
    badge.focus();
  }
}

/**
 * 绑定账号弹层。
 *
 * 幂等：`applyUser` 可能在会话恢复、登录、改昵称后被多次调用，
 * 每次都绑一遍会让「点一下开两次」。
 */
function bindAccountModal() {
  if (acctBound) return;
  acctBound = true;

  const modal = $('acctModal');
  if (!modal) return;

  $('userBadge')?.addEventListener('click', openAccountModal);
  $('acctClose')?.addEventListener('click', closeAccountModal);

  modal.addEventListener('click', e => {
    if (e.target === modal) closeAccountModal();
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !modal.hidden) closeAccountModal();
  });

  /* 改昵称 */
  $('acctRename')?.addEventListener('click', async () => {
    const user = state.user;
    if (!user) return;

    const current = user.nickname || user.username;
    const next = window.prompt(
      `修改昵称（当前：${current}）\n\n· 2–16 个字符\n· 每月只能改一次`,
      current,
    );
    if (next === null) return;

    const trimmed = String(next).trim();
    if (!trimmed || trimmed === current) return;

    const renameBtnEl = $('acctRename');
    if (renameBtnEl) renameBtnEl.disabled = true;

    try {
      const r = await api.updateNickname(trimmed);
      if (r?.user) {
        applyUser(r.user);
        renderAccountModal();
        ui.setStatus('昵称已更新', 'ok');
      }
    } catch (err) {
      ui.setStatus('改昵称失败：' + (err?.message || '未知错误'), 'bad');
    } finally {
      const btn = $('acctRename');
      if (btn) btn.disabled = renameWaitDays(state.user) > 0;
    }
  });

  /*
   * 改密码。
   *
   * 三步输入（旧密码 / 新密码 / 再输一次），全部用 prompt ——
   * password 类型的输入框 prompt 做不到（浏览器只给明文框），
   * 所以新密码会明文显示。这是 prompt 的固有限制，
   * 真要遮起来得自己做表单，成本不成比例。
   */
  $('acctPasswd')?.addEventListener('click', async () => {
    const oldPass = window.prompt('修改密码\n\n请输入当前密码：');
    if (oldPass === null) return;

    const newPass = window.prompt('设置新密码（至少 8 位）：');
    if (newPass === null) return;

    if (String(newPass).length < 8) {
      ui.setStatus('新密码至少 8 位', 'bad');
      return;
    }

    const again = window.prompt('再输一次新密码：');
    if (again === null) return;

    if (again !== newPass) {
      ui.setStatus('两次输入不一致，密码未修改', 'bad');
      return;
    }

    try {
      await api.changePassword({ oldPassword: oldPass, newPassword: newPass });
      ui.setStatus('密码已修改', 'ok');
      closeAccountModal();
    } catch (err) {
      ui.setStatus('改密码失败：' + (err?.message || '未知错误'), 'bad');
    }
  });
}

/* 入口绑定在 bindAccountModal 里，这里不再重复绑一次 */

$('savePaperBtn')?.addEventListener('click', async () => {
  const paper = state.selfPaper;
  if (!paper || !paper.ids.length) return;

  const input = window.prompt('给这套卷子起个名字（留空则自动编号）', '');
  if (input === null) return;   // 用户点了取消

  const btn = $('savePaperBtn');
  btn.disabled = true;
  try {
    const r = await api.savePaper({
      id: paper.savedId || '',
      name: String(input).trim(),
      ids: paper.ids,
      mode: paper.mode || 'auto',
    });
    paper.savedId = r?.paper?.id || '';
    flushLocal();
    ui.setStatus(`已存为「${r?.paper?.name || '卷子'}」`, 'ok');
  } catch (err) {
    ui.setStatus('存档失败：' + (err?.message || '未知错误'), 'bad');
  } finally {
    btn.disabled = false;
  }
});

/** 打开「我的卷子」：列出存档，可载入或删除。 */
$('savedPapersBtn')?.addEventListener('click', async () => {
  const box = $('savedPapers');
  if (!box) return;

  box.hidden = false;
  const listEl = $('spList');
  const hint = $('spHint');
  listEl.replaceChildren();
  hint.textContent = '载入后可以接着做，之前的作答记录不受影响。';

  let items = [];
  try {
    items = await api.listSavedPapers();
  } catch (err) {
    hint.textContent = '读取失败：' + (err?.message || '未知错误');
    return;
  }

  if (!Array.isArray(items) || !items.length) {
    hint.textContent = '还没有存档。做到一半想留着，点题号旁的「存档」。';
    return;
  }

  for (const p of items) {
    const li = document.createElement('li');

    const name = document.createElement('span');
    name.className = 'pp-name';
    name.textContent = p.name;

    /*
     * 进度用服务端算好的数。
     *
     * 之前用本地 state.solved 算，换设备就变成 0 —— 学生看到
     * 「做过一半的卷子显示 0/6」会以为记录丢了。服务端一次查完
     * 所有提交再逐个卷子比对，成本一样但结果准确。
     *
     * 拿不到字段时（老接口 / 请求失败）退回本地算，至少不为空。
     */
    const totalN = Number(p.total) || (p.ids || []).length;
    const doneN = Number.isFinite(Number(p.passedCount))
      ? Number(p.passedCount)
      : (p.ids || []).filter(id => state.solved.has(id)).length;
    const pctN = totalN ? Math.round((doneN / totalN) * 100) : 0;

    const meta = document.createElement('span');
    meta.className = 'sp-prog';

    const bar = document.createElement('span');
    bar.className = 'spt-bar';
    const fill = document.createElement('i');
    fill.style.width = pctN + '%';
    if (totalN && doneN === totalN) fill.classList.add('is-done');
    bar.append(fill);

    const txt = document.createElement('span');
    txt.className = 'sp-prog-num';
    txt.textContent = `${doneN}/${totalN}`;

    meta.append(bar, txt);

    const load = document.createElement('button');
    load.type = 'button';
    load.className = 'tiny';
    load.textContent = '载入';
    load.addEventListener('click', () => {
      box.hidden = true;

      const byId = new Map(state.allQuestions.map(q => [q.id, q]));
      const picked = (p.ids || []).map(id => byId.get(id)).filter(Boolean);

      if (!picked.length) {
        ui.setStatus('这套卷子的题在题库里找不到了', 'bad');
        return;
      }

      const m = p.mode || 'auto';
      state.selfPaper = {
        ids: picked.map(q => q.id),
        mode: m,
        savedId: p.id,           // 记住来源，再存一次是更新而不是新建
        createdAt: Date.now(),
      };
      state.questions = picked;
      state.paperActive = true;
      syncPaperBar();
      ui.renderQuestionList(state.questions, solvedForUi(), { examMode: isExamLike() });

      state.paperExam = m === 'auto' || m === 'mock';
      applyMode(state.mode === 'exam' ? 'exam' : 'practice', state.exam);
      flushLocal();

      loadQuestion(0);
      setSelfPaperTag();
      ui.setStatus(`已载入「${p.name}」`, 'ok');
    });

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'tiny';
    del.textContent = '删除';
    del.addEventListener('click', async () => {
      try {
        await api.deleteSavedPaper(p.id);
        li.remove();
        if (!listEl.children.length) hint.textContent = '已清空。';
      } catch (err) {
        ui.setStatus('删除失败：' + (err?.message || '未知错误'), 'bad');
      }
    });

    li.append(name, meta, load, del);
    listEl.append(li);
  }
});

$('spClose')?.addEventListener('click', () => {
  const box = $('savedPapers');
  if (box) box.hidden = true;
});

/**
 * 换掉当前这道题。
 *
 * 只换这一道，卷子里其他题和已经做过的结果都不动 ——
 * 重抽整套会把他做过的部分也冲掉。
 *
 * 服务端优先换「同专题 + 同难度」的题，保证卷子结构不变；
 * 找不到就退而求其次（同难度 → 任何没在卷子里的题）。
 */
$('swapQuestionBtn')?.addEventListener('click', async () => {
  const paper = state.selfPaper;
  const q = currentQuestion();
  if (!paper || !paper.ids.length || !q) return;
  if (state.busy) return;

  const btn = $('swapQuestionBtn');
  btn.disabled = true;
  const oldText = btn.textContent;
  btn.textContent = '换题中…';

  try {
    const data = await api.replacePaperQuestion({ ids: paper.ids, targetId: q.id });
    const next = data?.question;

    if (!next) {
      ui.setStatus('没换成，题库里暂时没有同难度的其他题', 'warn');
      return;
    }

    // 更新卷子题号顺序（位置不变，只有那一道被替换）
    paper.ids = data.questionIds;
    flushLocal();

    /*
     * 新题可能不在 state.questions 里（卷子之外的下标找不到），
     * 所以从 allQuestions 取完整对象，原位替换。
     */
    const full = state.allQuestions.find(x => x.id === next.id);
    if (!full) {
      ui.setStatus('新题在本地题库里找不到，试试刷新页面', 'bad');
      return;
    }

    const idx = state.questions.findIndex(x => x.id === q.id);
    if (idx >= 0) state.questions[idx] = full;
    ui.renderQuestionList(state.questions, solvedForUi(), { examMode: isExamLike() });

    setSelfPaperTag();
    loadQuestion(idx >= 0 ? idx : 0);
    ui.setStatus(`已换成「${full.title}」（${full.level}）`, 'ok');
  } catch (err) {
    ui.setStatus('换题失败：' + (err?.message || '未知错误'), 'bad');
  } finally {
    btn.disabled = false;
    btn.textContent = oldText || '换一道';
  }
});

/* ---------------- 组卷设置 ---------------- */

/*
 * 三个组卷入口都先弹设置面板（题量 + 难度），确认后才请求后端。
 *
 * 直接点就组卷的话，学生拿到的是预设的 10 题 / 6 题、三档混合，
 * 想「只练三道困难题」或「来二十道」都没法表达。
 *
 * 错题重练也走同一个面板：它虽然由错题池决定题目，但题量上限和
 * 难度筛选同样有意义（错题池里也会有简单题）。
 */
let paperOptsMode = 'auto';

function openPaperOpts(mode) {
  const modal = $('paperOpts');
  const meta = PAPER_PRESETS[mode];
  if (!modal || !meta) return;

  if (state.mode === 'exam') {
    ui.setStatus('正式考试期间不能另开卷子', 'warn');
    return;
  }

  paperOptsMode = mode;
  $('paperOptsAiLabel').hidden=mode==='retry';
  if(paperBalance)paperBalance.hidden=mode==='retry';
  $('paperOptsAi').checked=mode!=='retry';
  $('paperCustomRules').hidden=mode!=='auto';$('paperRuleEnabled').checked=false;
  $('paperRuleTopics').replaceChildren(...state.topics.map(topic=>new Option(topic.name,topic.key)));
  $('paperRuleError').textContent='';
  $('paperOptsFeedback').hidden=true;
  $('paperOptsNote').textContent=mode==='retry'?'按所选难度筛选错题；不足指定题量时收录全部符合条件的错题。':'不勾选难度表示三档都要。';

  const title = $('paperOptsTitle');
  if (title) title.textContent = `${meta.label} · 组卷设置`;

  const sizeInput = $('paperOptsSize');
  if (sizeInput) sizeInput.value = String(meta.size);

  /* 每次打开都清空难度勾选 = 默认三档都要 */
  for (const cb of document.querySelectorAll('#paperOpts .paper-level-cb')) {
    cb.checked = false;
  }

  modal.hidden = false;
  sizeInput?.focus();
  sizeInput?.select();
}

function closePaperOpts() {
  const modal = $('paperOpts');
  if (!modal) return;
  modal.hidden = true;
  $(PAPER_PRESETS[paperOptsMode]?.btn)?.focus();
}

/*
 * 题量输入框的即时纠正。
 *
 * `min`/`max` 属性只约束「提交表单」和上下箭头，
 * 手打数字时浏览器完全不拦 —— 输入 999 会原样留在框里，
 * 直到点「生成」才被悄悄夹成 30。那时人已经忘了自己输过什么。
 *
 * 两档处理，是为了不打断正常输入：
 *
 *   input  超上限 → 立刻改成上限
 *          想打 25 的人先按「2」，此时 2 低于下限，
 *          如果这一下就纠正成 3，他就得删掉重来。
 *          上限没这个问题：超了只会是「打多了」，改掉正好。
 *
 *   blur   低于下限 / 空 / 非数字 → 纠正成下限（或该模式的默认值）
 *          离开输入框时才是纠正下限的时机。
 */
const SIZE_MIN = 3;
const SIZE_MAX = 30;

function clampSizeInput(el, fallback) {
  if (!el) return;

  el.addEventListener('input', () => {
    /* 允许输入过程中的空值，等失焦再补 */
    if (el.value === '') return;

    const n = Number(el.value);

    /* 非数字（比如粘贴了字母）直接清空，让下面的 blur 兜底 */
    if (!Number.isFinite(n)) { el.value = ''; return; }

    if (n > SIZE_MAX) el.value = String(SIZE_MAX);
    /* 负数没有可用写法，立刻打成下限，否则会停在「-」这种中间态 */
    if (n < 0) el.value = String(SIZE_MIN);
  });

  el.addEventListener('blur', () => {
    const n = Number(el.value);

    /*
     * 空值回退到「当前模式的默认题量」，不是固定值 ——
     * 自测卷默认 10 题、真题卷 6 题，清空后各自回到各自的。
     */
    if (!Number.isFinite(n) || el.value === '') {
      const byMode = PAPER_PRESETS[paperOptsMode]?.size;
      el.value = String(Number.isFinite(byMode) ? byMode : fallback);
      return;
    }
    if (n < SIZE_MIN) el.value = String(SIZE_MIN);
    if (n > SIZE_MAX) el.value = String(SIZE_MAX);
  });
}

clampSizeInput($('paperOptsSize'), PAPER_PRESETS.auto.size);
$('paperRuleSeen').oninput=()=>$('paperRuleSeenValue').textContent=$('paperRuleSeen').value+'%';

$('selfPaperBtn')?.addEventListener('click', () => openPaperOpts('auto'));
$('mockPaperBtn')?.addEventListener('click', () => openPaperOpts('mock'));
$('retryPaperBtn')?.addEventListener('click', () => openPaperOpts('retry'));

$('paperOptsClose')?.addEventListener('click', closePaperOpts);
$('paperOptsCancel')?.addEventListener('click', closePaperOpts);

$('paperOpts')?.addEventListener('click', e => {
  if (e.target === $('paperOpts')) closePaperOpts();
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('paperOpts') && !$('paperOpts').hidden) closePaperOpts();
});

$('paperOptsGo')?.addEventListener('click', async () => {
  const size = Number($('paperOptsSize')?.value);
  const levels = [...document.querySelectorAll('#paperOpts .paper-level-cb:checked')]
    .map(cb => cb.value);

  /*
   * 题量越界直接纠正，不弹错误。
   *
   * 输入框有 min/max，但用户可以手打 99 —— 浏览器不会拦。
   * 与其报「题量必须是 3–30」，不如直接夹到合法范围。
   */
  const safeSize = Math.max(3, Math.min(30, Number.isFinite(size) ? size : PAPER_PRESETS[paperOptsMode].size));

  const preset={size:safeSize,levels,intelligent:paperOptsMode!=='retry'&&$('paperOptsAi').checked};
  if(paperOptsMode==='auto'&&$('paperRuleEnabled').checked){
    const difficulty=['paperRuleEasy','paperRuleMedium','paperRuleHard'].map(id=>Number($(id).value));
    if(difficulty.some(n=>!Number.isInteger(n)||n<0||n>100)||difficulty.reduce((a,b)=>a+b,0)!==100){$('paperRuleError').textContent='三档难度比例必须合计 100%。';return;}
    if(levels.length&&difficulty.some((n,i)=>n>0&&!levels.includes(['简单','中等','困难'][i]))){$('paperRuleError').textContent='请取消冲突的难度复选框，或调整相应比例。';return;}
    preset.rules={difficulty,seen:Number($('paperRuleSeen').value)};
    preset.topics=[...$('paperRuleTopics').selectedOptions].map(option=>option.value);preset.curve=$('paperRuleCurve').value;
  }
  closePaperOpts();
  await makePaper(paperOptsMode,preset);
});
$('refreshHistory').addEventListener('click', () => refreshHistory());
$('historyPrevious').addEventListener('click', () => refreshHistory(Math.max(0, historySubmissionPage - 1)));
$('historyNext').addEventListener('click', () => refreshHistory(historySubmissionPage + 1));

/* ---------------- 练习 / 考试模式 ---------------- */

let clockTimer = null;

/** 显示服务端确认的外部输入拦截次数。 */
let thawTimer;
function showStrikes(conduct) {
  const p=conduct?.policy;
  const outcome=p && ({submit:'自动交卷',warn:'仅提醒',deduct:'扣 '+p.points+' 分',freeze:'冻结 '+p.duration+' 秒'})[p.action];
  if(p) $('guardPolicy').textContent=p.kinds.length ? p.kinds.map(k=>VIOLATION_LABEL[k]+' '+(p.weights?.[k]||1)+' 点').join('、')+'。累计 '+p.limit+' 点'+outcome+'，同类 '+p.seconds+' 秒内合并。扣分和冻结可重复触发。':'本场只记录，不自动处罚。';
  if(p?.stages?.length && p.kinds.length) $('guardPolicy').textContent=p.kinds.map(k=>VIOLATION_LABEL[k]+' '+p.weights[k]+' 点').join('、')+'。各阶段独立计点，末级重复。'+p.stages.map(s=>s.limit+' 点'+({warn:'提醒',submit:'交卷',freeze:'冻结 '+s.duration+' 秒',deduct:'扣 '+s.points+' 分'})[s.action]).join(' → ');
  const badge=$('guardInfo'), left=(conduct?.frozenUntil||0)-Date.now();
  clearTimeout(thawTimer);
  $('editorBox').inert=left>0;
  if(left>0) thawTimer=setTimeout(()=>showStrikes(conduct),left+50);
  badge.hidden=!(p?.stages?.length||conduct?.strikes||conduct?.deduction||left>0);
  badge.textContent=conduct ? (p?.stages?.length?'第 '+(conduct.stage+1)+' 阶段 · ':'')+'违规点 '+conduct.strikes+'/'+conduct.limit+(conduct.deduction?' · 扣 '+conduct.deduction+' 分':'')+(left>0?' · 冻结至 '+new Date(conduct.frozenUntil).toLocaleTimeString():''):'';
}
const guard = createExamGuard({
  onWarn(text) { ui.setStatus(text,''); },
  async onViolation(kind) {
    const examId = state.exam?.id;
    if (!examId || state.mode !== 'exam' || $('examLock').dataset.entered !== '1') return;
    const label = VIOLATION_LABEL[kind] || kind;
    try {
      const result = await api.reportViolation(currentQuestion()?.id,kind,examId);
      if (examId !== state.exam?.id || !result.examId || result.merged || state.mode !== 'exam') return;
      state.exam.myConduct = {...result,warningAt:state.exam.myConduct?.warningAt || 0};
      showStrikes(result);
      const message = result.forced ? '监考计次已达上限，已自动交卷。如有异议请联系监考老师。' : result.counted
        ? label+'已记录，累计 '+result.strikes+' / '+result.limit+' 点。'+(result.penalty==='freeze'?'作答已冻结，考试继续计时。':result.penalty==='deduct'?'本次扣 '+result.points+' 分。':'')
        : label+'已记录，仅供监考复核，不计入自动交卷。';
      ui.setStatus(message,result.counted ? 'bad' : '');
      if (result.counted || kind === 'idle') notify('violation',{
        title:result.forced ? '本场已自动交卷' : '监考提醒',body:message,key:'guard-'+examId+kind+result.strikes,
      });
      if (result.forced) {
        stopExamPresence();
        guard.stop();
        await guard.exitFullscreen();
        await syncServerMode(await api.getMode());
      }
    } catch {
      ui.setStatus('监考状态同步失败，请检查网络并联系监考老师。','bad');
    }
  },
});

/* ---------------- 考试在线心跳 ---------------- */

/** 让监考端看到在线/进入/全屏/当前题与无操作时长；检测到多端同时进入会记入违规。 */
let examPresence = null;
let presenceExamId = '';

let examScreen = null;
let examScreenExamId = '';

function updateExamScreenUi(next) {
  const btn = $('examScreenBtn');
  if (!btn) return;
  btn.dataset.state = next;
  if (next === 'live') {
    btn.textContent = '投屏中';
    btn.disabled = true;
    btn.title = '界面正在实时投屏给监考端';
  } else if (next === 'requesting') {
    btn.textContent = '请求投屏…';
    btn.disabled = true;
    btn.title = '请在浏览器弹窗中允许共享屏幕';
  } else {
    btn.textContent = '开启投屏';
    btn.disabled = false;
    btn.title = '开启界面投屏（共享当前屏幕给监考端）';
  }
  if (state.mode !== 'exam') return;
  if (next === 'blocked') ui.setStatus('未开启界面投屏，请点击状态条上的「开启投屏」并允许共享屏幕', 'bad');
  else if (next === 'ended') ui.setStatus('界面投屏已停止，请点击「开启投屏」重新共享', 'bad');
  else if (next === 'live') ui.setStatus('界面投屏已开启，请继续作答', 'ok');
}

function stopExamScreen() {
  if (examScreen) {
    try { examScreen.stop(); } catch { /* 页面卸载时忽略 */ }
  }
  examScreen = null;
  examScreenExamId = '';
  updateExamScreenUi('idle');
}

async function startExamScreen() {
  if (state.mode !== 'exam' || !state.exam?.id) return false;
  const examId = state.exam.id;
  const sessionId = examPresence?.sessionId || '';
  if (!sessionId) return false;
  if (!examScreen || examScreenExamId !== examId) {
    if (examScreen) { try { examScreen.stop(); } catch { /* ignore */ } }
    examScreenExamId = examId;
    examScreen = createExamScreen({
      examId,
      sessionId,
      onState: next => {
        if (state.mode === 'exam' && state.exam?.id === examId) updateExamScreenUi(next);
      },
    });
  }
  if (examScreen.sharing) return true;
  // 屏幕共享选择器可能让浏览器暂时失焦或退出全屏，期间不记违规
  guard.pause();
  let ok = false;
  try {
    ok = await examScreen.start();
  } finally {
    guard.resume();
    if (ok && state.mode === 'exam' && !document.fullscreenElement) {
      // 共享开始后尝试自动回到全屏；浏览器若要求手势，下一次点击页面会自动补全屏
      const restored = await guard.enterFullscreen().catch(() => false);
      if (!restored && state.mode === 'exam') ui.setStatus('界面投屏已开启；点击页面任意处可恢复全屏', 'ok');
    }
  }
  return ok;
}

function stopExamPresence() {
  if (examPresence) {
    try { examPresence.stop(); } catch { /* 页面卸载时忽略 */ }
  }
  examPresence = null;
  presenceExamId = '';
  stopExamScreen();
}

function startExamPresenceFor(examId) {
  if (!examId) { stopExamPresence(); return; }
  if (examPresence && presenceExamId === examId) return;
  stopExamPresence();
  presenceExamId = examId;
  examPresence = startExamPresence({
    examId,
    userId: state.user?.id || '',
    questionId: () => currentQuestion()?.id || '',
    entered: () => $('examLock')?.dataset.entered === '1',
    fullscreen: () => !!document.fullscreenElement,
    hidden: () => !!document.hidden,
    idleSeconds: () => guard.idleSeconds,
    onUpdate: handlePresenceUpdate,
  });
}

async function handlePresenceUpdate(res) {
  if (!res || res.examId === undefined) return;
  if (res.examId === null) { stopExamPresence(); return; }
  if (state.mode !== 'exam' || !state.exam || res.examId !== state.exam.id) return;
  if (res.submitted) {
    /* 超距自动交卷：服务端在提交态里带回 geoAlert，这里补一条明确提示 */
    const submitAlert = res.geoAlert;
    if (submitAlert?.at && submitAlert.at > (Number(state.exam.myConduct?.geoAlert?.at) || 0)) {
      state.exam.myConduct = { ...(state.exam.myConduct || {}), ...res };
      const text = submitAlert.message || '当前位置超出校区范围，本场考试已自动交卷。';
      ui.setStatus(text, 'bad');
      notify('violation', { title: '超出校区范围，已自动交卷', body: text, key: 'geo-' + submitAlert.at });
    }
    stopExamPresence();
    try { await syncServerMode(await api.getMode()); } catch { /* 下一次轮询恢复 */ }
    return;
  }
  const prev = state.exam.myConduct || {};
  const next = { ...prev, ...res };
  state.exam.myConduct = next;

  const policyChanged = !!(res.policy?.at && res.policy.at !== prev.policy?.at);
  const changed = policyChanged || ['strikes', 'stage', 'limit', 'deduction', 'frozenUntil', 'forced']
    .some(key => res[key] !== prev[key]);
  if (changed) showStrikes(next);

  if (policyChanged) {
    notify('violation', {
      title: '监考规则已调整',
      body: $('guardPolicy').textContent,
      key: 'policy-' + res.policy.at,
    });
  }
  const geoAlert = res.geoAlert;
  if (geoAlert?.at && geoAlert.at > (Number(prev.geoAlert?.at) || 0)) {
    const submitAlert = geoAlert.action === 'submit';
    const text = geoAlert.message || (submitAlert
      ? '当前位置超出校区范围，本场考试已自动交卷。'
      : '当前位置超出校区允许范围，请尽快返回校区。');
    ui.setStatus(text, submitAlert ? 'bad' : 'warn');
    notify('violation', {
      title: submitAlert ? '超出校区范围，已自动交卷' : '校区范围提醒',
      body: text,
      key: 'geo-' + geoAlert.at,
    });
  }
  const warningAt = Number(res.warningAt) || 0;
  if (warningAt > (Number(prev.warningAt) || 0) && !(geoAlert?.at === warningAt)) {
    notify('violation', {
      title: '监考提醒',
      body: '请遵守考试规则，如有异常请联系监考老师。',
      key: 'teacher-' + warningAt,
    });
  }
  /*
   * 只在「刚出现多端冲突」时提醒一次。
   * 心跳每 10 秒一次，冲突期间服务端每次都会返回 conflict:true；
   * 若每拍都提醒，会变成每 10 秒弹一次提醒并抢走状态栏。
   */
  if (res.conflict && !prev.conflict) {
    ui.setStatus('检测到同一账号在多个设备或窗口同时进入本场考试，监考端已记录。', res.counted ? 'bad' : '');
    notify('violation', {
      title: '监考提醒',
      body: '检测到多端同时进入本场考试，已记录并提示监考老师。',
      key: 'conflict-' + (res.at || Date.now()),
    });
  }
  if (res.forced) {
    stopExamPresence();
    guard.stop();
    await guard.exitFullscreen();
    try { await syncServerMode(await api.getMode()); } catch { /* 下一次轮询恢复 */ }
  }
}

/**
 * 按当前模式重排界面，并（考试时）启动倒计时。
 *
 * 管理员是监考方，不参加考试：即使有考试在进行，他这边也按练习模式渲染 ——
 * 不弹锁屏、不锁全屏、不记违规、没有交卷按钮。否则管理员一开考就把自己锁进考试里。
 */
/**
 * 交卷后等待遮罩。
 *
 * 场景：我先交了卷，但整场考试还开着（别人还在考）。
 * 这时候不能放我回题库 —— 我能看到题面，转手就能传答案。
 *
 * 所以显示一个**不可关闭**的遮罩，只留一个倒计时。
 * 整场结束（remainingMs 归零）时自动撤掉。
 *
 * 为什么不做成「可以关但记违规」：
 * 关掉之后他能做的事（看题、传答案）已经发生了，事后记录挽不回。
 * 这种场景只能靠「不给入口」，不能靠「事后惩罚」。
 *
 * @param {object|null} exam 已交卷且整场未结束时传入 exam，否则传 null
 */
let waitTimer = null;
/* 交卷进行中标记：防止自动交卷与手动确认交卷并发提交两次 */
let finishingExam = false;
/* 上次自动交卷尝试时间：失败后重试节流，避免时钟归零时每秒狂刷请求 */
let lastAutoSubmitAt = 0;

function syncSubmitWait(exam) {
  const box = $('submitWait');
  if (!box) return;

  /* 先清掉上一次的计时器，避免多次 applyMode 叠加 */
  if (waitTimer) { clearInterval(waitTimer); waitTimer = null; }

  const endsAt = Number(exam?.endsAt) || 0;
  const left = endsAt - Date.now();

  /* 没有考试、或整场已经结束 → 不锁 */
  if (!exam || left <= 0) {
    box.hidden = true;
    return;
  }

  box.hidden = false;

  const clock = $('waitClock');
  const meta = $('waitMeta');

  if (meta) {
    /*
     * 不能用 fmtTime —— 那个函数只定义在 admin.js 里，
     * main.js 里引用会抛 ReferenceError，整个 syncSubmitWait 直接中断：
     * 遮罩显示了，但倒计时停在 `--:--`，看起来像「卡住了」。
     */
    const t = Number(exam.mySubmittedAt) || Date.now();
    const d = new Date(t);
    const pad = n => String(n).padStart(2, '0');
    meta.textContent = `交卷时间：${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} `
      + `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  const tick = () => {
    const ms = endsAt - Date.now();
    if (ms <= 0) {
      if (waitTimer) { clearInterval(waitTimer); waitTimer = null; }
      /*
       * 整场结束：直接刷新页面。
       *
       * 这时候服务端不再收窄，重新加载一次就能拿到完整题库、
       * 模式和各个面板也都回到练习态。
       *
       * 用 reload 而不是增量刷新，是因为这段时间里界面上很多东西
       * （题库、收藏、统计、考试中心）都可能是被锁着时的旧值，
       * 逐个重拉比重载更容易漏。
       */
      ui.setStatus('本次考试已结束，正在恢复题库…', 'ok');
      setTimeout(() => location.reload(), 800);
      return;
    }
    if (clock) {
      const s = Math.max(0, Math.floor(ms / 1000));
      const pad = n => String(n).padStart(2, '0');
      clock.textContent = `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
    }
  };

  tick();
  waitTimer = setInterval(tick, 1000);
}

function applyMode(mode, exam) {
  const isAdmin = state.user && state.user.role === 'admin';

  /*
   * 我已经交过卷了 → 不论服务端说这场考试还在不在，都不该回考试界面。
   *
   * 这是「交卷后刷新又变回考试中」的根因：交卷只改前端状态，
   * 服务端的整场窗口还开着（别人还在考），刷新后 /api/mode 依旧
   * 返回 mode: 'exam'，前端就老老实实把人拉回去了 ——
   * 考试条重新出现、还能继续作答、还能再交一次。
   *
   * 现在由服务端下发 `mySubmittedAt`，前端据此把模式压回练习。
   */
  const iAlreadySubmitted = !!exam?.mySubmittedAt;

  const effective = (isAdmin || iAlreadySubmitted) ? 'practice' : mode;
  if (effective === 'exam' || state.paperExam) closeJump();

  /*
   * 告诉通知系统「现在是不是在考试」。
   *
   * 它用这个判断要不要把通知升一档 —— 考试期间错过一条
   * 「还剩 5 分钟」是会影响成绩的，而平时同样的提醒可以轻一点。
   */
  setNotifyContext({ exam: effective === 'exam' });

  /*
   * 进入考试时提示一次。
   *
   * `applyMode` 每次刷新、每次轮询到模式变化都会跑，
   * 所以用 exam.id 做 key —— 同一场考试只有第一次会播报，
   * 否则每 15 秒弹一条「考试开始」。
   */
  if (effective === 'exam' && exam?.id) {
    notify('exam.start', {
      title: '考试已开始',
      body: `${exam.title || '本场考试'} · ${(exam.questionIds || []).length} 题`,
      key: 'start-' + exam.id,
      dedupeMs: 60000,
      tone: 'alarm',
    });
  }

  /*
   * 已经交过卷时给一次提示。
   *
   * 延后到下一个事件循环 —— applyMode 之后紧接着 loadTopic /
   * loadQuestion 会调 setStatus（「尚未运行」之类），
   * 立刻写会被它们覆盖掉，学生什么都看不到。
   */
  if (iAlreadySubmitted && mode === 'exam') {
    setTimeout(() => {
      ui.setStatus('本场考试已交卷，题库将在整场考试结束后恢复', 'ok');
    }, 0);
  }

  /* 已交卷但整场没结束：锁屏等着 */
  syncSubmitWait(iAlreadySubmitted ? exam : null);

  /*
   * 进入考试时清空「本场已通过」。
   *
   * 上一个 `state.mode` 是 practice 才清 —— applyMode 在考试期间
   * 会被多次调用（交卷、恢复、模式刷新），每次都清的话，
   * 学生做到一半的「已通过」标记会凭空消失。
   */
  if (effective === 'exam' && state.mode !== 'exam') {
    state.examSolved.clear();

    /*
     * 记下考试前看的专题。
     *
     * 交卷后 `state.topic` 已经是虚拟的 `__exam__`，不在 topics 里，
     * 直接拿它去找专题会落空。存一份原始的，交卷后好回去。
     */
    if (state.topic && state.topic !== EXAM_TOPIC_KEY) {
      preExamTopic = state.topic;
    }
  }

  if (guard.active && (effective !== 'exam' || state.exam?.id !== exam?.id)) {
    guard.stop();
    guard.exitFullscreen();
  }
  state.mode = effective;
  state.exam = exam || null;
  ui.applyMode(effective, exam);

  /*
   * 自测卷 / 真题卷按考试渲染。
   *
   * 只借用考试模式的「表现」——题面不可选中、提示与判题建议全部隐藏，
   * 因为那正是「考试」的意义。但**不走交卷流程**：
   * 这些卷子是本地发起的，服务端没有对应的 exam 对象，
   * 设 state.mode = 'exam' 会让状态条去找交卷接口，直接 404。
   *
   * 所以放在 ui.applyMode 之后覆盖两个表现层的东西：
   * body 上的 is-exam 类，和模式徽标。
   */
  if (state.paperExam && effective !== 'exam') {
    document.body.classList.add('is-exam');
    const badge = $('modeBadge');
    if (badge) {
      badge.textContent = '考试模式';
      badge.className = 'mode-badge is-exam';
    }
  }

  /*
   * 重画专题栏。
   *
   * 启动顺序是「loadTopic → applyMode」：loadTopic 执行时
   * `state.mode` 还是初始的 'practice'，专题栏按全量渲染出 18 个，
   * 其中十几个是 0/0。applyMode 之后模式才变成 exam，
   * 但那时专题栏已经画完了 —— 不重画就一直是那 18 个。
   *
   * 切题路径上（判题通过后）也会重画，但那要等到学生做题才有机会。
   */
  ui.renderTopics(barTopics(), state.topic, topicStats(), next => loadTopic(next));

  // 刚进考试（还没点「进入考试」）时，状态条按钮应该是「进入考试」而不是「交卷」
  updateExamCta();

  // 考试期间持续上报在线心跳（未进入考试也上报，监考端可看到「未进入」）
  if (effective === 'exam' && state.exam?.id && !state.exam.mySubmittedAt) startExamPresenceFor(state.exam.id);
  else stopExamPresence();

  // 进入考试要隐藏初始代码开关；退出考试恢复成用户自己的偏好
  syncStarterUi();

  /*
   * 正式考试期间禁用的入口。
   *
   * 不只是「另开一套题没意义」，更重要的是**侧信道**：
   *
   *   selfPaperBtn / mockPaperBtn / retryPaperBtn
   *       组卷要读提交记录，能间接看到「哪些题做过」
   *   savedPapersBtn
   *       存档的卷子里是题号，点进去就跳到别的题
   *   favListBtn（页头的收藏列表）
   *       收藏列表每行都有「跳转」，等于换题入口
   *
   * 三样东西最终都通向同一个能力：**在考试期间离开当前这套题**。
   * 只禁前三个的话，后两条路照样能走。
   *
   * 这里不引用 PAPER_PRESETS：它定义在文件靠后的位置，
   * 而 applyMode 在启动时就会调用，那时 const 还在暂时性死区里，
   * 直接引用会抛 "Cannot access before initialization"。
   */
  /*
   * 专题栏整体禁用。
   *
   * 它是「换题」最直接的一条路，而且在题号上方、一眼就能看到，
   * 不禁的话学生第一反应就是去点它。
   */
  const topicBar = $('topicBar');
  if (topicBar) {
    topicBar.setAttribute('aria-disabled', state.mode === 'exam' ? 'true' : 'false');
    if (state.mode === 'exam') {
      topicBar.title = '正式考试期间不能切换专题';
    } else {
      syncPaperBar();
    }
  }

  const EXAM_LOCKED = [
    ['selfPaperBtn', '正式考试期间不能另开卷子'],
    ['mockPaperBtn', '正式考试期间不能另开卷子'],
    ['retryPaperBtn', '正式考试期间不能另开卷子'],
    ['savedPapersBtn', '正式考试期间不能载入其他卷子'],
    ['favListBtn', '正式考试期间不能切到其他题目'],
    /* 「学习」面板里有错题本和卷子存档，同样是跳出去的入口 */
    ['studyBtn', '正式考试期间不提供学习面板'],
    /* 「考试中心」的历史成绩里能展开看答案，等于提前知道解法 */
    ['myResultBtn', '正式考试期间不能查看其他考试成绩'],
    /*
     * 排行榜按用户要求也禁。
     *
     * 它本身不含当前这场考试的实时作答（只算历史累计），
     * 但考场上「能看别人多少分」本身就会分心，
     * 而且榜单里有「我」的高亮 —— 学生能从分数变化推测出
     * 刚才那次提交对总分的贡献。
     */
    ['rankBtn', '正式考试期间不能查看排行榜'],
    /*
     * 账号相关。徽标点开是账号详情（改昵称 / 改密码），
     * 「退出」会清掉会话、把人送回登录页 —— 考试正在计时，
     * 误触一下就得重新登录再找回状态，代价太大。
     */
    ['userBadge', '正式考试期间不能修改账号信息'],
    ['logoutBtn', '正式考试期间不能退出登录'],
    /*
     * 收藏：之前判断「只标记当前题、不妨碍」所以留着，但既然收藏列表
     * 已经禁用，点它也没有去处；而且已收藏状态会在榜单/列表里留下痕迹。
     * 一并禁掉，避免「有的禁了有的没禁」这种不一致。
     */
    ['favBtn', '正式考试期间不能收藏'],
    /*
     * 搜题框：会过滤当前列表 —— 虽然现在列表就是题单，
     * 但搜索结果会把「不在这一页」的题翻出来，等于在卷子里跳题。
     */
    ['qSearch', '正式考试期间不能搜索题目'],
    /*
     * 「全部 / 未做 / 已做」筛选。
     *
     * 题号下拉和上一题 / 下一题**不禁** —— 那是题单内的正常移动，
     * 考场上需要回头看、需要先做会做的。禁掉只会把人钉死在一道题上。
     *
     * 但筛选不同：它按「以前有没有做过」重组列表，
     * 那是在借用练习阶段的记录，考场上没有意义。
     */
    ['qFilter', '正式考试期间不能按状态筛选题目'],
  ];

  for (const [id, tip] of EXAM_LOCKED) {
    const b = $(id);
    if (!b) continue;

    /* 收藏列表按钮平时是 hidden 的，考试结束后要能恢复原样 */
    if (state.mode === 'exam') {
      b.disabled = true;
      b.title = tip;
      b.dataset.examLocked = '1';
    } else if (b.dataset.examLocked === '1') {
      delete b.dataset.examLocked;
      b.disabled = false;
      b.removeAttribute('title');
    }
  }

  /*
   * 题单内的移动永远放开：题号下拉、上一题、下一题。
   *
   * 这三个曾经也在禁用清单里，后来去掉了。但要显式复位一次 ——
   * 上一版在考试中把它们设成 disabled 并打了 examLocked 标记，
   * 如果用户没刷新页面就退出考试，那个灰态会一直留着。
   */
  for (const id of ['qSelect', 'prevBtn', 'nextBtn']) {
    const el = $(id);
    if (!el) continue;
    delete el.dataset.examLocked;
    el.disabled = false;
    el.removeAttribute('title');
  }

  /*
   * 考试期间**整块隐藏**提交历史。
   *
   * 那块面板里不只有记录，每条还能展开看完整源码、还有「回填到编辑器」
   * 按钮 —— 考试时翻出练习阶段写过的通过代码，直接回填就完事了。
   * 这一段把整条路堵死：
   *   · 卡片隐藏（看不到，也点不到）
   *   · 列表清空（DOM 里不留旧内容，开发者工具也翻不出）
   *
   * 服务端那边正式考试本来就会 403，但卷子没有服务端记录，
   * 只能靠这一层。离开考试时恢复并重新拉一次。
   */
  /*
   * stdout / stderr 两个区块在考试期间整块隐藏。
   *
   * 服务端考试模式只回 {index, passed, status, visible}，根本没有输出内容。
   * 留着两个空框（写着「(空)」）会让人以为「程序跑了但没输出」，
   * 实际是「不允许给你看」—— 这两种情况差别很大，别让人误判。
   */
  for (const id of ['stdoutLabel', 'stdout', 'stderrLabel', 'stderr']) {
    const el = $(id);
    if (el) el.hidden = isExamLike();
  }

  const historyCard = $('historyCard');
  if (historyCard) {
    const hidden = isExamLike();
    historyCard.hidden = hidden;

    if (hidden) {
      historyObserver?.disconnect();
      historySubmissionRequest++;
      const listEl = $('historyList');
      if (listEl) listEl.replaceChildren();
      const metric = $('historyMetric');
      if (metric) metric.textContent = '考试期间不提供提交历史';
    } else {
      scheduleHistory();
    }
  }

  /*
   * 考试限定的技术栈。
   *
   * 原来只做了「把下拉的值切成限定语言」—— 值切过去了，选项还是全的，
   * 学生随手就能选回 C++。要同时做两件事：
   *
   *   ① 把当前值切到限定语言（否则界面停在上一场留下的语言上）
   *   ② 把其它选项 **disabled**（切值只是初始状态，不是约束）
   *
   * 退出考试时全部恢复 —— 不禁用的话，考完试学生只剩一种语言可选。
   */
  const langSel = $('langSelect');
  if (langSel) {
    const locked = (effective === 'exam' && exam && exam.language) ? exam.language : '';

    for (const opt of Array.from(langSel.options)) {
      /*
       * 两个禁用来源要叠加，不能互相覆盖：
       *   · 工具链没就绪（渲染时打上的 data-not-ready）
       *   · 考试限定技术栈
       *
       * 原来只写 `opt.disabled = locked ? ... : false`，
       * 退考试时会把「C++ 还没下载完」的禁用一起解掉 ——
       * 学生选了一个跑不了的语言，点运行才知道。
       */
      const notReady = opt.dataset.notReady === '1';
      opt.disabled = notReady || (locked ? opt.value !== locked : false);
    }

    if (locked && langSel.value !== locked) {
      langSel.value = locked;
      /* 换语言要重载模板与提示 */
      syncLangUi();
    }
  }



  if (clockTimer) { clearInterval(clockTimer); clockTimer = null; }

  if (mode === 'exam' && exam) {
    const endsAt = exam.endsAt || (Date.now() + (exam.remainingMs || 0));

    /*
     * 倒计时提醒的「已提醒过」标记。
     *
     * 每档只提醒一次 —— tick 每秒跑一次，不加标记的话
     * 「剩 5 分钟」会连着播 sixty 遍。
     */
    const warned = new Set();

    const tick = () => {
      const left = endsAt - Date.now();
      ui.updateClock(left);

      /* 5 分钟、1 分钟各提醒一次；最后一秒由 finishExam 收尾 */
      const minutes = left / 60000;
      if (minutes <= 5 && minutes > 1 && !warned.has(5)) {
        warned.add(5);
        notify('exam.ending', {
          title: '考试剩余 5 分钟',
          body: '还没交卷的话，先把正在做的题提交一次。',
          key: 'ending-5',
          dedupeMs: 0,
        });
      }
      if (minutes <= 1 && minutes > 0 && !warned.has(1)) {
        warned.add(1);
        notify('exam.ending', {
          title: '考试剩余 1 分钟',
          body: '到点会自动交卷，未提交的答案不会计入。',
          key: 'ending-1',
          dedupeMs: 0,
        });
      }

      if (left <= 0) {
        /* 交卷请求失败后时钟会重启：5 秒内不再触发，避免每次 tick 都重复提交 */
        if (Date.now() - lastAutoSubmitAt < CONFIG.finishRetryMs) return;
        lastAutoSubmitAt = Date.now();
        clearInterval(clockTimer);
        clockTimer = null;
        finishExam(true);
      }
    };
    tick();
    clockTimer = setInterval(tick, 1000);
  } else {
    /*
     * 回到练习模式时恢复答案区与历史卡。
     *
     * 历史卡用 isExamLike() 判断，不能无条件设 false ——
     * 卷子期间 state.mode 是 'practice'，会走到这个 else 分支，
     * 无条件恢复的话，把上面刚藏好的历史又露出来了。
     */
    const historyCard = $('historyCard');
    if (historyCard) historyCard.hidden = isExamLike();

    const q = currentQuestion();
    // renderSolution 内部也有考试拦截，这里调用是安全的
    if (q) ui.renderSolution(q, state.solutions[solutionKey(q.id, currentLang())] || null);

  }
}

async function finishExam(auto = false) {
  if (state.mode !== 'exam' || finishingExam) return;
  finishingExam = true;

  if (clockTimer) { clearInterval(clockTimer); clockTimer = null; }
  stopExamPresence();
  guard.stop();
  /* 先等退出全屏完成再继续：否则失败后立刻重启监考时，迟到的 fullscreenchange 会被误记为退全屏 */
  await guard.exitFullscreen();
  try {
    // 学生交卷走 /exam/finish；/exam/end 是管理员提前收卷
    const result = await api.finishExam();
    const summary = result.summary;

    /*
     * 交卷成功进通知。
     *
     * 弹层里已经有成绩了，这里补的是「一条可回溯的记录」——
     * 交卷后页面会切回练习态，弹层一关就再也找不到「我刚才交了」的痕迹，
     * 通知中心里留一条能对上成绩单。
     */
    if (summary) {
      const got = Number(summary.totalScore ?? summary.score ?? 0);
      notify('exam.submitted', {
        title: '已交卷',
        body: Number.isFinite(got) ? `本次得分 ${got}` : '成绩已记录',
        key: 'submitted-' + Date.now(),
        dedupeMs: 0,
        tone: 'ok',
      });
    }

    if (summary) {
      ui.showExamSummary(summary, {
        // 刚交卷时整场可能还没结束，答案要等考试结束后才给
        answersVisible: false,
        titles: questionTitles(),
        onViewAnswer: viewAnswer,
      });
    }
    $('myResultBtn').hidden = false;

    /*
     * 交卷后要把题目列表也换回练习状态。
     *
     * 只调 applyMode 不够 —— 它改的是模式（专题栏、按钮禁用、考试条），
     * 但 state.questions 还是考试题单那几道，state.topic 还是虚拟的
     * `__exam__`。表现是：考试条消失了、专题栏变回 18 个，
     * 题目列表却还是刚才那 2 道题，题号写着「第 1 题 / 共 2 题」。
     *
     * 所以顺序是：先切模式（让 barTopics() 回到真实专题），
     * 再按一个有效专题重建列表。
     */
    /*
     * 先记下整场的结束时间。
     *
     * applyMode('practice', null) 会把 state.exam 清成 null，
     * 之后就拿不到 endsAt 了 —— 而下面的等待锁屏正要靠它。
     */
    const examEndsAt = Number(state.exam?.endsAt) || 0;

    applyMode('practice', null);

    /* 本场的通过记录到此为止，不该跟着回到练习态 */
    state.examSolved.clear();

    /*
     * 交卷后题库大概率**还没恢复** —— 这是正确行为。
     *
     * 「交卷」只表示我不再作答了，整场考试窗口还在（别人还在考）。
     * 服务端在这个窗口里继续只下发题单，否则已交卷的人能拿到完整
     * 题面，转手就能传答案。
     *
     * 所以这里重新拉一次：
     *   · 拉回来的题数明显变多 → 整场已经结束，正常回到练习态
     *   · 拉回来还是那几道   → 窗口未结束，保持题单，只提示一句
     */
    let stillScoped = false;
    try {
      const fresh = await api.getQuestions();
      if (Array.isArray(fresh) && fresh.length) {
        stillScoped = fresh.length === state.allQuestions.length
          && fresh.length <= 20;   // 题单规模，远小于题库总量
        state.allQuestions = fresh;
        state.offlineJudgeable = fresh.every(
          q => Array.isArray(q.tests) && q.tests.length,
        );
      }
    } catch { /* 拉不到就用旧的，别把交卷后的界面搞崩 */ }

    /*
     * 回到考试前看的那个专题；记不住就用第一个。
     *
     * `state.topic` 现在是 `__exam__`，不在 topics 里，
     * 直接传进去会被 loadTopic 的校验挡掉，列表不会刷新。
     */
    const backTo = state.topics.some(t => t.key === preExamTopic)
      ? preExamTopic
      : state.topics[0]?.key;

    if (backTo) loadTopic(backTo);

    /*
     * 整场还没结束 → 锁屏等着。
     *
     * applyMode 传的是 null（前端已回到练习态），所以那里不会锁；
     * 这里拿交卷前记下的 exam 补一次。endsAt 是整场的结束时间，
     * 不是「我这一场」的截止 —— 学生要等的是整场结束。
     */
    if (stillScoped && examEndsAt > Date.now()) {
      syncSubmitWait({
        endsAt: examEndsAt,
        mySubmittedAt: Date.now(),
      });
    }

    /*
     * 交卷提示要带上「题库什么时候恢复」。
     *
     * 不说的话，学生交完卷发现题目还是那几道，会以为界面卡住了 ——
     * 而实际上是服务端故意收窄的，等整场考完就正常了。
     */
    ui.setStatus(
      (auto ? '考试时间到，已自动交卷' : '已交卷')
      + ` · ${summary ? summary.score + ' / ' + summary.total + ' 分' : ''}`
      + (stillScoped ? ' · 题库将在本次考试结束后恢复' : ''),
      'ok'
    );
    await detectServer();
  } catch (err) {
    ui.setStatus('交卷失败：' + (err.message || err), 'bad');
    if (err?.status === 409) {
      /*
       * 服务端已经不在考试中（老师收卷、时间到或已交过卷）：
       * 直接按服务端最新模式恢复，不能把界面重新按考试态拉回来反复重试。
       */
      try { await syncServerMode(await api.getMode()); return; } catch { /* 模式也拿不到时按下方恢复界面 */ }
    }
    const wasEntered = $('examLock')?.dataset.entered === '1';
    /*
     * 交卷前已经停掉了监考拦截（粘贴/切屏检测），失败后要补回来，不能让学生借一次失败脱离监考。
     * 必须在 applyMode 之前恢复：applyMode 里的 updateExamCta 会按 guard.active 判断
     * 是否「已进入考试」，顺序反了按钮会退化成「进入考试」。
     */
    if (wasEntered && state.mode === 'exam' && state.exam && !guard.active) {
      guard.start(state.exam.id + ':' + (state.user?.id || ''));
    }
    // 交卷失败要把时钟恢复，否则界面停在"没有倒计时"的状态却仍是考试模式
    applyMode('exam', state.exam);
    if (auto) {
      ui.setStatus('自动交卷失败：' + (err.message || err) + '，5 秒后重试', 'bad');
    }
  } finally {
    finishingExam = false;
  }
}

/* 页头的「开始考试」入口已移除：下发考试统一在 /admin.html 的「发布考试」里做，
 * 支持排期、按题勾选、列表管理，比这里那个只能「立即开始、全专题」的小表单完整。 */

/**
 * 状态条右侧那颗按钮的文案。
 *
 * 判据是「服务端认为你在考试中」，不是「全屏开着」。
 *
 * 原来用的是 `guard.active`（全屏 + 拦截是否已开启）——
 * 但刷新页面必然丢掉全屏，于是按钮又变回「进入考试」，
 * 而横幅上「剩余 33:55」还在走。学生看到的是
 * 「我已经在考试里了，为什么让我再进一次」。
 *
 * 全屏能不能开是浏览器的限制（必须由用户手势触发），
 * 和「在不在考试中」是两件事，不该用同一个变量表达。
 */
function updateExamCta() {
  const btn = $('examEndBtn');
  if (!btn) return;

  const inExam = state.mode === 'exam';

  /*
   * 「已进入」才算交卷。
   *
   * 只按 state.mode 判断的话，考试一发布按钮就直接写「交卷」——
   * 而学生还没点「进入考试」、没开全屏、粘贴拦截也没生效，
   * 点一下等于在无监管的状态下交卷。
   *
   * 两个条件都要：在考试中 **且** 已经点过进入。
   */
  showStrikes(inExam ? state.exam.myConduct : null);
  const entered = inExam && guard.active && $('examLock').dataset.entered === '1';

  btn.textContent = entered ? '交卷' : '进入考试';
  btn.classList.toggle('judge', !entered);

  /*
   * 未进入时点它要能真正把人送进考试：走 enterExam，
   * 而不是像已进入那样弹交卷确认框。
   */
  btn.dataset.entered = entered ? '1' : '0';

  /*
   * 先记下「之前拦截是否开着」，再补开。
   *
   * 顺序不能反：start() 之后 guard.active 一定是 true，
   * 那时再判断「要不要提示未全屏」就永远判不出来。
   */
  const wasGuarded = guard.active;

  /*
   * 考试中但拦截没开（刷新过）→ 补上。
   *
   * 不补的话，刷新一次就能绕过粘贴拦截和切屏检测，
   * 而「交卷」按钮还在 —— 学生以为自己仍在监考状态下。
   *
   * 全屏补不了（必须用户手势），所以只恢复事件拦截。
   */
  if (inExam && !wasGuarded) guard.start(state.exam?.id+':'+state.user?.id);

  /* 全屏被刷新打断时给出提示，但不改变「交卷」这个主文案 */
  if (inExam && !wasGuarded) {
    btn.title = '刷新后全屏已退出，建议重新进入全屏继续监考';
  } else {
    btn.removeAttribute('title');
  }
}

/**
 * 进入考试：借这次点击拿到全屏权限，然后开启禁粘贴与切屏检测。
 * 全屏必须由用户手势触发，所以只能绑在按钮上，不能页面一加载就调。
 */
async function enterExam() {
  if (state.mode !== 'exam' || !state.exam) {
    ui.setStatus('当前没有进行中的考试', '');
    return;
  }

  const full = await guard.enterFullscreen();
  guard.start(state.exam?.id+':'+state.user?.id);

  const lock = $('examLock');
  if (lock) {
    lock.dataset.entered = '1';
    lock.hidden = true;
  }
  updateExamCta();
  examPresence?.push?.();

  const screenText = examScreen?.sharing ? '界面投屏已开启' : '请点击「开启投屏」共享屏幕，监考端才能看到你的界面';
  ui.setStatus(
    (full
      ? '考试已开始，请勿切换窗口或退出全屏'
      : '考试已开始（浏览器未允许全屏，切屏检测仍生效）') + '；' + screenText,
    full ? 'ok' : ''
  );
}

/**
 * 打开交卷确认弹层。
 *
 * 原来是 `window.confirm('确认交卷？')` —— 一行字，既说不清还剩多少时间，
 * 也看不出还有几道题没通过。学生点「确定」时其实什么都没核对，
 * 只是被问了一次「你确定吗」，问十次也一样。
 *
 * 现在把能确定的信息都摆出来，再让人决定。
 */
function openSubmitModal() {
  const modal = $('submitModal');
  const list = $('submitList');
  if (!modal || !list) return;
  /* 上一次交卷失败后按钮可能被禁用，重新打开必须恢复可点，否则无法重试交卷 */
  const submitBtn = $('submitNow');
  if (submitBtn) submitBtn.disabled = false;

  const total = state.questions.length;
  const passed = state.questions.filter(q => state.examSolved.has(q.id)).length;
  const left = total - passed;

  const clock = ($('examClock')?.textContent || '').trim();

  list.replaceChildren();
  const row = (label, value) => {
    const dt = document.createElement('dt');
    dt.textContent = label;
    const dd = document.createElement('dd');
    dd.textContent = value || '—';
    list.append(dt, dd);
  };

  /*
   * 分数只按「全部测试点通过」的题累加。
   *
   * 判题的 `score` 是按通过率折算的（passed / total × 满分），
   * 部分通过也有分。但前端不知道每道题过了几个测试点 ——
   * 那个数据在服务端，只在提交响应里出现过一次，没有存下来。
   *
   * 所以这里给的是**下限**：确定拿到的分。标了「已通过可得」，
   * 不写「当前得分」，免得学生以为部分通过的分被吞了。
   */
  let fullScore = 0;
  let gotScore = 0;
  for (const q of state.questions) {
    const s = Number(q.score) || 0;
    fullScore += s;
    if (state.examSolved.has(q.id)) gotScore += s;
  }

  row('考试', state.exam?.title || '本次考试');
  row('剩余时间', clock || '不限时');
  row('题目总数', `${total} 题`);
  row('已通过', `${passed} 题`);
  row('未通过', `${left} 题`);
  row('试卷总分', `${fullScore} 分`);
  row('已通过可得', `${gotScore} 分`);

  /*
   * 提示只在不该交卷时出现。
   *
   * 还剩很多题没过时劝一句；全过了就不啰嗦 ——
   * 那种情况本来就要交，多一句话只会让人觉得在拖延。
   */
  const warn = $('submitWarn');
  if (warn) {
    if (left > 0 && total > 0) {
      warn.hidden = false;
      /*
       * 分数一起说，比只说题数更有分量。
       *
       * 「还有 2 道题未通过」听起来像提醒；
       * 「还有 45 分没拿到」会让人真的停下来看一眼。
       */
      warn.textContent = `还有 ${left} 道题未通过（合计 ${fullScore - gotScore} 分），`
        + '交卷后不能继续作答。';
    } else {
      warn.hidden = true;
      warn.textContent = '';
    }
  }

  modal.hidden = false;
  $('submitNow')?.focus();
}

function closeSubmitModal() {
  const modal = $('submitModal');
  if (!modal) return;
  modal.hidden = true;
  $('examEndBtn')?.focus();
}

$('submitClose')?.addEventListener('click', closeSubmitModal);
$('submitCancel')?.addEventListener('click', closeSubmitModal);

$('submitModal')?.addEventListener('click', e => {
  /* 点遮罩关闭，点面板内部不关 */
  if (e.target === $('submitModal')) closeSubmitModal();
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('submitModal') && !$('submitModal').hidden) {
    closeSubmitModal();
  }
});

$('submitNow')?.addEventListener('click', async () => {
  const btn = $('submitNow');
  if (btn) btn.disabled = true;

  closeSubmitModal();
  try {
    await finishExam(false);
  } finally {
    /* 交卷失败要恢复按钮，否则网络抖动一次就再也点不了「确认交卷」 */
    if (btn) btn.disabled = false;
  }
});

/*
 * 考试期间「点一下就补全屏」。
 *
 * 全屏状态会被这些事打断：刷新页面、按 Esc、切换窗口后被浏览器撤销。
 * 而 `requestFullscreen()` 必须由**用户手势**触发 —— 页面加载完不能自己调。
 *
 * 所以退一步：只要有考试在进行且当前不在全屏，**下一次点击**就顺手把
 * 全屏要回来。学生点「运行」、点题号、点什么都可以，他不需要知道
 * 自己被悄悄拉回了全屏。
 *
 * 挂在捕获阶段：先于业务逻辑拿到这次手势，避免被 preventDefault 掉。
 * **不拦默认行为** —— 补全屏是附加动作，不能影响学生本来要点的东西。
 */
let fsRetryArmAt = 0;

function armFullscreenRetry() {
  document.addEventListener('click', async () => {
    if (!isExamLike()) return;
    if (document.fullscreenElement) return;
    if (!guard.active) return;

    /*
     * 冷却 3 秒。
     *
     * 浏览器拒绝全屏时（用户拒绝、策略限制），不加冷却会变成
     * 「每点一下弹一次提示」，把界面刷满。
     */
    if (Date.now() - fsRetryArmAt < CONFIG.fullscreenRetryArmMs) return;
    fsRetryArmAt = Date.now();

    await guard.enterFullscreen();
  }, true);
}

armFullscreenRetry();

$('examScreenBtn')?.addEventListener('click', () => {
  if (!isExamLike() || state.mode !== 'exam') return;
  startExamScreen().catch(() => null);
});

$('examEndBtn').addEventListener('click', () => {
  // 同一个按钮两种职责：还没进考试时负责「进入」，进去之后才是「交卷」
  if ($('examEndBtn').dataset.entered === '1') openSubmitModal();
  else enterExam();
});

/* ---------------- 成绩 ---------------- */

/** 题目 id → 标题，成绩单里显示用。 */
function questionTitles() {
  const m = {};
  for (const q of state.allQuestions) m[q.id] = q.title;
  return m;
}

/**
 * 从成绩单跳到某题并展开参考答案（仅考试结束后可用）。
 *
 * 这里有两处容易「看起来没反应」：
 *   1. 成绩单还挂在页面顶部，滚到顶只是又看了一遍成绩单；
 *   2. 答案若已缓存，toggle 监听器会直接 return，内容不重新渲染。
 */
async function viewAnswer(questionId) {
  const target = state.allQuestions.find(q => q.id === questionId);
  if (!target) return;

  if (target.topic !== state.topic) loadTopic(target.topic);
  const index = state.questions.findIndex(q => q.id === questionId);
  if (index >= 0) loadQuestion(index);

  // 成绩单收起来，把位置让给题面
  $('examHub').hidden = true;

  const question = currentQuestion();
  const box = $('solutionBox');
  if (box && question && question.id === questionId) {
    box.open = true;
    // 按当前语言取；缓存按「题目 + 语言」存，不会串味
    await loadSolution(question, currentLang());
  }

  // 滚到题面本身。桌面是左栏，移动端在上方；滚到页面顶部只会看到专题栏
  const card = document.querySelector('.q-card');
  if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/** 每页显示多少场。 */
const HISTORY_PAGE_SIZE = 10;

/** 显示某一场的详情。 */
async function showExamDetail(examId) {
  const data = await api.getExamResult(examId);
  if (!data || !data.hasResult) {
    ui.setStatus('没有找到这场考试的成绩', '');
    return;
  }
  const title = data.summary.title || '考试成绩';
  ui.showExamSummary(data.summary, {
    // 从考试中心进来，就画在顶部那张卡里，别扔到页面中部的判题结果区
    container: 'examHub',
    answersVisible: !!data.answersVisible,
    titles: questionTitles(),
    onViewAnswer: viewAnswer,
    onBack: () => openExamHub(1),
    onExport: () => api.exportMyResult(examId, `成绩_${title}.csv`),
  });
  if (data.report) {
    $('examHub').append(learningReport(data.report, {
      onPractice(id) {
        $('examHub').hidden = true;
        jumpToQuestion(id);
      },
    }));
  }
  $('examHub').scrollIntoView({ behavior: 'smooth', block: 'start' });
  ui.setStatus(
    data.examStatus === 'ended'
      ? '考试已结束，可查看答案与自己当时写的代码'
      : '考试仍在进行，结束后才能查看答案与代码',
    ''
  );
}

/** 只显示历史列表，可分页。 */
async function loadExamList(page = 1) {
  try {
    const data = await api.getExamHistory(page, HISTORY_PAGE_SIZE);
    if (!data || !data.total) {
      ui.setStatus('还没有考试记录', '');
      return;
    }
    ui.showExamHistory(
      data,
      id => showExamDetail(id).catch(err => ui.setStatus('读取成绩失败：' + (err.message || err), 'bad')),
      p => loadExamList(p),
      ''
    );
    ui.setStatus('', '');
  } catch (err) {
    ui.setStatus('读取考试记录失败：' + (err.message || err), 'bad');
  }
}

/**
 * 考试中心：进行中的考试（可直接进入）+ 历史记录。
 * 学生唯一需要记住的入口。
 */
let hubRequest = 0;
async function openExamHub(page = 1) {
  const request = ++hubRequest;
  const panel = $('examHub');
  $('studyPanel').hidden = true;
  panel.hidden = false;
  const finish = pending(panel, 'cards');
  try {
    const [current, history] = await Promise.all([
      api.getMode().catch(() => null),
      api.getExamHistory(page, HISTORY_PAGE_SIZE).catch(() => null),
    ]);
    if (request !== hubRequest || panel.hidden) return;
    if (!current && !history) throw new Error('服务暂不可用');
    if (current?.mode === 'exam' && state.user?.role !== 'admin' && current.exam?.id !== state.exam?.id) {
      await syncServerMode(current);
    }
    if (request !== hubRequest || panel.hidden) return;
    finish();
    ui.showExamHub({ current, history }, {
      onEnter(exam) {
        // 已经在考试里就直接把人送回答题区
        if (state.mode === 'exam' && guard.active) {
          ui.setStatus('已在考试中，答题区在上方', '');
          return;
        }
        if (state.mode !== 'exam') applyMode('exam', exam);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        // 点「进入考试」这一次点击本身就是用户手势，可以直接全屏，
        // 不必再弹一层锁屏让人点第二次
        enterExam();
      },
      onPick: id => showExamDetail(id).catch(err =>
        ui.setStatus('读取成绩失败：' + (err.message || err), 'bad')),
      onPage: p => openExamHub(p),
      onClose: () => { $('examHub').hidden = true; },
    });

    // 内容在页面顶部，滚过去，避免"点了没反应"
    $('examHub').scrollIntoView({ behavior: 'smooth', block: 'start' });
    ui.setStatus('', '');
  } catch (err) {
    if (request === hubRequest) retryMessage(panel, '读取考试信息失败', () => openExamHub(page));
  } finally {
    finish();
  }
}

/** 兼容旧调用点（交卷后的「我的成绩」）。 */
async function loadMyResult() {
  await openExamHub(1);
}

/* ---------------- 学习面板：错题本 / 每日一题 / 打卡 ---------------- */

/** 记住上次看的页签，再次打开时回到同一页。 */
let studyTab = 'mistakes';

/** 跳到某道题（不展开答案，错题本是用来重做的）。 */
function jumpToQuestion(id) {
  const target = state.allQuestions.find(q => q.id === id);
  if (!target) return;

  if (target.topic !== state.topic) loadTopic(target.topic);
  const index = state.questions.findIndex(q => q.id === id);
  if (index >= 0) loadQuestion(index);

  $('studyPanel').hidden = true;
  $('examHub').hidden = true;
  const card = document.querySelector('.q-card');
  if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/**
 * 推荐下一题。
 *
 * 顺序：掌握度最低的专题里、还没通过的第一道题。
 * 不推已经 AC 的题——那对学习没有意义，只会让人重复刷简单题。
 */
function pickRecommendation() {
  const todo = state.allQuestions.filter(q => !state.solved.has(q.id));
  if (!todo.length) return null;

  const stats = topicStats();
  const ranked = [...state.topics].sort((a, b) => {
    const sa = stats[a.key] || { total: 1, solved: 0 };
    const sb = stats[b.key] || { total: 1, solved: 0 };
    return (sa.solved / (sa.total || 1)) - (sb.solved / (sb.total || 1));
  });

  for (const t of ranked) {
    const hit = todo.find(q => q.topic === t.key);
    if (hit) return hit;
  }
  return todo[0];
}

/**
 * 打开学习面板。三个页签各自懒加载数据：
 * 只有切到那一页才发请求，避免每次点「学习」都打三个接口。
 */
async function openStudy(tab = studyTab) {
  studyTab = tab;

  // 与考试中心互斥：两个面板都在页面顶部，同时展开会挤成一坨
  $('examHub').hidden = true;

  ui.showStudyPanel(tab, {
    onTab: next => { openStudy(next).catch(() => {}); },
    onClose: () => { $('studyPanel').hidden = true; },
  });

  const body = $('studyBody');
  const finish = pending(body, tab === 'daily' ? 'article' : 'rows');
  try {
    if (tab === 'assignments') {
      await renderMyAssignments();
    } else if (tab === 'mistakes') {
      const data = await api.getMistakes();
      if (body !== $('studyBody')) return;
      if (Array.isArray(data?.reviews)) {
        ui.renderReviews(data.reviews, {
          reasons: data.reasons || {},
          onPick: jumpToQuestion,
          async onReason(id, reason) {
            try {
              return await api.saveReviewReason(id, reason);
            } catch (error) {
              ui.setStatus('保存错因失败：' + error.message, 'bad');
              throw error;
            }
          },
        });
      } else {
        ui.renderMistakes((data && data.mistakes) || [], {
          titles: questionTitles(),
          onPick: jumpToQuestion,
          recommend: pickRecommendation(),
        });
      }
    } else if (tab === 'daily') {
      const data = await api.getDaily();
      if (body !== $('studyBody')) return;
      ui.renderDaily(data || {}, { onPick: jumpToQuestion });
    } else {
      const data = await api.getHeatmap();
      if (body !== $('studyBody')) return;
      ui.renderHeatmap((data && data.days) || [], (data && data.summary) || null);
    }
    ui.setStatus('', '');
  } catch (err) {
    retryMessage(body, '读取学习数据失败', () => openStudy(tab));
  } finally {
    finish();
  }
  if (body !== $('studyBody') || $('studyPanel').hidden) return;
  $('studyPanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

$('studyBtn').addEventListener('click', () => { openStudy().catch(() => {}); });

$('myResultBtn').addEventListener('click', loadMyResult);

/* ---------------- 我的收藏 ---------------- */

/**
 * 跳转到某道题。
 *
 * 收藏的题可能不在当前专题里，所以要**先切专题再定位下标** ——
 * 直接 loadQuestion(下标) 会跳到别的题上，因为下标是按当前列表算的。
 */
function gotoQuestion(qid) {
  const target = state.allQuestions.find(q => q.id === qid);
  if (!target) {
    ui.setStatus('这道题在题库里找不到了', 'bad');
    return;
  }

  // 卷子期间要先退出卷子，否则列表是卷子的，找不到这道题
  if (state.paperActive || state.selfPaper) {
    state.paperActive = false;
    state.selfPaper = null;
    syncPaperBar();
  }

  if (state.topic !== target.topic) {
    loadTopic(target.topic);
  }

  const idx = state.questions.findIndex(q => q.id === qid);
  if (idx < 0) {
    ui.setStatus('这道题不在当前列表里', 'warn');
    return;
  }
  loadQuestion(idx);
}

$('favListBtn')?.addEventListener('click', async () => {
  const box = $('favList');
  if (!box) return;

  box.hidden = false;
  const box2 = $('flItems');
  const hint = $('flHint');
  box2.replaceChildren();
  hint.textContent = '读取中…';

  try {
    // 用本地缓存，切题时已经维护好了，不用再请求一次
    const ids = [...state.favorites];
    if (!ids.length) {
      hint.textContent = '';
      const empty = document.createElement('p');
      empty.className = 'fl-empty';
      empty.textContent = '还没有收藏。做题时点题号旁的「收藏」即可加入。';
      box2.append(empty);
      return;
    }

    const byId = new Map(state.allQuestions.map(q => [q.id, q]));
    const items = ids.map(id => byId.get(id)).filter(Boolean);

    hint.textContent = `共 ${items.length} 道，点一行直接跳到那道题`;

    for (const q of items) {
      const li = document.createElement('li');

      const idEl = document.createElement('span');
      idEl.className = 'fl-id';
      idEl.textContent = questionCode(q.id);

      const name = document.createElement('span');
      name.className = 'pp-name';
      name.textContent = q.title;

      const lv = document.createElement('span');
      lv.className = 'pp-lv';
      lv.dataset.lv = q.level || '';
      markDifficulty(lv, q);

      const go = document.createElement('button');
      go.type = 'button';
      go.className = 'tiny';
      go.textContent = '跳转';
      go.addEventListener('click', () => {
        box.hidden = true;
        gotoQuestion(q.id);
      });

      const un = document.createElement('button');
      un.type = 'button';
      un.className = 'tiny';
      un.textContent = '取消收藏';
      un.addEventListener('click', async () => {
        try {
          const r = await api.toggleFavorite(q.id);
          if (!r?.favorited) state.favorites.delete(q.id);
          li.remove();
          if (!box2.children.length) {
            const empty = document.createElement('p');
            empty.className = 'fl-empty';
            empty.textContent = '收藏已清空。';
            box2.append(empty);
          }
        } catch (err) {
          ui.setStatus('操作失败：' + (err?.message || '未知错误'), 'bad');
        }
      });

      li.append(idEl, name, lv, go, un);
      box2.append(li);
    }
  } catch (err) {
    hint.textContent = '读取失败：' + (err?.message || '未知错误');
  }
});

$('flClose')?.addEventListener('click', () => { $('favList').hidden = true; });

/* ---------------- 排行榜 ---------------- */

/** 前三名的名次徽标颜色，其余用默认灰底。 */
const RANK_CLASS = ['is-gold', 'is-silver', 'is-bronze'];

/** 当前排行榜范围：空字符串 = 全部，否则是班级 id。 */
let rankScope = '';
/** 可选的范围（全部 + 各个班），打开弹层时由服务端返回填充。 */
let rankScopes = [];

/**
 * 画范围切换控件。
 *
 * 两种形态，按身份分：
 *
 *   学生    胶囊 tab：全部 + 自己所在的班（通常一两个）
 *   管理员   「全部」按钮 + 一个下拉 —— 班太多时一排 tab 会溢出，
 *            下拉不占宽度，而且「默认全部、想查哪个班再选」更顺
 *
 * 管理员能看到所有班，但默认停在「全部」。
 */
function paintRankScope() {
  const bar = $('rkScope');
  if (!bar) return;

  bar.replaceChildren();

  const isAdmin = state.user?.role === 'admin';

  /* 无论哪种形态，「全部」都是第一个按钮 */
  const allBtn = document.createElement('button');
  allBtn.type = 'button';
  allBtn.className = 'rk-scope-tab' + (rankScope === '' ? ' is-on' : '');
  allBtn.textContent = '全部';
  allBtn.addEventListener('click', () => {
    if (rankScope === '') return;
    rankScope = '';
    paintRankScope();
    loadRank();
  });
  bar.append(allBtn);

  if (!rankScopes.length) {
    bar.hidden = true;
    return;
  }

  bar.hidden = false;

  if (isAdmin) {
    /* 下拉：占位项提示「默认看全部」 */
    const sel = document.createElement('select');
    sel.className = 'rk-scope-select';
    sel.setAttribute('aria-label', '选择班级');

    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = '按班级筛选…';
    sel.append(placeholder);

    for (const c of rankScopes) {
      const opt = document.createElement('option');
      opt.value = c.id;
      opt.textContent = c.name;
      sel.append(opt);
    }

    sel.value = rankScope || '';
    sel.addEventListener('change', () => {
      rankScope = sel.value;
      /*
       * 重画一次 —— 要让「全部」按钮的选中态跟着变：
       * 选了班级，「全部」要去掉高亮；选回占位项（空）则恢复高亮。
       * select 自身的值在重画时会按 rankScope 恢复，不会跳。
       */
      paintRankScope();
      loadRank();
    });

    bar.append(sel);
    return;
  }

  /* 学生：每个可看的班一个 tab */
  for (const c of rankScopes) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'rk-scope-tab' + (rankScope === c.id ? ' is-on' : '');
    btn.textContent = c.name;
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', rankScope === c.id ? 'true' : 'false');
    btn.addEventListener('click', () => {
      if (rankScope === c.id) return;
      rankScope = c.id;
      paintRankScope();
      loadRank();
    });

    bar.append(btn);
  }
}

/** 按当前范围拉数据并渲染。 */
let rankRequest = 0;
async function loadRank() {
  const tbody = $('rkRows');
  const hint = $('rkHint');
  if (!tbody) return;

  tbody.replaceChildren();
  hint.hidden = false;
  hint.textContent = '读取中…';

  const request = ++rankRequest;
  const finish = pending(hint);
  try {
    const data = await api.getLeaderboard(50, rankScope);
    if (request !== rankRequest) return;
    const rows = Array.isArray(data?.rows) ? data.rows : [];
    const sc = data?.scoring || {};

    /* 服务端返回的可选范围每次都刷新 —— 班级可能刚建/刚加人 */
    if (Array.isArray(data?.visibleClasses)) {
      rankScopes = data.visibleClasses;
      paintRankScope();
    }

    const titleEl = $('rkTitle');
    if (titleEl) {
      const scopeName = rankScope
        ? (data.className || '班级')
        : '全部';
      titleEl.textContent = `排行榜 · ${scopeName} · ${data.totalUsers} 人参与`;
    }

    if (!rows.length) {
      hint.textContent = rankScope
        ? '这个班还没有人提交过。'
        : '还没有人提交过，先做一道题吧。';
      return;
    }

    hint.textContent = '';
    hint.hidden = true;

    const table = document.querySelector('.rk-table');
    if (table) table.removeAttribute('title');

    rankRows = rows;
    rankMyId = state.user?.id || '';
    setRankHeadHints(sc);
    paintRankRows();
  } catch (err) {
    if (request === rankRequest) retryMessage(hint, '读取排行榜失败', loadRank);
  } finally {
    finish();
  }
}

$('rankBtn')?.addEventListener('click', () => {
  const box = $('rankBoard');
  if (!box) return;

  box.hidden = false;
  /* 数据加载和范围 tab 都交给 loadRank，这里只负责把弹层打开 */
  loadRank();
});

/**
 * 画排行榜的行。
 *
 * 数据一次拉全（最多 200 条），排序在客户端做 ——
 * 点一次表头就发一次请求太浪费，而且排序是纯本地计算，毫秒级。
 */
function paintRankRows() {
  const tbody = $('rkRows');
  if (!tbody) return;

  tbody.replaceChildren();

  const rows = sortRankRows(rankRows);
  const myId = rankMyId;

  for (const r of rows) {
    const tr = document.createElement('tr');
    if (myId && r.userId === myId) tr.classList.add('is-me');

    const tdRank = document.createElement('td');
    const rank = document.createElement('span');
    rank.className = 'rk-rank';
    if (r.rank <= 3) rank.classList.add(RANK_CLASS[r.rank - 1]);
    rank.textContent = String(r.rank);
    tdRank.append(rank);

    const tdName = document.createElement('td');
    /* 榜单显示昵称；昵称缺失时回退用户名，老数据不会出现空白 */
    tdName.textContent = r.nickname || r.username;
    if (myId && r.userId === myId) {
      const tag = document.createElement('span');
      tag.className = 'rk-me-tag';
      tag.textContent = '我';
      tdName.append(tag);
    }

    const num = (v, cls) => {
      const td = document.createElement('td');
      td.className = cls;
      td.textContent = String(v ?? 0);
      return td;
    };

    /*
     * 打卡：把「几天 × 每日分」摆出来。
     *
     * 只显示一个 4 分看不出是怎么来的 —— 是 2 天还是 1 天，
     * 上限有没有触顶，都不清楚。
     */
    const activeTd = num(r.activeScore, 'rk-c-num');
    if (r.activeDays > 0) {
      activeTd.title = `活跃 ${r.activeDays} 天 × 每日分 = ${r.activeScore}`;
    } else {
      activeTd.title = '最近窗口内没有活跃记录';
    }

    /* 考试分：鼠标悬停显示「原始分 × 折扣」，避免看着比预期少一截 */
    const examTd = num(r.examScore, 'rk-c-num');
    examTd.title = r.examRaw > 0
      ? `考试原始 ${r.examRaw} 分 × 0.5 = ${r.examScore}（${r.examCount} 场）`
      : '没有已结束的考试记录';

    /*
     * 做题分已包含「通过奖励」，悬停时拆开说明 ——
     * 学生看到数字变大了，得知道多出来的是哪一部分。
     */
    const practiceTd = num(r.practiceScore, 'rk-c-num');
    const parts = [];
    if (r.practiceRaw > 0) parts.push(`原始得分 ${r.practiceRaw}`);
    if (r.weightedScore > r.practiceRaw) parts.push(`难度加权 +${r.weightedScore - r.practiceRaw}`);
    if (r.solvedBonus > 0) parts.push(`通过 ${r.solvedCount} 题 +${r.solvedBonus}`);
    if (parts.length) practiceTd.title = parts.join('，');

    /*
     * 总分挂一个算式，悬停就能核对。
     *
     * 「做题 73 + 打卡 4 + 考试 0 = 77」摆出来，比让人自己加更省事 ——
     * 之前做题列把「通过奖励」算在里面，屏幕上看着 58 + 4 + 0 却等于 77，
     * 第一反应是「算错了」。算式写在 title 里能省掉这次怀疑。
     */
    const totalTd = num(r.total, 'rk-c-num rk-c-total');
    totalTd.title = `做题 ${r.practiceScore} + 打卡 ${r.activeScore} + 考试 ${r.examScore} = ${r.total}`;

    tr.append(
      tdRank,
      tdName,
      practiceTd,
      activeTd,
      examTd,
      totalTd,
    );
    tbody.append(tr);
  }

  // 排序列加箭头，让人知道当前按什么排、是升还是降
  document.querySelectorAll('.rk-table th[data-sort]').forEach(th => {
    const on = th.dataset.sort === rankSort.key;
    th.classList.toggle('is-sorted', on);
    th.dataset.dir = on ? rankSort.dir : '';
  });
}

/**
 * 给每列表头设各自的说明。
 *
 * 之前整段规则挂在 `<table title>` 上，四个没有自己 title 的单元格
 * 全都显示同一段话。现在每列只讲自己 —— 悬停哪列看到哪列的算法。
 *
 * 文案里带上了服务端返回的系数，改配置后不用同步改前端。
 */
function setRankHeadHints(sc = {}) {
  const setHint = (key, text) => {
    const th = document.querySelector(`.rk-table th[data-sort="${key}"]`);
    if (th) th.title = text;
  };

  /*
   * 名次不可排序，但需要说明它是怎么来的 ——
   * 否则「同分同名次」这件事看不出来，会以为第 4 名之后编号错了。
   */
  const rankTh = document.querySelector('.rk-table th.rk-c-rank');
  if (rankTh) {
    rankTh.title = '按总分从高到低排，同分同名次（所以会出现两个第 4 名）';
  }

  setHint('name', '按用户名排序，点击切换升序 / 降序');

  setHint('practice', [
    '做题分',
    '每个专题里每道题取历史最高分',
    '× 难度系数（简单 1 / 中等 1.3 / 困难 1.7）',
    `+ 通过一题 ${sc.perSolved ?? 5} 分`,
  ].join('\n'));

  setHint('active', [
    '打卡分',
    `活跃一天 ${sc.perActiveDay ?? 2} 分，上限 ${sc.activeDayCap ?? 100}`,
    `只算最近 ${sc.activeWindowDays ?? 50} 天（上限 ÷ 每日分）`,
    '同一天多次提交只算一天，按你的本地时区划分',
  ].join('\n'));

  setHint('exam', [
    '考试分',
    '正式考试里「全部测试点通过」的题，按题目分值累加',
    `× ${sc.examFactor ?? 0.5}（同一道题在做题分里已经算过，不重复满分）`,
    `上限 ${sc.examCap ?? 50}，进行中的考试不计入`,
  ].join('\n'));

  setHint('total', '做题 + 打卡 + 考试，点击切换排序方向');
}

/** 当前排序：key 是列名，dir 是 asc / desc。默认按总分降序。 */
let rankSort = { key: 'total', dir: 'desc' };

/** 最近一次拉到的行数据，排序时重绘。 */
let rankRows = [];
let rankMyId = '';

/*
 * 各列的取值函数。
 *
 * 没有 rank —— 名次是按总分排出来的，再给一个「按名次排序」
 * 和「按总分排序」完全等价，摆两个入口只是让人犹豫点哪个。
 */
const RANK_VALUE = {
  name: r => r.nickname || r.username || '',
  practice: r => r.practiceScore,
  active: r => r.activeScore,
  exam: r => r.examScore,
  total: r => r.total,
};

function sortRankRows(rows) {
  const get = RANK_VALUE[rankSort.key] || (r => r.total);
  const dir = rankSort.dir === 'asc' ? 1 : -1;

  return rows.slice().sort((a, b) => {
    const va = get(a);
    const vb = get(b);

    /* 用户名按中文/字母比较，其余按数值 */
    if (typeof va === 'string' || typeof vb === 'string') {
      return dir * String(va).localeCompare(String(vb), 'zh-Hans-CN');
    }

    /*
     * 相等时回落到总分降序，再回落用户名 ——
     * 否则同分的人每次点击顺序都变，看起来像在乱跳。
     */
    if (va !== vb) return dir * (va - vb);
    if (a.total !== b.total) return b.total - a.total;
    /* 同分回落用昵称，和界面显示一致 */
    return String(a.nickname || a.username)
      .localeCompare(String(b.nickname || b.username), 'zh-Hans-CN');
  });
}

/* 表头点击：同列切换升降序，换列时用该列的「更合理」默认方向 */
document.querySelectorAll('.rk-table th[data-sort]').forEach(th => {
  th.addEventListener('click', () => {
    const key = th.dataset.sort;
    if (!key) return;

    if (rankSort.key === key) {
      rankSort.dir = rankSort.dir === 'asc' ? 'desc' : 'asc';
    } else {
      /*
       * 换列时的默认方向：
       *   · 用户名 → 升序（A 在前才符合直觉）
       *   · 各项分数 → 降序（分高的在前，这才是想看的）
       */
      rankSort.key = key;
      rankSort.dir = key === 'name' ? 'asc' : 'desc';
    }

    paintRankRows();
  });
});

$('rkClose')?.addEventListener('click', () => { $('rankBoard').hidden = true; });

// 考试中心里弹出的锁屏卡片上的按钮，走同一套进入流程
$('examEnterBtn').addEventListener('click', enterExam);

/* ---------------- 参考答案 ---------------- */

$('solutionFill').addEventListener('click', () => {
  const question = currentQuestion();
  const solution = question && state.solutions[solutionKey(question.id, currentLang())];
  if (!solution) {
    ui.solutionMessage('还没有解锁参考答案：通过本题后才会下发。', 'bad');
    return;
  }
  const current = editor.getValue();
  // 只在编辑器里已经有别的内容时才确认，避免每次都要点掉弹窗
  if (current.trim() && current.trim() !== solution.code.trim()) {
    if (!window.confirm('这会用参考答案覆盖当前编辑器里的代码，继续？')) return;
  }
  editor.setValue(solution.code);
  editor.focus();
  ui.solutionMessage('已填入参考答案，可以对照着改。', 'ok');
});

// 展开折叠区时才去问服务端：既不预先把答案放到页面里，也不每次切题都请求
$('solutionBox').addEventListener('toggle', async () => {
  if (!$('solutionBox').open) return;
  const question = currentQuestion();
  if (!question) return;

  // 按「题目 + 语言」判断是否已缓存：切语言后必须重新取
  const lang = currentLang();
  if (Object.prototype.hasOwnProperty.call(state.solutions, solutionKey(question.id, lang))) {
    ui.renderSolution(question, state.solutions[solutionKey(question.id, lang)]);
    return;
  }

  if (!state.serverOnline) {
    ui.solutionMessage('服务端离线：参考答案只由服务端在确认通过后下发，离线时不可用。', '');
    return;
  }

  ui.solutionMessage('正在加载参考答案…', 'busy');
  try {
    await loadSolution(question, lang);
  } catch (err) {
    // 考试模式下这里会是 403，如实展示服务端给的原因
    ui.solutionMessage(err && err.message || '读取参考答案失败', 'bad');
  }
});

// 快捷键：Ctrl+Enter 运行，Ctrl+Shift+Enter 判题
document.addEventListener('keydown', e => {
  if (!(e.ctrlKey || e.metaKey) || e.key !== 'Enter') return;
  if (state.busy) return;
  e.preventDefault();
  if (e.shiftKey) handleJudge();
  else handleRun();
});

// 页面隐藏或关闭前落盘，避免草稿丢失
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  flushLocal();
  flushPendingDrafts();
  flushNoteSave();
});
window.addEventListener('beforeunload', () => { flushLocal(); flushPendingDrafts(); flushNoteSave({ keepalive: true }); });
window.addEventListener('pagehide', () => { flushLocal(); flushPendingDrafts(); flushNoteSave({ keepalive: true }); });

/**
 * 定时询问服务端「现在有没有考试」。
 *
 * 原来只在页面加载时问一次：老师发布考试后，已经打开页面的学生
 * 要手动刷新才能看到状态条和「进入考试」按钮 —— 而考试可能已经开始计时了。
 *
 * 15 秒一次。不更密是因为这个请求很轻但仍会走鉴权，
 * 而「晚 15 秒看到按钮」对一场 60 分钟的考试没有实际影响。
 *
 * 页面隐藏时跳过：切到别的标签页还在轮询纯属浪费，
 * 回来时立刻补一次。
 */
async function syncServerMode({ mode, exam }) {
  const student = state.user?.role !== 'admin';
  const leaving = student && mode !== 'exam' && Boolean(state.exam);
  if (student && (exam || leaving)) {
    state.allQuestions = await api.getQuestions(exam?.id);
  }
  applyMode(mode, exam);
  if (state.mode === 'exam') {
    loadTopic(EXAM_TOPIC_KEY, { fromBoot: true });
  } else if (leaving) {
    const topic = state.topics.find(item => item.key === preExamTopic) || state.topics[0];
    if (topic) loadTopic(topic.key, { fromBoot: true });
  }
}

function startExamPolling() {
  const TICK_MS = CONFIG.modePollMs;
  let timer = null;

  const check = async () => {
    if (document.hidden) return;
    if (state.busy) return;      // 判题中不打断

    try {
      const info = await api.getMode();
      const nextMode = info?.mode === 'exam' ? 'exam' : 'practice';
      const nextExamId = info?.exam?.id || '';

      /*
       * 只在「真的变了」时调 applyMode。
       *
       * applyMode 会重画专题栏、禁用一批按钮、重置题单 ——
       * 每次轮询都调一遍会让人正在做的题被重置。
       */
      const conduct = info.exam?.myConduct;
      if (conduct?.policy?.at && conduct.policy.at!==state.exam?.myConduct?.policy?.at && state.mode==='exam') {
        showStrikes(conduct);
        notify('violation',{title:'监考规则已调整',body:$('guardPolicy').textContent,key:'policy-'+conduct.policy.at});
      }
      if (conduct?.warningAt && conduct.warningAt > (state.exam?.myConduct?.warningAt||0) && state.mode === 'exam') {
        notify('violation',{title:'监考提醒',body:'请遵守考试规则，如有异常请联系监考老师。',key:'teacher-'+conduct.warningAt});
      }
      if (state.exam && conduct) { state.exam.myConduct = conduct; showStrikes(state.mode==='exam'?conduct:null); }
      const changed = nextExamId !== (state.exam?.id || '')
        || (info?.exam?.mySubmittedAt || 0) !== (state.exam?.mySubmittedAt || 0);
      if (changed) await syncServerMode({ mode: nextMode, exam: info?.exam || null });
    } catch { /* 离线时静默：下一次再试 */ }
  };

  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(async () => {
      await check();
      schedule();
    }, TICK_MS);
  };

  /* 切回来立刻查一次，不用等下一个周期 */
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) check().catch(() => null);
  });

  schedule();
}

/* ---------------- 左右分栏拖动 ---------------- */

/*
 * 题面与代码之间的分界线。
 *
 * 只在 ≥1080px 生效（CSS 那条 media 查询里才有这一列）。
 * 宽度存百分比而不是像素：窗口缩放时两边按比例跟着变，
 * 不会出现「拉宽窗口后代码区还是 700px」的怪样子。
 */
(function bindSplitBar() {
  const bar = $('splitBar');
  const app = $('app');
  if (!bar || !app) return;

  const STORE_KEY = 'pyexam:split';

  /*
   * 左右各留 25% 的底线。
   *
   * 再窄的话题面读不了一行完整句子、或者代码区放不下一个缩进层级，
   * 拖到那种程度实际上已经没法用了。用下限挡住，不靠用户自己把握。
   */
  const MIN = 25;
  const MAX = 75;

  /* 与 CSS 里的默认值保持一致：5 : 6 */
  const DEFAULT = 45.45;

  const clamp = v => Math.min(MAX, Math.max(MIN, v));

  const current = () => {
    const raw = parseFloat(getComputedStyle(app).getPropertyValue('--split-left'));
    return Number.isFinite(raw) ? raw : DEFAULT;
  };

  const apply = pct => app.style.setProperty('--split-left', pct.toFixed(2) + '%');

  function restoreWidth(){
    const saved=Number(getSetting(STORE_KEY));
    if(Number.isFinite(saved)&&saved>=MIN&&saved<=MAX)apply(saved);
    else app.style.removeProperty('--split-left');
  }
  restoreWidth();
  onSettingsChange(keys=>{if(keys.includes(STORE_KEY))restoreWidth();});

  /*
   * 左列可用的横向空间。
   *
   * 要从总宽里扣掉：拖动条本身、以及它两侧的两个 gap ——
   * 不扣的话鼠标位置换算出的百分比会偏大，
   * 表现为「拖到最右边，代码区还剩一条缝」。
   */
  const usableWidth = () => {
    const gap = parseFloat(getComputedStyle(app).columnGap) || 0;
    const barW = bar.getBoundingClientRect().width;
    return Math.max(1, app.clientWidth - barW - gap * 2);
  };

  let dragging = false;

  const stop = () => {
    if (!dragging) return;
    dragging = false;
    bar.classList.remove('is-dragging');
    document.body.classList.remove('is-splitting');
    try { setSetting(STORE_KEY, current().toFixed(2)); } catch { /* 忽略 */ }
  };

  bar.addEventListener('pointerdown', e => {
    /* 窄屏没有这一列，display 是 none，不该响应 */
    if (getComputedStyle(bar).display === 'none') return;

    e.preventDefault();
    dragging = true;
    bar.classList.add('is-dragging');
    document.body.classList.add('is-splitting');

    /* 捕获指针：鼠标移出拖动条也继续跟手 */
    try { bar.setPointerCapture(e.pointerId); } catch { /* 老浏览器没有 */ }
  });

  bar.addEventListener('pointermove', e => {
    if (!dragging) return;
    const rect = app.getBoundingClientRect();
    apply(clamp(((e.clientX - rect.left) / usableWidth()) * 100));
  });

  bar.addEventListener('pointerup', stop);
  bar.addEventListener('pointercancel', stop);

  /* 键盘：左右各 2%，双击复位 */
  bar.addEventListener('keydown', e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const step = e.key === 'ArrowLeft' ? -2 : 2;
    apply(clamp(current() + step));
    try { setSetting(STORE_KEY, current().toFixed(2)); } catch { /* 忽略 */ }
  });

  bar.addEventListener('dblclick', () => {
    app.style.removeProperty('--split-left');
    try { setSetting(STORE_KEY, null); } catch { /* 忽略 */ }
  });
})();

/* ---------------- 编辑器高度拖动 ---------------- */

/*
 * 右下角手柄，拖它上下伸缩编辑器。
 *
 * 原来高度是写死的三档（420 / 460 / 380 / 300），换台机器、
 * 换个字号就觉得不是太矮就是太高 —— 尤其考试时想多看两行题面，
 * 却只能滚动。
 *
 * 高度存在 localStorage 里，刷新后保持。
 */
(function bindEditorResize() {
  const handle = $('editorResize');
  const box = $('editorBox');
  if (!handle || !box) return;

  const STORE_KEY = 'pyexam:editor-h';

  /* 下限保证还能看到五六行代码；上限按视口算，见 maxHeight() */
  const MIN = 180;

  /*
   * 上限跟着视口走，而不是写死 900px。
   *
   * 笔记本上视口可能只有 700 高，允许拉到 900 的话，
   * 底部的手柄和快捷键提示会被顶出屏幕 —— 反而没法再拖回来。
   */
  const maxHeight = () => Math.min(900, Math.round(window.innerHeight * 0.85));

  const clamp = v => Math.min(maxHeight(), Math.max(MIN, v));

  /*
   * 直接改 inline height，不走 CSS 变量。
   *
   * 本来写的是 `box.style.setProperty('--editor-h', ...)` 配
   * `.editor { height: var(--editor-h, 420px) }`，实测完全不生效：
   * 变量设上去了，`getComputedStyle` 也能读到，但高度纹丝不动
   * （编辑器始终停在内容撑开的 320px）。
   *
   * inline `height` 是确定能生效的 —— 少一层变量转发，也少一个
   * 「为什么没反应」的可能。
   */
  const apply = h => { box.style.height = Math.round(h) + 'px'; };

  function restoreHeight(){
    const saved=Number(getSetting(STORE_KEY));
    if(Number.isFinite(saved)&&saved>0)apply(clamp(saved));
    else box.style.removeProperty('height');
  }
  restoreHeight();
  onSettingsChange(keys=>{if(keys.includes(STORE_KEY))restoreHeight();});

  let dragging = false;
  let startY = 0;
  let startH = 0;

  const stop = () => {
    if (!dragging) return;
    dragging = false;
    handle.classList.remove('is-dragging');
    document.body.classList.remove('is-resizing-editor');

    const h = box.getBoundingClientRect().height;
    if (h > 0) {
      try { setSetting(STORE_KEY, String(Math.round(h))); } catch { /* 忽略 */ }
    }
  };

  handle.addEventListener('pointerdown', e => {
    e.preventDefault();
    e.stopPropagation();   /* 别让点击穿透到编辑器（会把光标挪走） */

    dragging = true;
    startY = e.clientY;
    startH = box.getBoundingClientRect().height;

    handle.classList.add('is-dragging');
    document.body.classList.add('is-resizing-editor');
  });

  /*
   * move / up 挂在 document 上，不用 setPointerCapture。
   *
   * 指针捕获在老实现里由 handle 自己接 move 事件，但 Monaco 会在
   * 编辑器区域挂一层 `position: absolute; inset: 0` 的宿主节点，
   * 拖快一点指针就移出那 14×14 的方块，捕获没生效时事件直接丢失 ——
   * 表现是「拖不动」或者「拖两下就断」。
   *
   * 挂 document 之后只要按着就一定能收到，和左右分栏那条一致。
   */
  document.addEventListener('pointermove', e => {
    if (!dragging) return;
    e.preventDefault();
    /* 往下拖 = 变高 */
    apply(clamp(startH + (e.clientY - startY)));
  });

  document.addEventListener('pointerup', stop);
  document.addEventListener('pointercancel', stop);

  /* 键盘：上下各 20px，双击复位 */
  handle.addEventListener('keydown', e => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();

    const cur = box.getBoundingClientRect().height;
    const next = clamp(cur + (e.key === 'ArrowUp' ? -20 : 20));
    apply(next);

    try { setSetting(STORE_KEY, String(Math.round(next))); } catch { /* 忽略 */ }
  });

  handle.addEventListener('dblclick', () => {
    /* 清掉 inline height，回到 CSS 里那个断点默认值 */
    box.style.removeProperty('height');
    try { setSetting(STORE_KEY, null); } catch { /* 忽略 */ }
  });

  /*
   * 窗口变矮时把过高的编辑器收回来。
   *
   * 不处理的话：在外接大屏上拉到 900px，拔掉显示器回到 768 高的
   * 笔记本屏幕，编辑器底部和手柄都在屏幕外 —— 想拉回来都找不到抓手。
   */
  window.addEventListener('resize', () => {
    const cur = box.getBoundingClientRect().height;
    if (cur > maxHeight()) apply(maxHeight());
  });
})();

/* ---------------- 通知中心 ---------------- */

/*
 * 页头铃铛 + 下拉面板。
 *
 * 实现搬到了 `notify-ui.js` —— 后台也要用同一套，
 * 留在 main.js 里的话那边只能复制一份，两边迟早长歪。
 */
mountNotifyCenter('notifyBtn');

/*
 * 「再看一点」：分级提示往下展开一级。
 *
 * 放在这里而不是 ui.js 里自绑：ui.js 是纯渲染层，
 * 它不该持有 DOM 事件的生命周期 —— 那边只导出 showMoreHint()。
 */
$('hintMore')?.addEventListener('click', (e) => {
  e.preventDefault();
  ui.showMoreHint();
});

/* ---------------- 我的作业 ---------------- */

/* ---------------- 作业上下文 ---------------- */

/**
 * 当前是不是从某份作业进来的。
 *
 * 只在「学习 → 作业」点进去时设值，判题时带上去。
 *
 * 为什么要这个：作业的完成度和练习记录是**两份独立数据** ——
 * 上周在练习里随手 AC 过这道题，不算这份作业做完了。
 * 服务端只看带 `assignmentId` 的那些判题结果。
 *
 * 三个地方会清空它：
 *   · 换了专题（说明在自由刷题）
 *   · 换到不在这份作业题单里的题
 *   · 作业过了截止时间
 */
let asgContext = null;   // { id, questionIds:Set }

function currentAssignmentId() {
  if (!asgContext) return '';
  return asgContext.id;
}

/** 进入某份作业的某道题。 */
function enterAssignment(assignmentId, questionIds, targetQid) {
  asgContext = {
    id: assignmentId,
    questionIds: new Set(questionIds || []),
  };
  gotoQuestion(targetQid);
}

/**
 * 换题后校验收作业上下文是否还成立。
 *
 * 在 `loadQuestion` 里调 —— 学生可能从作业点进去之后又点了别的题，
 * 那道题不在作业题单里，这时就不该再按作业记录。
 */
function syncAssignmentContext(questionId) {
  if (!asgContext) return;
  if (!asgContext.questionIds.has(questionId)) {
    asgContext = null;
  }
}

/**
 * 作业截止提醒。
 *
 * 两档：剩 1 天、剩 1 小时。各发一次，已完成的不发。
 *
 * 「发过一次」的标记必须落盘（localStorage），不能用通知系统自带的去重 ——
 * 那个 `seen` 是内存 Map，刷新一次页面就清空，结果每刷一次就弹一次，
 * 学生一天能收到十几条同样的提醒。
 *
 * 标记按「作业 id + 档位」记，所以：
 *   · 同一份作业的两档互不影响
 *   · 截止时间被老师延后时，1 天那一档不会重复发（但 1 小时那一档会重新触发）
 */
const REMIND_KEY = 'pyexam:asg:reminded';

function readReminded() {
  /*
   * getSetting 已经返回解析后的对象，不需要再 JSON.parse ——
   * 再 parse 一遍反而会把对象 String 成 '[object Object]' 然后抛错。
   */
  const raw = getSetting(REMIND_KEY, {});
  return raw && typeof raw === 'object' ? raw : {};
}

function writeReminded(map) {
  try {
    /*
     * 直接传对象 —— setSetting 内部会 JSON.stringify。
     * 这里再 stringify 一次就成「字符串套字符串」，
     * 读回来是字符串、下标访问全是 undefined。
     */
    setSetting(REMIND_KEY, map);
  } catch { /* 存不下就算了，最多多提醒一次 */ }
}

async function checkAssignmentReminders() {
  const list = await api.listAssignments();
  if (!Array.isArray(list) || !list.length) return;

  const now = Date.now();
  const HOUR = 3600e3;
  const DAY = 24 * HOUR;

  const reminded = readReminded();
  let dirty = false;

  for (const a of list) {
    if (!a.dueAt || a.overdue) continue;

    /* 已完成的不发 —— 「还剩 1 小时」对做完的人是纯噪音 */
    if (a.progress.solved >= a.progress.total) continue;

    const left = a.dueAt - now;

    /*
     * 两档各自判定。
     *
     * 注意 1 天那一档有下界（> 1 小时）—— 否则「剩 30 分钟」时
     * 两档会同时成立，一次弹两条同样的提醒。
     */
    const stages = [];
    if (left <= DAY && left > HOUR) stages.push({ key: '1d', text: '还剩不到 1 天' });
    if (left <= HOUR) stages.push({ key: '1h', text: '还剩不到 1 小时' });

    /* 服务端已经推送过（或之前在本站补发过）的档位不再重复提醒 */
    const serverReminded = a.reminded && typeof a.reminded === 'object' ? a.reminded : {};

    for (const s of stages) {
      const mark = a.id + ':' + s.key;
      if (reminded[mark] || serverReminded[s.key]) continue;

      const done = a.progress.solved;
      const total = a.progress.total;

      notify('assignment.due', {
        title: `${a.title} ${s.text}`,
        body: total ? `还有 ${total - done} 道题没做` : '',
        /* 与实时推送（realtime.js）同一个键：服务端推送恰好同时到达时只显示一条 */
        key: 'asg-' + mark,
        dedupeMs: 60000,
        tone: 'alarm',
      });

      reminded[mark] = now;
      dirty = true;
      /* 回写服务端标记：否则每分钟的定时扫描会在同一档位再推一次 WebSocket */
      api.markAssignmentReminded?.(a.id, s.key)?.catch?.(() => null);
    }
  }

  if (dirty) writeReminded(reminded);
}

/**
 * 把「截止时间」说成人话。
 *
 * 不能直接用 `formatTime` —— 它按「多久之前」算，
 * 而截止时间是**未来**，传进去得到负数，落进「< 1 分钟」那一支，
 * 显示成「刚刚」。第一版就是这样，看起来像「现在就要交了」。
 *
 * 对作业来说，「还剩 3 小时」比「11-24 12:47」更有用：
 * 学生要判断的是「现在来得及吗」。
 */
function fmtDeadline(ts) {
  if (!ts) return '不限时';

  const left = ts - Date.now();
  if (left <= 0) {
    /* 已截止时给出「过期多久」，便于判断拖了多少天 */
    const ago = Math.floor(-left / 3600000);
    if (ago < 24) return '已截止 ' + Math.max(1, ago) + ' 小时';
    return '已截止 ' + Math.floor(ago / 24) + ' 天';
  }

  const min = Math.floor(left / 60000);
  if (min < 60) return `还剩 ${Math.max(1, min)} 分钟`;

  const hour = Math.floor(min / 60);
  if (hour < 24) return `还剩 ${hour} 小时`;

  /*
   * 一周以内说「还剩几天」，超过则只留空串。
   *
   * 超过一周时「还剩 23 天」意义不大，具体日期由旁边的 .asg-abs 给出；
   * 两处都给日期会出现「12-11 17:25 截止 · 12-11 17:25」的重复。
   */
  const days = Math.floor(hour / 24);
  if (days <= 7) return `还剩 ${days} 天`;

  return '';
}

/**
 * 作业状态。
 *
 * 四态而非「完成 / 未完成」两态：0 进度与做了一半的紧迫感完全不同，
 * 而已截止的那批再显示「还剩 0 分钟」没有意义。
 */
function assignmentState(a) {
  const done = Number(a?.progress?.solved) || 0;
  const total = Number(a?.progress?.total) || 0;

  if (total && done >= total) return 'done';
  if (a?.overdue) return 'overdue';
  if (done > 0) return 'doing';
  return 'new';
}

/** 四态的中文名与配色类。 */
const ASG_STATE_TEXT = {
  done: '已完成',
  doing: '进行中',
  new: '未开始',
  overdue: '已截止',
};

/**
 * 排序：待办的按截止时间由近到远，已完成与已截止沉底。
 *
 * 原来按服务端返回顺序排，新布置的排在前面，快截止的可能沉在中间。
 * 学生打开这一栏要回答的是「现在该做哪份」，临近截止的必须排在前面。
 */
function sortAssignments(list) {
  const weight = { doing: 0, new: 0, overdue: 1, done: 2 };
  return [...list].sort((a, b) => {
    const sa = assignmentState(a);
    const sb = assignmentState(b);
    if (weight[sa] !== weight[sb]) return weight[sa] - weight[sb];

    /* 待办类按截止升序（越近越前）；沉底类按截止降序（越新越前） */
    const ta = Number(a.dueAt) || 0;
    const tb = Number(b.dueAt) || 0;
    if (weight[sa] === 0) return (ta || Infinity) - (tb || Infinity);
    return tb - ta;
  });
}

/**
 * 作业栏。
 *
 * 学生端不点「交作业」也能统计 —— 完成度是按「截止前 AC 过」算的。
 * 所以这一块只做两件事：告诉学生「还有哪些没做」、点了直接跳过去。
 */
async function renderMyAssignments() {
  const body = $('studyBody');
  if (!body) return;

  body.replaceChildren();

  let list = [];
  try {
    list = await api.listAssignments();
  } catch (err) {
    const p = document.createElement('p');
    p.className = 'study-empty';
    p.textContent = '读取作业失败：' + (err.message || err);
    body.append(p);
    return;
  }

  /*
   * 顶部先亮一下「我属于哪个班」。
   *
   * 作业按班级布置之后，「为什么我看不到那份作业」和「我到底在哪个班」
   * 是同一个问题的两面 —— 看不到作业时先看这行，比去问老师快。
   */
  const myClasses = state.user?.classes || [];
  const whoBar = document.createElement('div');
  whoBar.className = 'asg-myclasses';

  if (myClasses.length) {
    whoBar.textContent = '我属于：' + myClasses.map(c => c.name).join('、');
  } else {
    whoBar.textContent = '还没加入任何班级';
    whoBar.classList.add('is-empty');
  }
  body.append(whoBar);

  if (!Array.isArray(list) || !list.length) {
    const p = document.createElement('p');
    p.className = 'study-empty';
    p.textContent = '还没有布置作业。作业由教师在后台按班级布置，布置后会出现在这里。';
    body.append(p);
    return;
  }

  /* 排序与分组：待办在前、沉底在后 */
  const rows = sortAssignments(list);
  const totals = { all: rows.length, todo: 0, done: 0 };
  for (const a of rows) {
    if (assignmentState(a) === 'done') totals.done += 1;
    else totals.todo += 1;
  }

  /*
   * 筛选条。
   *
   * 作业多起来之后，已完成的会把待办挤下去 —— 一屏看不完就得滚动，
   * 而学生每次打开这一栏只想看「还有什么没做」。
   *
   * 少于三份时不显示：那时一屏放得下，多一行筛选反而碍事。
   */
  let applyFilter = () => {};

  if (rows.length >= 3) {
    const bar = document.createElement('div');
    bar.className = 'asg-filters';

    const tabs = [
      { key: 'all', label: '全部', n: totals.all },
      { key: 'todo', label: '未完成', n: totals.todo },
      { key: 'done', label: '已完成', n: totals.done },
    ];

    for (const t of tabs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'asg-filter' + (t.key === 'all' ? ' is-active' : '');
      btn.dataset.filter = t.key;
      btn.setAttribute('aria-pressed', t.key === 'all' ? 'true' : 'false');
      btn.textContent = `${t.label} ${t.n}`;
      bar.append(btn);
    }

    body.append(bar);
    applyFilter = (key) => {
      for (const btn of bar.querySelectorAll('.asg-filter')) {
        const active = btn.dataset.filter === key;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      }
      for (const li of body.querySelectorAll('.asg-item')) {
        const done = li.dataset.state === 'done';
        li.hidden = key === 'todo' ? done : key === 'done' ? !done : false;
      }
    };

    bar.addEventListener('click', (e) => {
      const btn = e.target.closest('.asg-filter');
      if (btn) applyFilter(btn.dataset.filter);
    });
  }

  const titles = questionTitles();
  const ul = document.createElement('ul');
  ul.className = 'asg-list';

  for (const a of rows) {
    const st = assignmentState(a);
    const done = Number(a.progress?.solved) || 0;
    const total = Number(a.progress?.total) || 0;
    const pct = total ? Math.round((done / total) * 100) : 0;

    const li = document.createElement('li');
    li.className = 'asg-item is-' + st;
    li.dataset.state = st;

    /* 第一行：标题 + 状态徽标 + 题数 */
    const head = document.createElement('div');
    head.className = 'asg-head';

    const name = document.createElement('b');
    name.className = 'asg-title';
    name.textContent = a.title;

    const badge = document.createElement('span');
    badge.className = 'asg-badge is-' + st;
    badge.textContent = ASG_STATE_TEXT[st];

    const cnt = document.createElement('span');
    cnt.className = 'asg-count';
    cnt.textContent = `${done} / ${total}`;

    head.append(name, badge, cnt);

    /* 第二行：剩余时间 + 绝对截止时间 */
    const meta = document.createElement('div');
    meta.className = 'asg-meta';

    const dueText = fmtDeadline(a.dueAt);
    if (dueText) {
      const due = document.createElement('span');
      due.className = 'asg-due';
      due.textContent = dueText;
      /* 一天以内标红，给「现在就得做」一个视觉信号 */
      if (a.dueAt && a.dueAt - Date.now() <= 86400000 && !a.overdue && st !== 'done') {
        due.classList.add('is-urgent');
      }
      /* 已截止单独着色：它不是「紧急」，是「已经来不及」 */
      if (st === 'overdue') due.classList.add('is-passed');

      meta.append(due);
    }

    if (a.dueAt) {
      const abs = document.createElement('span');
      abs.className = 'asg-abs';
      const d = new Date(a.dueAt);
      const p = n => String(n).padStart(2, '0');
      abs.textContent = `${d.getMonth() + 1}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())} 截止`;
      meta.append(abs);
    }

    /* 已完成：给出最后一道题通过的时间，便于回溯「什么时候做完的」 */
    if (st === 'done') {
      const solvedAt = Object.values(a.progress?.solvedAt || {});
      const last = solvedAt.length ? Math.max(...solvedAt) : 0;
      if (last) {
        const d = new Date(last);
        const p = n => String(n).padStart(2, '0');
        const fin = document.createElement('span');
        fin.className = 'asg-finished';
        fin.textContent = `${d.getMonth() + 1}-${p(d.getDate())} 完成`;
        meta.append(fin);
      }
    }

    /*
     * 已交标记。submittedAt 在顶层而非 progress 里 ——
     * 列表接口是 `{ ..., submittedAt }`，写进 progress 就读不到。
     */
    if (a.submittedAt) {
      const sub = document.createElement('span');
      sub.className = 'asg-submitted';
      sub.textContent = '已标记交作业';
      meta.append(sub);
    }

    /* 第三行：进度条 + 百分比 */
    const pbar = document.createElement('div');
    pbar.className = 'asg-progress';
    const fill = document.createElement('i');
    fill.style.width = pct + '%';
    pbar.append(fill);

    const pctText = document.createElement('span');
    pctText.className = 'asg-pct';
    pctText.textContent = pct + '%';

    const row2 = document.createElement('div');
    row2.className = 'asg-progressrow';
    row2.append(pbar, pctText);

    li.append(head, meta, row2);

    /*
     * 题目清单：默认折叠。
     *
     * 原先只能点进「第一道没做的题」，看不到整份作业包含什么。
     * 展开后逐题列出，已完成的打勾，点任意一题直接跳过去 ——
     * 学生常要复核某一道，而不是从头再做。
     */
    const ids = Array.isArray(a.questionIds) ? a.questionIds : [];
    if (ids.length) {
      const doneSet = new Set(ids.filter(id => !(a.progress?.missing || []).includes(id)));

      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'asg-toggle';
      toggle.setAttribute('aria-expanded', 'false');
      toggle.textContent = `查看题目 ${ids.length} 道`;

      const qlist = document.createElement('ul');
      qlist.className = 'asg-questions';
      qlist.hidden = true;

      for (const [i, id] of ids.entries()) {
        const qli = document.createElement('li');
        qli.className = 'asg-q' + (doneSet.has(id) ? ' is-done' : '');

        const idx = document.createElement('span');
        idx.className = 'asg-q-idx';
        idx.textContent = String(i + 1);

        const qt = document.createElement('span');
        qt.className = 'asg-q-title';
        qt.textContent = titles[id] || id;

        const mark = document.createElement('span');
        mark.className = 'asg-q-mark';
        mark.textContent = doneSet.has(id) ? '已完成' : '未完成';

        qli.append(idx, qt, mark);

        /* 已截止时不给跳转 —— 点进去做了也不计分，只会让人白做一遍 */
        if (!a.overdue) {
          qli.tabIndex = 0;
          qli.setAttribute('role', 'button');
          const go = () => enterAssignment(a.id, a.questionIds, id);
          qli.addEventListener('click', go);
          qli.addEventListener('keydown', e => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); }
          });
        }

        qlist.append(qli);
      }

      toggle.addEventListener('click', () => {
        qlist.hidden = !qlist.hidden;
        toggle.setAttribute('aria-expanded', qlist.hidden ? 'false' : 'true');
        toggle.textContent = qlist.hidden
          ? `查看题目 ${ids.length} 道`
          : `收起题目 ${ids.length} 道`;
      });

      li.append(toggle, qlist);
    }

    /*
     * 整项点击：跳到「还没做的那道题」。
     *
     * 已完成的人点进去跳到第一题 —— 他要复习，
     * 而「已完成」时 missing 是空的，取第一题正好。
     */
    const target = a.progress?.missing?.[0] || a.questionIds?.[0];
    if (target && !a.overdue) {
      li.classList.add('is-clickable');
      li.tabIndex = 0;
      li.setAttribute('role', 'button');
      li.setAttribute('aria-label', `${a.title}，${ASG_STATE_TEXT[st]}，已完成 ${done} / ${total} 题`);

      const go = (e) => {
        /* 点题目清单或折叠按钮时不该触发整项跳转 */
        if (e.target.closest('.asg-questions, .asg-toggle')) return;
        /*
         * 带上下文进入 —— 从这里点进去的判题结果会记进这份作业，
         * 而不是练习历史。
         *
         * 不用裸的 `gotoQuestion`：那样子上下文为空，
         * 学生做完题不计入作业，表现是「做了但进度不动」。
         */
        enterAssignment(a.id, a.questionIds, target);
      };

      li.addEventListener('click', go);
      li.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(e); }
      });
    }

    ul.append(li);
  }

  body.append(ul);
  applyFilter('all');
}

bindAuth();

/*
 * 免责声明闸门。
 *
 * 顺序上它先于登录和功能：没同意条款就不该能注册、能提交。
 * 但**不能 await** ——
 *
 *   闸门只是一层 fixed 遮罩（z-index 300），盖住界面就够了。
 *   如果在这里 await，boot 会被挂起：题库不加载、按钮不绑定、
 *   /api/mode 一次都不请求 —— 用户点「同意」之后还得再等一轮初始化。
 *
 *   更糟的是，任何绕过闸门的环境（自动化测试、脚本）都会直接卡死：
 *   页面看起来是空白的，没有任何报错，只是「什么都不发生」。
 *
 * 所以：闸门自己等着用户点，boot 照常往下跑。
 * 安全性不受影响 —— 真正的边界在服务端，遮罩挡的是「未同意先用」。
 */
if (!hasAcceptedTerms()) {
  requireTerms();
}

const closeJump = installNavigator(
  () => !!state.user && $('authGate').hidden && $('termsGate').hidden && !isExamLike() && !document.body.classList.contains('is-exam'),
  () => {
    const pages = ['studyBtn','myResultBtn','rankBtn','favListBtn','userBadge','adminLink']
      .map($).filter(el => el && !el.hidden)
      .map(el => ['页面', el.id === 'userBadge' ? '我的账号' : el.textContent.trim(), () => el.click()]);
    if (state.paperActive || state.selfPaper) return pages;
    const topics = [...document.querySelectorAll('#topicBar .topic-tab')].map(btn =>
      ['专题', btn.querySelector('.tt-name').textContent, () => btn.click()]);
    return pages.concat(topics, state.allQuestions.map(q =>
      ['题目', questionCode(q.id) + ' · ' + q.title, () => jumpToQuestion(q.id), term => matchesQuestion(q, term)]));
  });
startExamPolling();

// 先拉语言列表再启动：编辑器栏的默认语言、判题时带哪个 language 都取决于它。
// 拿不到时 initLanguages 内部会静默退回「只有 Python」，不影响登录与判题。
/* 桌面端先从系统安全存储恢复长期登录令牌，再校验登录态与加载题库 */
api.initSecureStore().catch(() => {}).finally(() => initLanguages().finally(() => boot()));

/* ---------------- 会话中途失效 / 多标签页退出同步 ---------------- */

let authLeaving = false;

function leaveForAuth(message) {
  if (authLeaving) return;
  authLeaving = true;
  try { sessionStorage.setItem('pyexam:authNotice', message); } catch { /* 忽略 */ }
  try { stopRealtime(); } catch { /* 忽略 */ }
  try { stopExamPresence(); } catch { /* 忽略 */ }
  try { guard.stop(); } catch { /* 忽略 */ }
  try { guard.exitFullscreen(); } catch { /* 忽略 */ }
  try { if (api.clearAuth) api.clearAuth(); } catch { /* 忽略 */ }
  setTimeout(() => location.reload(), 60);
}

/*
 * 会话在页面使用中途失效（被管理员下线、改密、会话漂移或过期）：
 * api.request 收到带令牌的 401 时派发该事件；统一回到登录页并展示原因，
 * 而不是让每个操作各自弹出「请先登录」。
 */
window.addEventListener('pyexam:unauthorized', event => {
  if (authLeaving || !api.getToken()) return;
  leaveForAuth(event?.detail?.message || '登录状态已失效，请重新登录。');
});

/*
 * 其他标签页退出登录：本标签页若仍持有同一份「记住我」令牌，一并退出。
 * 每个标签页的普通登录令牌在 sessionStorage 中互不影响，只有共享的
 * localStorage 令牌被清除时才需要联动。
 */
window.addEventListener('storage', event => {
  if (event.key !== 'pyexam_remember') return;
  if (event.newValue !== null || !event.oldValue) return;
  let live = '';
  try { live = sessionStorage.getItem('pyexam_token') || ''; } catch { /* 忽略 */ }
  if (!live || live !== event.oldValue) return;
  leaveForAuth('已在其他标签页退出登录。');
});
