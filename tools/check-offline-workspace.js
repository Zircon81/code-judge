/**
 * 离线工作台静态、数据与合并逻辑回归（不启动浏览器）。
 * 覆盖：模板 / 速查 / 自测题库 / 记忆卡数据完整性，检索逻辑，离线页结构，
 *       Service Worker 缓存清单与版本，模块接线与联机隔离，
 *       草稿 / 自测 / 记忆卡 / 快照的三方合并、冲突策略、删除墓碑与指纹，
 *       服务端同步路由、备份与审计标签接线。
 */
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import {
  DRAFT_TEMPLATES, REFERENCE, REFERENCE_CATEGORIES, QUIZ, QUIZ_CATEGORIES,
  FLASHCARDS, CARD_DECKS, CARD_INTERVALS, filterReference,
} from '../public/js/offline-data.js';
import {
  normalizeDraftStore, normalizeQuizStore, normalizeCardsStore, normalizeSnapshot, createSnapshot,
  mergeDraftStores, mergeQuizStores, mergeCardStores, mergeSnapshots, snapshotFingerprint, stableStringify,
} from '../public/js/offline-store.js';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const read = rel => readFileSync(path.join(root, rel), 'utf8');
let passed = 0;
const check = (name, condition, detail = '') => {
  if (!condition) throw new Error(`✗ ${name}${detail ? ' — ' + detail : ''}`);
  passed += 1;
  console.log(`  ✓ ${name}`);
};
const draft = (id, title, code, updatedAt, language = 'python') => ({ id, title, language, code, createdAt: 1, updatedAt });
const draftStore = (drafts, deleted = [], activeId = drafts[0]?.id || '') => ({ version: 3, activeId, drafts, deleted });

/* ---------- 1. 代码模板 ---------- */
check('代码模板 4 个且 id / 标题唯一', DRAFT_TEMPLATES.length === 4
  && new Set(DRAFT_TEMPLATES.map(item => item.id)).size === 4
  && new Set(DRAFT_TEMPLATES.map(item => item.label)).size === 4);
for (const template of DRAFT_TEMPLATES) {
  check(`模板「${template.label}」字段完整且语言受支持`, ['python', 'cpp', 'c', 'text'].includes(template.language)
    && typeof template.title === 'string' && template.title.trim().length > 0
    && typeof template.code === 'string' && template.code.trim().length > 20);
}
check('模板覆盖 Python、C、C++ 与笔记', new Set(DRAFT_TEMPLATES.map(item => item.language)).size === 4);

/* ---------- 2. 速查手册数据 ---------- */
check('速查分类 6 个且首项为全部', REFERENCE_CATEGORIES.length === 6 && REFERENCE_CATEGORIES[0].id === 'all'
  && new Set(REFERENCE_CATEGORIES.map(item => item.id)).size === 6);
check('速查主题 12 个且 id 唯一', REFERENCE.length === 12 && new Set(REFERENCE.map(item => item.id)).size === 12);
const categoryIds = new Set(REFERENCE_CATEGORIES.map(item => item.id).filter(id => id !== 'all'));
for (const section of REFERENCE) {
  check(`速查「${section.title}」分类合法且内容非空`, categoryIds.has(section.category)
    && typeof section.title === 'string' && section.title.trim().length > 1
    && typeof section.keywords === 'string' && section.keywords.trim().length > 4
    && Array.isArray(section.items) && section.items.length >= 2, section.id);
  for (const [index, item] of section.items.entries()) {
    check(`速查「${section.title}」条目 ${index + 1} 有标题和正文或代码`, typeof item.label === 'string'
      && item.label.trim().length > 0 && (typeof item.text === 'string' && item.text.trim().length > 8
      || typeof item.code === 'string' && item.code.trim().length > 8), section.id);
  }
}
for (const id of categoryIds) {
  check(`速查分类「${id}」至少包含 1 个主题`, REFERENCE.some(section => section.category === id));
}

/* ---------- 3. 自测题库数据 ---------- */
check('自测题库 56 题且 id 唯一', QUIZ.length === 56 && new Set(QUIZ.map(item => item.id)).size === 56);
check('自测分类 6 个且每题分类有中文标签', Object.keys(QUIZ_CATEGORIES).length === 6
  && QUIZ.every(item => Object.hasOwn(QUIZ_CATEGORIES, item.category) && QUIZ_CATEGORIES[item.category].trim().length > 0));
