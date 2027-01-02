/**
 * 离线工作台本地数据模型与同步合并（纯函数 + 安全存储包装）。
 *
 * 覆盖三类数据：
 *   - 草稿仓库（version 3）：drafts[] + deleted[] 墓碑，删除可跨设备传播；
 *   - 自测（version 2）：history / stats（累计、分类统计、错题本、收藏）/ session（进行中练习）；
 *   - 记忆卡（version 1）：progress[cardId] / history / lastSessionAt。
 *
 * 云同步快照格式：{ kind, version: 2, exportedAt, deviceId, drafts, quiz, cards }。
 * 合并遵循三方合并（base = 上次同步成功时的快照）：
 *   - 草稿：单边修改取修改方；双边修改且内容不同按冲突策略处理（保留两份 / 本地 / 云端）；
 *   - 自测：历史与收藏取并集，错题本按条目 latest-wins，累计计数按 base 增量累加；
 *   - 记忆卡：进度按卡片 latest-wins，复习历史取并集。
 * 进行中的自测会话与设备设置不进入快照指纹，避免仅切换界面状态就触发同步。
 */

export const KEYS = {
  drafts: 'code-judge:offline-drafts',
  quiz: 'code-judge:offline-quiz',
  cards: 'code-judge:offline-cards',
  syncBase: 'code-judge:offline-sync-base',
  syncMeta: 'code-judge:offline-sync-meta',
  conflicts: 'code-judge:offline-conflicts',
  settings: 'code-judge:offline-settings',
  device: 'code-judge:offline-device',
};

export const SNAPSHOT_KIND = 'code-judge-offline-workspace';
export const SNAPSHOT_VERSION = 2;
export const CONFLICT_POLICIES = ['both', 'local', 'remote'];
export const QUIZ_MODES = ['normal', 'wrong', 'favorites'];

const LANGUAGES = ['python', 'cpp', 'c', 'text'];
const isObj = value => !!value && typeof value === 'object' && !Array.isArray(value);
const clampText = (value, max) => String(value ?? '').slice(0, max);
const finiteNumber = (value, fallback = 0) => (Number.isFinite(Number(value)) ? Number(value) : fallback);

/* ================= 存储包装 ================= */
import { isProtectedKey, readRaw, writeRaw, removeRaw } from './offline-vault.js';

