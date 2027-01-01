/**
 * 通知系统。
 *
 * 设计目标是「别吵，但别漏」：
 *   · 同一条信息不该用三种方式重复播报
 *   · 该打扰的时候必须能打断（考试剩 1 分钟）
 *   · 不该打扰的时候完全静音（草稿自动保存成功）
 *
 * 强度分四档，由「事件类型 + 当前处境」共同决定，不是调用方硬编码：
 *
 *   silent     只进通知中心，不弹任何东西
 *   normal     右下角 toast，几秒后自己消失
 *   prominent  顶部横幅，要手动关掉
 *   urgent     横幅 + 浏览器原生通知 + 提示音 + 标题闪烁
 *
 * 所谓「智能」就是下面 resolveLevel() 那几行：
 * 页面在后台时 toast 看不见 → 自动升一档；
 * 考试进行中错过一条就影响成绩 → 全部升一档；
 * 用户明确关掉声音 → 降到 prominent，不白叫。
 */

/*
 * 依赖方向：notify.js → api.js / state.js。
 * 反向都没有（api.js 和 state.js 都不 import notify.js），不会成环。
 */
import * as api from './api.js';
import { state as appState } from './state.js';
import { getSetting, setSetting, onSettingsChange } from './settings.js';

/* ---------------- 分级 ---------------- */

export const LEVEL = {
  silent: 0,
  normal: 1,
  prominent: 2,
  urgent: 3,
};

const LEVEL_NAME = ['silent', 'normal', 'prominent', 'urgent'];

/**
 * 事件表。
 *
 * 每个事件定一个**基准强度**，表示「正常情况下它有多重要」。
 * 实际强度还会经过 resolveLevel 调整，这里只是起点。
 */
const RULES = {
  /* 考试相关：都重要，但不能全都是 urgent，否则 urgent 就不值钱了 */
  'exam.start': { level: 'prominent', title: '考试开始', icon: '▶' },
  'exam.ending': { level: 'urgent', title: '考试即将结束', icon: '⏳' },
  'exam.ended': { level: 'prominent', title: '考试已结束', icon: '■' },
  'exam.submitted': { level: 'prominent', title: '已交卷', icon: '✓' },

  /* 判题：结果要能立刻看到，但不需要打断 */
  'judge.done': { level: 'normal', title: '判题完成', icon: '◇' },
  'judge.failed': { level: 'prominent', title: '判题失败', icon: '!' },

  /* 数据安全：静默保存成功不播报，失败必须说 */
  'draft.failed': { level: 'prominent', title: '草稿未保存', icon: '!' },
  'draft.saved': { level: 'silent', title: '草稿已保存', icon: '·' },

  /* 考试纪律 */
  'violation': { level: 'urgent', title: '违规警告', icon: '⚠' },

  /*
   * 作业截止提醒。
   *
   * 基准定 prominent：作业不像考试那样「错过就交不了卷」，
   * 但错过就是没了，值得一条要手动关掉的提醒 —— 而不是滑过去就忘的轻提示。
   */
  'assignment.due': { level: 'prominent', title: '作业即将截止', icon: '⏳' },

  /*
   * 后台操作。
   *
   * 后台原来用 `say()` —— 屏幕中间一行绿字、4 秒消失，
   * 没有图标、没有历史、失败了要盯着看才不错过。
   * 现在统一走这里：成功是普通的轻提示，失败升一档要手动关。
   */
  'admin.ok': { level: 'normal', title: '操作成功', icon: '✓' },
  'admin.fail': { level: 'prominent', title: '操作失败', icon: '!' },
  'admin.busy': { level: 'silent', title: '处理中', icon: '·' },

  /* 兜底 */
  'system': { level: 'normal', title: '系统通知', icon: '·' },
};

/* 提示音的三种气质：上行 / 下行 / 警报 */
const TONES = {
  ok: [[660, 0], [880, .09]],
  down: [[660, 0], [440, .1]],
  alarm: [[880, 0], [880, .18], [660, .36]],
};

/* ---------------- 状态 ---------------- */