for (const category of Object.keys(QUIZ_CATEGORIES)) {
  const count = QUIZ.filter(item => item.category === category).length;
  check(`自测分类「${QUIZ_CATEGORIES[category]}」不少于 4 题`, count >= 4, String(count));
}
for (const item of QUIZ) {
  check(`自测题 ${item.id} 题干、选项与解析完整`, item.question.trim().length >= 8 && item.question.includes('？')
    && Array.isArray(item.options) && item.options.length === 4
    && new Set(item.options).size === 4 && item.options.every(option => typeof option === 'string' && option.trim().length > 0)
    && Number.isInteger(item.answer) && item.answer >= 0 && item.answer < 4
    && typeof item.explain === 'string' && item.explain.trim().length >= 12, item.id);
}

/* ---------- 4. 记忆卡数据 ---------- */
check('记忆卡分组 6 个且 id 唯一', CARD_DECKS.length === 6 && new Set(CARD_DECKS.map(item => item.id)).size === 6);
check('复习间隔配置包含三档且递增', CARD_INTERVALS.again.ms === 10 * 60 * 1000
  && CARD_INTERVALS.ok.ms === 24 * 60 * 60 * 1000 && CARD_INTERVALS.good.ms === 3 * 24 * 60 * 60 * 1000
  && CARD_INTERVALS.again.box === 1 && CARD_INTERVALS.ok.box === 2 && CARD_INTERVALS.good.box === 3);
check('记忆卡 48 张且 id 唯一', FLASHCARDS.length === 48 && new Set(FLASHCARDS.map(item => item.id)).size === 48);
const deckIds = new Set(CARD_DECKS.map(item => item.id));
for (const deck of CARD_DECKS) {
  const count = FLASHCARDS.filter(card => card.deck === deck.id).length;
  check(`记忆卡分组「${deck.label}」有 8 张卡片`, count === 8, String(count));
}
for (const card of FLASHCARDS) {
  check(`记忆卡 ${card.id} 字段完整`, deckIds.has(card.deck) && typeof card.front === 'string' && card.front.trim().length >= 6
    && typeof card.back === 'string' && card.back.trim().length >= 10
    && typeof card.tip === 'string' && card.tip.trim().length >= 4);
}

/* ---------- 5. 检索与数据存储基础 ---------- */
check('无查询返回全部速查主题', filterReference({}).length === REFERENCE.length);
check('仅按分类过滤', filterReference({ category: 'python' }).length === 2
  && filterReference({ category: 'python' }).every(section => section.category === 'python'));
const fgetsHits = filterReference({ query: 'fgets' }).map(section => section.id);
check('关键词命中多个主题', fgetsHits.includes('c-io') && fgetsHits.includes('c-struct'), fgetsHits.join(','));
const algoBinary = filterReference({ query: '二分', category: 'algo' });
check('关键词与分类可叠加', algoBinary.length >= 1 && algoBinary.every(section => section.category === 'algo'));
check('无命中返回空数组', filterReference({ query: '不存在关键词xyz' }).length === 0);
check('多关键词按 AND 过滤', filterReference({ query: 'BFS 队列' }).some(section => section.id === 'algo-idea')
  && filterReference({ query: 'BFS 不存在的词' }).length === 0);
check('草稿仓库兼容无 deleted 的旧版本', normalizeDraftStore({ version: 2, activeId: 'a', drafts: [draft('a', 'A', 'x', 1)] }).deleted.length === 0
  && normalizeDraftStore({ version: 2, activeId: 'a', drafts: [draft('a', 'A', 'x', 1)] }).version === 3);
