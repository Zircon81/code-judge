/**
 * 通知中心的界面：页头铃铛 + 下拉面板。
 *
 * 从 `main.js` 里抽出来的 —— 后台也要用同一套。
 * 原来它写成一个 IIFE，只有学生端能挂，
 * 后台只能用 `say()` 那种「屏幕中间一行绿字，4 秒消失」的提示。
 *
 * 用法：
 *
 *   import { mountNotifyCenter } from './notify-ui.js';
 *   mountNotifyCenter('notifyBtn');
 *
 * 铃铛按钮要在 HTML 里先写好（带 `notify-bell` 类用于角标的定位）。
 */
import {
  subscribe, getState, markAllRead, clearLog, requestNativePermission, setPref,
} from './notify.js';

/** 时间戳 → 「刚刚 / 3 分钟前 / 14:20」。 */
function ago(ts) {
  const diff = Date.now() - ts;
  if (diff < 60000) return '刚刚';
  if (diff < 3600000) return Math.floor(diff / 60000) + ' 分钟前';
  const d = new Date(ts);
  const p = n => String(n).padStart(2, '0');
  const clock = `${p(d.getHours())}:${p(d.getMinutes())}`;
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return clock;
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return '昨天 ' + clock;
  /* 更早的通知必须带日期：只显示 14:20 会让人以为是今天的 */
  return (d.getFullYear() === now.getFullYear() ? '' : d.getFullYear() + '-') + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + clock;
}

/**
 * 挂载通知中心。
 *
 * @param {string} bellId 铃铛按钮的 id
 * @returns {() => void} 卸载函数
 */