/*
 * 偏好存在两处：
 *   服务端（权威）—— 按 userId 隔离，换设备/换地址都还在
 *   localStorage（缓存）—— 按 userId 隔离，不联网也能立刻生效
 *
 * 为什么服务端也要存：localStorage 是**按 origin 隔离**的，
 * 服务器重启后访问地址一变（localhost ↔ 127.0.0.1、端口改动、
 * 局域网 IP 变化），浏览器就当成另一个站点，本地那份直接读不到。
 * 「上课时按了静默，重启回来又开始吵」就是这么来的。
 *
 * 为什么本地也要按 userId：原来只有一个全局 key，同一台机器上
 * A 用户设了静默，B 用户登录会继承 —— 服务端按用户存之后，
 * 本地缓存跟着按用户存，两边口径一致。
 */
const STORE_PREF = 'pyexam:notify:pref';
const STORE_LOG = 'pyexam:notify:log';

/** 只认这几个键，其余的一概不收。 */
const PREF_KEYS = ['enabled', 'silent', 'sound', 'native'];

/** 取某个用户的本地偏好键；没登录时用 'anon'。 */
const prefKey = (uid) => `${STORE_PREF}:${uid || 'anon'}`;

/** 只保留认识的布尔字段。 */
function pickPref(input) {
  const out = {};
  const src = input && typeof input === 'object' ? input : {};
  for (const k of PREF_KEYS) {
    if (k in src) out[k] = !!src[k];
  }
  return out;
}

/** 通知中心保留多少条。 */
const LOG_MAX = 50;

/** 同一条通知在这些毫秒内不重复播报。 */
const DEDUPE_MS = 8000;

const state = {
  /** 当前是否在考试中 —— 由 main.js 通过 setContext 更新 */
  exam: false,
  /** 用户偏好 */
  pref: {
    enabled: true,     // 总开关（关掉 = 一条都不记）
    /*
     * 静默：照常记录，但不弹任何东西。
     *
     * 和 `enabled` 的区别是「要不要留档」：
     *   enabled=false → 连历史都不记，等于这个功能不存在
     *   silent=true   → 历史照记，只是不出声、不弹窗
     *
     * 后者才是日常会用的 —— 上课/开会时临时按一下，
     * 事后回来翻通知中心，该看到的都还在。
     */
    silent: false,
    sound: true,       // 提示音
    native: true,      // 浏览器原生通知
  },
  /** 最近播报过的记录：key -> 时间戳（去重用） */
  seen: new Map(),
  /** 通知中心的历史 */
  log: [],
  /** 浏览器通知权限：default / granted / denied / unsupported */
  permission: 'default',
};

/* ---------------- 原生能力 ---------------- */

function loadPref() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_PREF) || 'null');
    if (raw && typeof raw === 'object') Object.assign(state.pref, raw);
  } catch { /* 存储坏了就用默认值 */ }
}

/**
 * 读某个用户的本地偏好。
 *
 * 先读按用户分的键，没有再退回旧的全局键（升级迁移）——
 * 老版本只有 `pyexam:notify:pref` 一个键，升级后第一次同步时
 * 会被搬进新的按用户键。
 */
function readPrefFor(uid) {
  try {
    const scoped = localStorage.getItem(prefKey(uid));
    if (scoped) {
      const raw = JSON.parse(scoped);
      if (raw && typeof raw === 'object') return raw;
    }

    const legacy = localStorage.getItem(STORE_PREF);
    if (legacy) {
      const raw = JSON.parse(legacy);
      if (raw && typeof raw === 'object') return raw;
    }
  } catch { /* 忽略 */ }
  return null;
}

/** 写到某个用户的本地键。 */
function savePrefFor(uid, pref) {
  try {
    localStorage.setItem(prefKey(uid), JSON.stringify(pref));
  } catch { /* 隐私模式忽略 */ }
}

function savePref() {
  try { localStorage.setItem(STORE_PREF, JSON.stringify(state.pref)); } catch { /* 忽略 */ }
}

/*
 * 通知中心的历史。
 *
 * 跟账号走 —— 换设备登录还能看到之前错过哪些提醒。
 * 用 settings 模块（服务端权威 + 本地缓存），不再单独存 localStorage。
 */
function loadLog() {
  const raw = getSetting('notifyLog', []);
  if (Array.isArray(raw)) state.log = raw.slice(0, LOG_MAX);
}

function saveLog() {
  setSetting('notifyLog', state.log.slice(0, LOG_MAX));
}

/**
 * 重新从当前账号的设置里读取通知历史。
 *
 * 模块加载时尚未登录，读到的只是 anon 或旧全局键；登录后 settings 会把
 * 服务端按账号保存的 notifyLog 同步进本地，这里跟着刷新，避免面板空白或
 * 下次写回时把账号的历史覆盖掉。
 */