check('自测仓库兼容仅含 history 的旧记录', (() => {
  const store = normalizeQuizStore({ history: [{ at: 1, total: 10, correct: 8, percent: 80, category: '全部' }] });
  return store.version === 2 && store.history.length === 1 && store.history[0].mode === 'normal'
    && store.stats.answered === 0 && store.session === null;
})());
check('记忆卡仓库规范化与异常容错', (() => {
  const store = normalizeCardsStore({ progress: { 'f-c01': { box: 9, dueAt: 5, reviews: 2, lapses: 1, lastResult: 'good', updatedAt: 10 }, bad: {} },
    history: [{ at: 1, total: 8, again: 1, ok: 2, good: 5, durationMs: 1000 }] });
  return store.progress['f-c01'].box === 3 && !store.progress.bad && store.progress['f-c01'].dueAt === 5 && store.history.length === 1;
})());

/* ---------- 6. 草稿合并 ---------- */
const baseDraftStore = draftStore([draft('a', 'A', 'v1', 100), draft('b', 'B', 'b1', 100)]);
check('草稿合并取并集并按更新时间排序', (() => {
  const local = draftStore([draft('a', 'A', 'v1', 100), draft('l', 'L', 'l1', 300)]);
  const remote = draftStore([draft('a', 'A', 'v1', 100), draft('r', 'R', 'r1', 200)]);
  const { store, conflicts } = mergeDraftStores(local, remote, { base: baseDraftStore, now: 1000 });
  return conflicts.length === 0 && store.drafts.map(item => item.id).join(',') === 'l,r,a';
})());
check('草稿单边修改取修改方（本地改 / 远端改）', (() => {
  const local = draftStore([draft('a', 'A local', 'v2', 200), draft('b', 'B', 'b1', 100)]);
  const one = mergeDraftStores(local, baseDraftStore, { base: baseDraftStore, now: 1000 }).store;
  const remote = draftStore([draft('a', 'A', 'v1', 100), draft('b', 'B remote', 'b2', 200)]);
  const two = mergeDraftStores(baseDraftStore, remote, { base: baseDraftStore, now: 1000 }).store;
  return one.drafts.find(item => item.id === 'a').code === 'v2'
    && two.drafts.find(item => item.id === 'b').code === 'b2'
    && one.drafts.find(item => item.id === 'b').code === 'b1';
})());
check('草稿双边修改冲突：默认保留两份并记录冲突', (() => {
  const local = draftStore([draft('a', 'A local', 'local-code', 200)]);
  const remote = draftStore([draft('a', 'A remote', 'remote-code', 300)]);
  const { store, conflicts } = mergeDraftStores(local, remote, { base: baseDraftStore, policy: 'both', now: 5000 });
  const original = store.drafts.find(item => item.id === 'a');
  const copy = store.drafts.find(item => item.id !== 'a');
  return original.code === 'local-code' && copy && copy.code === 'remote-code'
    && copy.title.endsWith('（云端副本）') && copy.id.startsWith('conflict-')
    && conflicts.length === 1 && conflicts[0].resolution === 'both' && conflicts[0].targetId === 'a';
})());
check('草稿冲突策略：本地优先 / 云端优先', (() => {
  const local = draftStore([draft('a', 'A local', 'local-code', 200)]);
  const remote = draftStore([draft('a', 'A remote', 'remote-code', 300)]);
  const localWin = mergeDraftStores(local, remote, { base: baseDraftStore, policy: 'local', now: 5000 });
  const remoteWin = mergeDraftStores(local, remote, { base: baseDraftStore, policy: 'remote', now: 5000 });
  return localWin.store.drafts.length === 1 && localWin.store.drafts[0].code === 'local-code'
    && localWin.conflicts[0].resolution === 'local'
    && remoteWin.store.drafts.length === 1 && remoteWin.store.drafts[0].code === 'remote-code'
    && remoteWin.conflicts[0].resolution === 'remote';
})());
check('草稿删除墓碑优先于旧版本并阻止复活', (() => {
  const deleted = draftStore([], [{ id: 'a', at: 200 }], '');
  const { store, conflicts } = mergeDraftStores(deleted, baseDraftStore, { base: baseDraftStore, now: 5000 });
  return !store.drafts.some(item => item.id === 'a') && store.deleted.some(item => item.id === 'a') && conflicts.length === 0
    && store.drafts.some(item => item.id === 'b');
})());
check('删除晚于远端修改时删除生效，修改晚于删除时保留', (() => {
  const remoteNewer = draftStore([draft('a', 'A new', 'new-code', 300)]);
  const localDeleted = draftStore([draft('b', 'B', 'b1', 100)], [{ id: 'a', at: 200 }]);
  const deleted = mergeDraftStores(localDeleted, remoteNewer, { base: baseDraftStore, now: 5000 }).store;
  const remoteOld = draftStore([draft('a', 'A', 'v1', 100)]);
  const localDeletedLate = draftStore([draft('b', 'B', 'b1', 100)], [{ id: 'a', at: 400 }]);
  const deletedLate = mergeDraftStores(localDeletedLate, remoteOld, { base: baseDraftStore, now: 5000 }).store;
  return deleted.drafts.some(item => item.id === 'a' && item.code === 'new-code')
    && !deletedLate.drafts.some(item => item.id === 'a');
})());
check('相同草稿不产生冲突且采用较新时间', (() => {
  const local = draftStore([draft('a', 'A', 'same', 100)]);
  const remote = draftStore([draft('a', 'A', 'same', 300)]);
  const { store, conflicts } = mergeDraftStores(local, remote, { base: null, now: 5000 });
  return conflicts.length === 0 && store.drafts.length === 1 && store.drafts[0].updatedAt === 300;
})());

