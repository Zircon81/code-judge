/*
 * 桌面客户端窗口内的全屏切换悬浮按钮与快捷键。
 *
 * 判题平台窗口加载的是服务端页面，离线工作台窗口加载的是内置页面，
 * 两者原本都没有退出原生全屏的按钮；本脚本由 Rust 通过
 * WebviewWindowBuilder::initialization_script 注入，使用 Shadow DOM
 * 隔离页面样式，通过 Tauri 窗口 API 调用 isFullscreen / setFullscreen。
 * 按钮只显示图标，尺寸紧凑，状态与提示通过 title / aria-label 表达。
 */
(function () {
  if (window.top !== window) return;
  var HOST_ID = 'cj-desktop-fullscreen-host';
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
    return '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths + '</svg>';
  }

  function install() {
    if (document.getElementById(HOST_ID)) return true;
    if (!document.documentElement) return false;
    var win = getWindowApi();
    if (!win || typeof win.isFullscreen !== 'function' || typeof win.setFullscreen !== 'function') return false;

    var host = document.createElement('div');
    host.id = HOST_ID;
    host.style.cssText = 'position:fixed;right:18px;bottom:72px;z-index:2147483646;display:none';
    var root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;

    var style = document.createElement('style');
    style.textContent = [
      ':host { all: initial; }',
      '.wrap { position: fixed; right: 18px; bottom: 72px; z-index: 2147483646; }',
      '.btn {',
      '  all: unset; box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center;',
      '  width: 38px; height: 38px; padding: 0; border-radius: 999px;',
      '  border: 1px solid rgba(148, 163, 184, .46);',
      '  background: rgba(15, 23, 42, .86);',
      '  color: #f8fafc; cursor: pointer; user-select: none;',
      '  box-shadow: 0 6px 20px rgba(2, 6, 23, .32), inset 0 1px 0 rgba(255, 255, 255, .08);',
      '  backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px);',
      '  transition: background .15s ease, border-color .15s ease, color .15s ease, transform .12s ease, box-shadow .15s ease;',
      '}',
      '.btn:hover { background: rgba(37, 99, 235, .95); border-color: rgba(191, 219, 254, .78); }',
      '.btn:active { transform: scale(.94); }',
      '.btn:focus-visible { outline: 2px solid #60a5fa; outline-offset: 3px; }',
      '.btn svg { display: block; flex: none; pointer-events: none; }',
      '@media (max-width: 560px) { .btn { width: 34px; height: 34px; } .btn svg { width: 15px; height: 15px; } }',
      '@media (prefers-reduced-motion: reduce) { .btn { transition: none; } }'
    ].join('\n');
    root.appendChild(style);

    var wrap = document.createElement('div');
    wrap.className = 'wrap';
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn';
    btn.id = 'cj-desktop-fullscreen';
    wrap.appendChild(btn);
    root.appendChild(wrap);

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
      document.documentElement.appendChild(host);
      host.style.display = 'block';
    }).catch(function () {
      try { host.remove(); } catch (_) { /* ignore */ }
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