export function reloadLog() {
  const raw = getSetting('notifyLog', []);
  const next = Array.isArray(raw) ? raw.slice(0, LOG_MAX) : [];
  let same = next.length === state.log.length;
  if (same) {
    try { same = JSON.stringify(next) === JSON.stringify(state.log); } catch { same = false; }
  }
  if (same) return false;
  state.log = next;
  emit();
  return true;
}

/* 登录后 syncSettings 写回服务端设置、或别的标签页改了通知历史时同步内存副本。 */
onSettingsChange(changed => {
  if (Array.isArray(changed) && changed.includes('notifyLog')) reloadLog();
});

/**
 * 提示音。
 *
 * 用 WebAudio 现场合成，不加载音频文件 —— 三个音加起来不到 20 行，
 * 而 mp3 要先下载、再解码，还要处理「用户没交互过不能播」的限制。
 *
 * AudioContext 必须在用户手势之后创建，否则会被挂起；
 * 这里在首次调用时创建，之后复用。
 */
let audioCtx = null;

function beep(tone = 'ok') {
  if (!state.pref.sound) return;

  const notes = TONES[tone] || TONES.ok;

  try {
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      audioCtx = new Ctx();
    }

    /*
     * suspended 是常见状态：浏览器要求「用户先和页面交互」才允许发声。
     * 这里是静默失败 —— 用户没交互过，本来也不该突然响。
     */
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => null);

    const t0 = audioCtx.currentTime;

    for (const [freq, delay] of notes) {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();

      osc.type = 'sine';
      osc.frequency.value = freq;

      /*
       * 音量包络：0 → 0.12 → 0。
       * 直接 start/stop 会有一声「咔」，两头必须归零。
       */
      const start = t0 + delay;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(0.12, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.16);

      osc.connect(gain).connect(audioCtx.destination);
      osc.start(start);
      osc.stop(start + 0.18);
    }
  } catch { /* 声音失败不影响通知本身 */ }
}

function initPermission() {
  if (typeof Notification === 'undefined') {
    state.permission = 'unsupported';
    return;
  }
  state.permission = Notification.permission;
}

/**
 * 请求浏览器通知权限。
 *
 * 只在真正要用的时候才问，不在页面加载时弹 ——
 * 刚打开就被问「允许通知吗」是最招人烦的做法，
 * 而那时用户还不知道这个应用会给他什么通知。
 */
export async function requestNativePermission() {
  if (typeof Notification === 'undefined') return 'unsupported';
  if (Notification.permission !== 'default') {
    state.permission = Notification.permission;
    return state.permission;
  }
  try {
    state.permission = await Notification.requestPermission();
  } catch {
    state.permission = 'denied';
  }
  return state.permission;
}

function nativeNotify({ title, body, tag }) {
  if (!state.pref.native) return;
  if (state.permission !== 'granted') return;

  try {
    const n = new Notification(title, {
      body,
      tag,
      /* 同一个 tag 的新通知会替换旧的，不会堆一屏 */
      renotify: false,
      silent: true,   // 声音由我们自己放，避免两声
    });
    /* 点通知回到页面 */
    n.onclick = () => {
      try { window.focus(); } catch { /* 忽略 */ }
      n.close();
    };
    /* 十秒后自动关，避免通知中心堆一堆 */
    setTimeout(() => { try { n.close(); } catch { /* 忽略 */ } }, 10000);
  } catch { /* 忽略 */ }
}

/* 标题闪烁：页面在后台时才用，否则纯属干扰 */
let flashTimer = null;
const TITLE_BASE = typeof document !== 'undefined' ? document.title : '';

function startTitleFlash(text) {
  if (flashTimer) return;
  let on = false;
  flashTimer = setInterval(() => {
    on = !on;
    document.title = on ? `【${text}】` : TITLE_BASE;
  }, 1200);
}

export function stopTitleFlash() {
  if (!flashTimer) return;
  clearInterval(flashTimer);
  flashTimer = null;
  document.title = TITLE_BASE;
}

/* ---------------- 强度判定 ---------------- */

/**
 * 把「事件基准强度」和「当前处境」合成为实际强度。
 *
 * 规则按优先级：
 *   1. 总开关关掉 → 一律 silent
 *   2. 页面在后台 → 至少 prominent（toast 看不见等于没通知）
 *   3. 考试进行中 → 再升一档（错过一条就影响成绩）
 *   4. 关掉声音 → urgent 降为 prominent（叫不醒就别装 urgent）
 */