/* ---------- 7. 自测与记忆卡合并 ---------- */
const quizBase = {
  version: 2,
  history: [{ at: 100, total: 10, correct: 8, percent: 80, category: '全部', mode: 'normal', ms: 1000 }],
  stats: {
    answered: 10, correct: 8,
    byCategory: { cbasics: { answered: 10, correct: 8 } },
    wrongBook: { 'q-c02': { count: 1, lastAt: 100, lastChoice: 0, streak: 0, mastered: false, updatedAt: 100 } },
    favorites: ['q-c01'],
  },
  session: { ids: ['q-c01'], answers: [-1], index: 0, startedAt: 50, mode: 'normal', category: 'all', count: 1, order: 'random' },
};
check('自测合并：历史并集去重、收藏并集、会话保留本地', (() => {
  const remote = JSON.parse(JSON.stringify(quizBase));
  remote.history.push({ at: 200, total: 10, correct: 10, percent: 100, category: '全部', mode: 'normal', ms: 900 });
  remote.stats.favorites.push('q-c03');
  remote.session = null;
  const { store } = mergeQuizStores(quizBase, remote, { base: quizBase, now: 900 });
  return store.history.length === 2 && store.history[0].at === 200
    && store.stats.favorites.join(',') === 'q-c01,q-c03'
    && store.session && store.session.ids.join(',') === 'q-c01';
})());
check('自测合并：累计计数按基线增量累加且被上限约束', (() => {
  const base = { ...quizBase, stats: { ...quizBase.stats, answered: 0, correct: 0, byCategory: {} } };
  const local = { ...quizBase, stats: { ...quizBase.stats, answered: 5, correct: 4, byCategory: { cbasics: { answered: 5, correct: 4 } } } };
  const remote = { ...quizBase, stats: { ...quizBase.stats, answered: 10, correct: 8, byCategory: { cbasics: { answered: 10, correct: 8 } } } };
  const merged = mergeQuizStores(local, remote, { base, now: 900 }).store.stats;
  return merged.answered === 15 && merged.correct === 12 && merged.byCategory.cbasics.answered === 15 && merged.byCategory.cbasics.correct === 12;
})());
check('自测合并：错题本按更新时间 latest-wins 并支持基线删除', (() => {
  const base = { ...quizBase };
  const local = JSON.parse(JSON.stringify(quizBase));
  local.stats.wrongBook = {};
  const remote = JSON.parse(JSON.stringify(quizBase));
  const removed = mergeQuizStores(local, remote, { base, now: 900 }).store.stats.wrongBook;
  remote.stats.wrongBook['q-c02'] = { count: 2, lastAt: 300, lastChoice: 1, streak: 0, mastered: false, updatedAt: 300 };
  const kept = mergeQuizStores(quizBase, remote, { base, now: 900 }).store.stats.wrongBook;
  return !removed['q-c02'] && kept['q-c02'].count === 2 && kept['q-c02'].updatedAt === 300;
})());
const cardsBase = { version: 1, progress: { 'f-c01': { box: 1, dueAt: 100, reviews: 1, lapses: 0, lastResult: 'again', updatedAt: 10 } }, history: [{ at: 10, total: 8, again: 1, ok: 2, good: 5, durationMs: 1000 }], lastSessionAt: 10 };
check('记忆卡合并：进度 latest-wins、历史并集去重', (() => {
  const local = JSON.parse(JSON.stringify(cardsBase));
  local.progress['f-c02'] = { box: 2, dueAt: 500, reviews: 2, lapses: 0, lastResult: 'ok', updatedAt: 50 };
  const remote = JSON.parse(JSON.stringify(cardsBase));
  remote.progress['f-c01'] = { box: 3, dueAt: 900, reviews: 2, lapses: 0, lastResult: 'good', updatedAt: 80 };
  remote.history.push({ at: 80, total: 8, again: 0, ok: 1, good: 7, durationMs: 800 });
  remote.history.push({ at: 10, total: 8, again: 1, ok: 2, good: 5, durationMs: 1000 });
  remote.lastSessionAt = 80;
  const { store } = mergeCardStores(local, remote, { base: cardsBase, now: 900 });
  return store.progress['f-c01'].box === 3 && store.progress['f-c02'].box === 2
    && store.history.length === 2 && store.history[0].at === 80 && store.lastSessionAt === 80;
})());

