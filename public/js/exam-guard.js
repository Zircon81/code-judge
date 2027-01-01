/**
 * 考试期间的浏览器侧约束：全屏、禁复制粘贴、切屏检测。
 *
 * 必须说清一件事：这些**都不是安全边界**。
 * 用户按 F12 能删掉事件监听、能直接调接口、能改内存里的变量。
 * 它们的真实作用是「让正常作答的人不会误操作，让刻意规避的人留下记录」，
 * 服务端那边该拦的（答案不下发、范围外拒绝判题）才是真正的限制。
 *
 * 服务端合并事件并计次，普通线索只供人工复核。
 */

/** 两次违规之间至少间隔多久才算新的一次，避免 blur 与 visibilitychange 同时触发被算两次。 */
const VIOLATION_COOLDOWN_MS = 1200;

/** 同场同账号通过在线标签页消息互相确认。 */
export function createExamGuard({ onViolation, onWarn }) {
  let active = false;
  const recent = new Map();
  let heartbeat, channel;
  let count = 0;
  let lastInputAt = 0;
  let paused = false;
  /* 启动后是否真的进入过全屏：只有「进入过再退出」才算违规，避免迟到/启动时的退出事件误报 */
  let fullscreenSeen = false;
  const handlers = [];

  const now = () => Date.now();

  /** 合并短时间内的重复事件，防止一次切屏被记成 2–3 次。 */
  function report(kind) {
    if (!active || paused) return;
    const t = now();
    if (t - (recent.get(kind) || 0) < VIOLATION_COOLDOWN_MS) return;
    recent.set(kind,t);
    count += 1;
    try { onViolation(kind, count); } catch { /* 回调内部错误不影响拦截 */ }
  }

  /** 阻止默认行为并记录（复制、粘贴、剪切、右键菜单、拖拽选文本）。 */
  function block(kind) {
    return event => {
      if (!active) return;
      event.preventDefault();
      event.stopPropagation();
      report(kind);
    };
  }

  function onVisibility() {
    if (document.hidden) report('switch-away');
  }

  function onBlur() {
    report('window-blur');
  }

  function onFullscreenChange() {
    /*
     * 进入全屏先记一笔，退出全屏才算违规。
     *
     * 只判断 `!document.fullscreenElement` 会把两种情况误判为退全屏：
     *   · guard 启动前就不在全屏（浏览器拒绝了全屏申请）
     *   · 交卷失败重建 guard 时，上一次 exitFullscreen 迟到的 fullscreenchange
     * 这些都会白白记一次「退出全屏」，可能把学生推到自动处罚线上。
     */
    if (document.fullscreenElement) { fullscreenSeen = true; return; }
    if (!fullscreenSeen) return;
    fullscreenSeen = false;
    report('exit-fullscreen');
  }

  /**
   * 快捷键。
   *
   * 必须分组：**有些键拦得住，有些拦不住**。
   *
   * 拦不住的（F12、Ctrl+Shift+I/J/C、F11）：
   *   这些是浏览器自己处理的快捷键，网页调 `preventDefault()`
   *   在 Chrome / Edge 里**无效** —— 开发者工具照样打开。
   *   所以对它们只做一件事：**记录违规**。
   *   假装拦住了会更糟：老师以为安全，其实学生早把源码翻出来了。
   *
   * 拦得住的（Ctrl+U / Ctrl+S / Ctrl+P、F5）：
   *   这些走页面默认行为，preventDefault 有效。
   *
   * 返回值告诉外面「这次是拦住了还是只记了一笔」，便于提示措辞。
   */
  function onKeydown(e) {
    if (!active) return;

    const ctrl = e.ctrlKey || e.metaKey;
    const key = e.key;

    /* ① 开发者工具 / 全屏：浏览器接管，拦不住，只记录 */
    const devtoolsLike = key === 'F12'
      || key === 'F11'
      || (ctrl && e.shiftKey && ['I', 'J', 'C'].includes(key.toUpperCase()));

    if (devtoolsLike) {
      /* 仍然尝试一下 —— 部分浏览器 / 策略下会生效 */
      e.preventDefault();
      report('devtools-shortcut');
      return;
    }

    /* ② 查看源码 / 保存 / 打印 / 刷新：这些能拦 */
    const blockable = (ctrl && ['u', 's', 'p'].includes(key.toLowerCase()))
      || key === 'F5'
      || (ctrl && key.toLowerCase() === 'r');

    if (blockable) {
      e.preventDefault();
      e.stopPropagation();
      report('blocked-shortcut');
    }
  }

  function bind(target, type, fn, options) {
    target.addEventListener(type, fn, options);
    handlers.push([target, type, fn, options]);
  }

  return {
    get count() { return count; },
    get active() { return active; },
    /** 临时暂停违规上报（如打开屏幕共享选择器/全屏切换时避免误判失焦或退出全屏）。 */
    pause() { paused = true; },
    resume() { paused = false; },
    /** 距离上一次输入/操作的秒数，供在线心跳上报给监考端。 */
    get idleSeconds() {
      if (!active || !lastInputAt) return 0;
      return Math.max(0, Math.round((now() - lastInputAt) / 1000));
    },

    /** 进入全屏。必须在用户手势（click）里调用，否则浏览器会拒绝。 */
    async enterFullscreen() {
      const el = document.documentElement;
      if (document.fullscreenElement) return true;
      try {
        await el.requestFullscreen({ navigationUI: 'hide' });
        return true;
      } catch (err) {
        // 用户拒绝或浏览器不支持：不阻断考试，但要提示可用性下降
        onWarn && onWarn('浏览器未允许全屏，切屏检测仍会生效。');
        return false;
      }
    },

    async exitFullscreen() {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
      } catch { /* 忽略 */ }
    },

    start(scope) {
      if (active) return;
      active = true;
      paused = false;
      count = 0;
      recent.clear();
      fullscreenSeen = !!document.fullscreenElement;

      // 禁复制粘贴：编辑器内的粘贴也被拦（这是题目要求的一部分）
      bind(document, 'copy', block('copy'), true);
      bind(document, 'cut', block('cut'), true);
      bind(document, 'paste', block('paste'), true);
      bind(document, 'contextmenu', block('contextmenu'), true);
      bind(document, 'dragstart', block('drag'), true);
      bind(document, 'drop', block('drop'), true);
      bind(document, 'beforeinput', event => {
        if (event.inputType==='insertText' && !event.isComposing && event.data?.length>=100) report('burst');
        if (event.inputType === 'insertFromPaste') block('paste')(event);
        if (event.inputType === 'insertFromDrop') block('drop')(event);
      }, true);

      bind(document, 'visibilitychange', onVisibility);
      bind(window, 'blur', onBlur);
      bind(document, 'fullscreenchange', onFullscreenChange);

      /*
       * 快捷键。用捕获阶段（第三个参数 true）——
       * 编辑器（CodeMirror / Monaco）自己会监听 keydown，
       * 冒泡阶段可能被它先消费掉，捕获能更早拿到。
       */
      bind(document, 'keydown', onKeydown, true);

      // Only activity timestamps are kept. Do not capture keys, input or clipboard content.
      let alerted = false;
      lastInputAt = now();
      const touch = () => { lastInputAt = now(); alerted = false; };
      for (const event of ['pointerdown','keydown','input','wheel','touchstart']) bind(document,event,touch,true);
      heartbeat = setInterval(() => {
        if (document.getElementById('examLock')?.dataset.entered !== '1') { touch(); return; }
        if (!alerted && now()-lastInputAt >= 300000) { alerted = true; report('idle'); }
      },15000);
      // A live reply, scoped to this account and exam, avoids stale claims after reload.
      if (scope && typeof BroadcastChannel === 'function') {
        try {
          channel = new BroadcastChannel('pyexam-monitor:'+scope);
          channel.onmessage = e => {
            if (e.data === 'hello') { channel?.postMessage('present'); report('multi-tab'); }
            if (e.data === 'present') report('multi-tab');
          };
          channel.postMessage('hello');
        } catch { /* Private browsing may block cross-tab messaging. */ }
      }
    },
    stop() {
      active = false;
      paused = false;
      fullscreenSeen = false;
      clearInterval(heartbeat);
      channel?.close();
      channel = null;
      for (const args of handlers) args[0].removeEventListener(...args.slice(1));
      handlers.length = 0;
    },
  };
}
