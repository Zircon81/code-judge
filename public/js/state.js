/**
 * 应用状态与本地持久化。
 *
 * 只有“草稿、stdin、已通过题号”需要跨会话保留，
 * 其余（题目列表、判题结果）都是会话内数据。
 */
import { CONFIG } from './config.js';

export const state = {
  /** 全部题目（跨专题），切换专题时不变 */
  allQuestions: [],
  /** 专题元信息（来自 data/topics.json） */
  topics: [],
  /** 当前专题 key */
  topic: null,
  /** 当前登录用户 */
  user: null,
  /** 运行模式：practice | exam */
  mode: 'practice',
  /** 考试信息（mode === 'exam' 时非空） */
  exam: null,
  /** 当前专题下的题目 */
  questions: [],
  current: 0,
  /** questionId -> 代码草稿 */
  drafts: {},
  /** questionId -> stdin 草稿 */
  stdinDrafts: {},
  /** 已全部通过的 questionId */
  /*
   * 已通过的题号。
   *
   * 这是**练习阶段**的历史记录，会落盘、会和服务端同步。
   * 考试期间不用它 —— 见 examSolved。
   */
  solved: new Set(),

  /*
   * 本场考试里已通过的题号。
   *
   * 为什么单独一个集合：`solved` 是历史累计，考场上拿它画「已通过」，
   * 等于告诉学生「这题我以前做过」——会直接改变作答策略
   * （跳过、或者凭记忆写而不重新推）。
   *
   * 考试只看本场：进考试时清空，交卷后丢弃。
   */
  examSolved: new Set(),

  /** 上次打开的题号（不是下标：下标会随筛选和题库增删错位）。 */
  lastQuestionId: '',

  /**
   * 当前卷子：{ ids: string[], mode: 'auto'|'mock'|'retry', createdAt: number }。
   *
   * 存内存 + localStorage 双份：内存供本次会话快速读取，
   * 存储保证刷新、关浏览器之后还能接着做。
   */
  selfPaper: null,

  /**
   * 卷子是否把界面切到了「考试」状态。
   *
   * 自测卷和真题卷要按考试对待 —— 不给提示、不给判题建议、题面不可选中，
   * 否则「考试」两个字没有意义。但它们是本地发起的，没有交卷流程，
   * 所以不能直接复用 state.mode = 'exam'（那会去调交卷接口）。
   *
   * 这里只记「要不要让 applyMode 走考试分支」，真正的状态由 applyMode 合并。
   */
  paperExam: false,

  /**
   * 当前题目列表是否来自卷子（三种卷子都算）。
   *
   * 和 paperExam 的区别：
   *   paperExam  只对自测 / 真题 为真 —— 它们要进考试模式
   *   paperActive 三种都为真 —— 题目列表已经和专题脱钩
   *
   * 专题栏据此置灰：这时候「当前在第 3 / 6 题」和「专题：数据结构」
   * 同时显示是矛盾的，让人以为还在按专题练习。
   */
  paperActive: false,

  /**
   * 收藏的题号。启动时拉一次全量，之后本地维护。
   *
   * 题目两百道、每人收藏几十道，整份列表几 KB，
   * 比每切一题问一次服务器划算。
   */
  favorites: new Set(),

  /**
   * 笔记与题解：{ [questionId]: { note, solution, updatedAt } }。
   *
   * 同样一次拉全 —— 切题时直接查本地，不闪一下再填。
   */
  notes: {},
  /**
   * questionId -> 已解锁的参考答案。
   * 不落盘：答案只在通过后由服务端临时下发，刷新页面即重新校验一次。
   */
  solutions: {},
  serverOnline: false,
  serverReachable: false,
  busy: false,
  judgeReview: null,
  /** questions 是否只含元信息（缺 tests 时无法离线判题） */
  offlineJudgeable: true,
};

let saveTimer = null;

/**
 * 草稿的存储键按账号隔离：同一个浏览器换账号登录时，
 * 不能看到上一个人写了一半的代码。
 */
export function scopedKey() {
  return CONFIG.storageKey + (state.user ? ':' + state.user.id : '');
}