/* ---------- 8. 快照与指纹 ---------- */
const snapshotA = createSnapshot({
  drafts: draftStore([draft('a', 'A', 'code', 100), draft('blank', '', '', 100)]),
  quiz: quizBase,
  cards: cardsBase,
  deviceId: 'dev-abc',
  now: 1000,
});
check('快照过滤空白占位草稿', snapshotA.drafts.drafts.length === 1 && snapshotA.drafts.drafts[0].id === 'a');
check('快照格式校验：合法快照往返与非法输入拒绝', (() => {
  const round = normalizeSnapshot(JSON.parse(JSON.stringify(snapshotA)));
  return round && round.kind === snapshotA.kind && round.version === 2 && round.drafts.drafts.length === 1
    && normalizeSnapshot({ kind: 'wrong', version: 2 }) === null
    && normalizeSnapshot({ kind: snapshotA.kind, version: 1, drafts: { drafts: [] } }) === null
    && normalizeSnapshot({ ...snapshotA, quiz: [] }) === null;
})());
check('快照指纹忽略 activeId 与进行中会话，但对内容变化敏感', (() => {
  const fp = snapshotFingerprint(snapshotA);
  const same = createSnapshot({ ...snapshotA, deviceId: 'dev-other', now: 9999, quiz: { ...snapshotA.quiz, session: null }, drafts: { ...snapshotA.drafts, activeId: '' } });
  const changed = createSnapshot({ ...snapshotA, drafts: { ...snapshotA.drafts, drafts: [draft('a', 'A', 'code2', 100)] } });
  return fp && fp === snapshotFingerprint(same) && fp !== snapshotFingerprint(changed);
})());
check('快照稳定序列化对键顺序不敏感', stableStringify({ b: 1, a: { d: 2, c: 3 } }) === stableStringify({ a: { c: 3, d: 2 }, b: 1 }));
check('合并快照汇总变更数量并传递冲突策略', (() => {
  const local = createSnapshot({
    drafts: draftStore([draft('a', 'A local', 'local', 200)]),
    quiz: quizBase, cards: cardsBase, deviceId: 'dev-l', now: 1000,
  });
  const remote = createSnapshot({
    drafts: draftStore([draft('a', 'A remote', 'remote', 300), draft('r', 'R', 'r', 300)]),
    quiz: { ...quizBase, history: [...quizBase.history, { at: 300, total: 5, correct: 5, percent: 100, category: '全部', mode: 'normal', ms: 1 }] },
    cards: { ...cardsBase, progress: { ...cardsBase.progress, 'f-c02': { box: 2, dueAt: 500, reviews: 1, lapses: 0, lastResult: 'ok', updatedAt: 60 } } },
    deviceId: 'dev-r', now: 2000,
  });
  const merged = mergeSnapshots(local, remote, { baseSnap: null, policy: 'both', now: 5000 });
  return merged.conflicts.length === 1 && merged.snapshot.drafts.drafts.length === 3
    && merged.summary.draftsAdded === 2 && merged.summary.draftsUpdated === 0
    && merged.summary.quizHistoryAdded === 1 && merged.summary.cardsUpdated === 1
    && merged.summary.conflicts === 1;
})());
check('远端为空时合并保留本地快照且无冲突', (() => {
  const merged = mergeSnapshots(snapshotA, null, { now: 5000 });
  return merged.conflicts.length === 0 && snapshotFingerprint(merged.snapshot) === snapshotFingerprint(snapshotA);
})());

