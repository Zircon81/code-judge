/**
 * 考试在线心跳：让监考端看到考生是否在线、是否已点「进入考试」、是否全屏、
 * 当前题目与无操作时长，并配合服务端发现同一账号多端/多窗口同时进入考试。
 *
 * 只上报状态标识，不上报按键、输入内容或剪贴板。
 * 页面隐藏或全屏状态变化时立即补一次心跳；其余每 10 秒一次。
 */
import * as api from './api.js';
import { CONFIG } from './config.js';

const INTERVAL_MS = CONFIG.examHeartbeatMs;
const SESSION_KEY = 'pyexam:exam-session';

/** 每个标签页独立的会话标识（刷新保持，新标签页/新设备不同）。 */
function sessionId() {
  const fresh = () => {
    const bytes = new Uint8Array(12);
    if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
    const fallback = 's-' + Date.now().toString(36) + '-' + Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    const raw = globalThis.crypto?.randomUUID?.() || fallback;
    return String(raw).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60);
  };
  try {
    const saved = sessionStorage.getItem(SESSION_KEY);
    if (saved && /^[A-Za-z0-9_-]{8,64}$/.test(saved)) return saved;
    const id = fresh();
    sessionStorage.setItem(SESSION_KEY, id);
    return id;
  } catch {
    return fresh();
  }
}

/**
 * 启动心跳。
 * @param {object} options
 * @param {string} options.examId
 * @param {Function} [options.questionId] 当前题目 id（函数或字符串）
 * @param {Function} [options.entered]    是否已点击「进入考试」
 * @param {Function} [options.fullscreen] 是否处于全屏
 * @param {Function} [options.hidden]     页面是否在后台
 * @param {Function} [options.idleSeconds] 距离上一次输入/操作的秒数
 * @param {(result:object)=>void} [options.onUpdate] 服务端返回后的回调
 */
/** 当前标签页的考试会话标识（供投屏上传与心跳共用）。 */
export function examSessionId() {
  return sessionId();
}

/** 读取本标签页缓存的每题作答时间段（刷新后不丢）。 */
function readTimings(key) {
  const map = new Map();
  try {
    const raw = JSON.parse(sessionStorage.getItem(key) || '[]');
    if (!Array.isArray(raw)) return map;
    for (const item of raw.slice(0, 200)) {
      const id = typeof item?.id === 'string' ? item.id : '';
      const firstAt = Number(item?.firstAt);
      const lastAt = Number(item?.lastAt);
      if (!id || !Number.isFinite(firstAt) || !Number.isFinite(lastAt)) continue;
      map.set(id, { id, firstAt: Math.max(0, Math.floor(firstAt)), lastAt: Math.max(0, Math.floor(lastAt)) });
    }
  } catch { /* 隐私模式或损坏数据：从空开始 */ }
  return map;
}

function saveTimings(key, map) {
  try {
    const list = [...map.values()].sort((a, b) => a.firstAt - b.firstAt).slice(0, 200);
    sessionStorage.setItem(key, JSON.stringify(list));
  } catch { /* ignore */ }
}

