/**
 * 离线工作台的学习模块：页签路由、速查手册与离线自测（2.0）。
 *
 * 自测 2.0 新增：
 *   - 错题本（答错自动收录，错题练习中连续答对 2 次视为掌握）/ 收藏题；
 *   - 进行中会话持久化（刷新或断网后可继续上次练习）；
 *   - 作答计时、答题卡跳题、分类正确率与累计统计；
 *   - 数据存于 code-judge:offline-quiz（version 2），兼容旧版仅含 history 的记录。
 */
import {
  REFERENCE, REFERENCE_CATEGORIES, QUIZ, QUIZ_CATEGORIES, filterReference,
} from './offline-data.js';
import { KEYS, readJson, writeJson, normalizeQuizStore } from './offline-store.js';

(() => {
  const $ = id => document.getElementById(id);
  const QUIZ_KEY = KEYS.quiz;
  const LETTERS = ['A', 'B', 'C', 'D'];
  const TABS = ['drafts', 'reference', 'quiz', 'cards', 'sync'];
  const QUIZ_BY_ID = new Map(QUIZ.map(item => [item.id, item]));
  const MODE_LABELS = { normal: '自测', wrong: '错题练习', favorites: '收藏练习' };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function formatTime(value) {
    const time = Number(value);
    if (!Number.isFinite(time) || time <= 0) return '';
    const date = new Date(time);
    const pad = number => String(number).padStart(2, '0');
    return `${date.getMonth() + 1}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
  function formatDuration(ms) {
    const total = Math.max(0, Math.round(Number(ms || 0) / 1000));
    return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  }

  /* ================= 页签 ================= */
  const tabButtons = () => [...document.querySelectorAll('[data-offline-tab]')];
  function activateTab(name, { focus = false, updateHash = true } = {}) {
    if (!TABS.includes(name)) name = 'drafts';
    for (const button of tabButtons()) {
      const active = button.dataset.offlineTab === name;
      button.setAttribute('aria-selected', active ? 'true' : 'false');
      button.tabIndex = active ? 0 : -1;
      if (active && focus) button.focus();
    }
    for (const key of TABS) {
      const panel = $('panel' + key.charAt(0).toUpperCase() + key.slice(1));
      if (panel) panel.hidden = key !== name;
    }
    if (updateHash) {
      try { history.replaceState(null, '', '#' + name); } catch { location.hash = name; }
    }
  }
  for (const button of tabButtons()) {
    button.addEventListener('click', () => activateTab(button.dataset.offlineTab));
    button.addEventListener('keydown', event => {
      const index = TABS.indexOf(button.dataset.offlineTab);
      let next = null;
      if (event.key === 'ArrowRight') next = (index + 1) % TABS.length;
      else if (event.key === 'ArrowLeft') next = (index - 1 + TABS.length) % TABS.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = TABS.length - 1;
      if (next === null) return;
      event.preventDefault();
      activateTab(TABS[next], { focus: true });
    });
  }
  window.addEventListener('hashchange', () => {
    const name = location.hash.replace(/^#/, '');
    if (TABS.includes(name)) activateTab(name, { updateHash: false });
  });

  /* ================= 速查手册 ================= */
  const refState = { query: '', category: 'all' };

  async function copyText(text) {
    try {
      if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
    } catch { /* 非安全上下文或无剪贴板权限，走降级路径 */ }
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.top = '-1000px';
      area.style.opacity = '0';
      document.body.append(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    } catch { return false; }
  }
  function renderRefChips() {
    const wrap = $('offlineRefChips');
    if (!wrap) return;
    wrap.replaceChildren();
    for (const category of REFERENCE_CATEGORIES) {
      const count = category.id === 'all'
        ? REFERENCE.length
        : REFERENCE.filter(section => section.category === category.id).length;
      const button = el('button', 'pwa-chip');
      button.type = 'button';
      button.dataset.category = category.id;
      button.setAttribute('aria-pressed', refState.category === category.id ? 'true' : 'false');
      button.textContent = `${category.label} ${count}`;
      button.addEventListener('click', () => {
        refState.category = category.id;
        renderRefChips();
        renderRef();
      });
      wrap.append(button);
    }
  }
  function renderRef() {
    const wrap = $('offlineRefList');
    if (!wrap) return;
    const sections = filterReference({ query: refState.query, category: refState.category });
    const count = $('offlineRefCount');
    if (count) count.textContent = refState.query.trim() ? `匹配 ${sections.length} 个主题` : `共 ${sections.length} 个主题`;
    wrap.replaceChildren();
    if (!sections.length) {
      wrap.append(el('p', 'pwa-empty', '没有匹配的条目，可尝试更短的关键词或切换分类。'));
      return;
    }
    for (const section of sections) {
      const card = el('article', 'pwa-ref-card');
      card.dataset.section = section.id;
      const head = el('header', 'pwa-ref-head');
      head.append(el('h3', '', section.title));
      const label = REFERENCE_CATEGORIES.find(item => item.id === section.category)?.label || section.category;
      head.append(el('span', 'pwa-ref-tag', label));
      card.append(head);
      const list = el('ul', 'pwa-ref-items');
      for (const item of section.items) {
        const li = el('li', 'pwa-ref-item');
        if (item.label) li.append(el('strong', '', item.label));
        if (item.text) li.append(el('p', '', item.text));
        if (item.code) {
          const block = el('div', 'pwa-code-block');
          const pre = el('pre', '');
          pre.textContent = item.code;
          const copy = el('button', 'pwa-copy-btn', '复制');
          copy.type = 'button';
          copy.setAttribute('aria-label', '复制示例：' + (item.label || section.title));
          copy.addEventListener('click', async () => {
            const ok = await copyText(item.code);
            copy.textContent = ok ? '已复制' : '复制失败';
            const live = $('offlineRefStatus');
            if (live) live.textContent = ok ? `已复制「${section.title} · ${item.label || '示例'}」` : '复制失败，请手动选择文本复制';
            setTimeout(() => { if (copy.isConnected) copy.textContent = '复制'; }, 1500);
          });
          block.append(pre, copy);
          li.append(block);
        }
        list.append(li);
      }
      card.append(list);
      wrap.append(card);
    }
  }

  /* ================= 离线自测 2.0 ================= */
  const loaded = normalizeQuizStore(readJson(QUIZ_KEY, null));
  const state = {
    phase: 'home',
    category: 'all',
    count: 10,
    order: 'random',
    items: [],
    answers: [],
    index: 0,
    startedAt: 0,
    result: null,
    mode: 'normal',
    notice: '',
    history: loaded.history,
    stats: loaded.stats,
    session: loaded.session,
    timerId: 0,
  };

  function persistQuiz() {
    const ok = writeJson(QUIZ_KEY, normalizeQuizStore({
      version: 2,
      history: state.history,
      stats: state.stats,
      session: state.phase === 'playing' ? state.session : null,
    }));
    if (!ok) state.notice = '本机存储不可用，本次答题记录可能无法保存，请在联网后检查浏览器存储空间。';
    return ok;
  }
  const poolFor = category => (category === 'all' ? QUIZ : QUIZ.filter(item => item.category === category));
  function countOptions(pool) {
    return [...new Set([10, 20, pool.length].filter(size => size > 0 && size <= pool.length))]
      .sort((a, b) => a - b)
      .map(size => ({ value: size, label: size === pool.length ? `全部（${size} 题）` : `${size} 题` }));
  }
  function shuffled(list) {
    const copy = [...list];
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }
  function scoreComment(percent) {
    if (percent >= 90) return '掌握得很好，可以继续挑战更高难度或更多题量。';
    if (percent >= 70) return '基础不错，建议对照错题解析复习薄弱知识点。';
    if (percent >= 50) return '还有提升空间，可以查看速查手册后重练错题。';
    return '建议先阅读速查手册中的基础条目，再完成一轮错题练习。';
  }
  const activeWrongIds = () => Object.entries(state.stats.wrongBook)
    .filter(([id, entry]) => entry && !entry.mastered && QUIZ_BY_ID.has(id))
    .sort((a, b) => (b[1].lastAt || 0) - (a[1].lastAt || 0))
    .map(([id]) => id);
  const activeFavoriteIds = () => state.stats.favorites.filter(id => QUIZ_BY_ID.has(id));

  function startTimer() {
    stopTimer();
    state.timerId = setInterval(() => {
      const node = $('offlineQuizTimer');
      if (node) node.textContent = '用时 ' + formatDuration(Date.now() - state.startedAt);
    }, 1000);
  }
  function stopTimer() {
    if (state.timerId) { clearInterval(state.timerId); state.timerId = 0; }
  }
  function snapshotSession() {
    if (state.phase !== 'playing' || !state.items.length) return null;
    return {
      ids: state.items.map(item => item.id),
      answers: state.answers.map(value => (Number.isInteger(value) && value >= 0 ? value : -1)),
      index: state.index,
      startedAt: state.startedAt,
      mode: state.mode,
      category: state.category,
      count: state.count,
      order: state.order,
    };
  }
  function persistPlaying() {
    if (state.phase !== 'playing') return;
    state.session = snapshotSession();
    persistQuiz();
  }
  function restoredSession() {
    if (!state.session) return null;
    const items = [];
    const answers = [];
    let index = 0;
    state.session.ids.forEach((id, position) => {
      const item = QUIZ_BY_ID.get(id);
      if (!item) return;
      items.push(item);
      const answer = state.session.answers[position];
      answers.push(Number.isInteger(answer) && answer >= 0 ? answer : -1);
      if (position <= state.session.index) index = items.length - 1;
    });
    if (!items.length) return null;
    return {
      items,
      answers,
      index: Math.min(items.length - 1, Math.max(0, index)),
      startedAt: state.session.startedAt,
      mode: state.session.mode,
      category: state.session.category,
      count: state.session.count,
      order: state.session.order,
    };
  }

  function startQuiz(items, { mode = 'normal', wrongOnly = false } = {}) {
    if (!items || !items.length) return;
    stopTimer();
    state.items = items;
    state.answers = Array(items.length).fill(-1);
    state.index = 0;
    state.startedAt = Date.now();
    state.phase = 'playing';
    state.mode = mode;
    state.wrongOnly = wrongOnly || mode === 'wrong';
    state.result = null;
    state.notice = '';
    persistPlaying();
    renderQuiz();
    focusFirstOption();
    startTimer();
  }
  function resumeQuiz() {
    const snap = restoredSession();
    if (!snap) { state.session = null; persistQuiz(); state.notice = '上次的练习题目已不在当前题库中，已清除未完成的进度。'; renderQuiz(); return; }
    state.items = snap.items;
    state.answers = snap.answers;
    state.index = snap.index;
    state.startedAt = snap.startedAt;
    state.mode = snap.mode;
    state.category = snap.category;
    state.count = snap.count;
    state.order = snap.order;
    state.wrongOnly = snap.mode === 'wrong';
    state.phase = 'playing';
    state.result = null;
    state.notice = '';
    state.session = snapshotSession();
    persistQuiz();
    renderQuiz();
    focusFirstOption();
    startTimer();
  }
  function abandonSession() {
    stopTimer();
    state.session = null;
    state.phase = 'home';
    state.items = [];
    state.answers = [];
    state.index = 0;
    state.result = null;
    state.notice = '已退出未完成的练习，已选答案未提交，不会计入成绩。';
    persistQuiz();
    renderQuiz();
  }
  function startWrongPractice() {
    const ids = activeWrongIds();
    const items = ids.map(id => QUIZ_BY_ID.get(id)).filter(Boolean);
    if (!items.length) { state.notice = '错题本目前为空，先完成一轮自测吧。'; renderQuiz(); return; }
    const ordered = state.order === 'sequence' ? items : shuffled(items);
    startQuiz(ordered, { mode: 'wrong', wrongOnly: true });
  }
  function startFavoritesPractice() {
    const items = activeFavoriteIds().map(id => QUIZ_BY_ID.get(id)).filter(Boolean);
    if (!items.length) { state.notice = '尚未收藏题目，可在答题时点击「收藏」。'; renderQuiz(); return; }
    const ordered = state.order === 'sequence' ? items : shuffled(items);
    startQuiz(ordered, { mode: 'favorites' });
  }
  function toggleFavorite(questionId) {
    const set = new Set(state.stats.favorites);
    let added = false;
    if (set.has(questionId)) set.delete(questionId);
    else { set.add(questionId); added = true; }
    state.stats.favorites = [...set];
    persistQuiz();
    return added;
  }

  function submitQuiz() {
    stopTimer();
    const total = state.items.length;
    const at = Date.now();
    const elapsed = Math.max(0, at - state.startedAt);
    let correct = 0;
    const wrongDetails = [];
    const stats = state.stats;
    state.items.forEach((item, index) => {
      const chosen = state.answers[index];
      const isCorrect = chosen === item.answer;
      const categoryStat = stats.byCategory[item.category] || { answered: 0, correct: 0 };
      categoryStat.answered += 1;
      if (isCorrect) categoryStat.correct += 1;
      stats.byCategory[item.category] = categoryStat;
      stats.answered += 1;
      if (isCorrect) {
        stats.correct += 1;
        correct += 1;
        const existing = stats.wrongBook[item.id];
        if (existing && !existing.mastered) {
          const streak = (existing.streak || 0) + 1;
          stats.wrongBook[item.id] = {
            ...existing,
            streak,
            mastered: streak >= 2,
            updatedAt: at,
          };
        }
      } else {
        wrongDetails.push({ item, chosen });
        const existing = stats.wrongBook[item.id];
        stats.wrongBook[item.id] = {
          count: (existing?.count || 0) + 1,
          lastAt: at,
          lastChoice: Number.isInteger(chosen) && chosen >= 0 ? chosen : -1,
          streak: 0,
          mastered: false,
          updatedAt: at,
        };
      }
    });
    const percent = total ? Math.round((correct / total) * 100) : 0;
    state.result = {
      total, correct, percent, wrongDetails, at, ms: elapsed, mode: state.mode,
      category: state.category === 'all' ? '全部' : (QUIZ_CATEGORIES[state.category] || state.category),
    };
    state.history.unshift({
      at, total, correct, percent,
      category: state.category === 'all' ? '全部' : (QUIZ_CATEGORIES[state.category] || state.category),
      mode: state.mode, ms: elapsed,
    });
    state.history = state.history.slice(0, 12);
    state.session = null;
    state.phase = 'result';
    state.notice = '';
    persistQuiz();
    renderQuiz();
  }

  function showNotice(root, text) {
    if (!text) return;
    const node = el('p', 'pwa-notice', text);
    node.setAttribute('role', 'status');
    node.setAttribute('aria-live', 'polite');
    node.dataset.tone = 'warn';
    root.append(node);
  }

  function renderHome(target) {
    target.replaceChildren();
    showNotice(target, state.notice);
    const pool = poolFor(state.category);
    const options = countOptions(pool);
    if (!options.some(option => option.value === state.count)) {
      state.count = (options.find(option => option.value === 10) || options[options.length - 1]).value;
    }
    const card = el('div', 'pwa-quiz-card pwa-quiz-home');
    card.append(el('h3', 'pwa-quiz-title', '离线自测'));
    card.append(el('p', 'pwa-quiz-lead',
      `题库共 ${QUIZ.length} 题，覆盖 ${Object.keys(QUIZ_CATEGORIES).length} 个分类。答题时自动计时并记录错题与收藏；答完统一判分，错题解析会展示正确答案与原因，成绩只保存在当前设备。`));

    /* 未完成会话恢复 */
    const pending = restoredSession();
    if (pending) {
      const resume = el('div', 'pwa-quiz-resume');
      resume.dataset.mode = pending.mode;
      const answered = pending.answers.filter(value => value >= 0).length;
      const info = el('div', 'pwa-quiz-resume-info');
      info.append(el('strong', '', '上次练习尚未提交'));
      info.append(el('span', '', `${MODE_LABELS[pending.mode] || '自测'} · 第 ${pending.index + 1} / ${pending.items.length} 题 · 已答 ${answered} 题${pending.mode === 'wrong' ? '' : ''}`));
      const actions = el('div', 'pwa-quiz-resume-actions');
      const cont = el('button', 'pwa-btn is-primary', '继续答题');
      cont.type = 'button';
      cont.id = 'offlineQuizResume';
      cont.addEventListener('click', resumeQuiz);
      const drop = el('button', 'pwa-btn', '放弃');
      drop.type = 'button';
      drop.addEventListener('click', abandonSession);
      actions.append(cont, drop);
      resume.append(info, actions);
      card.append(resume);
    }

    /* 累计统计 */
    const overview = el('div', 'pwa-quiz-overview');
    const rate = state.stats.answered ? Math.round((state.stats.correct / state.stats.answered) * 100) : 0;
    overview.append(el('span', 'pwa-chip', `累计作答 ${state.stats.answered} 题`));
    overview.append(el('span', 'pwa-chip', `正确率 ${rate}%`));
    overview.append(el('span', 'pwa-chip', `错题本 ${activeWrongIds().length} 题`));
    overview.append(el('span', 'pwa-chip', `收藏 ${activeFavoriteIds().length} 题`));
    card.append(overview);
    const categoryEntries = Object.entries(state.stats.byCategory).filter(([, value]) => value.answered > 0);
    if (categoryEntries.length) {
      const chart = el('div', 'pwa-quiz-catstats');
      for (const [key, value] of categoryEntries.sort((a, b) => b[1].answered - a[1].answered)) {
        const label = QUIZ_CATEGORIES[key] || key;
        const percent = Math.round((value.correct / value.answered) * 100);
        const item = el('div', 'pwa-catstat');
        const line = el('div', 'pwa-catstat-head');
        line.append(el('span', '', label), el('b', '', `${value.correct}/${value.answered} · ${percent}%`));
        const bar = el('div', 'pwa-progress pwa-progress-thin');
        const fill = el('i');
        fill.style.width = `${percent}%`;
        bar.append(fill);
        item.append(line, bar);
        chart.append(item);
      }
      card.append(chart);
    }

    /* 快捷练习 */
    const quick = el('div', 'pwa-cards-actions');
    if (activeWrongIds().length) {
      const wrongBtn = el('button', 'pwa-btn', `错题重练（${activeWrongIds().length} 题）`);
      wrongBtn.type = 'button';
      wrongBtn.id = 'offlineQuizWrong';
      wrongBtn.addEventListener('click', startWrongPractice);
      quick.append(wrongBtn);
    }
    if (activeFavoriteIds().length) {
      const favBtn = el('button', 'pwa-btn', `收藏练习（${activeFavoriteIds().length} 题）`);
      favBtn.type = 'button';
      favBtn.id = 'offlineQuizFavorites';
      favBtn.addEventListener('click', startFavoritesPractice);
      quick.append(favBtn);
    }
    if (quick.childNodes.length) card.append(quick);

    /* 自测配置 */
    const form = el('div', 'pwa-quiz-form');
    const categoryField = el('label', 'pwa-quiz-field', '题目分类');
    const categorySelect = el('select', '');
    categorySelect.id = 'offlineQuizCategory';
    categorySelect.append(new Option(`全部（${QUIZ.length} 题）`, 'all'));
    for (const [id, label] of Object.entries(QUIZ_CATEGORIES)) {
      categorySelect.append(new Option(`${label}（${poolFor(id).length} 题）`, id));
    }
    categorySelect.value = state.category;
    categorySelect.addEventListener('change', () => {
      state.category = categorySelect.value;
      state.notice = '';
      renderQuiz();
      $('offlineQuizCategory')?.focus();
    });
    categoryField.append(categorySelect);

    const countField = el('label', 'pwa-quiz-field', '题目数量');
    const countSelect = el('select', '');
    countSelect.id = 'offlineQuizCount';
    for (const option of options) countSelect.append(new Option(option.label, String(option.value)));
    countSelect.value = String(state.count);
    countSelect.addEventListener('change', () => { state.count = Number(countSelect.value) || 10; });
    countField.append(countSelect);

    const orderField = el('label', 'pwa-quiz-field', '题目顺序');
    const orderSelect = el('select', '');
    orderSelect.id = 'offlineQuizOrder';
    orderSelect.append(new Option('随机打乱', 'random'), new Option('按题库顺序', 'sequence'));
    orderSelect.value = state.order;
    orderSelect.addEventListener('change', () => { state.order = orderSelect.value; });
    orderField.append(orderSelect);

    const start = el('button', 'pwa-btn is-primary', '开始自测');
    start.type = 'button';
    start.id = 'offlineQuizStart';
    start.addEventListener('click', () => {
      const source = poolFor(state.category);
      const ordered = state.order === 'sequence' ? source.slice() : shuffled(source);
      startQuiz(ordered.slice(0, Math.min(state.count, ordered.length)));
    });
    form.append(categoryField, countField, orderField, start);
    card.append(form);
    card.append(el('p', 'pwa-quiz-note', '未作答的题目按错误计。提交后可查看得分、错题解析、用时与分类统计；错题自动进入错题本，连续答对 2 次视为掌握。'));

    /* 错题本 */
    const wrongIds = activeWrongIds();
    if (wrongIds.length) {
      const details = el('details', 'pwa-wrongbook');
      details.append(el('summary', '', `错题本（${wrongIds.length} 题待巩固）`));
      const tools = el('div', 'pwa-ref-toolbar');
      const clear = el('button', 'pwa-link-btn', '清空错题本');
      clear.type = 'button';
      clear.addEventListener('click', () => {
        if (!confirm('确定清空错题本？错题记录与连续答对进度将被清除。')) return;
        state.stats.wrongBook = {};
        persistQuiz();
        renderQuiz();
      });
      tools.append(clear);
      details.append(tools);
      const list = el('div', 'pwa-wrong-list');
      for (const id of wrongIds) {
        const item = QUIZ_BY_ID.get(id);
        const entry = state.stats.wrongBook[id];
        const row = el('div', 'pwa-wrong-row');
        const text = el('div', 'pwa-wrong-text');
        text.append(el('span', 'pwa-ref-tag', QUIZ_CATEGORIES[item.category] || '综合'));
        text.append(el('p', '', item.question));
        const info = el('small', '', `答错 ${entry.count} 次${entry.streak ? ` · 已连续答对 ${entry.streak} 次` : ''}`);
        text.append(info);
        const remove = el('button', 'pwa-btn', '移出');
        remove.type = 'button';
        remove.setAttribute('aria-label', '移出错题本：' + item.question.slice(0, 24));
        remove.addEventListener('click', () => {
          delete state.stats.wrongBook[id];
          persistQuiz();
          renderQuiz();
        });
        row.append(text, remove);
        list.append(row);
      }
      details.append(list);
      card.append(details);
    }

    /* 历史成绩 */
    if (state.history.length) {
      const history = el('section', 'pwa-quiz-history');
      const best = Math.max(...state.history.map(record => Number(record.percent) || 0));
      const head = el('div', 'pwa-quiz-history-head');
      head.append(el('h4', 'pwa-quiz-subtitle', `最近成绩（最佳 ${best}%）`));
      const clear = el('button', 'pwa-link-btn', '清除记录');
      clear.type = 'button';
      clear.addEventListener('click', () => {
        if (!confirm('清除本机保存的自测成绩记录？')) return;
        state.history = [];
        persistQuiz();
        renderQuiz();
      });
      head.append(clear);
      history.append(head);
      const list = el('ul', 'pwa-history-list');
      for (const record of state.history.slice(0, 8)) {
        const mode = record.mode && record.mode !== 'normal' ? ` · ${MODE_LABELS[record.mode]}` : '';
        const duration = record.ms ? ` · 用时 ${formatDuration(record.ms)}` : '';
        list.append(el('li', '', `${formatTime(record.at)} · ${record.category || '全部'}${mode} · ${record.correct}/${record.total} 题 · ${record.percent}%${duration}`));
      }
      history.append(list);
      card.append(history);
    }
    target.append(card);
  }

  function renderPlaying(target) {
    target.replaceChildren();
    showNotice(target, state.notice);
    const item = state.items[state.index];
    const total = state.items.length;
    const answered = state.answers.filter(value => value >= 0).length;
    const card = el('div', 'pwa-quiz-card pwa-quiz-play');

    const top = el('div', 'pwa-quiz-progress');
    top.append(el('span', '', `第 ${state.index + 1} / ${total} 题`));
    const topRight = el('span', 'pwa-quiz-progress-right');
    if (state.mode !== 'normal') topRight.append(el('span', 'pwa-quiz-note', MODE_LABELS[state.mode] || ''));
    const timer = el('span', 'pwa-quiz-timer', '用时 ' + formatDuration(Date.now() - state.startedAt));
    timer.id = 'offlineQuizTimer';
    topRight.append(timer);
    top.append(topRight);
    card.append(top);

    const bar = el('div', 'pwa-progress');
    const fill = el('i');
    fill.style.width = `${Math.round(((state.index + 1) / total) * 100)}%`;
    bar.append(fill);
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('aria-valuemin', '0');
    bar.setAttribute('aria-valuemax', String(total));
    bar.setAttribute('aria-valuenow', String(state.index + 1));
    bar.setAttribute('aria-label', '答题进度');
    card.append(bar);

    const meta = el('div', 'pwa-quiz-meta');
    const tags = el('div', 'pwa-quiz-tags');
    tags.append(el('span', 'pwa-ref-tag', QUIZ_CATEGORIES[item.category] || '综合'));
    tags.append(el('span', 'pwa-quiz-count', `已作答 ${answered} / ${total}`));
    meta.append(tags);
    const starred = state.stats.favorites.includes(item.id);
    const star = el('button', 'pwa-star-btn', starred ? '★ 已收藏' : '☆ 收藏');
    star.type = 'button';
    star.id = 'offlineQuizStar';
    star.setAttribute('aria-pressed', starred ? 'true' : 'false');
    star.setAttribute('aria-label', starred ? '取消收藏本题' : '收藏本题');
    star.addEventListener('click', () => {
      const added = toggleFavorite(item.id);
      star.setAttribute('aria-pressed', added ? 'true' : 'false');
      star.textContent = added ? '★ 已收藏' : '☆ 收藏';
      star.setAttribute('aria-label', added ? '取消收藏本题' : '收藏本题');
    });
    meta.append(star);
    card.append(meta);

    const question = el('h3', 'pwa-quiz-question', item.question);
    question.id = 'offlineQuizQuestion';
    question.tabIndex = -1;
    card.append(question);

    const options = el('div', 'pwa-quiz-options');
    options.setAttribute('role', 'group');
    options.setAttribute('aria-labelledby', 'offlineQuizQuestion');
    item.options.forEach((text, optionIndex) => {
      const button = el('button', 'pwa-quiz-option');
      button.type = 'button';
      button.dataset.option = String(optionIndex);
      button.setAttribute('aria-pressed', state.answers[state.index] === optionIndex ? 'true' : 'false');
      button.append(el('b', '', LETTERS[optionIndex] || String(optionIndex + 1)));
      button.append(el('span', '', text));
      button.addEventListener('click', () => {
        state.answers[state.index] = optionIndex;
        persistPlaying();
        renderQuiz();
        target.querySelector(`[data-option="${optionIndex}"]`)?.focus();
      });
      options.append(button);
    });
    card.append(options);

    /* 答题卡 */
    const sheet = el('div', 'pwa-quiz-sheet');
    sheet.setAttribute('role', 'group');
    sheet.setAttribute('aria-label', '答题卡');
    sheet.append(el('span', 'pwa-quiz-sheet-label', '答题卡'));
    const numbers = el('div', 'pwa-quiz-sheet-nums');
    state.items.forEach((_, index) => {
      const pill = el('button', 'pwa-sheet-num', String(index + 1));
      pill.type = 'button';
      pill.dataset.goto = String(index);
      const answeredThis = state.answers[index] >= 0;
      if (index === state.index) pill.className += ' is-current';
      if (answeredThis) pill.className += ' is-answered';
      pill.setAttribute('aria-current', index === state.index ? 'step' : 'false');
      pill.setAttribute('aria-label', `第 ${index + 1} 题${answeredThis ? '，已作答' : '，未作答'}${index === state.index ? '（当前）' : ''}`);
      pill.addEventListener('click', () => {
        state.index = index;
        persistPlaying();
        renderQuiz();
        $('offlineQuizQuestion')?.focus();
      });
      numbers.append(pill);
    });
    sheet.append(numbers);
    card.append(sheet);

    const nav = el('div', 'pwa-quiz-nav');
    const left = el('div', 'pwa-quiz-nav-group');
    const prev = el('button', 'pwa-btn', '上一题');
    prev.type = 'button';
    prev.disabled = state.index === 0;
    prev.addEventListener('click', () => {
      if (state.index <= 0) return;
      state.index -= 1;
      persistPlaying();
      renderQuiz();
      $('offlineQuizQuestion')?.focus();
    });
    const next = el('button', 'pwa-btn', '下一题');
    next.type = 'button';
    next.disabled = state.index === total - 1;
    next.addEventListener('click', () => {
      if (state.index >= total - 1) return;
      state.index += 1;
      persistPlaying();
      renderQuiz();
      $('offlineQuizQuestion')?.focus();
    });
    left.append(prev, next);
    const exit = el('button', 'pwa-btn', '退出练习');
    exit.type = 'button';
    exit.id = 'offlineQuizExit';
    exit.addEventListener('click', abandonSession);
    left.append(exit);
    const right = el('div', 'pwa-quiz-nav-group');
    right.append(el('span', 'pwa-quiz-hint', answered < total ? `还有 ${total - answered} 题未作答` : '已全部作答'));
    const submit = el('button', 'pwa-btn is-primary', '提交判分');
    submit.type = 'button';
    submit.id = 'offlineQuizSubmit';
    submit.addEventListener('click', submitQuiz);
    right.append(submit);
    nav.append(left, right);
    card.append(nav);
    target.append(card);
  }

  function renderResult(target) {
    const result = state.result;
    target.replaceChildren();
    showNotice(target, state.notice);
    const { total, correct, percent, wrongDetails } = result;
    const card = el('div', 'pwa-quiz-card pwa-quiz-result');
    card.dataset.score = String(percent);

    const score = el('div', 'pwa-quiz-score');
    const ring = el('div', 'pwa-score-ring');
    ring.style.setProperty('--p', String(percent));
    ring.append(el('span', '', `${percent}%`));
    ring.setAttribute('role', 'img');
    ring.setAttribute('aria-label', `得分 ${percent}%`);
    const summary = el('div', 'pwa-quiz-summary');
    const heading = el('h3', 'pwa-quiz-title', `答对 ${correct} / ${total} 题`);
    heading.tabIndex = -1;
    summary.append(heading);
    summary.append(el('p', 'pwa-quiz-lead', `${scoreComment(percent)} 用时 ${formatDuration(result.ms || 0)}。`));
    score.append(ring, summary);
    card.append(score);

    const actions = el('div', 'pwa-quiz-actions');
    const again = el('button', 'pwa-btn is-primary', '再来一组');
    again.type = 'button';
    again.addEventListener('click', () => {
      state.phase = 'home';
      state.result = null;
      state.notice = '';
      renderQuiz();
      $('offlineQuizStart')?.focus();
    });
    actions.append(again);
    if (wrongDetails.length) {
      const retry = el('button', 'pwa-btn', `只练错题（${wrongDetails.length} 题）`);
      retry.type = 'button';
      retry.addEventListener('click', () => startQuiz(wrongDetails.map(detail => detail.item), { mode: 'wrong', wrongOnly: true }));
      actions.append(retry);
    }
    const back = el('button', 'pwa-btn', '返回设置');
    back.type = 'button';
    back.addEventListener('click', () => {
      state.phase = 'home';
      state.result = null;
      state.notice = '';
      renderQuiz();
      $('offlineQuizStart')?.focus();
    });
    actions.append(back);
    card.append(actions);

    if (wrongDetails.length) {
      card.append(el('h4', 'pwa-quiz-subtitle', `错题回顾（${wrongDetails.length} 题）`));
      const list = el('ol', 'pwa-quiz-review');
      for (const detail of wrongDetails) {
        const { item, chosen } = detail;
        const row = el('li', 'pwa-review-item is-bad');
        row.append(el('strong', 'pwa-review-title', `${QUIZ_CATEGORIES[item.category] || '综合'} · ${item.question}`));
        const your = el('p', 'pwa-review-ans');
        your.append('你的答案：');
        your.append(el('span', 'is-wrong', chosen >= 0 ? `${LETTERS[chosen]}. ${item.options[chosen]}` : '未作答'));
        row.append(your);
        const right = el('p', 'pwa-review-ans');
        right.append('正确答案：');
        right.append(el('span', 'is-right', `${LETTERS[item.answer]}. ${item.options[item.answer]}`));
        row.append(right);
        row.append(el('p', 'pwa-review-ans', '解析：' + item.explain));
        list.append(row);
      }
      card.append(list);
    } else {
      card.append(el('p', 'pwa-quiz-lead', '全部回答正确，可以切换分类、提高题量或挑战错题与收藏练习。'));
    }
    target.append(card);
    heading.focus();
  }

  function renderQuiz() {
    const target = $('offlineQuiz');
    if (!target) return;
    if (state.phase === 'playing') renderPlaying(target);
    else if (state.phase === 'result') renderResult(target);
    else renderHome(target);
  }
  function focusFirstOption() {
    const target = document.querySelector('#offlineQuiz .pwa-quiz-option');
    if (target) target.focus();
    else $('offlineQuizQuestion')?.focus();
  }

  /* ================= 启动与外部数据刷新 ================= */
  const refSearch = $('offlineRefSearch');
  if (refSearch) {
    refSearch.addEventListener('input', () => { refState.query = refSearch.value; renderRef(); });
    refSearch.addEventListener('search', () => { refState.query = refSearch.value; renderRef(); });
  }
  renderRefChips();
  renderRef();
  if (state.session && !restoredSession()) { state.session = null; persistQuiz(); }
  renderQuiz();

  window.addEventListener('offline:data-changed', () => {
    const fresh = normalizeQuizStore(readJson(QUIZ_KEY, null));
    state.history = fresh.history;
    state.stats = fresh.stats;
    if (state.phase !== 'playing') {
      state.session = fresh.session;
      renderQuiz();
    }
  });
  window.addEventListener('storage', event => {
    if (event.key !== QUIZ_KEY || state.phase === 'playing') return;
    const fresh = normalizeQuizStore(readJson(QUIZ_KEY, null));
    state.history = fresh.history;
    state.stats = fresh.stats;
    state.session = fresh.session;
    renderQuiz();
  });

  const initial = TABS.includes(location.hash.replace(/^#/, '')) ? location.hash.replace(/^#/, '') : 'drafts';
  activateTab(initial, { updateHash: false });
})();
