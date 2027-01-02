/**
 * 后台 · 事件中心（管理事件时间线、未读角标与实时刷新）。
 */
export function createEvents(ctx) {
  const { api, $, say, fmtTime, tinyBtn, canView, showView, currentView, refresh, isNavigationReady } = ctx;

  /* ---------------- 事件中心 ---------------- */
  let adminEventsState = { items: [], unread: 0, total: 0, webhook: null };
  let evUnreadOnly = false;
  let realtimeRefreshTimer = null;

  function levelLabel(level) { return level === 'critical' ? '严重' : level === 'warn' ? '提醒' : '信息'; }

  function paintEventBadge() {
  const btn = $('adminEventBtn');
  if (btn) btn.dataset.unread = String(adminEventsState.unread || 0);
  }

  function renderEvents() {
  const box = $('evList');
  if (!box) return;
  const level = $('evLevel')?.value || '';
  const items = adminEventsState.items.filter(e => (!level || e.level === level) && (!evUnreadOnly || !e.read));
  const unreadBtn = $('evUnread');
  if (unreadBtn) {
    unreadBtn.setAttribute('aria-pressed', String(evUnreadOnly));
    unreadBtn.classList.toggle('is-active', evUnreadOnly);
  }
  const status = $('evStatus');
  if (status) {
    const hook = adminEventsState.webhook;
    status.textContent = `${adminEventsState.total} 条事件 · ${adminEventsState.unread} 条未读`
      + (hook?.enabled ? ` · Webhook 已启用（${hook.format}，≥${hook.minLevel}）` : ' · 未配置 Webhook（PYEXAM_ADMIN_WEBHOOK_URL）');
  }
  if (!items.length) {
    const empty = document.createElement('p');
    empty.className = 'ev-empty';
    empty.textContent = evUnreadOnly ? '没有未读事件' : '暂无事件';
    box.replaceChildren(empty);
    return;
  }
  box.replaceChildren(...items.map(event => {
    const card = document.createElement('article');
    card.className = 'ev-item is-' + event.level + (event.read ? ' is-read' : '');
    card.dataset.id = event.id;
    const dot = document.createElement('span');
    dot.className = 'ev-dot';
    dot.setAttribute('aria-hidden', 'true');
    const main = document.createElement('div');
    main.className = 'ev-main';
    const top = document.createElement('div');
    top.className = 'ev-top';
    const title = document.createElement('strong');
    title.className = 'ev-title';
    title.textContent = event.title || '事件';
    const tag = document.createElement('span');
    tag.className = 'ev-level';
    tag.textContent = levelLabel(event.level);
    const time = document.createElement('time');
    time.className = 'ev-time';
    time.textContent = fmtTime(event.at);
    time.dateTime = new Date(event.at).toISOString();
    top.append(title, tag, time);
    main.append(top);
    if (event.detail) {
      const detail = document.createElement('p');
      detail.className = 'ev-detail';
      detail.textContent = event.detail;
      main.append(detail);
    }
    const meta = document.createElement('p');
    meta.className = 'ev-meta';
    meta.textContent = [event.type, event.scope ? '模块 ' + event.scope : ''].filter(Boolean).join(' · ');
    main.append(meta);
    card.append(dot, main);
    if (event.view && canView(event.view)) {
      const go = document.createElement('button');
      go.type = 'button';
      go.className = 'btn small ev-go';
      go.textContent = '查看';
      go.addEventListener('click', () => {
        if (!event.read) markEventRead(event.id);
        showView(event.view);
      });
      card.append(go);
    }
    if (!event.read) card.append(tinyBtn('标记已读', () => markEventRead(event.id), 'tiny ev-read'));
    return card;
  }));
  }

  async function markEventRead(id) {
  try {
    await api.adminEventsRead([id]);
    const hit = adminEventsState.items.find(e => e.id === id);
    if (hit && !hit.read) {
      hit.read = true;
      adminEventsState.unread = Math.max(0, adminEventsState.unread - 1);
    }
    paintEventBadge();
    renderEvents();
  } catch (err) {
    say(err.message || '标记失败', 'bad');
  }
  }

  async function loadEvents() {
  const data = await api.adminEvents({ limit: 100 });
  adminEventsState = {
    items: data.items || [],
    unread: data.unread || 0,
    total: data.total || 0,
    webhook: data.webhook || null,
  };
  paintEventBadge();
  renderEvents();
  }


  function scheduleRealtimeRefresh() {
  if (!isNavigationReady()) return;
  if (['edit', 'import', 'publish', 'knowledge'].includes(currentView())) return;
  clearTimeout(realtimeRefreshTimer);
  realtimeRefreshTimer = setTimeout(() => {
    if (!document.hidden) refresh({ automatic: true }).catch(() => null);
  }, 2500);
  }

  function bindEvents() {
  $('adminEventBtn')?.addEventListener('click', () => showView('events'));

  $('evLevel')?.addEventListener('change', renderEvents);
  $('evUnread')?.addEventListener('click', () => { evUnreadOnly = !evUnreadOnly; renderEvents(); });
  $('evReadAll')?.addEventListener('click', async () => {
    try {
      await api.adminEventsRead();
      adminEventsState.items.forEach(e => { e.read = true; });
      adminEventsState.unread = 0;
      paintEventBadge();
      renderEvents();
      say('已全部标记已读', 'ok');
    } catch (err) {
      say(err.message || '操作失败', 'bad');
    }
  });
  $('evRefresh')?.addEventListener('click', () => {
    loadEvents().then(() => say('事件已刷新', 'ok')).catch(err => say(err.message || '刷新失败', 'bad'));
  });
    document.addEventListener('admin-event', evt => {
      const event = evt?.detail;
      if (!event) return;
      adminEventsState.items.unshift(event);
      if (adminEventsState.items.length > 200) adminEventsState.items.length = 200;
      adminEventsState.total = Math.max(adminEventsState.total || 0, adminEventsState.items.length);
      adminEventsState.unread = (adminEventsState.unread || 0) + 1;
      paintEventBadge();
      if (currentView() === 'events') renderEvents();
      scheduleRealtimeRefresh();
    });
  }

  return { loadEvents, renderEvents, paintEventBadge, bindEvents };
}
