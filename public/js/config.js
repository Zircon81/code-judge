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

export const CONFIG = {
  /** 题库地址：静态 JSON，离线也能读，因此不依赖后端在线。 */
  apiBase: PROXY_PREFIX + '/api',
  storageKey: 'pyexam:v1',
  /** 与服务端 judge.js 的超时保持一致，避免两边判罚标准不同。 */
  timeoutMs: 4000,
  pyodide: {
    version: '0.28.3',
    /** 本地内置的 Pyodide 运行时（public/vendor/pyodide/），兼容反向代理前缀，不依赖外网 CDN。 */
    path: new URL('../vendor/pyodide/0.28.3/', import.meta.url).href,
  },
  /** 草稿自动保存的最小间隔（毫秒）。 */
  autosaveMs: 600,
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
