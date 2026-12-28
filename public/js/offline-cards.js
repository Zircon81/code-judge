/**
 * 离线记忆卡：间隔复习与卡片浏览。
 * 复习进度、复习记录保存在本机 code-judge:offline-cards，可随离线工作台同步。
 */
import { FLASHCARDS, CARD_DECKS, CARD_INTERVALS } from './offline-data.js';
import { KEYS, readJson, writeJson, normalizeCardsStore } from './offline-store.js';

(() => {
  const $ = id => document.getElementById(id);
  const container = $('offlineCards');
  if (!container) return;

  const RATING_KEYS = { again: '1', ok: '2', good: '3' };
  const RATING_ORDER = ['again', 'ok', 'good'];
  const deckLabel = id => CARD_DECKS.find(deck => deck.id === id)?.label || '综合';

  let store = normalizeCardsStore(readJson(KEYS.cards, null));
  let deck = 'all';
  let query = '';
  let browseOpen = false;
  let session = null;
  let notice = '';
  let noticeTone = '';
  let lastSummary = null;

  const now = () => Date.now();
  const cardsInDeck = deckId => (deckId === 'all' ? FLASHCARDS : FLASHCARDS.filter(card => card.deck === deckId));
  const isDue = (card, at = now()) => {
    const entry = store.progress[card.id];
    return !entry || !entry.dueAt || entry.dueAt <= at;
  };
  const dueInDeck = (deckId, at = now()) => cardsInDeck(deckId).filter(card => isDue(card, at));
  const learnedCount = () => Object.values(store.progress).filter(entry => entry.reviews > 0).length;
  const masteredCount = () => Object.values(store.progress).filter(entry => entry.box >= 3).length;
  const formatTime = value => {
    const time = Number(value);
    if (!Number.isFinite(time) || time <= 0) return '';
    const date = new Date(time);
    const pad = number => String(number).padStart(2, '0');
    return `${date.getMonth() + 1}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  };
  const formatDuration = ms => {
    const total = Math.max(0, Math.round(Number(ms) / 1000));
    return `${Math.floor(total / 60)} 分 ${String(total % 60).padStart(2, '0')} 秒`;
  };
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function persist() {
    const ok = writeJson(KEYS.cards, normalizeCardsStore(store));
    if (!ok) { notice = '本机存储不可用，本次复习进度可能无法保存。'; noticeTone = 'bad'; }
    return ok;
  }
  function setNotice(text, tone = '') { notice = text; noticeTone = tone; }

  /* ---------------- 复习流程 ---------------- */
  function startReview(deckId = deck) {
    const queue = dueInDeck(deckId).sort((a, b) => {
      const da = store.progress[a.id]?.dueAt || 0;
      const db = store.progress[b.id]?.dueAt || 0;
      return da - db || a.id.localeCompare(b.id);
    });
    if (!queue.length) { setNotice('当前分组没有到期卡片，可以浏览全部卡片或更换分组。', 'warn'); render(); return; }
    session = {
      queue, index: 0, revealed: false, startedAt: now(), total: queue.length,
      counts: { again: 0, ok: 0, good: 0 },
    };
    setNotice('');
    lastSummary = null;
    render();
    $('offlineCardReveal')?.focus();
  }
  function rateCurrent(rating) {
    if (!session || !session.revealed) return;
    const card = session.queue[session.index];
    const config = CARD_INTERVALS[rating];
    if (!card || !config) return;
    const prev = store.progress[card.id] || { box: 0, dueAt: 0, reviews: 0, lapses: 0, lastResult: '', updatedAt: 0 };
    const at = now();
    store.progress[card.id] = {
      box: config.box,
      dueAt: at + config.ms,
      reviews: prev.reviews + 1,
      lapses: prev.lapses + (rating === 'again' ? 1 : 0),
      lastResult: rating,
      updatedAt: at,
    };
    persist();
    session.counts[rating] += 1;
    if (session.index + 1 < session.queue.length) {
      session.index += 1;
      session.revealed = false;
      render();
      $('offlineCardReveal')?.focus();
    } else {
      finishSession();
    }
  }
  function finishSession() {
    if (!session) return;
    const { total, counts, startedAt } = session;
    const at = now();
    store.history.unshift({ at, total, again: counts.again, ok: counts.ok, good: counts.good, durationMs: at - startedAt });
    store.history = store.history.slice(0, 10);
    store.lastSessionAt = at;
    const saved = persist();
    lastSummary = { total, ...counts, durationMs: at - startedAt };
    session = null;
    setNotice(saved ? `本轮复习完成：共 ${total} 张（不熟 ${counts.again} · 一般 ${counts.ok} · 熟练 ${counts.good}）。` : '本轮完成，但复习记录保存失败。', saved ? 'ok' : 'bad');
    render();
    container.querySelector('.pwa-cards-actions .pwa-btn.is-primary')?.focus();
  }
  function exitSession() {
    if (!session) return;
    const rated = session.counts.again + session.counts.ok + session.counts.good;
    session = null;
    setNotice(rated ? `已退出复习，已评分的 ${rated} 张卡片进度已保存。` : '已退出复习。', '');
    render();
  }

  /* ---------------- 浏览 ---------------- */
  function renderBrowseList(target) {
    target.replaceChildren();
    const keyword = query.trim().toLowerCase();
    const list = cardsInDeck(deck).filter(card => {
      if (!keyword) return true;
      return [card.front, card.back, card.tip || '', deckLabel(card.deck)].join(' ').toLowerCase().includes(keyword);
    });
    if (!list.length) {
      target.append(el('p', 'pwa-empty', '没有匹配的卡片，试试更短的关键词。'));
      return;
    }
    for (const card of list) {
      const item = el('article', 'pwa-browse-card');
      item.dataset.card = card.id;
      const head = el('div', 'pwa-browse-head');
      head.append(el('strong', '', card.front));
      head.append(el('span', 'pwa-ref-tag', deckLabel(card.deck)));
      item.append(head);
      item.append(el('p', 'pwa-browse-back', card.back));
      if (card.tip) item.append(el('p', 'pwa-browse-tip', '提示：' + card.tip));
      target.append(item);
    }
  }

  /* ---------------- 渲染 ---------------- */
  function noticeNode() {
    if (!notice) return null;
    const node = el('p', 'pwa-notice', notice);
    node.setAttribute('role', 'status');
    node.setAttribute('aria-live', 'polite');
    if (noticeTone) node.dataset.tone = noticeTone;
    return node;
  }
  function renderOverview(root) {
    const totalDue = dueInDeck('all').length;
    const deckDue = dueInDeck(deck).length;
    const deckTotal = cardsInDeck(deck).length;

    const head = el('div', 'pwa-cards-head');
    head.append(el('h3', 'pwa-quiz-title', '记忆卡'));
    head.append(el('p', 'pwa-quiz-lead', `共 ${FLASHCARDS.length} 张卡片 · ${CARD_DECKS.length} 个分组。按间隔复习：不熟 10 分钟后、一般 1 天后、熟练 3 天后再次出现；进度只保存在当前设备。`));
    root.append(head);

    const stats = el('div', 'pwa-cards-stats');
    for (const [label, value] of [['待复习', totalDue], ['学习中', learnedCount() - masteredCount()], ['已掌握', masteredCount()], ['卡片总数', FLASHCARDS.length]]) {
      const box = el('div', 'pwa-metric');
      box.append(el('strong', '', String(value)), el('span', '', label));
      stats.append(box);
    }
    root.append(stats);

    const chips = el('div', 'pwa-chips');
    for (const option of [{ id: 'all', label: '全部' }, ...CARD_DECKS]) {
      const due = dueInDeck(option.id).length;
      const button = el('button', 'pwa-chip');
      button.type = 'button';
      button.dataset.deck = option.id;
      button.setAttribute('aria-pressed', deck === option.id ? 'true' : 'false');
      button.textContent = option.id === 'all' ? `${option.label} ${due}/${FLASHCARDS.length}` : `${option.label} ${due}/${cardsInDeck(option.id).length}`;
      button.addEventListener('click', () => {
        deck = option.id;
        setNotice('');
        render();
        container.querySelector(`[data-deck="${option.id}"]`)?.focus();
      });
      chips.append(button);
    }
    root.append(chips);

    const actions = el('div', 'pwa-cards-actions');
    const start = el('button', 'pwa-btn is-primary', deckDue ? `开始复习（${deckDue} 张）` : '当前分组暂无到期卡片');
    start.type = 'button';
    start.id = 'offlineCardsStart';
    start.disabled = deckDue === 0;
    start.addEventListener('click', () => startReview(deck));
    actions.append(start);
    if (deck !== 'all' || totalDue !== FLASHCARDS.length) {
      const all = el('button', 'pwa-btn', '复习全部到期卡片');
      all.type = 'button';
      all.id = 'offlineCardsStartAll';
      all.disabled = totalDue === 0;
      all.addEventListener('click', () => { deck = 'all'; startReview('all'); });
      actions.append(all);
    }
    root.append(actions);

    if (!deckDue) root.append(el('p', 'pwa-quiz-note', `「${deck === 'all' ? '全部' : deckLabel(deck)}」共 ${deckTotal} 张，目前没有到期卡片，可重新学习全部卡片或稍后再来。`));

    if (lastSummary) {
      const done = el('p', 'pwa-cards-done', `上一轮：${lastSummary.total} 张 · 不熟 ${lastSummary.again} · 一般 ${lastSummary.ok} · 熟练 ${lastSummary.good} · 用时 ${formatDuration(lastSummary.durationMs)}`);
      root.append(done);
    }

    /* 浏览卡片 */
    const details = el('details', 'pwa-card-browse');
    details.open = browseOpen;
    const summary = el('summary', '', `浏览卡片（${cardsInDeck(deck).length} 张）`);
    details.append(summary);
    const toolbar = el('div', 'pwa-ref-toolbar');
    const search = el('input', 'pwa-input');
    search.type = 'search';
    search.id = 'offlineCardSearch';
    search.placeholder = '搜索卡片正反面或提示…';
    search.setAttribute('aria-label', '搜索记忆卡');
    search.value = query;
    search.autocomplete = 'off';
    const count = el('span', 'pwa-count');
    toolbar.append(search, count);
    const list = el('div', 'pwa-browse-list');
    list.id = 'offlineCardBrowseList';
    const refresh = () => {
      renderBrowseList(list);
      count.textContent = `${list.querySelectorAll('.pwa-browse-card').length} 张`;
    };
    search.addEventListener('input', () => { query = search.value; refresh(); });
    details.addEventListener('toggle', () => { browseOpen = details.open; });
    details.append(toolbar, list);
    root.append(details);
    refresh();

    /* 历史 */
    if (store.history.length) {
      const history = el('section', 'pwa-quiz-history');
      history.append(el('h4', 'pwa-quiz-subtitle', '最近复习记录'));
      const listNode = el('ul', 'pwa-history-list');
      for (const record of store.history) {
        listNode.append(el('li', '', `${formatTime(record.at)} · ${record.total} 张 · 不熟 ${record.again} · 一般 ${record.ok} · 熟练 ${record.good}${record.durationMs ? ' · ' + formatDuration(record.durationMs) : ''}`));
      }
      history.append(listNode);
      root.append(history);
    }
  }
  function renderSession(root) {
    const card = session.queue[session.index];
    const wrapper = el('div', 'pwa-quiz-card pwa-quiz-play pwa-card-session');
    wrapper.dataset.deck = card.deck;
    wrapper.dataset.cardId = card.id;
    const top = el('div', 'pwa-quiz-progress');
    top.append(el('span', '', `第 ${session.index + 1} / ${session.total} 张`));
    top.append(el('span', 'pwa-quiz-note', deckLabel(card.deck)));
    wrapper.append(top);
    const bar = el('div', 'pwa-progress');
    const fill = el('i');
    fill.style.width = `${Math.round(((session.index + 1) / session.total) * 100)}%`;
    bar.append(fill);
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('aria-valuemin', '0');
    bar.setAttribute('aria-valuemax', String(session.total));
    bar.setAttribute('aria-valuenow', String(session.index + 1));
    bar.setAttribute('aria-label', '复习进度');
    wrapper.append(bar);

    const face = el('div', 'pwa-card-face');
    face.append(el('small', 'pwa-card-label', '问题'));
    const front = el('p', 'pwa-card-front', card.front);
    front.id = 'offlineCardFront';
    face.append(front);
    wrapper.append(face);

    if (!session.revealed) {
      const reveal = el('button', 'pwa-btn is-primary', '显示答案（空格）');
      reveal.type = 'button';
      reveal.id = 'offlineCardReveal';
      reveal.addEventListener('click', () => {
        session.revealed = true;
        render();
        container.querySelector('[data-rating="again"]')?.focus();
      });
      const actions = el('div', 'pwa-cards-actions');
      const exit = el('button', 'pwa-btn', '退出复习');
      exit.type = 'button';
      exit.addEventListener('click', exitSession);
      actions.append(reveal, exit);
      wrapper.append(actions);
    } else {
      const back = el('div', 'pwa-card-back');
      back.id = 'offlineCardBack';
      back.append(el('small', 'pwa-card-label', '答案'));
      back.append(el('p', 'pwa-card-answer', card.back));
      if (card.tip) back.append(el('p', 'pwa-card-tip', '提示：' + card.tip));
      wrapper.append(back);
      const ratings = el('div', 'pwa-card-ratings');
      for (const key of RATING_ORDER) {
        const config = CARD_INTERVALS[key];
        const button = el('button', `pwa-btn pwa-card-rating is-${key}`);
        button.type = 'button';
        button.dataset.rating = key;
        button.append(el('strong', '', `${config.label}`), el('small', '', `${config.hint}（${RATING_KEYS[key]}）`));
        button.addEventListener('click', () => rateCurrent(key));
        ratings.append(button);
      }
      wrapper.append(ratings);
      const exit = el('button', 'pwa-btn', '退出复习');
      exit.type = 'button';
      exit.addEventListener('click', exitSession);
      wrapper.append(exit);
    }
    root.append(wrapper);
  }
  function render() {
    const root = container;
    root.replaceChildren();
    const noticeEl = noticeNode();
    if (noticeEl) root.append(noticeEl);
    if (session) renderSession(root);
    else renderOverview(root);
  }

  /* ---------------- 事件与启动 ---------------- */
  document.addEventListener('keydown', event => {
    const panel = $('panelCards');
    if (!panel || panel.hidden || !session || event.defaultPrevented) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const tag = event.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (!session.revealed && (event.key === ' ' || event.key === 'Enter')) {
      event.preventDefault();
      session.revealed = true;
      render();
      container.querySelector('[data-rating="again"]')?.focus();
      return;
    }
    if (session.revealed && ['1', '2', '3'].includes(event.key)) {
      event.preventDefault();
      rateCurrent({ '1': 'again', '2': 'ok', '3': 'good' }[event.key]);
    }
  });
  window.addEventListener('offline:data-changed', () => {
    store = normalizeCardsStore(readJson(KEYS.cards, null));
    session = null;
    setNotice('已载入最新记忆卡进度。', 'ok');
    render();
  });
  window.addEventListener('storage', event => {
    if (event.key !== KEYS.cards || session) return;
    store = normalizeCardsStore(readJson(KEYS.cards, null));
    render();
  });

  render();
})();