function storage() {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}
/** 读取存储原文：受保护键来自已解锁的内存明文，其余走 localStorage。 */
export function readStorage(key) {
  if (isProtectedKey(key)) return readRaw(key);
  const store = storage();
  if (!store) return null;
  try { return store.getItem(key); } catch { return null; }
}
/** 写入存储原文：受保护键加密落盘（异步），其余直接写 localStorage。 */
export function writeStorage(key, value) {
  if (isProtectedKey(key)) return writeRaw(key, value);
  const store = storage();
  if (!store) return false;
  try { store.setItem(key, String(value)); return true; } catch { return false; }
}
export function removeStorage(key) {
  if (isProtectedKey(key)) return removeRaw(key);
  const store = storage();
  if (!store) return false;
  try { store.removeItem(key); return true; } catch { return false; }
}
export function readJson(key, fallback = null) {
  try {
    const raw = readStorage(key);
    if (raw === null || raw === undefined || raw === '') return fallback;
    return JSON.parse(raw);
  } catch { return fallback; }
}
export function writeJson(key, value) {
  try { return writeStorage(key, JSON.stringify(value)); } catch { return false; }
}
export function removeKey(key) {
  return removeStorage(key);
}
export function ensureDeviceId() {
  let id = '';
  try { id = String(readJson(KEYS.device, '') || ''); } catch { id = ''; }
  if (!/^dev-[a-z0-9-]{6,60}$/i.test(id)) {
    id = `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    writeJson(KEYS.device, id);
  }
  return id;
}
export function normalizeSettings(raw) {
  const source = isObj(raw) ? raw : {};
  return {
    version: 1,
    conflictPolicy: CONFLICT_POLICIES.includes(source.conflictPolicy) ? source.conflictPolicy : 'both',
    autoSync: source.autoSync !== false,
    updatedAt: finiteNumber(source.updatedAt, 0),
  };
}
export function readSettings() { return normalizeSettings(readJson(KEYS.settings, null)); }
export function writeSettings(patch = {}) {
  const current = readSettings();
  const next = normalizeSettings({ ...current, ...patch, updatedAt: Date.now() });
  writeJson(KEYS.settings, next);
  return next;
}

/* ================= 草稿模型 ================= */
export function normalizeDraft(raw) {
  if (!isObj(raw)) return null;
  const id = typeof raw.id === 'string' ? raw.id.trim().slice(0, 80) : '';
  if (!id) return null;
  const now = Date.now();
  return {
    id,
    title: clampText(raw.title, 40),
    language: LANGUAGES.includes(raw.language) ? raw.language : 'python',
    code: typeof raw.code === 'string' ? raw.code : '',
    createdAt: finiteNumber(raw.createdAt, now),
    updatedAt: finiteNumber(raw.updatedAt, now),
  };
}
export function normalizeDraftStore(raw) {
  if (!isObj(raw) || !Array.isArray(raw.drafts)) return null;
  const seen = new Set();
  const drafts = [];
  for (const item of raw.drafts) {
    const draft = normalizeDraft(item);
    if (!draft || seen.has(draft.id)) continue;
    seen.add(draft.id);
    drafts.push(draft);
  }
  const deleted = (Array.isArray(raw.deleted) ? raw.deleted : [])
    .filter(item => isObj(item) && typeof item.id === 'string' && Number.isFinite(Number(item.at)))
    .map(item => ({ id: item.id.slice(0, 80), at: Number(item.at) }))
    .sort((a, b) => b.at - a.at)
    .slice(0, 100);
  const activeId = typeof raw.activeId === 'string' && seen.has(raw.activeId) ? raw.activeId : (drafts[0]?.id || '');
  return { version: 3, activeId, drafts, deleted };
}
const sameDraft = (a, b) => !!a && !!b && a.title === b.title && a.language === b.language && a.code === b.code;
const draftTitleOf = draft => {
  const explicit = String(draft?.title || '').trim();
  if (explicit) return explicit;
  const first = String(draft?.code || '').split('\n').map(line => line.trim()).find(Boolean);
  return first ? first.slice(0, 20) : '未命名草稿';
};
function uniqueId(base, taken) {
  let candidate = base;
  let suffix = 2;
  while (taken.has(candidate)) candidate = `${base}-${suffix++}`;
  taken.add(candidate);
  return candidate;
}
const makeConflict = (type, title, resolution, targetId, at, note = '') => ({
  id: `${type}-${targetId}-${at}`, type, title, resolution, targetId, at, note,
});

/**
 * 合并草稿仓库。base 为上次同步基线（可为 null），policy 为冲突策略。
 * 返回 { store, conflicts }。
 */
export function mergeDraftStores(localRaw, remoteRaw, { base = null, policy = 'both', now = Date.now() } = {}) {
  const L = normalizeDraftStore(localRaw) || normalizeDraftStore({ drafts: [] });
  const R = normalizeDraftStore(remoteRaw);
  const B = normalizeDraftStore(base);
  const conflicts = [];
  const live = [];
  const tombstones = new Map();
  const addTomb = (id, at) => {
    if (typeof id === 'string' && id && Number.isFinite(at)) tombstones.set(id, Math.max(tombstones.get(id) || 0, at));
  };
  for (const item of L.deleted) addTomb(item.id, item.at);
  for (const item of R?.deleted || []) addTomb(item.id, item.at);

  const lMap = new Map(L.drafts.map(item => [item.id, item]));
  const rMap = new Map((R?.drafts || []).map(item => [item.id, item]));
  const bMap = new Map((B?.drafts || []).map(item => [item.id, item]));
  const lDel = new Map(L.deleted.map(item => [item.id, item.at]));
  const rDel = new Map((R?.deleted || []).map(item => [item.id, item.at]));
  const ids = new Set([...lMap.keys(), ...rMap.keys(), ...lDel.keys(), ...rDel.keys()]);
  const taken = new Set([...ids, ...live.map(item => item.id)]);
  const safePolicy = CONFLICT_POLICIES.includes(policy) ? policy : 'both';

  for (const id of ids) {
    const ld = lMap.get(id) || null;
    const rd = rMap.get(id) || null;
    const bd = bMap.get(id) || null;
    const lt = lDel.get(id) || 0;
    const rt = rDel.get(id) || 0;
    const localLive = ld && (!lt || ld.updatedAt > lt) ? ld : null;
    const remoteLive = rd && (!rt || rd.updatedAt > rt) ? rd : null;
    const localDeadAt = !localLive && lt ? lt : 0;
    const remoteDeadAt = !remoteLive && rt ? rt : 0;

    if (!localLive && !remoteLive) {
      const at = Math.max(localDeadAt, remoteDeadAt);
      if (at) addTomb(id, at);
      continue;
    }
    if (localLive && !remoteLive) {
      if (remoteDeadAt && remoteDeadAt >= localLive.updatedAt) { addTomb(id, remoteDeadAt); continue; }
      live.push({ ...localLive });
      continue;
    }
    if (!localLive && remoteLive) {
      if (localDeadAt && localDeadAt >= remoteLive.updatedAt) { addTomb(id, localDeadAt); continue; }
      live.push({ ...remoteLive });
      continue;
    }
    if (sameDraft(localLive, remoteLive)) {
      live.push(localLive.updatedAt >= remoteLive.updatedAt ? { ...localLive } : { ...remoteLive });
      continue;
    }
    const localChanged = bd ? !sameDraft(localLive, bd) : true;
    const remoteChanged = bd ? !sameDraft(remoteLive, bd) : true;
    if (bd && !localChanged) { live.push({ ...remoteLive }); continue; }
    if (bd && !remoteChanged) { live.push({ ...localLive }); continue; }

    const title = draftTitleOf(localLive);
    const remoteTitle = draftTitleOf(remoteLive);
    if (safePolicy === 'remote') {
      live.push({ ...remoteLive });
      conflicts.push(makeConflict('draft', title, 'remote', id, now, `采用云端版本「${remoteTitle}」`));
    } else if (safePolicy === 'local') {
      live.push({ ...localLive });
      conflicts.push(makeConflict('draft', title, 'local', id, now, '保留本机版本'));
    } else {
      live.push({ ...localLive });
      const copyId = uniqueId(`conflict-${id.slice(0, 24)}-${now.toString(36)}`, taken);
      const copyTitle = `${remoteTitle.slice(0, 32)}（云端副本）`.slice(0, 40);
      live.push({ ...remoteLive, id: copyId, title: copyTitle, createdAt: now, updatedAt: now });
      conflicts.push(makeConflict('draft', title, 'both', id, now, `已保留云端副本「${copyTitle}」`));
    }
  }

  for (const draft of live) tombstones.delete(draft.id);
  live.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
  const deleted = [...tombstones.entries()]
    .map(([id, at]) => ({ id, at }))
    .sort((a, b) => b.at - a.at)
    .slice(0, 100);
  const activeId = live.some(item => item.id === L.activeId) ? L.activeId : (live[0]?.id || '');
  return { store: { version: 3, activeId, drafts: live, deleted }, conflicts };
}

/* ================= 自测模型 ================= */
const quizModes = new Set(QUIZ_MODES);
function normalizeHistoryEntry(raw) {
  if (!isObj(raw)) return null;
  const total = Math.max(0, Math.round(finiteNumber(raw.total, 0)));
  const correct = Math.min(total, Math.max(0, Math.round(finiteNumber(raw.correct, 0))));
  if (!total) return null;
  return {
    at: finiteNumber(raw.at, 0),
    total,
    correct,
    percent: Math.min(100, Math.max(0, Math.round(finiteNumber(raw.percent, total ? (correct / total) * 100 : 0)))),
    category: clampText(raw.category || '全部', 24) || '全部',
    mode: quizModes.has(raw.mode) ? raw.mode : 'normal',
    ms: Math.max(0, Math.round(finiteNumber(raw.ms, 0))),
  };
}
const historyKey = item => `${item.at}:${item.total}:${item.correct}:${item.percent}:${item.category}:${item.mode}:${item.mode === 'wrong' || item.mode === 'favorites' ? item.ms : ''}`.replace(/\s+/g, '');

function normalizeWrongEntry(raw, id) {
  if (!isObj(raw) || !id) return null;
  const choice = Number.isInteger(raw.lastChoice) && raw.lastChoice >= 0 && raw.lastChoice < 4 ? raw.lastChoice : -1;
  return {
    count: Math.max(1, Math.round(finiteNumber(raw.count, 1))),
    lastAt: finiteNumber(raw.lastAt, 0),
    lastChoice: choice,
    streak: Math.max(0, Math.round(finiteNumber(raw.streak, 0))),
    mastered: raw.mastered === true,
    updatedAt: finiteNumber(raw.updatedAt, finiteNumber(raw.lastAt, 0)),
  };
}
function normalizeSession(raw) {
  if (!isObj(raw)) return null;
  const ids = (Array.isArray(raw.ids) ? raw.ids : []).filter(id => typeof id === 'string' && id).slice(0, 200);
  if (!ids.length) return null;
  const answers = ids.map((_, index) => {
    const value = Array.isArray(raw.answers) ? raw.answers[index] : -1;
    return Number.isInteger(value) && value >= 0 && value < 4 ? value : -1;
  });
  const startedAt = finiteNumber(raw.startedAt, 0);
  if (startedAt <= 0) return null;
  return {
    ids,
    answers,
    index: Math.min(ids.length - 1, Math.max(0, Math.round(finiteNumber(raw.index, 0)))),
    startedAt,
    mode: quizModes.has(raw.mode) ? raw.mode : 'normal',
    category: clampText(raw.category || 'all', 24) || 'all',
    count: Math.max(1, Math.round(finiteNumber(raw.count, ids.length))),
    order: raw.order === 'sequence' ? 'sequence' : 'random',
  };
}
export function normalizeQuizStore(raw) {
  const empty = {
    version: 2,
    history: [],
    stats: { answered: 0, correct: 0, byCategory: {}, wrongBook: {}, favorites: [] },
    session: null,
  };
  if (!isObj(raw)) return empty;
  const history = [];
  const seenHistory = new Set();
  for (const item of Array.isArray(raw.history) ? raw.history : []) {
    const entry = normalizeHistoryEntry(item);
    if (!entry) continue;
    const key = historyKey(entry);
    if (seenHistory.has(key)) continue;
    seenHistory.add(key);
    history.push(entry);
  }
  history.sort((a, b) => b.at - a.at);
  const statsRaw = isObj(raw.stats) ? raw.stats : {};
  const byCategory = {};
  if (isObj(statsRaw.byCategory)) {
    for (const [key, value] of Object.entries(statsRaw.byCategory)) {
      if (!isObj(value)) continue;
      const answered = Math.max(0, Math.round(finiteNumber(value.answered, 0)));
      const correct = Math.min(answered, Math.max(0, Math.round(finiteNumber(value.correct, 0))));
      if (answered || correct) byCategory[clampText(key, 24)] = { answered, correct };
    }
  }
  const wrongBook = {};
  if (isObj(statsRaw.wrongBook)) {
    for (const [id, value] of Object.entries(statsRaw.wrongBook)) {
      const entry = normalizeWrongEntry(value, clampText(id, 80));
      if (entry) wrongBook[clampText(id, 80)] = entry;
    }
  }
  const favorites = [...new Set((Array.isArray(statsRaw.favorites) ? statsRaw.favorites : [])
    .filter(id => typeof id === 'string' && id).map(id => clampText(id, 80)))].slice(0, 300);
  return {
    version: 2,
    history: history.slice(0, 12),
    stats: {
      answered: Math.max(0, Math.round(finiteNumber(statsRaw.answered, 0))),
      correct: Math.max(0, Math.round(finiteNumber(statsRaw.correct, 0))),
      byCategory,
      wrongBook,
      favorites,
    },
    session: normalizeSession(raw.session),
  };
}
export function normalizeSettingsStore(raw) { return normalizeSettings(raw); }

const counterMerge = (local, remote, base) => {
  const l = Math.max(0, Math.round(finiteNumber(local, 0)));
  const r = Math.max(0, Math.round(finiteNumber(remote, 0)));
  if (base === null || base === undefined) return Math.max(l, r);
  const b = Math.max(0, Math.round(finiteNumber(base, 0)));
  return l + Math.max(0, r - b);
};

function mergeWrongBooks(localBook, remoteBook, baseBook, now) {
  const out = {};
  const ids = new Set([...Object.keys(localBook), ...Object.keys(remoteBook), ...Object.keys(baseBook || {})]);
  for (const id of ids) {
    const l = localBook[id];
    const r = remoteBook[id];
    const b = baseBook?.[id];
    if (l && r) {
      out[id] = l.updatedAt >= r.updatedAt ? { ...l } : { ...r };
    } else if (l) {
      if (b && !r && l.updatedAt <= b.updatedAt) continue;
      out[id] = { ...l };
    } else if (r) {
      if (b && !l && r.updatedAt <= b.updatedAt) continue;
      out[id] = { ...r };
    }
  }
  return out;
}
function mergeQuizStats(local, remote, base, now) {
  const byCategory = {};
  const categories = new Set([...Object.keys(local.byCategory || {}), ...Object.keys(remote.byCategory || {}), ...Object.keys(base?.byCategory || {})]);
  for (const category of categories) {
    const l = local.byCategory?.[category] || { answered: 0, correct: 0 };
    const r = remote.byCategory?.[category] || { answered: 0, correct: 0 };
    const b = base?.byCategory?.[category] || (base ? { answered: 0, correct: 0 } : null);
    const answered = Math.max(l.answered, counterMerge(l.answered, r.answered, b?.answered ?? null));
    const correct = Math.min(answered, Math.max(0, counterMerge(l.correct, r.correct, b?.correct ?? null)));
    if (answered || correct) byCategory[category] = { answered, correct };
  }
  const favorites = [...new Set([...(local.favorites || []), ...(remote.favorites || [])])].sort();
  const answered = Math.max(local.answered, counterMerge(local.answered, remote.answered, base ? base.answered : null));
  let correct = Math.max(0, counterMerge(local.correct, remote.correct, base ? base.correct : null));
  correct = Math.min(answered, correct);
  return {
    answered,
    correct,
    byCategory,
    wrongBook: mergeWrongBooks(local.wrongBook || {}, remote.wrongBook || {}, base?.wrongBook || null, now),
    favorites,
  };
}

/** 合并自测数据；local.session 原样保留（进行中的练习不跨设备合并）。 */
export function mergeQuizStores(localRaw, remoteRaw, { base = null, now = Date.now() } = {}) {
  const L = normalizeQuizStore(localRaw);
  if (!isObj(remoteRaw)) return { store: L, conflicts: [] };
  const R = normalizeQuizStore(remoteRaw);
  const B = base === null || base === undefined || !isObj(base) ? null : normalizeQuizStore(base);
  const merged = new Map();
  for (const entry of [...R.history, ...L.history]) {
    const key = historyKey(entry);
    if (!merged.has(key)) merged.set(key, entry);
  }
  const history = [...merged.values()].sort((a, b) => b.at - a.at).slice(0, 20);
  const stats = mergeQuizStats(L.stats, R.stats, B?.stats || null, now);
  return {
    store: { version: 2, history, stats, session: L.session ? { ...L.session, ids: [...L.session.ids], answers: [...L.session.answers] } : null },
    conflicts: [],
  };
}

/* ================= 记忆卡模型 ================= */
const CARD_RESULTS = new Set(['again', 'ok', 'good']);
function normalizeProgress(raw) {
  if (!isObj(raw)) return null;
  const updatedAt = finiteNumber(raw.updatedAt, 0);
  if (updatedAt <= 0) return null;
  return {
    box: Math.min(3, Math.max(0, Math.round(finiteNumber(raw.box, 0)))),
    dueAt: Math.max(0, finiteNumber(raw.dueAt, 0)),
    reviews: Math.max(0, Math.round(finiteNumber(raw.reviews, 0))),
    lapses: Math.max(0, Math.round(finiteNumber(raw.lapses, 0))),
    lastResult: CARD_RESULTS.has(raw.lastResult) ? raw.lastResult : '',
    updatedAt,
  };
}
function normalizeCardHistory(raw) {
  if (!isObj(raw)) return null;
  const total = Math.max(0, Math.round(finiteNumber(raw.total, 0)));
  if (!total) return null;
  const againCount = Math.max(0, Math.round(finiteNumber(raw.again, 0)));
  const okCount = Math.max(0, Math.round(finiteNumber(raw.ok, 0)));
  const goodCount = Math.max(0, Math.round(finiteNumber(raw.good, 0)));
  return {
    at: finiteNumber(raw.at, 0), total, again: againCount, ok: okCount, good: goodCount,
    durationMs: Math.max(0, Math.round(finiteNumber(raw.durationMs, 0))),
  };
}
export function normalizeCardsStore(raw) {
  const empty = { version: 1, progress: {}, history: [], lastSessionAt: 0 };
  if (!isObj(raw)) return empty;
  const progress = {};
  if (isObj(raw.progress)) {
    for (const [id, value] of Object.entries(raw.progress)) {
      const entry = normalizeProgress(value);
      if (entry && id) progress[clampText(id, 80)] = entry;
    }
  }
  const history = [];
  const seen = new Set();
  for (const item of Array.isArray(raw.history) ? raw.history : []) {
    const entry = normalizeCardHistory(item);
    if (!entry) continue;
    const key = `${entry.at}:${entry.total}:${entry.again}:${entry.ok}:${entry.good}`;
    if (seen.has(key)) continue;
    seen.add(key);
    history.push(entry);
  }
  history.sort((a, b) => b.at - a.at);
  return { version: 1, progress, history: history.slice(0, 10), lastSessionAt: finiteNumber(raw.lastSessionAt, 0) };
}
function cardHistoryKey(entry) { return `${entry.at}:${entry.total}:${entry.again}:${entry.ok}:${entry.good}:${entry.durationMs}`; }
export function mergeCardStores(localRaw, remoteRaw, { base = null, now = Date.now() } = {}) {
  const L = normalizeCardsStore(localRaw);
  if (!isObj(remoteRaw)) return { store: L, conflicts: [] };
  const R = normalizeCardsStore(remoteRaw);
  const B = base === null || base === undefined || !isObj(base) ? null : normalizeCardsStore(base);
  const progress = {};
  const ids = new Set([...Object.keys(L.progress), ...Object.keys(R.progress), ...Object.keys(B?.progress || {})]);
  for (const id of ids) {
    const l = L.progress[id];
    const r = R.progress[id];
    const b = B?.progress?.[id];
    if (l && r) {
      progress[id] = l.updatedAt >= r.updatedAt ? { ...l } : { ...r };
    } else if (l) {
      if (b && !r && l.updatedAt <= b.updatedAt) continue;
      progress[id] = { ...l };
    } else if (r) {
      if (b && !l && r.updatedAt <= b.updatedAt) continue;
      progress[id] = { ...r };
    }
  }
  const merged = new Map();
  for (const entry of [...R.history, ...L.history]) {
    const key = cardHistoryKey(entry);
    if (!merged.has(key)) merged.set(key, entry);
  }
  const history = [...merged.values()].sort((a, b) => b.at - a.at).slice(0, 10);
  return {
    store: { version: 1, progress, history, lastSessionAt: Math.max(L.lastSessionAt, R.lastSessionAt) },
    conflicts: [],
  };
}

/* ================= 快照与合并 ================= */
export function createSnapshot({ drafts = null, quiz = null, cards = null, deviceId = '', now = Date.now() } = {}) {
  const draftStore = normalizeDraftStore(drafts) || normalizeDraftStore({ drafts: [] });
  /* 无标题且无内容的占位草稿不进入备份 / 同步，避免多设备各带一份空草稿 */
  const meaningful = draftStore.drafts.filter(item => item.code.trim() || item.title.trim());
  const draftsOut = {
    version: 3,
    activeId: meaningful.some(item => item.id === draftStore.activeId) ? draftStore.activeId : (meaningful[0]?.id || ''),
    drafts: meaningful,
    deleted: draftStore.deleted,
  };
  return {
    kind: SNAPSHOT_KIND,
    version: SNAPSHOT_VERSION,
    exportedAt: finiteNumber(now, Date.now()),
    deviceId: clampText(deviceId || '', 80),
    drafts: draftsOut,
    quiz: normalizeQuizStore(quiz),
    cards: normalizeCardsStore(cards),
  };
}
export function normalizeSnapshot(raw) {
  if (!isObj(raw) || raw.kind !== SNAPSHOT_KIND || Number(raw.version) !== SNAPSHOT_VERSION) return null;
  if (!isObj(raw.drafts)) return null;
  if (raw.quiz !== undefined && raw.quiz !== null && !isObj(raw.quiz)) return null;
  if (raw.cards !== undefined && raw.cards !== null && !isObj(raw.cards)) return null;
  const drafts = normalizeDraftStore(raw.drafts);
  if (!drafts) return null;
  return createSnapshot({
    drafts,
    quiz: raw.quiz ?? null,
    cards: raw.cards ?? null,
    deviceId: raw.deviceId || '',
    now: finiteNumber(raw.exportedAt, Date.now()),
  });
}

function countDraftChanges(localStore, mergedStore) {
  const before = new Map(localStore.drafts.map(item => [item.id, item]));
  const after = new Map(mergedStore.drafts.map(item => [item.id, item]));
  let added = 0;
  let updated = 0;
  const removed = localStore.drafts.filter(item => !after.has(item.id)).length;
  for (const [id, draft] of after) {
    const previous = before.get(id);
    if (!previous) added += 1;
    else if (!sameDraft(previous, draft)) updated += 1;
  }
  return { added, updated, removed };
}
function countNewKeys(beforeList, afterList, keyFn) {
  const keys = new Set(beforeList.map(keyFn));
  return afterList.filter(item => !keys.has(keyFn(item))).length;
}

/**
 * 合并本地快照与云端 / 备份快照。
 * baseSnap 为上次同步成功时的快照（可为 null）。
 */
export function mergeSnapshots(localSnap, remoteSnap, { baseSnap = null, policy = 'both', now = Date.now() } = {}) {
  const local = normalizeSnapshot(localSnap);
  if (!local) throw Error('本地快照格式无效');
  const remote = remoteSnap === null || remoteSnap === undefined ? null : normalizeSnapshot(remoteSnap);
  if (remoteSnap !== null && remoteSnap !== undefined && !remote) throw Error('云端快照格式无效');
  const base = baseSnap ? normalizeSnapshot(baseSnap) : null;
  const conflicts = [];
  let draftsResult;
  if (remote) draftsResult = mergeDraftStores(local.drafts, remote.drafts, { base: base?.drafts || null, policy, now });
  else draftsResult = { store: normalizeDraftStore(local.drafts), conflicts: [] };
  conflicts.push(...draftsResult.conflicts);

  let quizResult;
  let cardsResult;
  if (remote) {
    quizResult = mergeQuizStores(local.quiz, remote.quiz, { base: base?.quiz || null, now });
    cardsResult = mergeCardStores(local.cards, remote.cards, { base: base?.cards || null, now });
  } else {
    quizResult = { store: normalizeQuizStore(local.quiz), conflicts: [] };
    cardsResult = { store: normalizeCardsStore(local.cards), conflicts: [] };
  }
  conflicts.push(...quizResult.conflicts, ...cardsResult.conflicts);

  const snapshot = createSnapshot({
    drafts: draftsResult.store,
    quiz: { ...quizResult.store, session: local.quiz.session },
    cards: cardsResult.store,
    deviceId: local.deviceId,
    now,
  });
  const draftChange = countDraftChanges(local.drafts, draftsResult.store);
  const quizHistoryAdded = remote ? countNewKeys(local.quiz.history, quizResult.store.history, historyKey) : 0;
  const cardsUpdated = remote
    ? Object.entries(cardsResult.store.progress).filter(([id, entry]) => JSON.stringify(local.cards.progress[id] || null) !== JSON.stringify(entry)).length
    : 0;
  return {
    snapshot,
    conflicts,
    summary: {
      draftsAdded: draftChange.added,
      draftsUpdated: draftChange.updated,
      draftsRemoved: draftChange.removed,
      quizHistoryAdded,
      cardsUpdated,
      conflicts: conflicts.length,
    },
  };
}

/* ================= 指纹（判断是否有未同步变更） ================= */
export function stableStringify(value) {
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  if (isObj(value)) return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + stableStringify(value[key])).join(',') + '}';
  return JSON.stringify(value ?? null);
}
export function fingerprintOfData({ drafts, quiz, cards } = {}) {
  const normalizedDrafts = normalizeDraftStore(drafts) || normalizeDraftStore({ drafts: [] });
  const normalizedQuiz = normalizeQuizStore(quiz);
  const normalizedCards = normalizeCardsStore(cards);
  const data = {
    drafts: { drafts: normalizedDrafts.drafts, deleted: normalizedDrafts.deleted },
    quiz: { history: normalizedQuiz.history, stats: normalizedQuiz.stats },
    cards: normalizedCards,
  };
  const text = stableStringify(data);
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${hash.toString(16).padStart(8, '0')}-${text.length.toString(36)}`;
}
export function snapshotFingerprint(snapshot) {
  const normalized = normalizeSnapshot(snapshot);
  if (!normalized) return '';
  return fingerprintOfData(normalized);
}

/* ================= 本机读写（浏览器） ================= */
export function captureLocalSnapshot({ now = Date.now() } = {}) {
  return createSnapshot({
    drafts: readJson(KEYS.drafts, null),
    quiz: readJson(KEYS.quiz, null),
    cards: readJson(KEYS.cards, null),
    deviceId: ensureDeviceId(),
    now,
  });
}
export function applySnapshot(snapshot) {
  const normalized = normalizeSnapshot(snapshot);
  if (!normalized) return false;
  const localQuiz = normalizeQuizStore(readJson(KEYS.quiz, null));
  const nextQuiz = { ...normalized.quiz, session: localQuiz.session || null };
  const localDrafts = normalizeDraftStore(readJson(KEYS.drafts, null));
  let nextDrafts = normalized.drafts;
  const activeLocal = localDrafts?.drafts.find(item => item.id === localDrafts.activeId);
  if (activeLocal && !activeLocal.code.trim() && !activeLocal.title.trim()
    && !nextDrafts.drafts.some(item => item.id === activeLocal.id)) {
    /* 本机正在编辑的空白占位草稿仍未同步，保留它避免界面突然跳到其他草稿 */
    nextDrafts = {
      ...nextDrafts,
      activeId: activeLocal.id,
      drafts: [...nextDrafts.drafts, activeLocal],
    };
  } else if (!nextDrafts.drafts.length && activeLocal) {
    nextDrafts = { ...nextDrafts, activeId: localDrafts.activeId, drafts: [activeLocal] };
  }
  const a = writeJson(KEYS.drafts, nextDrafts);
  const b = writeJson(KEYS.quiz, nextQuiz);
  const c = writeJson(KEYS.cards, normalized.cards);
  return a && b && c;
}
export function localFingerprint() {
  const snapshot = captureLocalSnapshot();
  return snapshotFingerprint(snapshot);
}
export function readSyncMeta() {
  const raw = readJson(KEYS.syncMeta, null);
  if (!isObj(raw)) return { revision: 0, lastSyncedAt: 0, fingerprint: '' };
  return {
    revision: Math.max(0, Math.round(finiteNumber(raw.revision, 0))),
    lastSyncedAt: Math.max(0, finiteNumber(raw.lastSyncedAt, 0)),
    fingerprint: String(raw.fingerprint || ''),
  };
}
export function writeSyncMeta(meta) {
  return writeJson(KEYS.syncMeta, {
    revision: Math.max(0, Math.round(finiteNumber(meta.revision, 0))),
    lastSyncedAt: Math.max(0, finiteNumber(meta.lastSyncedAt, 0)),
    fingerprint: String(meta.fingerprint || ''),
  });
}
export function normalizeConflicts(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.filter(item => isObj(item) && item.id && item.type).map(item => ({
    id: clampText(item.id, 120), type: clampText(item.type, 20), title: clampText(item.title, 80),
    resolution: CONFLICT_POLICIES.includes(item.resolution) ? item.resolution : 'both',
    targetId: clampText(item.targetId, 80), at: finiteNumber(item.at, 0), note: clampText(item.note, 160),
  })).sort((a, b) => b.at - a.at).slice(0, 30);
}
export function appendConflicts(conflicts, { now = Date.now() } = {}) {
  if (!Array.isArray(conflicts) || !conflicts.length) return normalizeConflicts(readJson(KEYS.conflicts, []));
  const existing = normalizeConflicts(readJson(KEYS.conflicts, []));
  const seen = new Set();
  const merged = [];
  for (const item of [...conflicts, ...existing]) {
    const entry = normalizeConflicts([item])[0];
    if (!entry) continue;
    const key = entry.id + '|' + entry.at;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(entry);
  }
  const next = merged.sort((a, b) => b.at - a.at).slice(0, 30);
  writeJson(KEYS.conflicts, next);
  return next;
}
export function clearConflicts() { return writeJson(KEYS.conflicts, []); }
export const OFFLINE_DATA_KEYS = [
  KEYS.drafts, KEYS.quiz, KEYS.cards, KEYS.syncBase, KEYS.syncMeta, KEYS.conflicts, KEYS.settings,
];