/* ---------- 9. 离线页结构 ---------- */
const html = read('public/offline.html');
const ids = [
  'pwaReconnectStatus', 'pwaReconnectLink', 'pwaReconnectAddress', 'pwaReconnectCheck',
  'offlineTabDrafts', 'offlineTabReference', 'offlineTabQuiz', 'offlineTabCards', 'offlineTabSync', 'offlineTabDraftCount', 'offlineTabSyncDot',
  'panelDrafts', 'panelReference', 'panelQuiz', 'panelCards', 'panelSync',
  'offlineDraftList', 'offlineDraftCount', 'offlineDraftSearch', 'offlineNew', 'offlineCopy',
  'offlineTitle', 'offlineLanguage', 'offlineTemplate', 'offlineEditor', 'offlineLineNumbers',
  'offlineCode', 'offlineDraftMeta', 'offlineImport', 'offlineImportFile', 'offlineSave',
  'offlineDownload', 'offlineClear', 'offlineDelete', 'offlineStatus',
  'offlineRefSearch', 'offlineRefCount', 'offlineRefChips', 'offlineRefStatus', 'offlineRefList',
  'offlineQuiz', 'offlineCards', 'offlineSync',
];
for (const id of ids) {
  check(`离线页包含元素 #${id}`, new RegExp(`id="${id}"`).test(html));
}
check('页签具备无障碍角色与关联（5 个）', /role="tablist"/.test(html) && (html.match(/role="tab"/g) || []).length === 5
  && (html.match(/aria-controls="panel/g) || []).length === 5 && (html.match(/role="tabpanel"/g) || []).length === 5);
check('页签按钮初始状态仅草稿选中', /data-offline-tab="drafts"[^>]*aria-selected="true"/.test(html)
  && !/data-offline-tab="reference"[^>]*aria-selected="true"/.test(html)
  && !/data-offline-tab="cards"[^>]*aria-selected="true"/.test(html));
check('离线页加载样式、清单与口令门禁启动脚本', html.includes('href="/css/pwa.css"')
  && html.includes('href="/manifest.webmanifest"') && html.includes('href="/favicon.svg"')
  && html.includes('src="/js/offline-boot.js"') && html.includes('id="offlineGate"')
  && html.includes('id="offlinePassphrase"') && html.includes('aria-modal="true"'));
const boot = read('public/js/offline-boot.js');
const vault = read('public/js/offline-vault.js');
for (const file of ['offline-workspace.js', 'offline-study.js', 'offline-cards.js', 'offline-sync.js']) {
  check(`启动脚本在解锁后加载 ${file}`, boot.includes(`import('./${file}')`));
}
check('离线保险库使用 PBKDF2 + AES-256-GCM 并加密全部敏感键', vault.includes("'PBKDF2'") && vault.includes("'AES-GCM'") && vault.includes('length: 256')
  && vault.includes('310000') && ['offline-drafts', 'offline-quiz', 'offline-cards', 'offline-sync-base']
    .every(key => vault.includes(`code-judge:${key}`)) && vault.includes("'cjenc1:'"));
check('离线保险库支持首次设置、解锁、锁定与忘记口令清空', vault.includes('setupOfflineVault') && vault.includes('unlockOfflineVault')
  && vault.includes('lockOfflineVault') && vault.includes('resetOfflineVault') && vault.includes('flushOfflineVault'));
check('离线页不引用外部网络资源', !/(?:src|href)="https?:\/\//.test(html) && !html.includes('<script src="http'));
check('离线页保留旧版关键标识以兼容既有脚本', ['offlineCode', 'offlineSave', 'offlineDownload', 'offlineClear'].every(id => html.includes(`id="${id}"`)));
check('离线页包含状态区与草稿区无障碍属性', /id="offlineStatus"[^>]*role="status"/.test(html)
  && /id="offlineDraftMeta"[^>]*aria-live="off"/.test(html)
  && /id="offlineImportFile"[^>]*type="file"[^>]*multiple/.test(html));

/* ---------- 10. Service Worker 缓存 ---------- */
const sw = read('public/sw.js');
const version = Number((sw.match(/const CACHE = 'code-judge-pwa-v(\d+)'/) || [])[1]);
check('离线缓存版本已升至 v8 及以上', Number.isInteger(version) && version >= 8, String(version));
const shell = (sw.match(/const SHELL = \[([^\]]+)\]/) || [])[1] || '';
for (const asset of ['/offline.html', '/css/pwa.css', '/js/offline-boot.js', '/js/offline-vault.js',
  '/js/offline-workspace.js', '/js/offline-study.js',
  '/js/offline-data.js', '/js/offline-store.js', '/js/offline-cards.js', '/js/offline-sync.js',
  '/js/pwa-network.js', '/favicon.svg', '/icons/icon-192.png', '/icons/icon-512.png']) {
  check(`安装缓存包含 ${asset}`, shell.includes(`'${asset}'`));
}
check('离线导航命中时回退到 offline.html', sw.includes("'/offline.html'") && sw.includes("match('/offline.html')"));
check('私有接口请求不进入离线缓存', sw.includes("url.pathname.startsWith('/api/')") && sw.includes("url.pathname.startsWith('/data/')"));
check('缓存清单无外部 URL', !/https?:\/\//.test(shell));

/* ---------- 11. 离线脚本接线与联机隔离 ---------- */
const workspace = read('public/js/offline-workspace.js');
const study = read('public/js/offline-study.js');
const cards = read('public/js/offline-cards.js');
const sync = read('public/js/offline-sync.js');
const store = read('public/js/offline-store.js');
const data = read('public/js/offline-data.js');
const css = read('public/css/pwa.css');

check('草稿模块从数据与仓库模块导入', workspace.includes("import { DRAFT_TEMPLATES } from './offline-data.js'")
  && workspace.includes("from './offline-store.js'") && workspace.includes('normalizeDraftStore'));
check('草稿模块使用 v3 仓库、删除墓碑与损坏备份', workspace.includes('version: 3') && workspace.includes('deleted')
  && workspace.includes("STORE_KEY + ':corrupt'") && workspace.includes("readStorage(LEGACY_KEY)"));
check('草稿模块实现防抖自动保存、复制与模板', workspace.includes('scheduleSave()')
  && workspace.includes("id', 'offlineCopy'") === false && workspace.includes("$('offlineCopy')")
  && workspace.includes("addEventListener('click', () => saveDraft({ silent: false }))"));
check('草稿模块支持导入、拖放、行号与缩进', workspace.includes('function importFiles') && workspace.includes("addEventListener('drop'")
  && workspace.includes('offlineLineNumbers') && workspace.includes('insertAtCursor') && workspace.includes('outdentLine'));
check('草稿模块接入同步前后事件与多标签页刷新', workspace.includes("'offline:sync-before'")
  && workspace.includes("'offline:data-changed'") && workspace.includes("addEventListener('storage'") && workspace.includes('reloadDraftsFromStore'));
check('学习模块导入数据与仓库模块并支持 5 页签', study.includes("from './offline-data.js'")
  && study.includes("from './offline-store.js'") && study.includes("['drafts', 'reference', 'quiz', 'cards', 'sync']"));
check('速查手册支持分类筛选、搜索、复制与降级复制', study.includes('renderRefChips') && study.includes('renderRef')
  && study.includes('navigator.clipboard') && study.includes("document.execCommand('copy')"));
check('自测 2.0 支持错题本、收藏、会话恢复与计时', study.includes('wrongBook') && study.includes('favorites')
  && study.includes('function resumeQuiz') && study.includes('offlineQuizResume') && study.includes('startTimer')
  && study.includes('答题卡') && study.includes('function startWrongPractice'));
check('自测 2.0 写回仓库并保留旧动作与样式类', study.includes("writeJson(QUIZ_KEY") && study.includes('offlineQuizSubmit')
  && study.includes('pwa-quiz-result') && study.includes('pwa-review-item'));
check('记忆卡模块支持分组、复习、三档评分与键盘操作', cards.includes('dueInDeck') && cards.includes('function rateCurrent')
  && cards.includes("RATING_ORDER = ['again', 'ok', 'good']") && cards.includes("event.key === ' '") && cards.includes("'1', '2', '3'"));
check('记忆卡模块加载保存进度与浏览搜索', cards.includes('KEYS.cards') && cards.includes('normalizeCardsStore')
  && cards.includes('renderBrowseList') && cards.includes('offlineCardSearch') && cards.includes("'offline:data-changed'"));
check('同步模块实现拉取 / 合并 / 推送 / 409 重试', sync.includes('/api/offline-sync') && sync.includes("action: 'push'")
  && sync.includes('mergeSnapshots') && sync.includes('applySnapshot') && sync.includes("error?.status === 409"));
check('同步模块支持策略 / 自动同步 / 备份导入导出与清除', sync.includes('offlineSyncPolicy') && sync.includes('autoSync')
  && sync.includes('appendConflicts') && sync.includes('offlineSyncExport') && sync.includes('offlineSyncImportFile')
  && sync.includes('offlineSyncReset'));
check('同步模块读取登录令牌并仅对受控路径发起请求', sync.includes("TOKEN_KEY = 'pyexam_token'")
  && sync.includes("sessionStorage.getItem(TOKEN_KEY)") && sync.includes("Authorization: 'Bearer ' + auth"));
check('非同步模块不直接发起联机请求', !/\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource/.test(workspace)
  && !/\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource/.test(study)
  && !/\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource/.test(cards)
  && !/\bfetch\s*\(|XMLHttpRequest|WebSocket/.test(store)
  && !/\bfetch\s*\(/.test(data));
check('数据与仓库模块不使用 innerHTML', ![data, store, workspace, study, cards, sync].some(source => source.includes('innerHTML')));
check('离线样式覆盖自测 2.0、记忆卡、同步与窄屏', ['.pwa-desk-drafts', '.pwa-tabs', '.pwa-code-lines', '.pwa-ref-card',
  '.pwa-quiz-option', '.pwa-score-ring', '.pwa-quiz-sheet', '.pwa-star-btn', '.pwa-card-rating', '.pwa-cards-stats',
  '.pwa-sync-card', '.pwa-conflict-row', '.pwa-sync-dot', '@media (max-width:480px)', 'prefers-reduced-motion']
  .every(selector => css.includes(selector)));
check('离线样式不使用外部资源导入', !/@import|url\(\s*['"]?https?:/.test(css));

/* ---------- 12. 服务端同步接线 ---------- */
check('服务端新增 offline-sync 模块', existsSync(path.join(root, 'server/offline-sync.js')));
const serverSync = read('server/offline-sync.js');
check('服务端同步模块校验版本、加密存储并限制体积', serverSync.includes('SNAPSHOT_KIND') && serverSync.includes('sealText')
  && serverSync.includes('openText') && serverSync.includes('baseRevision') && serverSync.includes('MAX_SNAPSHOT_CHARS')
  && serverSync.includes('409'));
check('学习路由注册 /api/offline-sync（GET 读取 / POST push|pull）', (() => {
  const route = read('server/routes/learning.js');
  return route.includes("route === 'offline-sync'") && route.includes("syncAction === 'push'")
    && route.includes("syncAction === 'pull'") && route.includes("offline.sync.push");
})());
check('请求体上限包含 /api/offline-sync', read('server/index.js').includes("'/api/offline-sync'"));
check('备份清单（整站与日常）均包含 offline-sync.json', (read('server/backup.js').match(/offline-sync\.json/g) || []).length === 2);
check('审计标签包含 offline.sync.push', read('public/js/audit-labels.js').includes("'offline.sync.push'"));

console.log(`\n离线工作台静态与数据回归通过：${passed} 项断言`);
