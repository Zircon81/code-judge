/** 全局常量：只放静态数据，不产生副作用。 */

/*
 * 反代前缀。
 *
 * 主站把本项目通过 `/p/code-judge/` 反代到 4567 时，页面 URL 是
 * `/p/code-judge/…`，API 必须跟着挂到该前缀下 —— 否则 fetch('/api/…')
 * 会打到主站根（那里没有这套路由），登录 404、判题失败。
 * 独立运行（`https://localhost:4567/`）时 pathname 不含 `/p/`，前缀为空，
 * apiBase 仍是 `/api`，行为不变。
 */
export const PROXY_PREFIX = (() => {
  try { return (window.location.pathname.match(/^\/p\/[^/]+/) || [''])[0]; }
  catch { return ''; }
})();

/*
 * 服务端运行时配置（由页面注入 globalThis.__CODEJUDGE_CONFIG__）。
 * 离线或静态托管没有注入时退回默认值，默认值与服务端一致。
 * 判定范围与 server/config.js CLIENT 保持一致，非法值回退默认值。
 */
const injectedConfig = (() => {
  try {
    const raw = globalThis.__CODEJUDGE_CONFIG__;
    return raw && typeof raw === 'object' ? raw : {};
  } catch { return {}; }
})();

function runtimeNumber(value, fallback, { min = -Infinity, max = Infinity } = {}) {
  const n = Number(value);
  return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
}

export const CONFIG = {
  /** 题库地址：静态 JSON，离线也能读，因此不依赖后端在线。 */
  apiBase: PROXY_PREFIX + '/api',
  storageKey: 'pyexam:v1',
  /** 浏览器内离线运行的单次执行时限（毫秒）。 */
  timeoutMs: runtimeNumber(injectedConfig.timeoutMs, 4000, { min: 100, max: 120000 }),
  pyodide: {
    version: '0.28.3',
    /** 本地内置的 Pyodide 运行时（public/vendor/pyodide/），兼容反向代理前缀，不依赖外网 CDN。 */
    path: new URL('../vendor/pyodide/0.28.3/', import.meta.url).href,
  },
  /** 草稿自动保存的最小间隔（毫秒）。 */
  autosaveMs: runtimeNumber(injectedConfig.autosaveMs, 600, { min: 50, max: 60000 }),
  /** 考试心跳间隔（毫秒）。 */
  examHeartbeatMs: runtimeNumber(injectedConfig.examHeartbeatMs, 10000, { min: 1000, max: 300000 }),
  /** 投屏上传间隔、压缩宽度与 JPEG 质量。 */
  screenIntervalMs: runtimeNumber(injectedConfig.screenIntervalMs, 2200, { min: 500, max: 60000 }),
  screenMaxWidth: runtimeNumber(injectedConfig.screenMaxWidth, 480, { min: 160, max: 1920 }),
  screenJpegQuality: runtimeNumber(injectedConfig.screenJpegQuality, 0.6, { min: 0.1, max: 1 }),
  /** 监考面板自动刷新间隔与投屏画面新鲜度阈值（毫秒）。 */
  monitorRefreshMs: runtimeNumber(injectedConfig.monitorRefreshMs, 5000, { min: 1000, max: 300000 }),
  monitorScreenFreshMs: runtimeNumber(injectedConfig.monitorScreenFreshMs, 12000, { min: 1000, max: 600000 }),
  /** 监考面板位置地图的最短刷新间隔（毫秒）。 */
  monitorGeoMapMs: runtimeNumber(injectedConfig.monitorGeoMapMs, 30000, { min: 1000, max: 600000 }),
  /** 交卷自动重试间隔、模式轮询间隔（毫秒）。 */
  finishRetryMs: runtimeNumber(injectedConfig.finishRetryMs, 5000, { min: 1000, max: 300000 }),
  modePollMs: runtimeNumber(injectedConfig.modePollMs, 15000, { min: 1000, max: 600000 }),
  /** 全屏重试冷却、草稿推送防抖、提示停留（毫秒）。 */
  fullscreenRetryArmMs: runtimeNumber(injectedConfig.fullscreenRetryArmMs, 3000, { min: 0, max: 60000 }),
  draftPushDebounceMs: runtimeNumber(injectedConfig.draftPushDebounceMs, 3000, { min: 0, max: 360000 }),
  hintToastMs: runtimeNumber(injectedConfig.hintToastMs, 2000, { min: 0, max: 360000 }),
};

export const PY_KEYWORDS = new Set(
  ('and as assert async await break class continue def del elif else except False finally for from ' +
    'global if import in is lambda nonlocal not or pass raise return True try while with yield None ' +
    'match case').split(' ')
);

export const PY_BUILTINS = new Set(
  ('print input int str float bool range len sum min max sorted map filter list tuple dict set abs ' +
    'all any enumerate zip round open isinstance type reversed').split(' ')
);

/** 补全候选：按常用度排序，前缀匹配后取前 9 个。 */
export const COMPLETIONS = [
  'print', 'input', 'int', 'str', 'float', 'range', 'len', 'sum', 'map', 'list',
  'tuple', 'dict', 'set', 'sorted', 'enumerate', 'zip', 'min', 'max', 'abs',
  'for', 'while', 'if', 'elif', 'else', 'def', 'return', 'break', 'continue',
];

/** 回车时额外补一层缩进的关键字（Python 冒号结尾）。 */
export const INDENT_AFTER = /:\s*(#.*)?$/;

/** 自动补全括号的配对。 */
export const BRACKET_PAIRS = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'" };