export function startExamPresence({
  examId,
  userId = '',
  questionId,
  entered,
  fullscreen,
  hidden,
  idleSeconds,
  onUpdate,
  intervalMs = INTERVAL_MS,
}) {
  const id = sessionId();
  let stopped = false;
  let timer = null;
  let delayed = null;
  let inFlight = false;
  let queued = false;
  let last = 0;
  const timingKey = 'pyexam:exam-timing:' + examId + ':' + String(userId || '');
  const timings = readTimings(timingKey);
  let currentQ = '';

  /* ---- 考试期间设备精确定位（浏览器 Geolocation，高精度；失败则服务端回退 IP 定位） ----
   * 对 15 秒内的有效样本按精度加权平滑，降低室内定位抖动；只随心跳上报，
   * 不落盘、不记录历史轨迹。定位不可用或被拒绝授权时静默忽略。 */
  let position = null;
  const posSamples = [];
  let geoWatchId = null;
  const geoSupported = typeof navigator !== 'undefined' && !!navigator.geolocation
    && typeof navigator.geolocation.watchPosition === 'function';

  function smoothPosition(list) {
    if (!list.length) return null;
    let minAcc = Infinity;
    for (const s of list) if (s.accuracy < minAcc) minAcc = s.accuracy;
    const kept = list.filter(s => s.accuracy <= minAcc * 1.8 + 10);
    let wsum = 0;
    let wlat = 0;
    let wlng = 0;
    let accSq = 0;
    for (const s of kept) {
      const w = 1 / ((s.accuracy + 5) ** 2);
      wsum += w;
      wlat += s.lat * w;
      wlng += s.lng * w;
      accSq += w * s.accuracy * s.accuracy;
    }
    if (!wsum) return null;
    const accuracy = Math.max(minAcc, Math.sqrt(accSq / wsum));
    return { lat: wlat / wsum, lng: wlng / wsum, accuracy: Math.round(accuracy * 10) / 10 };
  }

  function onPosition(fix) {
    const coords = fix?.coords;
    const lat = Number(coords?.latitude);
    const lng = Number(coords?.longitude);
    const accuracy = Number(coords?.accuracy);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return;
    if (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > 300) return;
    const at = Date.now();
    posSamples.push({ lat, lng, accuracy, at });
    while (posSamples.length > 12 || (posSamples.length && at - posSamples[0].at > 15000)) posSamples.shift();
    position = smoothPosition(posSamples);
  }

  function startPositionTracking() {
    if (geoWatchId !== null || !geoSupported) return;
    try {
      geoWatchId = navigator.geolocation.watchPosition(onPosition, () => { /* 拒绝授权或不可用：服务端回退 IP 定位 */ }, {
        enableHighAccuracy: true,
        maximumAge: 4000,
        timeout: 15000,
      });
    } catch {
      geoWatchId = null;
    }
  }

  function stopPositionTracking() {
    if (geoWatchId === null) return;
    try { navigator.geolocation.clearWatch(geoWatchId); } catch { /* ignore */ }
    geoWatchId = null;
    posSamples.length = 0;
    position = null;
  }

  const value = (source, fallback) => {
    try { return typeof source === 'function' ? source() : source; } catch { return fallback; }
  };

  /** 切题时记下上一题离开时间与本題开始/最近时间。 */
  function switchQuestion(nextId, at) {
    const q = String(nextId || '');
    if (!q) return false;
    let changed = false;
    if (currentQ && currentQ !== q) {
      const prev = timings.get(currentQ);
      if (prev && at > prev.lastAt) prev.lastAt = at;
      changed = true;
    }
    if (currentQ !== q) { currentQ = q; changed = true; }
    const entry = timings.get(q);
    if (!entry) {
      timings.set(q, { id: q, firstAt: at, lastAt: at });
      changed = true;
    } else if (at > entry.lastAt) {
      entry.lastAt = at;
      /* 停留期间每次心跳都会推进 lastAt，同样要落 sessionStorage，刷新后才不会退回旧时间 */
      changed = true;
    }
    if (changed) saveTimings(timingKey, timings);
    return changed;
  }

  function serializeTimings(now) {
    const q = String(value(questionId, '') || '');
    if (q) switchQuestion(q, now);
    if (currentQ) {
      const entry = timings.get(currentQ);
      if (entry && now > entry.lastAt) {
        entry.lastAt = now;
        saveTimings(timingKey, timings);
      }
    }
    return [...timings.values()].sort((a, b) => a.firstAt - b.firstAt).slice(0, 200);
  }

  const initialQuestion = String(value(questionId, '') || '');
  if (initialQuestion) switchQuestion(initialQuestion, Date.now());

  async function beat() {
    if (stopped || !examId) return;
    if (inFlight) { queued = true; return; }
    inFlight = true;
    try {
      const now = Date.now();
      const result = await api.reportPresence({
        examId,
        sessionId: id,
        questionId: String(value(questionId, '') || '').slice(0, 64),
        entered: !!value(entered, false),
        fullscreen: !!value(fullscreen, !!document.fullscreenElement),
        hidden: !!value(hidden, !!document.hidden),
        idleSec: Math.max(0, Math.min(86400, Math.round(Number(value(idleSeconds, 0)) || 0))),
        timings: serializeTimings(now),
        ...(position ? { position } : {}),
      });
      last = Date.now();
      if (!stopped && result && typeof onUpdate === 'function') {
        try { onUpdate(result); } catch { /* 回调异常不影响下一次心跳 */ }
      }
    } catch {
      /* 网络抖动：等待下一次心跳重试 */
    } finally {
      inFlight = false;
      if (queued && !stopped) {
        queued = false;
        kick(200);
      }
    }
  }

  function kick(delay = 0) {
    if (stopped) return;
    if (delayed) clearTimeout(delayed);
    delayed = setTimeout(() => { delayed = null; beat(); }, delay);
  }

  const onVisibility = () => kick(350);
  const onFullscreen = () => kick(350);

  startPositionTracking();
  beat();
  timer = setInterval(beat, intervalMs);
  try {
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('fullscreenchange', onFullscreen);
  } catch { /* 测试或受限环境 */ }

  return {
    sessionId: id,
    get lastBeat() { return last; },
    /** 切换当前题时调用：记录上一题离开时间、新题开始时间，并立即上报。 */
    setQuestion(nextId) {
      if (stopped) return;
      if (switchQuestion(nextId, Date.now())) kick(0);
    },
    /** 提交判题等关键时刻调用：刷新当前题最近时间并立即上报。 */
    touch() {
      if (stopped) return;
      const now = Date.now();
      if (currentQ) {
        const entry = timings.get(currentQ);
        if (entry && now > entry.lastAt) {
          entry.lastAt = now;
          saveTimings(timingKey, timings);
        }
      }
      kick(0);
    },
    push() { kick(0); },
    stop() {
      stopped = true;
      stopPositionTracking();
      if (timer) clearInterval(timer);
      timer = null;
      if (delayed) clearTimeout(delayed);
      delayed = null;
      try {
        document.removeEventListener('visibilitychange', onVisibility);
        document.removeEventListener('fullscreenchange', onFullscreen);
      } catch { /* ignore */ }
    },
  };
}