function resolveLevel(baseLevel) {
  /* 总开关关掉：连历史都不记（`notify()` 里会直接 return） */
  if (!state.pref.enabled) return LEVEL.silent;

  /*
   * 静默模式：**保留记录，但不出声**。
   *
   * 放在「后台升档」「考试升档」之前 —— 静默是用户的明确意愿，
   * 不该因为「页面在后台」或「正在考试」被自动推翻。
   * 那两条规则的目的是「别让人错过」，而静默的意思是「我就是要先错过」。
   */
  if (state.pref.silent) return LEVEL.silent;

  let n = LEVEL[baseLevel] ?? LEVEL.normal;

  if (document.hidden && n < LEVEL.prominent) n = LEVEL.prominent;
  if (state.exam && n < LEVEL.urgent) n += 1;
  if (!state.pref.sound && n === LEVEL.urgent) n = LEVEL.prominent;

  return Math.max(0, Math.min(3, n));
}

/* ---------------- toast ---------------- */

let toastWrap = null;

function ensureToastWrap() {
  if (toastWrap && document.body.contains(toastWrap)) return toastWrap;

  toastWrap = document.createElement('div');
  toastWrap.className = 'toast-wrap';
  toastWrap.setAttribute('role', 'log');
  toastWrap.setAttribute('aria-live', 'polite');
  document.body.append(toastWrap);
  return toastWrap;
}

/**
 * 弹一条 toast。
 *
 * normal 4 秒自动消失；prominent / urgent 不自动消失，要手动关 ——
 * 「考试即将结束」这种如果 4 秒就滑走了，等于没提醒。
 */
function showToast({ level, title, body, icon, onClose }) {
  const wrap = ensureToastWrap();

  const box = document.createElement('div');
  box.className = 'toast toast--' + LEVEL_NAME[level];

  const head = document.createElement('div');
  head.className = 'toast-head';

  const mark = document.createElement('span');
  mark.className = 'toast-icon';
  mark.setAttribute('aria-hidden', 'true');
  mark.textContent = icon || '·';

  const name = document.createElement('strong');
  name.className = 'toast-title';
  name.textContent = title;

  head.append(mark, name);

  /* prominent 及以上给关闭按钮；normal 自己会消失，不需要 */
  const dismissible = level >= LEVEL.prominent;
  if (dismissible) {
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'toast-close';
    close.setAttribute('aria-label', '关闭');
    close.textContent = '×';
    close.addEventListener('click', () => {
      box.remove();
      if (typeof onClose === 'function') onClose();
    });
    head.append(close);
  }

  box.append(head);

  if (body) {
    const text = document.createElement('p');
    text.className = 'toast-body';
    text.textContent = body;
    box.append(text);
  }

  wrap.append(box);

  if (!dismissible) {
    setTimeout(() => {
      box.classList.add('is-leaving');
      setTimeout(() => box.remove(), 220);
    }, 4000);
  }

  return box;
}

/* ---------------- 对外 API ---------------- */

/**
 * 发一条通知。
 *
 * @param {string} kind 事件类型，见 RULES
 * @param {object} [opts]
 * @param {string} [opts.title] 覆盖默认标题
 * @param {string} [opts.body]  正文
 * @param {string} [opts.key]   去重键（默认同 kind + title）
 * @param {string} [opts.tone]  提示音：ok / down / alarm
 * @param {number} [opts.dedupeMs] 去重窗口，默认 8 秒
 */
