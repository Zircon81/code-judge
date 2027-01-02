/*
 * 桌面客户端窗口内的全屏切换按钮与快捷键。
 *
 * 判题平台窗口加载的是服务端页面。脚本由 Rust 通过
 * WebviewWindowBuilder::initialization_script 注入，使用 Tauri 窗口 API
 * 调用 isFullscreen / setFullscreen。
 *
 * 按钮位置：
 *   · 学生端平台页：放在页头工具组 `.hs-meta`（通知 / 快速跳转 / 主题）末尾，
 *     复用 `.btn.small.btn-icon` 样式，与相邻三个图标按钮尺寸、边框、配色一致；
 *   · 管理后台：放在页头 `.header-status` 中 `#themeBtn` 之后，复用 `.btn.small.ico`；
 *   · 离线工作台：放在 `.pwa-offline-actions` 中，沿用离线页按钮配色。
 * 按钮只显示图标，状态与提示通过 title / aria-label 表达。
 */
(function () {
  if (window.top !== window) return;
  var BTN_ID = 'cj-desktop-fullscreen';
  var STYLE_ID = 'cj-desktop-fullscreen-style';
  var tries = 0;
  var timer = null;

  function getWindowApi() {
    try {
      var t = window.__TAURI__;
      if (!t || !t.window || typeof t.window.getCurrentWindow !== 'function') return null;
      return t.window.getCurrentWindow();
    } catch (_) { return null; }
  }

  function iconSvg(fullscreen) {
    // fullscreen=true 表示当前全屏，图标画成向内收拢，提示「退出全屏」
    var paths = fullscreen
      ? '<path d="M9 4v5H4"/><path d="M15 4v5h5"/><path d="M15 20v-5h5"/><path d="M9 20v-5H4"/>'
      : '<path d="M4 9h5V4"/><path d="M20 9h-5V4"/><path d="M20 15h-5v5"/><path d="M4 15h5v5"/>';
    return '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths + '</svg>';
  }

  /** 写入与页面主题一致的辅助样式（不覆盖宿主页已有的按钮配色）。 */
  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = [
      '.cj-desktop-fs { display: inline-flex; align-items: center; justify-content: center; line-height: 1; cursor: pointer; }',
      '.cj-desktop-fs svg { display: block; flex: none; width: 15px; height: 15px; pointer-events: none; }',
      '.cj-desktop-fs:focus-visible { outline: 2px solid var(--brand, #60a5fa); outline-offset: 2px; }',
      /* 离线工作台沿用离线页头链接按钮的视觉 */
      '.cj-offline-fs { display: inline-flex; align-items: center; justify-content: center; width: 38px; min-height: 38px; padding: 0;',
      '  border: 1px solid #33476a; border-radius: 10px; background: #1b2942; color: #e2e8f0; cursor: pointer;',
      '  transition: background .15s ease, border-color .15s ease; }',
      '.cj-offline-fs:hover { background: #243553; border-color: #44597e; }',
      '.cj-offline-fs:focus-visible { outline: 2px solid #93c5fd; outline-offset: 2px; }',
      '@media (prefers-reduced-motion: reduce) { .cj-offline-fs { transition: none; } }'
    ].join('\n');
    (document.head || document.documentElement).appendChild(style);
  }

  /**
   * 找到宿主页头中的目标容器与样式类。
   * 学生端平台页优先，其次管理后台，最后是离线工作台。
   */
  function findTarget() {
    var meta = document.querySelector('.practice-header .hs-meta');
    if (meta) return { container: meta, className: 'btn small btn-icon cj-desktop-fs', after: '#themeBtn' };
    var adminHeader = document.querySelector('.admin-header .header-status');
    if (adminHeader) return { container: adminHeader, className: 'btn small ico cj-desktop-fs', after: '#themeBtn' };
    var offlineActions = document.querySelector('.pwa-offline-actions');
    if (offlineActions) return { container: offlineActions, className: 'cj-offline-fs', after: null };
    return null;
  }

  function install() {
    if (document.getElementById(BTN_ID)) return true;
    if (!document.documentElement) return false;
    var win = getWindowApi();
    if (!win || typeof win.isFullscreen !== 'function' || typeof win.setFullscreen !== 'function') return false;
    var target = findTarget();
    if (!target) return false;

    ensureStyle();
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.id = BTN_ID;
    btn.className = target.className;
    var anchor = target.after ? target.container.querySelector(target.after) : null;
    if (anchor && anchor.parentElement === target.container) anchor.after(btn);
    else target.container.appendChild(btn);

    var fullscreen = true;
    var busy = false;

    function paint(isFs) {
      fullscreen = !!isFs;
      var tip = (fullscreen ? '退出全屏' : '进入全屏') + '（F11）';
      btn.innerHTML = iconSvg(fullscreen);
      btn.title = tip;
      btn.setAttribute('aria-label', tip);
      btn.setAttribute('aria-pressed', fullscreen ? 'true' : 'false');
      btn.dataset.fullscreen = fullscreen ? '1' : '0';
    }

    async function refresh() {
      try {
        var fs = await win.isFullscreen();
        paint(!!fs);
      } catch (_) { /* 忽略偶发读取失败 */ }
    }

    async function toggle(event) {
      if (event) {
        event.preventDefault();
        event.stopPropagation();
        if (event.stopImmediatePropagation) event.stopImmediatePropagation();
      }
      if (busy) return;
      busy = true;
      try {
        var next = !fullscreen;
        await win.setFullscreen(next);
        paint(next);
      } catch (_) {
        await refresh();
      } finally {
        busy = false;
      }
    }

    btn.addEventListener('click', toggle, true);
    window.addEventListener('keydown', function (event) {
      if (event.key !== 'F11' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      toggle(event);
    }, true);

    var resizeTimer = null;
    window.addEventListener('resize', function () {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(refresh, 140);
    });

    // 先确认窗口 API 在当前上下文可用（远程平台窗口需要对应 capability），再显示按钮。
    win.isFullscreen().then(function (fs) {
      paint(fs);
      btn.hidden = false;
    }).catch(function () {
      try { btn.remove(); } catch (_) { /* ignore */ }
    });
    return true;
  }

  function boot() {
    if (install()) return;
    if (timer) return;
    timer = setInterval(function () {
      tries += 1;
      if (install() || tries > 120) {
        clearInterval(timer);
        timer = null;
      }
    }, 50);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
  // 某些页面在 DOMContentLoaded 后仍可能较晚才注入 __TAURI__，再兜底重试一次。
  window.addEventListener('load', function () { setTimeout(boot, 0); }, { once: true });
})();
