/**
 * 全站无障碍与弱网辅助（零依赖，可独立加载）。
 *
 * 职责：
 *   1. 注入隐藏的读屏播报区 #a11yStatus（role=status / aria-live=polite），
 *      提供 window.__a11y.announce(text) 供其它模块播报状态；
 *   2. 全局网络状态条 #netBanner：断网显示离线提示、慢请求（app-slow）显示等待提示、
 *      恢复联网后短时提示并可手动关闭；提供「刷新重试」按钮；
 *   3. 跳过导航链接点击后把焦点移动到主内容区（兼容不支持目标聚焦的浏览器）；
 *   4. 为动态弹出的通知/提示容器尽量补充无障碍语义（role=status / alert 若缺失）。
 */
(() => {
  if (typeof document === 'undefined' || window.__a11yInit) return;
  window.__a11yInit = true;

  const doc = document;

  /* ---------- 读屏播报区 ---------- */
  let live = doc.getElementById('a11yStatus');
  if (!live) {
    live = doc.createElement('div');
    live.id = 'a11yStatus';
    live.className = 'sr-only';
    live.setAttribute('role', 'status');
    live.setAttribute('aria-live', 'polite');
    live.setAttribute('aria-atomic', 'true');
    doc.body.appendChild(live);
  }
  let announceTimer = null;
  function announce(message) {
    if (!message) return;
    try {
      live.textContent = '';
      clearTimeout(announceTimer);
      announceTimer = setTimeout(() => { live.textContent = String(message).slice(0, 300); }, 30);
    } catch { /* 忽略 */ }
  }
  window.__a11y = { announce, statusNode: live };

  /* ---------- 弱网 / 离线状态条 ---------- */
  const banner = doc.createElement('div');
  banner.id = 'netBanner';
  banner.className = 'net-banner';
  banner.hidden = true;
  banner.setAttribute('role', 'status');
  banner.setAttribute('aria-live', 'polite');
  banner.innerHTML = '<span class="net-banner-dot" aria-hidden="true"></span>'
    + '<span class="net-banner-text"></span>'
    + '<button type="button" class="btn small net-banner-retry">刷新重试</button>';
  doc.body.appendChild(banner);
  const bannerText = banner.querySelector('.net-banner-text');
  const retryBtn = banner.querySelector('.net-banner-retry');
  let slowTimer = null;
  let onlineTimer = null;

  function setBanner(kind, message) {
    banner.dataset.kind = kind;
    bannerText.textContent = message;
    banner.hidden = false;
    doc.documentElement.dataset.netState = kind;
    retryBtn.hidden = kind === 'online';
  }

  function hideBanner(kind) {
    if (kind && banner.dataset.kind !== kind) return;
    banner.hidden = true;
    delete banner.dataset.kind;
    delete doc.documentElement.dataset.netState;
  }

  function syncNetwork() {
    if (navigator.onLine === false) {
      setBanner('offline', '当前处于离线状态：已保存的本机草稿与离线内容仍可使用，联网后可继续同步。');
      return;
    }
    if (banner.dataset.kind === 'offline') {
      setBanner('online', '网络已恢复。');
      clearTimeout(onlineTimer);
      onlineTimer = setTimeout(() => hideBanner('online'), 3500);
    } else if (banner.dataset.kind !== 'slow') {
      hideBanner('offline');
    }
  }

  window.addEventListener('offline', () => {
    setBanner('offline', '当前处于离线状态：已保存的本机草稿与离线内容仍可使用，联网后可继续同步。');
    announce('网络已断开，已切换为离线提示');
  });
  window.addEventListener('online', () => {
    setBanner('online', '网络已恢复。');
    announce('网络已恢复');
    clearTimeout(onlineTimer);
    onlineTimer = setTimeout(() => hideBanner('online'), 3500);
  });
  doc.addEventListener('app-network', event => {
    const online = event?.detail?.online !== false;
    if (!online) {
      setBanner('offline', '当前处于离线状态：已保存的本机草稿与离线内容仍可使用，联网后可继续同步。');
    } else {
      setBanner('online', '网络已恢复。');
      announce('网络已恢复');
      clearTimeout(onlineTimer);
      onlineTimer = setTimeout(() => hideBanner('online'), 3500);
    }
  });
  doc.addEventListener('app-slow', () => {
    if (navigator.onLine === false) return;
    if (!banner.hidden && banner.dataset.kind === 'offline') return;
    setBanner('slow', '网络较慢，仍在等待服务端响应…');
    clearTimeout(slowTimer);
    slowTimer = setTimeout(() => hideBanner('slow'), 12000);
  });

  retryBtn.addEventListener('click', () => {
    if (navigator.onLine === false) {
      announce('仍处于离线状态，请检查网络连接');
      return;
    }
    announce('正在重新加载页面');
    try {
      if (typeof window.__netRetry === 'function') window.__netRetry();
      else location.reload();
    } catch { location.reload(); }
  });

  /* ---------- 跳过导航链接：点击后将焦点移到主内容区 ---------- */
  doc.addEventListener('click', event => {
    const link = event.target?.closest?.('.skip-link');
    if (!link) return;
    const id = (link.getAttribute('href') || '').replace(/^#/, '');
    const target = id ? doc.getElementById(id) : null;
    if (!target) return;
    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
    event.preventDefault();
    target.focus({ preventScroll: false });
    target.scrollIntoView({ block: 'start' });
    announce('已跳到主要内容');
  });

  /* ---------- Toast / 弹层容器语义兜底 ---------- */
  function tagContainers() {
    for (const selector of ['#toastHost', '.toast-stack', '#toasts', '.toast-container']) {
      const node = doc.querySelector(selector);
      if (node && !node.getAttribute('role')) {
        node.setAttribute('role', 'status');
        node.setAttribute('aria-live', 'polite');
      }
    }
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', tagContainers, { once: true });
  else tagContainers();

  syncNetwork();

  /* 暴露内部方法便于测试 */
  window.__a11yNetwork = { sync: syncNetwork, setBanner, hideBanner };
})();
