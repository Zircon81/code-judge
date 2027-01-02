import {validateTestOptions,defaultGroups} from './pro-judge.js';
import { internalId, questionCode } from '../public/js/question-codes.js';
/**
 * 极简 JSON 存储：题库只读，提交记录追加写。
 *
 * 刻意不引入数据库：单用户教学工具，一条 JSON 文件足够，
 * 且便于用户直接打开查看/备份/清空。
 */
import { createGate } from './gate.js';
import { evaluateDifficulty, levelOf, validDifficulty, LEVELS } from './difficulty.js';
import { expandTest } from './tests-gen.js';
import { openSubmissionsDb } from './submissions-db.js';
import { sealText, openText } from './vault.js';
import { onReload } from './recovery.js';
import { questionVersion, questionRevision } from './question-version.js';
import { readFile, writeFile, mkdir, rename, copyFile, stat, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * 运行时可写数据目录。
 * 默认 ROOT/data；测试用 PYEXAM_DATA_DIR 指向临时目录，
 * 这样脚本怎么删都不会碰到真实的账号与提交记录。
 *
 * 注意 solutions.json 不在其中（见下面的 SOLUTIONS_FILE）：题库答案是只读的基准数据，
 * 测试目录里没有它就等于所有答案都失效，没必要跟着隔离。
 */
import { DATA_DIR, STORE } from './config.js';
// 题库只经服务端读取，学生端通过 API 接收公开样例。
const QUESTIONS_BASE = path.join(ROOT, 'data', 'questions.json');

/**
 * 测试进程用独立副本。
 *
 * 题库原本不受 PYEXAM_DATA_DIR 隔离，于是「切换发布状态」的测试会真的写进
 * data/questions.json —— 跑一次测试就把某道题下架了，真实用户看到少一题。
 * 现在测试只读写自己的副本，首次从真实题库复制一份作为初始内容。
 */
const QUESTIONS_FILE = process.env.PYEXAM_DATA_DIR
  ? path.join(DATA_DIR, 'questions.json')
  : QUESTIONS_BASE;

async function ensureQuestionsFile() {
  if (!process.env.PYEXAM_DATA_DIR) return;
  try {
    await stat(QUESTIONS_FILE);
  } catch {
    await mkdir(DATA_DIR, { recursive: true });
    await copyFile(QUESTIONS_BASE, QUESTIONS_FILE);
  }
}
const SUBMISSIONS_FILE = path.join(DATA_DIR, 'submissions.json');

/*
 * 提交归档（冷热分离）。
 *
 * JSON 后端把所有提交塞进一个 submissions.json，每次读改写都全量过一遍 ——
 * 数据量一上来，启动、查询、备份都会跟着慢。归档把「早于阈值」的提交
 * 按月挪到 data/archive/ 下，活跃文件只保留近期记录；历史查询再合并归档。
 *
 * SQLite 后端不做归档：单表 + ts/seq 索引，百万行也毫秒级，归档只会
 * 多一层合并读，没有收益。`archiveSubmissions` 对 SQLite 后端返回明确说明。
 */
const ARCHIVE_DIR = path.join(DATA_DIR, 'archive');

/** 归档文件名：按月分桶，同名文件只追加不重写，便于增量备份。 */
function archiveFileFor(ts) {
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return path.join(ARCHIVE_DIR, `submissions-${d.getFullYear()}-${mm}.json`);
}

/** 读全部归档记录（月份从新到旧，与活跃文件的顺序接上）。 */
async function readArchivedSubmissions() {
  let out = [];
  let names;
  try { names = await readdir(ARCHIVE_DIR); }
  catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  for (const name of names.filter(n => /^submissions-\d{4}-\d{2}\.json$/.test(n)).sort().reverse()) {
    try {
      const arr = JSON.parse(await readFile(path.join(ARCHIVE_DIR, name), 'utf8'));
      if (Array.isArray(arr)) out = out.concat(arr);
    } catch (e) {
      /* 单个归档文件损坏不该拖垮整个查询：跳过并留痕 */
      console.error('[store] 归档文件解析失败，跳过：', name, e.message);
    }
  }
  return out;
}

/** 从归档文件中删除一条记录；删除过则返回 true。 */
async function removeArchivedSubmission(id) {
  let names;
  try { names = await readdir(ARCHIVE_DIR); }
  catch (e) { if (e.code === 'ENOENT') return false; throw e; }
  for (const name of names.filter(n => /^submissions-\d{4}-\d{2}\.json$/.test(n))) {
    const file = path.join(ARCHIVE_DIR, name);
    try {
      const list = JSON.parse(await readFile(file, 'utf8'));
      if (!Array.isArray(list)) continue;
      const next = list.filter(item => item.id !== id);
      if (next.length === list.length) continue;
      const tmp = file + '.tmp';
      await writeFile(tmp, JSON.stringify(next, null, 2), 'utf8');
      await rename(tmp, file);
      return true;
    } catch (e) {
      console.error('[store] 归档文件删除失败，跳过：', name, e.message);
    }
  }
  return false;
}
/**
 * 参考答案单独存放，且**不在 public/ 下** —— 静态服务只暴露 public，
 * 所以浏览器无法通过任何 URL 直接读到它，只能经由下面的接口，
 * 而接口会先确认这道题已经通过。
 */
// 答案固定在真实 data 目录：它是题库的基准数据，不随测试隔离。
// 但如果是「在线编辑答案」的写入，仍写这里 —— 测试不该改答案，
// 所以测试脚本也不要去调 admin/solutions 的 PUT。
const SOLUTIONS_PUBLIC = path.join(ROOT, 'data', 'solutions.json');

/**
 * 答案文件同样要能被测试隔离。
 *
 * 以前它固定在真实 data 目录，理由是「答案不随测试隔离」。
 * 结果「写答案」的测试直接把 b01 的参考代码改成了 print("py")，
 * 真实用户点开答案看到的就是那行测试代码。
 * 现在测试进程读写自己的副本，首次从真实文件复制。
 */
const SOLUTIONS_FILE = process.env.PYEXAM_DATA_DIR
  ? path.join(DATA_DIR, 'solutions.json')
  : SOLUTIONS_PUBLIC;

async function ensureSolutionsFile() {
  if (!process.env.PYEXAM_DATA_DIR) return;
  try {
    await stat(SOLUTIONS_FILE);
  } catch {
    await mkdir(DATA_DIR, { recursive: true });
    await copyFile(SOLUTIONS_PUBLIC, SOLUTIONS_FILE);
  }
}

let submissionsStore;

/**
 * 在线恢复后重建存储层。
 *
 * 两件事都必须在文件替换完、新请求进来之前完成：
 *
 *   1. 题库缓存清空 —— 它按 mtime 失效，但恢复是「用旧时间戳的文件
 *      覆盖旧时间戳的文件」，mtime 有可能不变，缓存就永远不失效。
 *
 *   2. SQLite 关闭并重置 —— 旧连接指向被替换掉的 inode，不关掉的话
 *      后续写入落进已删除的库，表现是「恢复后新提交全丢」。
 */
onReload(async (ctx = {}) => {
  questionsCache = null;
  questionsCacheKey = '';

  if (submissionsStore) {
    const pending = submissionsStore;
    submissionsStore = undefined;
    /* 已经解析出来的才有关闭方法；还在初始化中的直接丢弃即可 */
    const resolved = await pending.catch(() => null);
    resolved?.close?.();
  }

  /*
   * 旧库必须挪走，不能只关连接。
   *
   * 库文件已经被替换成新的 submissions.json，而 `openSubmissionsDb`
   * 只在 `submission_migrations` 里没有记录时才从 JSON 导入 ——
   * 留着旧库，重开后读到的是恢复前的数据，新提交也写进旧库。
   *
   * 三件套一起移：WAL 模式下 `-wal` 里可能还有未回写的页，
   * 只挪主文件会留下一个半截的库。
   */
  const archive = ctx.archiveDir;
  if (archive) {
    for (const name of ['submissions.sqlite', 'submissions.sqlite-wal', 'submissions.sqlite-shm']) {
      try {
        await rename(path.join(DATA_DIR, name), path.join(archive, name));
      } catch { /* 文件不存在或已被移走，忽略 */ }
    }
  }
}, 'store');

function getSubmissionsStore() {
  submissionsStore ||= (async () => {
    const configured = process.env.PYEXAM_SUBMISSIONS_STORE;
    const store = configured || (process.env.PYEXAM_DATA_DIR ? 'auto' : 'sqlite');
    if (store === 'json') return null;
    // 隔离目录默认沿用现有格式，以兼容旧部署和 JSON 测试夹具。
    const sqliteFile = path.join(DATA_DIR, 'submissions.sqlite');
    const exists = await stat(sqliteFile).then(() => true).catch(error => {
      if (error.code === 'ENOENT') return false;
      throw error;
    });
    if (store === 'auto' && !exists) return null;
    let sqlite;
    try {
      sqlite = await import('node:sqlite');
    } catch (error) {
      if (error.code !== 'ERR_UNKNOWN_BUILTIN_MODULE') throw error;
      if (exists || configured === 'sqlite') {
        throw new Error('读取 SQLite 提交历史需要支持 node:sqlite 的 Node.js', { cause: error });
      }
      return null;
    }
    await mkdir(DATA_DIR, { recursive: true });
    return openSubmissionsDb(sqlite.DatabaseSync, DATA_DIR, SUBMISSIONS_FILE);
  })().catch(error => {
    submissionsStore = undefined;
    throw error;
  });
  return submissionsStore;
}

export async function initializeSubmissionStorage() {
  return (await getSubmissionsStore()) ? 'SQLite' : 'JSON';
}

/** 提交文件只允许一个写入者：读-改-写在并发下会丢记录。 */
const writeGate = createGate(1);

/** 性能基线：每道题保留最近 200 次判题的耗时与内存。 */
const PERF_FILE = path.join(DATA_DIR, 'perf.json');
const PERF_KEEP = STORE.perfKeep;

/** 追加一条性能样本，返回该题当前的样本数组。 */
export async function recordPerf(questionId, ms, memKb) {
  return writeGate.run(async () => {
    let all = {};
    try { all = JSON.parse(await readFile(PERF_FILE, 'utf8')) || {}; } catch { all = {}; }

    const arr = Array.isArray(all[questionId]) ? all[questionId] : [];
    arr.push({ ms, memKb: memKb ?? null, ts: Date.now() });
    all[questionId] = arr.slice(-PERF_KEEP);

    try { await writeFile(PERF_FILE, JSON.stringify(all, null, 2), 'utf8'); } catch { /* 只读环境忽略 */ }
    return all[questionId];
  });
}

/**
 * 百分位：本次耗时比多少比例的提交更快。
 * 样本不足 20 条时返回 null —— 太少的数据算出来的百分比没意义。
 */
export function percentileOf(samples, ms) {
  if (!Array.isArray(samples) || samples.length < 20) return null;
  const faster = samples.filter(s => s.ms > ms).length;
  return Math.round((faster / samples.length) * 100);
}
/** 单条源码最多存 64 KiB 字符；超出部分丢弃并打标记，避免一份巨型文件撑爆 JSON。 */
const MAX_CODE_CHARS = STORE.maxCodeChars;

/**
 * 打包源码：超长截断并标记。
 * 按字符数而不是字节数截断 —— 按字节切会把 UTF-8 多字节字符劈成半个。
 */
export function packCode(code) {
  if (typeof code !== 'string' || !code) {
    return { code: null, codeLength: 0, codeTruncated: false, codeHash: null };
  }
  // 内容指纹用于去重；取 sha256 前 16 位足够，且不泄露源码
  const codeHash = createHash('sha256').update(code).digest('hex').slice(0, 16);
  /*
   * 落盘前加密。
   *
   * 学生的作答源码是这个系统里最敏感的东西 —— 一份 submissions.json
   * 被拷走就等于全班代码泄露。加密后磁盘上只有 `enc:v1:…`，
   * 密钥在单独的 vault.key 里（权限 600），拷贝的人只拿到一半。
   *
   * 读的时候在 readSubmissions 里统一解密，上层看不到密文。
   */
  if (code.length <= MAX_CODE_CHARS) {
    return { code: sealText(code), codeLength: code.length, codeTruncated: false, codeHash };
  }
  return {
    code: sealText(code.slice(0, MAX_CODE_CHARS)),
    codeLength: code.length,
    codeTruncated: true,
    codeHash,
  };
}

/** 列表默认不带源码：20 条 × 64 KiB 会让历史面板的响应变成几 MB。 */
function stripCode(list) {
  return list.map(({ code, ...rest }) => ({ ...rest, hasCode: !!code }));
}

let questionsCache = null;

/**
 * 缓存对应的文件版本（mtime + 大小）。
 *
 * 原来只判 `questionsCache` 是否存在，等于「一旦读过就永远不再读」——
 * 新增题目后不重启服务，前端无论如何都拉不到新题，
 * 表现就是「改了 questions.json，题库里没有」。
 *
 * 现在每次调用先 stat 一下文件：版本变了就重读，没变才用缓存。
 * stat 是毫秒级操作，比每次重新解析 300 KB JSON 划算得多。
 */
let questionsCacheKey = '';

/**
 * 读题库。
 *
 * 带文件版本校验 —— 运维直接改 `data/questions.json`（或从
 * `data/questions.json` 同步过来）后，下一次请求就能看到，
 * 不需要重启进程。
 */
export async function loadQuestions() {
  await ensureQuestionsFile();

  let key = '';
  try {
    const st = await stat(QUESTIONS_FILE);
    key = `${st.mtimeMs}:${st.size}`;
  } catch {
    // stat 失败就退回无缓存，宁可慢也不要读错的
    questionsCache = null;
    questionsCacheKey = '';
  }

  if (questionsCache && key && key === questionsCacheKey) return questionsCache;

  const raw = await readFile(QUESTIONS_FILE, 'utf8');
  const list = JSON.parse(raw);
  if (!Array.isArray(list) || !list.length) throw new Error('题库为空或格式错误');

  questionsCache = list;
  questionsCacheKey = key;
  return list;
}

export async function findQuestion(id) {
  const list = await loadQuestions();
  return list.find(q => q.id === id) || null;
}

/** 只读活跃文件（不含归档）。写入与去重只针对活跃窗口。 */
async function readActiveSubmissionsJson() {
  try {
    const list = JSON.parse(await readFile(SUBMISSIONS_FILE, 'utf8'));
    if (!Array.isArray(list)) throw new Error('历史提交文件必须是 JSON 数组');
    return list;
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

/** 活跃 + 归档合并（历史查询用）。 */
async function readSubmissionsJson() {
  const active = await readActiveSubmissionsJson();
  const archived = await readArchivedSubmissions();
  /* 归档在前（旧）、活跃在后（新），再按提交时间倒序拍平，
     保证 readSubmissions 的 offset/limit 分页依赖的顺序稳定。 */
  return archived.length ? archived.concat(active).sort((a, b) => (b.ts || 0) - (a.ts || 0)) : active;
}

/**
 * 把早于 `olderThanMs` 的提交归档到 data/archive/，活跃文件只留近期记录。
 *
 * 只在 JSON 后端生效；SQLite 后端单表高效，返回明确说明而非静默无效。
 * 历史查询经 readSubmissions 自动合并归档，接口层无感。
 *
 * @param {{ olderThanMs?: number }} opts
 * @returns {Promise<{ archived: number, kept: number, note?: string }>}
 */
export async function archiveSubmissions({ olderThanMs } = {}) {
  if (!Number.isFinite(olderThanMs) || olderThanMs <= 0) {
    throw new Error('archiveSubmissions 需要 olderThanMs（毫秒时间戳）');
  }
  return writeGate.run(async () => {
    const db = await getSubmissionsStore();
    if (db) {
      return { archived: 0, kept: -1, note: 'SQLite 后端不需要归档（单表带索引）' };
    }
    /* 只读活跃文件：归档过的记录已经不在活跃里，重跑不应再算进「待归档」 */
    const all = await readActiveSubmissionsJson();
    const active = all.filter(item => (item.ts || 0) >= olderThanMs);
    const archived = all.filter(item => (item.ts || 0) < olderThanMs);
    if (!archived.length) return { archived: 0, kept: active.length };

    /* 按月分桶，追加到已有归档文件并按 id 去重（幂等，可重跑） */
    const buckets = new Map();
    for (const item of archived) {
      const file = archiveFileFor(item.ts || 0);
      if (!buckets.has(file)) buckets.set(file, []);
      buckets.get(file).push(item);
    }
    await mkdir(ARCHIVE_DIR, { recursive: true });
    for (const [file, items] of buckets) {
      let existing = [];
      try {
        const parsed = JSON.parse(await readFile(file, 'utf8'));
        if (Array.isArray(parsed)) existing = parsed;
      } catch { /* 首次归档或文件不存在 */ }
      const seen = new Set(existing.map(r => r.id).filter(Boolean));
      const merged = existing.concat(items.filter(r => !seen.has(r.id)));
      const tmp = file + '.tmp';
      await writeFile(tmp, JSON.stringify(merged, null, 2), 'utf8');
      await rename(tmp, file);
    }

    await writeSubmissions(active);
    return { archived: archived.length, kept: active.length };
  });
}

/** 较长的统计查询只读取元数据，按需读取单条源码。 */
export async function readSubmissions({
  userId, userIds, questionId, scope, result, since, until, limit, offset = 0, withCode = false,
} = {}) {
  const db = await getSubmissionsStore();
  if (db) return db.read({ userId, userIds, questionId, scope, result, since, until, limit, offset, withCode });
  const users = userIds ? new Set(userIds) : null;
  const filtered = (await readSubmissionsJson()).filter(item =>
    (!userId || item.userId === userId)
    && (!users || users.has(item.userId))
    && (!questionId || item.questionId === questionId)
    && (!scope || (item.scope || 'practice') === scope)
    && (result !== 'all' || !!item.all)
    && (result !== 'fail' || !item.all)
    && (since === undefined || (item.ts || 0) >= since)
    && (until === undefined || (item.ts || 0) < until));
  const rows = limit === undefined ? filtered : filtered.slice(offset, offset + limit);

  /*
   * 带源码的读取要解密。
   *
   * 磁盘上存的是 `enc:v1:…` 密文（见 vault.js），这里统一还原成明文
   * 再交给上层 —— 判题重判、历史回看、老师导出都要用原文，
   * 不能把密文漏到接口里。
   *
   * 老数据没有前缀，openText 会原样返回，升级过程不受影响。
   */
  return withCode ? rows.map(r => ({ ...r, code: openText(r.code) })) : stripCode(rows);
}

export async function exportSubmissions() {
  return JSON.stringify(await readSubmissions({ withCode: true }), null, 2);
}

/**
 * 导出提交记录，源码保持落盘时的形态（密文）。
 *
 * 备份专用。`exportSubmissions` 走的是解密路径，导出的文件含明文源码；
 * 备份文件往往会被复制到 U 盘、网盘或另一台机器，携带明文等于绕过了
 * vault 加密这一层。
 *
 * 恢复后由 store 的读取层统一解密，与运行期行为一致。
 */
export async function exportSubmissionsSealed() {
  const db = await getSubmissionsStore();
  if (db?.dump) return JSON.stringify(db.dump(), null, 2);
  return JSON.stringify(await readSubmissionsJson(), null, 2);
}

/** 原子写：先写临时文件再改名，避免进程中断留下半个 JSON。 */
async function writeSubmissions(list) {
  await mkdir(DATA_DIR, { recursive: true });
  const tmp = SUBMISSIONS_FILE + '.tmp';
  await writeFile(tmp, JSON.stringify(list, null, 2), 'utf8');
  await rename(tmp, SUBMISSIONS_FILE);
}

/** 判定「同一次提交」的时间窗：窗口内同题同码同结论视为同一次。 */
const DEDUPE_WINDOW_MS = STORE.dedupeWindowMs;

function sameJudgement(a, b) {
  // 必须比对 userId：不同的人交同一份代码（比如都是标准写法）是两条独立记录，
  // 不加这一条会把别人的提交合并掉，历史里只剩一条，归属也跟着错。
  return a.userId === b.userId
    && a.questionId === b.questionId
    && (a.scope || 'practice') === (b.scope || 'practice')
    && !!a.codeHash && a.codeHash === b.codeHash
    && a.passed === b.passed
    && a.total === b.total
    && Math.abs((a.ts || 0) - (b.ts || 0)) < DEDUPE_WINDOW_MS;
}

function mergeSubmission(existing, incoming) {
  const merged = { ...existing, ts: incoming.ts, runs: (existing.runs || 1) + 1 };
  if (incoming.verdict) merged.verdict = incoming.verdict;
  if (incoming.code) {
    merged.code = incoming.code;
    merged.codeLength = incoming.codeLength;
    merged.codeTruncated = incoming.codeTruncated;
  }
  return merged;
}

/** 提交 / 错题 / 复习数据变化后清掉对应学情画像缓存（失败不影响主流程）。 */
async function dropInsightsCache(userId) {
  try {
    const { invalidateInsights } = await import('./ai-insight.js');
    invalidateInsights(userId || undefined);
  } catch { /* 画像缓存失效失败不应影响提交写入 */ }
}

/** 同一用户在 60 秒内重复提交同题同代码且结论相同，合并次数。 */
export async function addSubmission(record) {
  const entry = { ...record, runs: 1 };
  const result = await writeGate.run(async () => {
    const db = await getSubmissionsStore();
    if (db) return db.add(entry, DEDUPE_WINDOW_MS, sameJudgement, mergeSubmission);

    /* 只读活跃文件：去重只在 60 秒窗口内，归档数据不该参与，更不能被回写 */
    const list = await readActiveSubmissionsJson();
    const index = list.findIndex(item => sameJudgement(item, entry));
    const saved = index === -1 ? entry : mergeSubmission(list.splice(index, 1)[0], entry);
    list.unshift(saved);
    await writeSubmissions(list);
    return { record: saved, deduped: index !== -1 };
  });
  await dropInsightsCache(record.userId);
  return result;
}

/**
 * 单题统计：通过率、尝试次数。
 *
 * 「通过率」按**人**算而不是按提交算：一个人交 20 次终于过了，
 * 按提交算是 5%，按人算是 100%，后者才反映「这道题有多难」。
 * 所以先按 userId 取每人最近一条，再看多少人 AC 过。
 *
 * @param {string} questionId
 * @param {string} [userId] 传入时额外返回「我」的记录
 */
export async function questionStats(questionId, userId = '') {
  const list = await readSubmissions({ questionId });

  // 每人每题的最近一条（按 ts 取最大，不依赖读出的列表顺序）
  const latest = new Map();
  let attempts = 0;

  for (const s of list) {
    if (s.questionId !== questionId) continue;
    attempts += 1;
    if (!s.userId) continue;
    const prev = latest.get(s.userId);
    if (!prev || (s.ts || 0) > (prev.ts || 0)) latest.set(s.userId, s);
  }

  const people = latest.size;
  let solved = 0;
  for (const s of latest.values()) {
    // 曾经 AC 过就算会做（latest 只存最新一条，所以用 all 判断单独一条）
    if (s.all) solved += 1;
  }

  const mine = userId ? latest.get(userId) || null : null;

  return {
    questionId,
    // 有多少人尝试过
    people,
    // 有多少人最近一次是通过的
    solved,
    // 通过率（按人算）
    passRate: people ? Math.round((solved / people) * 100) : 0,
    // 总提交次数（含重复提交）
    attempts,
    mine: mine ? {
      all: !!mine.all,
      passed: mine.passed,
      total: mine.total,
      ts: mine.ts,
    } : null,
  };
}

/**
 * 错题本：最近一次判题没全通过的题。
 *
 * 判据是「每道题最近一条提交是否 AC」，而不是「有没有做错过」——
 * 做错三次后终于通过，这题就该从错题本里消失。
 * 提交列表本身是新的在前（unshift），所以第一次遇到的即最新一条。
 */
/*
 * 排行榜已挪到 server/leaderboard.js。
 *
 * 这里原来的实现只按「通过题数」排，和加权总分的口径不一致 ——
 * 同一个用户在两处会看到不同名次。留着只会被误用。
 */

/** 本地日期键，形如 `2026-12-01`。热力图的横轴、连续天数都按它对齐。 */
const dayKey = (d) => {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

/** 把 `YYYY-MM-DD` 解析为当天零点的本地时间。 */
const fromKey = (key) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
};

/**
 * 连续打卡天数。
 *
 * 两段分别计算：
 *
 *   current  从今天往前数，遇到第一个空白天停止。
 *            今天尚未提交时从昨天起算 —— 当天还没过完，
 *            此时把连续数归零会让用户一睁眼就看到「断了」。
 *   longest  遍历全部日期，记录最长的一段连续。
 *
 * @param {string[]} keys 有提交的日期键，升序
 * @param {Map<string, number>} counts 各日次数
 * @returns {{ current: number, longest: number, endAt: string }}
 */
function streakOf(keys, counts) {
  if (!keys.length) return { current: 0, longest: 0, endAt: '' };

  const has = new Set(keys);
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  /* 当前连续：今天有就从今天起算，没有则从昨天起算 */
  let current = 0;
  const cursor = new Date(today);
  if (!has.has(dayKey(cursor))) cursor.setDate(cursor.getDate() - 1);

  while (has.has(dayKey(cursor))) {
    current += 1;
    cursor.setDate(cursor.getDate() - 1);
  }

  /* 最长连续：按升序逐日比对是否相邻 */
  let longest = 1;
  let run = 1;
  for (let i = 1; i < keys.length; i++) {
    const prev = fromKey(keys[i - 1]);
    const cur = fromKey(keys[i]);
    const gap = Math.round((cur - prev) / 86400000);
    run = gap === 1 ? run + 1 : 1;
    if (run > longest) longest = run;
  }

  return { current, longest, endAt: keys[keys.length - 1] };
}

/**
 * 打卡数据：最近一年按天的提交次数与汇总指标。
 *
 * 只看提交记录本身，不区分题目 —— 「今天动过手」即算打卡。
 *
 * 返回 `{ days, summary }`：
 *
 *   days     有提交的日期与次数，升序；无提交的日期不出现在数组里
 *   summary  汇总指标，供界面直接展示，避免前端重复遍历
 *
 * 汇总放在服务端而非前端，理由是「连续天数」的判定涉及时区与
 * 「今天是否已过完」的规则，两处各写一次必然出现口径不一致。
 */
export async function heatmapForUser(userId, days = 365) {
  const cutoff = Date.now() - days * 86400000;
  const list = await readSubmissions({ userId, since: cutoff });
  const map = new Map();

  for (const s of list) {
    if (s.userId !== userId) continue;
    if (!s.ts || s.ts < cutoff) continue;
    const key = dayKey(new Date(s.ts));
    map.set(key, (map.get(key) || 0) + 1);
  }

  const daysOut = [...map.entries()]
    .map(([date, count]) => ({ date, count }))
    .sort((a, b) => a.date.localeCompare(b.date));

  const keys = daysOut.map(d => d.date);
  const total = daysOut.reduce((n, d) => n + d.count, 0);
  const streak = streakOf(keys, map);

  /* 单日最高：同次数取较近的一天，展示更有意义 */
  let best = null;
  for (const d of daysOut) {
    if (!best || d.count >= best.count) best = d;
  }

  /* 本周（周一起算）与上周、本月，用本地时间切，与热力图横轴同一口径 */
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const monday = new Date(now);
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const lastMonday = new Date(monday);
  lastMonday.setDate(lastMonday.getDate() - 7);

  let thisWeek = 0;
  let lastWeek = 0;
  let thisMonth = 0;

  for (const d of daysOut) {
    const at = fromKey(d.date);
    if (at >= monday) thisWeek += d.count;
    else if (at >= lastMonday) lastWeek += d.count;
    if (at.getFullYear() === now.getFullYear() && at.getMonth() === now.getMonth()) {
      thisMonth += d.count;
    }
  }

  return {
    days: daysOut,
    summary: {
      windowDays: days,
      activeDays: daysOut.length,
      total,
      currentStreak: streak.current,
      longestStreak: streak.longest,
      lastActiveDate: streak.endAt,
      bestDay: best,
      thisWeek,
      lastWeek,
      thisMonth,
    },
  };
}

export async function listMistakes(userId) {
  const list = await readSubmissions({ userId });
  const latest = new Map();

  for (const s of list) {
    if (s.userId !== userId) continue;
    if (!s.questionId) continue;
    const prev = latest.get(s.questionId);
    if (!prev || (s.ts || 0) > (prev.ts || 0)) latest.set(s.questionId, s);
  }

  return [...latest.values()]
    .filter(s => !s.all)
    .map(s => ({
      questionId: s.questionId,
      passed: s.passed,
      total: s.total,
      ts: s.ts,
      ms: s.ms,
    }))
    .sort((a, b) => b.ts - a.ts);
}

/**
 * 提交列表。
 * @param {number} limit
 * @param {{withCode?:boolean, userId?:string|null}} options
 *        userId 传具体值时只返回该用户的记录；传 null 表示不限（管理员视图）。
 */
/**
 * 统计符合筛选条件的提交数（不读源码），给服务端分页用。
 * 与 readSubmissions 使用同一组筛选口径。
 */
export async function countSubmissions(filters = {}) {
  const db = await getSubmissionsStore();
  if (db && typeof db.count === 'function') return db.count(filters);
  const { userId, userIds, questionId, scope, result, since, until } = filters;
  const users = userIds ? new Set(userIds) : null;
  if (userIds && !userIds.length) return 0;
  const rows = await readSubmissionsJson();
  let count = 0;
  for (const item of rows) {
    if (userId && item.userId !== userId) continue;
    if (users && !users.has(item.userId)) continue;
    if (questionId && item.questionId !== questionId) continue;
    if (scope && (item.scope || 'practice') !== scope) continue;
    if (result === 'all' && !item.all) continue;
    if (result === 'fail' && item.all) continue;
    if (since !== undefined && (item.ts || 0) < since) continue;
    if (until !== undefined && (item.ts || 0) >= until) continue;
    count += 1;
  }
  return count;
}

export async function listSubmissions(limit = 20, filters = {}) {
  const pageSize = Math.max(1, Math.min(200, Math.trunc(Number(limit)) || 20));
  const offset = Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, Math.trunc(Number(filters.offset)) || 0));
  return readSubmissions({ ...filters, offset, limit: pageSize });
}

export async function getSubmission(id) {
  const db = await getSubmissionsStore();
  if (db) return db.get(id);

  const found = (await readSubmissionsJson()).find(item => item.id === id) || null;
  /* 单条读取同样要解密 —— 直接用 readSubmissionsJson 会绕过上面那层 */
  return found ? { ...found, code: openText(found.code) } : null;
}

export async function deleteSubmission(id) {
  let owner = '';
  try { owner = (await getSubmission(id))?.userId || ''; } catch { /* 记录已不存在时按未知归属处理 */ }
  const result = await writeGate.run(async () => {
    const db = await getSubmissionsStore();
    if (db) return db.delete(id);

    /* 先在活跃文件找；没有再去归档文件找，各自独立重写，别把归档写回活跃 */
    const active = await readActiveSubmissionsJson();
    const next = active.filter(item => item.id !== id);
    if (next.length !== active.length) {
      await writeSubmissions(next);
      return true;
    }
    return removeArchivedSubmission(id);
  });
  if (result) await dropInsightsCache(owner);
  return result;
}

/** 汇总：每题的最好成绩与提交次数，用于前端进度面板。 */
/** 每题最好成绩。userId 为空表示统计全站（管理员视图）。 */
/**
 * 汇总统计。
 *
 * 注意两个「通过」不是一回事，字段名刻意分开：
 *   solvedSubmissions —— **通过次数**（同一道题过 3 次就是 3 次）
 *   solvedCount       —— **通过的题数**（同一道题只算一次）
 *
 * 之前的后台概览把「通过次数」算成了「最近 200 条里 all===true 的条数」，
 * 提交一多就不动了。这里基于**全量**，一次读完顺带把时间窗也算好，
 * 免得调用方再去遍历一遍。
 */
export async function stats(userId = null) {
  const list = await readSubmissions({ userId });

  const now = Date.now();
  const DAY = 24 * 60 * 60 * 1000;
  const weekUsers = new Set();

  let solvedSubmissions = 0;
  let todayCount = 0;
  let weekCount = 0;

  /*
   * 最近 7 天，按「往前第几天」分桶。
   *
   * `daily[6]` 是今天，`daily[0]` 是六天前 —— 从旧到新，
   * 和图表从左到右的习惯一致（前端不用反转）。
   *
   * 用固定 24 小时窗口切，不按自然日：自然日要处理时区，
   * 而且「昨天 23:00 和今天 01:00」在自然日口径下是两个桶，
   * 实际只隔了两小时。滑窗更能反映「最近这些天有多活跃」。
   *
   * 每天不只记「提交了几次」：
   *
   *   count   总提交数
   *   passed  其中通过的次数 —— 双段柱用它区分「在练」和「练成了」
   *   users   当天有提交的人数 —— 一个人交 20 次和一个班各交 1 次
   *           在 count 上一样，在 users 上完全不同
   */
  const daily = Array.from({ length: 7 }, () => ({ count: 0, passed: 0, users: new Set() }));

  /* 前一个 7 天（第 7–13 天）的提交总量，用于环比 */
  let prevWeekCount = 0;

  const byQuestion = {};
  for (const item of list) {
    if (item.all) solvedSubmissions += 1;

    const ago = now - (item.ts || 0);

    /*
     * 时间窗用固定 24 小时，不按自然日切。
     *
     * 自然日要处理时区（记录里存的是 UTC 时间戳，前端另有 tzOffset），
     * 而「今天做了多少」这个问题本身用 24 小时窗口回答就够了。
     */
    if (ago <= DAY) todayCount += 1;
    if (ago <= 7 * DAY) {
      weekCount += 1;
      if (item.userId) weekUsers.add(item.userId);
    } else if (ago <= 14 * DAY) {
      prevWeekCount += 1;
    }

    /* 落进哪一天：0 = 今天，6 = 六天前 */
    if (ago >= 0 && ago < 7 * DAY) {
      const idx = Math.floor(ago / DAY);
      if (idx >= 0 && idx < 7) {
        const bucket = daily[6 - idx];
        bucket.count += 1;
        if (item.all) bucket.passed += 1;
        if (item.userId) bucket.users.add(item.userId);
      }
    }

    const cur = byQuestion[item.questionId] || { attempts: 0, bestPassed: 0, bestScore: 0, solved: false, lastAt: 0 };
    cur.attempts += 1;
    cur.bestPassed = Math.max(cur.bestPassed, item.passed || 0);
    cur.bestScore = Math.max(cur.bestScore, item.score || 0);
    cur.solved = cur.solved || !!item.all;
    cur.lastAt = Math.max(cur.lastAt, item.ts || 0);
    byQuestion[item.questionId] = cur;
  }

  /* Set 不能直接进 JSON，转成人数；顺便给每天补一个本地日期标签 */
  const dailyOut = daily.map((bucket, i) => {
    const d = new Date(now - (6 - i) * DAY);
    const p2 = n => String(n).padStart(2, '0');
    return {
      count: bucket.count,
      passed: bucket.passed,
      users: bucket.users.size,
      /* 滑窗第几天对应的自然日期，仅作标签用 */
      date: `${d.getMonth() + 1}/${p2(d.getDate())}`,
    };
  });

  return {
    totalSubmissions: list.length,
    solvedSubmissions,
    solvedCount: Object.values(byQuestion).filter(x => x.solved).length,
    todayCount,
    weekCount,
    /* 上一个 7 天的总量，前端据此算环比 */
    prevWeekCount,
    activeUsers: weekUsers.size,
    /* 从旧到新，长度恒为 7；没提交的那天 count 为 0 */
    daily: dailyOut,
    /* 一位小数会显示成 33.3%，整数够用了；提交为 0 时给 0 而不是 NaN */
    passRate: list.length ? Math.round((solvedSubmissions / list.length) * 100) : 0,
    byQuestion,
  };
}

/* ---------------- 参考答案 ---------------- */

/** 每次现读，不做缓存：改完答案不必重启服务，也不会出现「改了不生效」。 */
export async function loadSolutions() {
  try {
    await ensureSolutionsFile();
    const raw = await readFile(SOLUTIONS_FILE, 'utf8');
    const data = JSON.parse(raw);
    return data && typeof data === 'object' ? data : {};
  } catch {
    return {};
  }
}

/**
 * 取某道题的参考答案。
 *
 * 数据结构支持多种语言：{ python: {...}, c: {...}, cpp: {...} }。
 * 早期只有一份扁平结构 { code, complexity, idea }，这里做兼容 ——
 * 扁平的那种一律当作 python，不必强制迁移数据文件。
 *
 * @param {string} questionId
 * @param {string} [language] 指定语言；不传则返回「语言 → 答案」的整张表
 */
export async function getSolution(questionId, language) {
  const all = await loadSolutions();
  const raw = all[questionId];
  if (!raw) return null;

  const byLang = normalizeSolutionShape(raw);

  if (!language) return byLang;

  return byLang[String(language).toLowerCase()] || null;
}

/** 把两种历史格式统一成 { [语言]: {code, complexity, idea} }。 */
function normalizeSolutionShape(raw) {
  if (!raw || typeof raw !== 'object') return {};

  // 扁平格式：顶层就有 code
  if (typeof raw.code === 'string') {
    return { python: { code: raw.code, complexity: raw.complexity || '', idea: raw.idea || '' } };
  }

  // 已经是多语言格式：过滤掉空壳
  const out = {};
  for (const [lang, value] of Object.entries(raw)) {
    if (value && typeof value === 'object' && typeof value.code === 'string' && value.code.trim()) {
      out[lang] = {
        code: value.code,
        complexity: value.complexity || '',
        idea: value.idea || '',
      };
    }
  }
  return out;
}

/* ---------------- 在线编辑 ---------------- */

/** 允许管理员改的题目字段。id / topic 不在其中：它们被提交记录与专题引用，改了会断链。 */
const EDITABLE_FIELDS = [
  'title', 'description', 'level', 'difficulty', 'score',
  'timeLimitMs', 'pythonTimeLimitMs', 'memoryLimitMb', 'pythonMemoryLimitMb',
  'inputFormat', 'outputFormat', 'limits', 'hint', 'starter', 'tests',
  'sampleInput', 'sampleOutput', 'published',
];
const LIMIT_RANGES = {
  timeLimitMs: { min: 200, max: 5000, label: '单点时限' },
  pythonTimeLimitMs: { min: 200, max: 5000, label: 'Python 单点时限' },
  memoryLimitMb: { min: 16, max: 512, label: '内存限制' },
  pythonMemoryLimitMb: { min: 16, max: 512, label: 'Python 内存限制' },
};
function validQuestionLimits(question) {
  for (const [key, range] of Object.entries(LIMIT_RANGES)) {
    if (question[key] === undefined) continue;
    const value = Number(question[key]);
    if (!Number.isFinite(value) || !Number.isInteger(value) || value < range.min || value > range.max) {
      throw Object.assign(new Error(`${range.label}需为 ${range.min}～${range.max} 的整数`), { status: 400 });
    }
  }
}

/**
 * 更新一道题。
 * 直接写 data/questions.json（运行时生效），
 * 注意：重新执行 tools/build-bank.js 会用 data/bank/*.js 覆盖这里的改动。
 */
export function buildQuestionEdit(question, patch = {}) {
  const target = { ...question };
  const applied = [];
  for (const key of EDITABLE_FIELDS) {
    if (patch[key] === undefined) continue;
    if (key === 'tests') {
      if (!Array.isArray(patch.tests) || !patch.tests.length) {
        throw Object.assign(new Error('测试点必须是非空数组'), { status: 400 });
      }
      const tests = patch.tests.map((test, index) => {
        if (typeof test?.expected !== 'string' || (!test.gen && typeof test.input !== 'string')) {
          throw Object.assign(new Error('第 ' + (index + 1) + ' 个测试点缺少输入或预期输出'), { status: 400 });
        }
        if (!test.gen) return { input: test.input, expected: test.expected, ...validateTestOptions(test) };
        try {
          expandTest(test);
        } catch (error) {
          throw Object.assign(new Error('第 ' + (index + 1) + ' 个测试点：' + error.message), { status: 400 });
        }
        return { gen: test.gen, expected: test.expected, ...validateTestOptions(test) };
      });
      const groupWeights=new Map();
      for(const test of tests)if(test.group){
        if(groupWeights.has(test.group)&&groupWeights.get(test.group)!==test.weight)throw Object.assign(new Error('同一子任务的权重必须一致'),{status:400});
        groupWeights.set(test.group,test.weight);
      }
      target.tests = defaultGroups(tests);
      if ('input' in tests[0]) {
        target.sampleInput = tests[0].input;
        target.sampleOutput = tests[0].expected;
      }
      applied.push('tests');
      continue;
    }
    if (key === 'difficulty') {
      if (!validDifficulty(patch.difficulty)) throw Object.assign(new Error('难度需为 1–100 的整数'), { status: 400 });
      target.difficulty = patch.difficulty;
      applied.push(key);
      continue;
    }
    if (key === 'score') {
      const score = Number(patch.score);
      if (!Number.isFinite(score) || score <= 0 || score > 1000) {
        throw Object.assign(new Error('分值需在 1–1000 之间'), { status: 400 });
      }
      target.score = Math.round(score);
      applied.push('score');
      continue;
    }
    if (key in LIMIT_RANGES) {
      const range = LIMIT_RANGES[key];
      const value = Number(patch[key]);
      if (!Number.isFinite(value) || !Number.isInteger(value) || value < range.min || value > range.max) {
        throw Object.assign(new Error(`${range.label}需为 ${range.min}～${range.max} 的整数`), { status: 400 });
      }
      target[key] = value;
      applied.push(key);
      continue;
    }
    if (key === 'published') {
      // 只认明确的 false；缺省、null、旧数据里没这个字段都视为已发布
      target.published = patch.published !== false;
      applied.push('published');
      continue;
    }
    target[key] = String(patch[key]);
    applied.push(key);
  }

  if (!applied.length) throw Object.assign(new Error('没有可更新的字段'), { status: 400 });

  if (patch.difficulty !== undefined) {
    target.level = levelOf(target.difficulty);
  } else if (patch.level !== undefined && patch.level !== question.level) {
    if (!LEVELS.includes(target.level)) throw Object.assign(new Error('难度档位无效'), { status: 400 });
    target.difficulty = evaluateDifficulty({ level: target.level }).score;
  }
  return { question: target, applied };
}

const questionWrites = createGate(1);

async function writeQuestions(list) {
  const temp = QUESTIONS_FILE + '.tmp';
  await writeFile(temp, JSON.stringify(list, null, 2), 'utf8');
  await rename(temp, QUESTIONS_FILE);
  questionsCache = null;

  /*
   * 题库写盘后刷新完整性清单。
   *
   * 清单记的是 questions.json 的 sha256 —— 不改这里，下次启动/校验
   * 就会报「题库被篡改」，而实际上只是正常加题。用动态 import
   * 避免 store.js 和 integrity.js 在模块初始化阶段互相依赖。
   */
  import('./integrity.js')
    .then(m => m.updateManifest().catch(() => null))
    .catch(() => null);
}

export function saveQuestion(id, patch = {}, expectedVersion) {
  return questionWrites.run(async () => {
    const list = await loadQuestions();
    const index = list.findIndex(question => question.id === id);
    if (index < 0) throw Object.assign(new Error('题目不存在'), { status: 404 });
    if (expectedVersion !== undefined) {
      const current = list[index];
      const stale = expectedVersion !== JSON.stringify(current)
        && expectedVersion !== questionRevision(current)
        && expectedVersion !== current.version;
      if (stale) {
        throw Object.assign(new Error('题目已发生变更，请重新载入后验收'), { status: 409, code: 'CONFLICT' });
      }
    }
    const saved = buildQuestionEdit(list[index], patch);
    saved.question.version = questionVersion(saved.question);
    const next = [...list];
    next[index] = saved.question;
    await writeQuestions(next);
    return saved;
  });
}

export function publishValidatedQuestions(snapshots) {
  return questionWrites.run(async () => {
    const expected = new Map(snapshots.map(question => [question.id, JSON.stringify(question)]));
    const current = await loadQuestions();
    const selected = current.filter(question => expected.has(question.id));
    if (selected.length !== expected.size || selected.some(question => expected.get(question.id) !== JSON.stringify(question))) {
      throw Object.assign(new Error('验收期间题库有变更，请重新验收'), { status: 409 });
    }
    await writeQuestions(current.map(question => expected.has(question.id) ? { ...question, published: true } : question));
    return selected.length;
  });
}

/**
 * 批量导入题目。
 *
 * 先全量校验、再一次性写入 —— 半途失败会留下「导了一半」的题库，
 * 比直接报错更难收拾。
 *
 * @returns {Promise<{added:string[], errors:string[]}>}
 */
async function importQuestionsUnlocked(items) {
  if (!Array.isArray(items) || !items.length) {
    throw Object.assign(new Error('导入内容必须是非空数组'), { status: 400 });
  }

  const list = await loadQuestions();
  const existing = new Set(list.map(q => q.id));
  const errors = [];
  const fresh = [];

  items.forEach((raw, i) => {
    const where = `第 ${i + 1} 题`;

    if (!raw || typeof raw !== 'object') {
      errors.push(`${where}：不是一个对象`);
      return;
    }

    const id = String(raw.id || '').trim();
    if (!id) { errors.push(`${where}：缺少 id`); return; }
    if (internalId(id) !== id) { errors.push(where + '：该代号已由内置题目使用'); return; }
    if (existing.has(id)) { errors.push(`${where}（${id}）：id 已存在`); return; }
    if (!String(raw.title || '').trim()) { errors.push(`${where}（${id}）：缺少标题`); return; }
    if (!String(raw.topic || '').trim()) { errors.push(`${where}（${id}）：缺少 topic`); return; }

    if (!Array.isArray(raw.tests) || !raw.tests.length) {
      errors.push(`${where}（${id}）：tests 必须是非空数组`);
      return;
    }
    for (let j = 0; j < raw.tests.length; j++) {
      const t = raw.tests[j];
      if (typeof t?.expected !== 'string') {
        errors.push(`${where}（${id}）第 ${j + 1} 个测试点：缺少 expected`);
        return;
      }

      /*
       * 测试点有两种写法：
       *   { input, expected }                      —— 写死的小用例
       *   { gen: {...}, expected }                 —— 按规则现算的大用例
       *
       * 后者是为了避免把 5000 个整数直接存进题库（会让文件涨十倍以上），
       * 判题时由 server/tests-gen.js 展开。
       */
      if (t.gen) {
        if (typeof t.gen !== 'object' || !t.gen.k) {
          errors.push(`${where}（${id}）第 ${j + 1} 个测试点：gen 缺少 k 字段`);
          return;
        }
        continue;
      }

      if (typeof t.input !== 'string') {
        errors.push(`${where}（${id}）第 ${j + 1} 个测试点：缺少 input 或 gen`);
        return;
      }
    }

    const tests = defaultGroups(raw.tests.map(t => (
      t.gen
        ? { gen: t.gen, expected: t.expected,...validateTestOptions(t) }
        : { input: t.input, expected: t.expected,...validateTestOptions(t) }
    )));
    const score = Number(raw.score);
    const item = {
      timeLimitMs: raw.timeLimitMs === undefined ? 800 : Number(raw.timeLimitMs),
      pythonTimeLimitMs: raw.pythonTimeLimitMs === undefined ? 900 : Number(raw.pythonTimeLimitMs),
      memoryLimitMb: raw.memoryLimitMb === undefined ? 32 : Number(raw.memoryLimitMb),
      pythonMemoryLimitMb: raw.pythonMemoryLimitMb === undefined ? 48 : Number(raw.pythonMemoryLimitMb),
      id,
      questionCode: questionCode(id),
      topic: String(raw.topic).trim(),
      chapter: String(raw.chapter || raw.topic).trim(),
      title: String(raw.title).trim(),
      description: String(raw.description || ''),
      level: String(raw.level || '简单'),
      score: Number.isFinite(score) && score > 0 ? Math.round(score) : 10,
      inputFormat: String(raw.inputFormat || ''),
      outputFormat: String(raw.outputFormat || ''),
      limits: String(raw.limits || ''),
      hint: String(raw.hint || ''),
      starter: String(raw.starter || ''),
      sampleInput: tests[0].input,
      sampleOutput: tests[0].expected,
      tests,
      published: raw.published !== false,
    };
    try { validQuestionLimits(item); }
    catch (error) { errors.push(where + ' ' + error.message); return; }
    if (raw.difficulty != null && !validDifficulty(raw.difficulty)) {
      errors.push(where + ' 难度需为 1–100 的整数');
      return;
    }
    const rating = evaluateDifficulty({ ...item, difficulty: raw.difficulty });
    item.difficulty = rating.score;
    item.level = rating.level;
    item.version = questionVersion(item);
    fresh.push(item);
  });

  if (errors.length) {
    throw Object.assign(new Error('导入失败：' + errors.slice(0, 5).join('；')), {
      status: 400,
      details: errors,
    });
  }

  const next = [...list, ...fresh];
  await writeQuestions(next);

  return { added: fresh.map(q => q.id), errors: [] };
}

export function importQuestions(items) {
  return questionWrites.run(() => importQuestionsUnlocked(items));
}

/** 更新一道题的参考答案。 */
/**
 * 保存某道题某个语言的参考答案。
 * @param {string} id
 * @param {{code:string, complexity?:string, idea?:string}} payload
 * @param {string} [language] 默认 python
 */
export async function saveSolution(id, { code, complexity, idea } = {}, language = 'python') {
  if (typeof code !== 'string' || !code.trim()) {
    throw Object.assign(new Error('参考代码不能为空'), { status: 400 });
  }

  const lang = String(language || 'python').toLowerCase();
  const all = await loadSolutions();

  // 先统一成多语言格式再写入：直接覆盖 all[id] 会把其他语言的答案冲掉
  const byLang = normalizeSolutionShape(all[id]);
  byLang[lang] = {
    code,
    complexity: String(complexity || ''),
    idea: String(idea || ''),
  };

  all[id] = byLang;
  await writeFile(SOLUTIONS_FILE, JSON.stringify(all, null, 2), 'utf8');
  refreshIntegrity();
  return byLang[lang];
}

/** 参考解写盘后刷新完整性清单（动态 import 避免模块初始化循环依赖）。 */
function refreshIntegrity() {
  import('./integrity.js')
    .then(m => m.updateManifest().catch(() => null))
    .catch(() => null);
}

/** 删除某道题某个语言的参考答案。 */
export async function deleteSolution(id, language) {
  const lang = String(language || '').toLowerCase();
  const all = await loadSolutions();
  const byLang = normalizeSolutionShape(all[id]);
  if (!byLang[lang]) return false;

  delete byLang[lang];
  if (Object.keys(byLang).length) all[id] = byLang;
  else delete all[id];

  await writeFile(SOLUTIONS_FILE, JSON.stringify(all, null, 2), 'utf8');
  refreshIntegrity();
  return true;
}

/** 这道题是否已有一次「全部测试点通过」的提交记录。有记录才放答案。 */
export async function hasSolved(questionId) {
  const list = await readSubmissions({ questionId, result: 'all', limit: 1 });
  return list.some(item => item.questionId === questionId && item.all === true);
}



/* ===== 服务端草稿 ===== */

/**
 * 草稿也存一份到服务端。
 *
 * 前端本来只写 localStorage，而 localStorage 是按 origin 隔离的：
 * 协议、域名、端口任意一项变了，浏览器就认为是另一个站点，草稿全部看不见。
 *
 * 实际踩到的场景：重启后从 localhost:3000 换成 127.0.0.1:3000，
 * 或者端口从 3000 改成 8080 —— 用户没换浏览器、没清缓存，
 * 但编辑器回到了初始模板，而且完全找不到原因。
 *
 * 存服务端之后，换地址、换设备、换浏览器都能恢复。
 */
const DRAFTS_FILE = path.join(DATA_DIR, 'drafts.json');

/** 每人最多留 300 条，超出丢最旧的 —— 防止长期使用把文件撑大。 */
const DRAFTS_PER_USER = STORE.draftsPerUser;

async function readDrafts() {
  try {
    const raw = await readFile(DRAFTS_FILE, 'utf8');
    const data = JSON.parse(raw);
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

async function writeDrafts(data) {
  await mkdir(DATA_DIR, { recursive: true });
  const tmp = DRAFTS_FILE + '.tmp';
  await writeFile(tmp, JSON.stringify(data), 'utf8');
  await rename(tmp, DRAFTS_FILE);
}

/** 取某个用户的全部草稿，形如 { 'b01:python': { code, stdin, at } }。 */
/**
 * 读某人的全部草稿，源码解密后返回。
 *
 * 磁盘上是密文（与提交记录同一套 `sealText`），这里统一还原成明文。
 * openText 对无前缀的内容原样返回，因此早期写下的明文草稿仍可读。
 */
export async function loadDrafts(userId) {
  if (!userId) return {};
  const all = await readDrafts();
  const mine = all[userId];
  if (!mine || typeof mine !== 'object') return {};

  const out = {};
  for (const [key, draft] of Object.entries(mine)) {
    out[key] = draft && typeof draft === 'object'
      ? {
        ...draft,
        code: draft.code ? openText(draft.code) : '',
        stdin: draft.stdin ? openText(draft.stdin) : '',
      }
      : draft;
  }
  return out;
}

/**
 * 写一条草稿。
 *
 * 走 writeGate 串行化：两个人同时保存时，读-改-写不加锁会互相覆盖 ——
 * A 读到 100 条、B 读到 100 条，A 写 101，B 再用自己的 101 覆盖，A 的那条就没了。
 *
 * 源码与标准输入落盘前加密。草稿是学生正在写的代码，敏感程度与提交记录相同 ——
 * drafts.json 被拷走同样等于泄露，没有理由只加密提交而放过草稿。
 */
export async function saveDraft(userId, key, { code = '', stdin = '' } = {}) {
  if (!userId || !key) return false;

  return writeGate.run(async () => {
    const all = await readDrafts();
    const mine = all[userId] && typeof all[userId] === 'object' ? all[userId] : {};

    const plainCode = typeof code === 'string' ? code.slice(0, MAX_CODE_CHARS) : '';
    const plainStdin = typeof stdin === 'string' ? stdin.slice(0, MAX_CODE_CHARS) : '';

    mine[key] = {
      /* 和提交记录用同一个上限，避免一份巨型文件撑爆 JSON */
      code: plainCode ? sealText(plainCode) : '',
      stdin: plainStdin ? sealText(plainStdin) : '',
      at: Date.now(),
    };

    /* 超量时丢最旧的几条 */
    const keys = Object.keys(mine);
    if (keys.length > DRAFTS_PER_USER) {
      keys.sort((a, b) => (mine[a]?.at || 0) - (mine[b].at || 0));
      for (const k of keys.slice(0, keys.length - DRAFTS_PER_USER)) delete mine[k];
    }

    all[userId] = mine;
    await writeDrafts(all);
    return true;
  });
}

/** 删除某用户的全部服务端草稿（账号注销时调用）。 */
export async function deleteDraftsForUser(userId) {
  if (!userId) return false;
  return writeGate.run(async () => {
    const all = await readDrafts();
    if (!Object.hasOwn(all, userId)) return false;
    const next = { ...all };
    delete next[userId];
    await writeDrafts(next);
    return true;
  });
}
