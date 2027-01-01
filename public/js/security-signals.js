/**
 * 客户端安全信号采集：操控检测与远程环境检测。
 *
 * 只采集环境特征与交互统计（点击/键盘/输入次数、时间间隔波动、可见性切换），
 * 不采集输入内容、密码、页面文本或任何业务数据。
 * 登录时随请求上报一次；登录后可通过 /api/security/telemetry 再上报一次环境快照。
 */

const state = {
  installed: false,
  trustedClicks: 0,
  trustedKeys: 0,
  trustedInputs: 0,
  synthetic: 0,
  intervals: [],
  lastAt: 0,
  startedAt: Date.now(),
  visibilityChanges: 0,
  media: null,
};

function noteEvent(isTrusted) {
  const now = Date.now();
  if (isTrusted) {
    /* 具体类型由调用方递增，这里只负责合成事件与节奏统计 */
  } else {
    state.synthetic += 1;
  }
  const delta = now - state.lastAt;
  if (state.lastAt && delta > 0 && delta < 5000 && state.intervals.length < 30) {
    state.intervals.push(delta);
  }
  state.lastAt = now;
}

/** 安装全局交互监听（幂等）。 */
export function installSecurityTracker() {
  if (typeof window === 'undefined' || state.installed) return;
  state.installed = true;
  try {
    window.addEventListener('click', event => {
      if (event.isTrusted) state.trustedClicks += 1;
      noteEvent(event.isTrusted);
    }, true);
    window.addEventListener('keydown', event => {
      if (event.isTrusted) state.trustedKeys += 1;
      noteEvent(event.isTrusted);
    }, true);
    window.addEventListener('input', event => {
      if (event.isTrusted) state.trustedInputs += 1;
      noteEvent(event.isTrusted);
    }, true);
    document.addEventListener('visibilitychange', () => { state.visibilityChanges += 1; }, true);
  } catch { /* 忽略 */ }
  refreshMediaCounts();
}

/** 异步刷新媒体设备计数（摄像头/麦克风数量，不请求权限、不读取内容）。 */
export async function refreshMediaCounts() {
  try {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.enumerateDevices !== 'function') return;
    const list = await navigator.mediaDevices.enumerateDevices();
    state.media = {
      audio: list.filter(item => item.kind === 'audioinput').length,
      video: list.filter(item => item.kind === 'videoinput').length,
    };
  } catch { /* 无权限或环境不支持时忽略 */ }
}

function detectAutomationGlobals() {
  const found = [];
  try {
    const probes = [
      ['__playwright', 'Playwright'],
      ['__pw_manual', 'Playwright'],
      ['__puppeteer_evaluation_script__', 'Puppeteer'],
      ['__webdriver_evaluate', 'WebDriver'],
      ['__selenium_unwrapped', 'Selenium'],
      ['__fxdriver_evaluate', 'Selenium'],
      ['_phantom', 'PhantomJS'],
      ['callPhantom', 'PhantomJS'],
      ['domAutomation', 'DOM Automation'],
      ['__nightmare', 'Nightmare'],
      ['__driver_evaluate', 'WebDriver'],
    ];
    for (const [key, label] of probes) {
      if (key in window) found.push(label);
    }
    if (!found.includes('ChromeDriver')) {
      for (const key of Object.keys(window)) {
        if (/^cdc_/.test(key)) { found.push('ChromeDriver'); break; }
      }
    }
  } catch { /* 忽略 */ }
  return [...new Set(found)];
}

function readWebgl() {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
    if (!gl) return { renderer: '', vendor: '' };
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return {
      renderer: ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '').slice(0, 160) : '',
      vendor: ext ? String(gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) || '').slice(0, 120) : '',
    };
  } catch {
    return { renderer: '', vendor: '' };
  }
}

function interactionSummary() {
  const intervals = state.intervals;
  let cv = -1;
  if (intervals.length >= 8) {
    const mean = intervals.reduce((a, b) => a + b, 0) / intervals.length;
    if (mean > 0) {
      const variance = intervals.reduce((a, b) => a + (b - mean) ** 2, 0) / intervals.length;
      cv = Math.round((Math.sqrt(variance) / mean) * 1000) / 1000;
    }
  }
  return {
    trustedClicks: state.trustedClicks,
    trustedKeys: state.trustedKeys,
    trustedInputs: state.trustedInputs,
    synthetic: state.synthetic,
    samples: intervals.length,
    cv,
    elapsedMs: Date.now() - state.startedAt,
  };
}

/** 采集一份可序列化的环境信号快照；任何异常都降级为 null，不影响登录。 */
export function collectSecuritySignals() {
  try {
    const scr = window.screen || {};
    const gl = readWebgl();
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection || {};
    let timezone = '';
    try { timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { /* 忽略 */ }
    return {
      webdriver: navigator.webdriver === true,
      automationGlobals: detectAutomationGlobals(),
      plugins: navigator.plugins ? navigator.plugins.length : 0,
      languages: Array.isArray(navigator.languages) ? navigator.languages.slice(0, 6) : [],
      timezone,
      timezoneOffset: new Date().getTimezoneOffset(),
      screen: {
        w: scr.width || 0,
        h: scr.height || 0,
        availW: scr.availWidth || 0,
        availH: scr.availHeight || 0,
        colorDepth: scr.colorDepth || 0,
        pixelRatio: window.devicePixelRatio || 1,
        extended: scr.isExtended === true,
      },
      hardwareConcurrency: navigator.hardwareConcurrency || 0,
      deviceMemory: navigator.deviceMemory || 0,
      webglRenderer: gl.renderer,
      webglVendor: gl.vendor,
      touch: 'ontouchstart' in window || (navigator.maxTouchPoints || 0) > 0,
      media: state.media || null,
      interaction: interactionSummary(),
      visibilityChanges: state.visibilityChanges,
      connection: { effectiveType: conn.effectiveType || '', rtt: conn.rtt || 0 },
    };
  } catch {
    return null;
  }
}