export function loadLocal() {
  try {
    const raw = localStorage.getItem(scopedKey());
    if (!raw) return;
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object') return;

    state.drafts = data.drafts && typeof data.drafts === 'object' ? data.drafts : {};
    state.stdinDrafts = data.stdinDrafts && typeof data.stdinDrafts === 'object' ? data.stdinDrafts : {};
    state.solved = new Set(Array.isArray(data.solved) ? data.solved : []);

    /*
     * 当前题按**题号**记，不按下标。
     *
     * 下标会随筛选、题库增删而错位 —— 存了 37，下次打开题库只剩 30 题，
     * 轻则跳到别的题，重则越界。题号是稳定的，找不到就回第一题。
     */
    state.lastQuestionId = typeof data.lastQuestionId === 'string' ? data.lastQuestionId : '';
    state.topic = typeof data.topic === 'string' ? data.topic : null;

    /*
     * 自测卷要能跨刷新保留 —— 那是一次明确的「我现在在做这套题」，
     * 刷新页面就散掉的话，学生根本没法分几次做完。
     */
    if (data.selfPaper && Array.isArray(data.selfPaper.ids) && data.selfPaper.ids.length) {
      const mode = ['auto', 'mock', 'retry'].includes(data.selfPaper.mode)
        ? data.selfPaper.mode
        : 'auto';
      state.selfPaper = {
        ids: data.selfPaper.ids.filter(x => typeof x === 'string').slice(0, 50),
        // 记住是哪一套：位置标签要显示「真题 2/6」而不是「自测 2/10」
        mode,
        // 记来源：从存档载入的卷子再存一次要更新原条目，不是新建
        savedId: typeof data.selfPaper.savedId === 'string' ? data.selfPaper.savedId : '',
        createdAt: Number(data.selfPaper.createdAt) || Date.now(),
      };
    }
  } catch {
    /* 存储被禁用或内容损坏：按空状态启动，不影响使用 */
  }
}

export function saveLocal() {
  try {
    localStorage.setItem(scopedKey(), JSON.stringify({
      drafts: state.drafts,
      stdinDrafts: state.stdinDrafts,
      solved: [...state.solved],
      lastQuestionId: state.lastQuestionId || '',
      topic: state.topic || null,
      selfPaper: state.selfPaper || null,
    }));
    return true;
  } catch {
    return false;
  }
}

/** 输入时高频调用：合并成一次写入，避免每敲一个键就序列化整个草稿表。 */
export function saveLocalSoon() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { saveTimer = null; saveLocal(); }, CONFIG.autosaveMs);
}

export function flushLocal() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  saveLocal();
}

export function currentQuestion() {
  return state.questions[state.current] || null;
}

/**
 * 草稿 key 统一带语言：`b01:python`、`b01:c`。
 *
 * 只用 `b01` 做 key 时，切到 C 会读到 Python 的代码，切回来又读到 C 的 ——
 * 一份草稿被两种语言轮流覆盖，等于没有按语言区分。
 *
 * 兼容旧数据：早期存的 key 没有语言后缀，那是 Python 时代写的，
 * 读取 python 草稿时顺手认一下，避免升级后所有人的草稿都消失。
 */
export function draftKey(id, lang) {
  return `${id}:${lang || 'python'}`;
}

export function getDraft(id, lang) {
  const key = draftKey(id, lang);
  if (Object.prototype.hasOwnProperty.call(state.drafts, key)) return state.drafts[key];

  // 旧格式兜底（只对 Python 有意义，那时的草稿都是 Python 代码）
  if ((lang || 'python') === 'python' && Object.prototype.hasOwnProperty.call(state.drafts, id)) {
    return state.drafts[id];
  }
  return null;
}

export function setDraft(id, lang, code) {
  state.drafts[draftKey(id, lang)] = code;
}

export function draftFor(id) {
  return Object.prototype.hasOwnProperty.call(state.drafts, id) ? state.drafts[id] : null;
}

export function stdinFor(id) {
  return Object.prototype.hasOwnProperty.call(state.stdinDrafts, id) ? state.stdinDrafts[id] : null;
}