export function notify(kind, opts = {}) {
  const rule = RULES[kind] || RULES.system;

  const title = opts.title || rule.title;
  const body = String(opts.body || '');
  const key = opts.key || `${kind}|${title}`;

  /* 去重：同一条信息在窗口内只播一次 */
  const now = Date.now();
  const last = state.seen.get(key) || 0;
  const dedupeMs = Number.isFinite(opts.dedupeMs) ? opts.dedupeMs : DEDUPE_MS;

  if (now - last < dedupeMs) return null;
  state.seen.set(key, now);

  /* 定期清理，避免 Map 无限增长 */
  if (state.seen.size > 200) {
    for (const [k, t] of state.seen) {
      if (now - t > dedupeMs * 10) state.seen.delete(k);
    }
  }

  const level = resolveLevel(rule.level);

  /* 1. 进历史（silent 也进，通知中心就是干这个的） */
  const entry = {
    id: 'n' + now.toString(36) + Math.random().toString(36).slice(2, 5),
    kind,
    level,
    title,
    body,
    icon: opts.icon || rule.icon || '·',
    at: now,
    read: false,
  };
  state.log.unshift(entry);
  if (state.log.length > LOG_MAX) state.log.length = LOG_MAX;
  saveLog();

  const detail = { ...entry };

  /* 2. 按强度播报 */
  if (level >= LEVEL.normal) {
    showToast(detail);
  }

  if (level >= LEVEL.prominent) {
    /* 页面在后台才有必要闪烁标题 */
    if (document.hidden) startTitleFlash(title);

    /*
     * 只有 urgent 才发系统级通知。
     *
     * prominent 已经有一条顶部横幅了，再弹一条系统通知属于重复 ——
     * 而且浏览器通知会打断用户在其他应用里的事，代价不小。
     */
    if (level >= LEVEL.urgent) {
      nativeNotify({ title, body, tag: key });
    }
  }

  if (level >= LEVEL.urgent || (level >= LEVEL.prominent && state.exam)) {
    beep(opts.tone || (kind === 'violation' || kind === 'exam.ending' ? 'alarm' : 'ok'));
  }

  /* 3. 通知中心角标 */
  emit();

  return detail;
}

/* 订阅：UI 层用它刷新面板与角标 */
const listeners = new Set();

function emit() {
  for (const fn of listeners) {
    try { fn(state); } catch { /* 单个订阅者出错不影响别人 */ }
  }
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/* ---------------- 读写状态 ---------------- */

export function getState() {
  return {
    ...state,
    unread: state.log.filter(x => !x.read).length,
  };
}

export function markAllRead() {
  for (const x of state.log) x.read = true;
  saveLog();
  emit();
}

export function clearLog() {
  state.log = [];
  saveLog();
  emit();
}

/** 由 main.js 在模式变化时调用 —— 考试中通知会升一档。 */
export function setContext({ exam } = {}) {
  if (typeof exam === 'boolean') state.exam = exam;
}

export function setPref(patch = {}) {
  Object.assign(state.pref, patch);

  /* 本地两份都写：新的按用户键 + 旧的全局键（兼容老数据） */
  savePrefFor(currentUid(), state.pref);
  savePref();

  emit();

  /* 服务端才是权威副本 —— 本地丢了还能找回来 */
  pushPrefToServer();
}

/**
 * 登录后与服务端对齐。
 *
 * 顺序很重要：先本地（立刻可用），再服务端（权威），
 * 服务端有记录就以它为准；没有则把本地这份当作初始值传上去。
 *
 * @param {string} [uid] 用户 id；不传就取当前登录用户
 */
export async function syncPref(uid = '') {
  const id = uid || currentUid();
  if (!id) return;

  const local = readPrefFor(id);
  if (local) Object.assign(state.pref, pickPref(local));

  try {
    const res = await api.getNotifyPref();

    if (res?.pref) {
      /* 服务端有记录 —— 以它为准 */
      Object.assign(state.pref, pickPref(res.pref));
      savePrefFor(id, state.pref);
    } else {
      /* 服务端还没有这个用户的记录 —— 把本地这份当初始值传上去 */
      await api.saveNotifyPref(pickPref(state.pref)).catch(() => null);
      savePrefFor(id, state.pref);
    }
  } catch { /* 未登录或离线：本地值继续用，不打断界面 */ }

  emit();
}

/** 当前用户 id（按用户隔离偏好用）。 */
function currentUid() {
  return appState?.user?.id || '';
}

/** 把偏好推到服务端。失败静默 —— 通知设置不该因为网络问题报错。 */
function pushPrefToServer() {
  if (!currentUid()) return;
  api.saveNotifyPref(pickPref(state.pref)).catch(() => null);
}

/* ---------------- 初始化 ---------------- */

loadPref();
loadLog();
initPermission();

/* 用户回到页面时停掉标题闪烁 */
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) stopTitleFlash();
});

/* 首次用户交互时初始化音频上下文（浏览器要求） */
const primeAudio = () => {
  try {
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) audioCtx = new Ctx();
    }
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => null);
  } catch { /* 忽略 */ }
  document.removeEventListener('pointerdown', primeAudio);
  document.removeEventListener('keydown', primeAudio);
};

document.addEventListener('pointerdown', primeAudio, { once: true });
document.addEventListener('keydown', primeAudio, { once: true });