export function mountNotifyCenter(bellId = 'notifyBtn') {
  const btn = document.getElementById(bellId);
  if (!btn) return () => {};

  let panel = null;
  let open = false;
  let destroyed = false;

  const render = () => {
    if (destroyed) return;
    const st = getState();

    /*
     * 角标先更新，再判断面板在不在。
     *
     * 面板是点开时才创建的，如果这两行写在 `if (!panel) return` 后面，
     * 「还没点过铃铛」时收到通知角标不会亮 ——
     * 而角标恰恰是用户发现「有新通知」的唯一入口。
     *
     * 静默时角标恒为 0：
     * 静默的意思是「现在别打扰我」，而角标恰恰是一种打扰 ——
     * 它亮着就是在说「快来看」。记录仍然留在面板里，
     * 未读状态也仍然是真的（点开时那条是加粗带点的），
     * 只是不再主动喊人。
     */
    const silent = !!st.pref?.silent;
    btn.dataset.unread = String(silent ? 0 : (st.unread || 0));
    btn.classList.toggle('is-silent', silent);
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');

    if (!panel) return;

    /* 偏好可能在别处被改（比如另一个标签页），每次渲染都回填一次 */
    syncSettings();

    const list = panel.querySelector('.notify-list');
    if (!list) return;
    list.replaceChildren();

    if (!st.log.length) {
      const empty = document.createElement('p');
      empty.className = 'notify-empty';
      empty.textContent = '还没有通知';
      list.append(empty);
      return;
    }

    for (const n of st.log) {
      const li = document.createElement('li');
      li.className = 'notify-item' + (n.read ? '' : ' is-unread');
      li.dataset.level = String(n.level);

      const icon = document.createElement('span');
      icon.className = 'notify-item-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = n.icon || '·';

      const main = document.createElement('div');
      main.className = 'notify-item-main';

      const title = document.createElement('div');
      title.className = 'notify-item-title';
      title.textContent = n.title;
      main.append(title);

      if (n.body) {
        const body = document.createElement('p');
        body.className = 'notify-item-body';
        body.textContent = n.body;
        main.append(body);
      }

      const at = document.createElement('span');
      at.className = 'notify-item-at';
      at.textContent = ago(n.at);

      li.append(icon, main, at);
      list.append(li);
    }
  };

  const build = () => {
    panel = document.createElement('div');
    panel.className = 'notify-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', '通知中心');

    const head = document.createElement('div');
    head.className = 'notify-panel-head';

    const title = document.createElement('strong');
    title.className = 'notify-title';
    title.textContent = '通知';

    const readBtn = document.createElement('button');
    readBtn.type = 'button';
    readBtn.className = 'btn small';
    readBtn.textContent = '全部已读';
    readBtn.addEventListener('click', () => { markAllRead(); render(); });

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'btn small btn-quiet';
    clearBtn.textContent = '清空';
    clearBtn.addEventListener('click', () => { clearLog(); render(); });

    /*
     * 设置。
     *
     * 默认收起 —— 大多数时候用户只是来看有什么通知的，
     * 三个开关一直摊在上面会让面板显得很吵。
     */
    const gearBtn = document.createElement('button');
    gearBtn.type = 'button';
    gearBtn.className = 'btn small btn-icon notify-gear';
    gearBtn.setAttribute('aria-label', '通知设置');
    gearBtn.setAttribute('aria-expanded', 'false');
    gearBtn.title = '通知设置';
    gearBtn.textContent = '⚙';

    head.append(title, readBtn, clearBtn, gearBtn);

    const settings = buildSettings(gearBtn);

    const list = document.createElement('ul');
    list.className = 'notify-list';

    panel.append(head, settings, list);
    document.body.append(panel);
    return panel;
  };

  /**
   * 设置区。
   *
   * 三个开关的语义要能一眼分清：
   *   静默     —— 还要不要记录（记录保留，只是不出声）
   *   提示音   —— 出声不出声
   *   浏览器通知 —— 会不会弹到系统托盘
   */
  const buildSettings = (gearBtn) => {
    const box = document.createElement('div');
    box.className = 'notify-settings';
    box.hidden = true;

    const makeRow = (key, label, hint) => {
      const row = document.createElement('label');
      row.className = 'notify-setting';

      const input = document.createElement('input');
      input.type = 'checkbox';
      input.className = 'notify-switch';
      input.dataset.pref = key;

      const text = document.createElement('span');
      text.className = 'notify-setting-text';

      const name = document.createElement('b');
      name.textContent = label;

      const note = document.createElement('small');
      note.textContent = hint;

      text.append(name, note);
      row.append(input, text);

      input.addEventListener('change', () => {
        setPref({ [key]: input.checked });
        /* 打开浏览器通知时顺手要一次权限 */
        if (key === 'native' && input.checked) requestNativePermission().catch(() => null);
      });

      return row;
    };

    box.append(
      makeRow('silent', '静默模式', '不再弹出提醒，但通知照常记录'),
      makeRow('sound', '提示音', '紧急通知会响一声'),
      makeRow('native', '系统通知', '页面在后台时也弹到桌面'),
    );

    gearBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      box.hidden = !box.hidden;
      gearBtn.setAttribute('aria-expanded', box.hidden ? 'false' : 'true');
      gearBtn.classList.toggle('is-active', !box.hidden);
    });

    return box;
  };

  /** 把偏好回填到复选框上（每次渲染都要，因为可能在别处被改）。 */
  const syncSettings = () => {
    if (!panel) return;
    const pref = getState().pref || {};
    for (const input of panel.querySelectorAll('.notify-switch')) {
      const key = input.dataset.pref;
      if (key in pref) input.checked = !!pref[key];
    }

    /* 静默时在标题旁挂个小标，否则用户会以为通知坏了 */
    const title = panel.querySelector('.notify-title');
    if (title) {
      const on = !!pref.silent;
      title.textContent = on ? '通知（静默中）' : '通知';
      title.classList.toggle('is-silent', on);
    }
  };

  /* 面板贴着铃铛下方，但不出屏幕 */
  const place = () => {
    if (!panel) return;
    const r = btn.getBoundingClientRect();
    const w = Math.min(360, window.innerWidth - 24);
    const left = Math.max(12, Math.min(r.right - w, window.innerWidth - w - 12));
    panel.style.width = w + 'px';
    panel.style.left = left + 'px';
    panel.style.top = Math.round(r.bottom + 8) + 'px';
  };

  const close = () => {
    if (!open) return;
    open = false;
    if (panel) panel.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
  };

  const onClickBell = async (e) => {
    e.stopPropagation();

    if (open) { close(); return; }

    if (!panel) build();
    /*
     * 第一次打开时才请求浏览器通知权限。
     *
     * 不在页面加载时问 —— 刚进站就被问「允许通知吗」是最招人烦的做法，
     * 而那时用户还不知道这个应用会给他什么通知。
     */
    requestNativePermission().catch(() => null);

    open = true;
    panel.hidden = false;
    place();
    render();
    markAllRead();
    btn.setAttribute('aria-expanded', 'true');
  };

  const onDocClick = (e) => {
    if (!open) return;
    if (panel && panel.contains(e.target)) return;
    if (btn.contains(e.target)) return;
    close();
  };

  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };

  const onResize = () => { if (open) place(); };

  btn.addEventListener('click', onClickBell);
  document.addEventListener('click', onDocClick);
  document.addEventListener('keydown', onKey);
  window.addEventListener('resize', onResize);

  const unsubscribe = subscribe(render);
  render();

  return () => {
    destroyed = true;
    unsubscribe();
    btn.removeEventListener('click', onClickBell);
    document.removeEventListener('click', onDocClick);
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('resize', onResize);
    if (panel) panel.remove();
  };
}
