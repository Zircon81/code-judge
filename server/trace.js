/**
 * 题目访问留痕。
 *
 * 目的不是「记所有事」，而是事后能回答两个问题：
 *   · 这份泄露的卷子，最近被哪些账号拉取过？
 *   · 某个人在考试前十分钟看了哪些题？
 *
 * 和 `audit.js` 分开的理由：
 *   审计记的是**写操作**（删用户、改角色），一学期几百条；
 *   访问是**读操作**，量级差两三个数量级。混在一起的话，
 *   几千条访问会把真正要看的写操作挤掉（audit 有 KEEP=2000 的上限）。
 *
 * 降噪：同一个账号 5 分钟内反复拉同一类内容，合并成一条并累加计数。
 * 学生正常做题时会反复请求题库列表，不合并的话一条流水能刷满整个文件。
 */
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGate } from './gate.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = process.env.PYEXAM_DATA_DIR
  ? path.resolve(process.env.PYEXAM_DATA_DIR)
  : path.join(ROOT, 'data');

const TRACE_FILE = path.join(DATA_DIR, 'access.json');

/** 保留条数。按「合并后」计，5000 条大概覆盖一个学期。 */
const KEEP = 5000;

/** 合并窗口：同一个人同一类动作，5 分钟内并成一条。 */
const MERGE_MS = 5 * 60 * 1000;

const gate = createGate(1);

async function readAll() {
  try {
    const parsed = JSON.parse(await readFile(TRACE_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeAll(list) {
  await mkdir(DATA_DIR, { recursive: true });
  const tmp = TRACE_FILE + '.tmp';
  await writeFile(tmp, JSON.stringify(list, null, 2), 'utf8');
  await rename(tmp, TRACE_FILE);
}

/**
 * 记一次访问。
 *
 * **不抛错**：留痕失败不该让「看题目」这个动作失败。
 *
 * @param {object} e
 * @param {string} e.userId
 * @param {string} e.username
 * @param {'list'|'detail'|'answer'} e.kind
 * @param {string} [e.target] 题号
 * @param {object} [e.meta] 附加信息（题数、是否考试中）
 */
export async function record({ userId, username, kind, target = '', meta = {} } = {}) {
  if (!userId || !kind) return null;

  const now = Date.now();

  try {
    await gate.run(async () => {
      const list = await readAll();

      /*
       * 合并：找「同一个人 + 同类 + 同一目标」且在窗口内的最近一条。
       * 列表很短，线性扫比维护索引简单，也够快。
       */
      const hit = list.find(e => e.userId === userId
        && e.kind === kind
        && (e.target || '') === String(target || '')
        && now - (e.ts || 0) <= MERGE_MS);

      if (hit) {
        hit.count = (hit.count || 1) + 1;
        hit.lastAt = now;
        /* 合并时保留最新的 meta（比如题数变了） */
        hit.meta = { ...(hit.meta || {}), ...(meta || {}) };
      } else {
        list.unshift({
          ts: now,
          lastAt: now,
          userId: String(userId),
          username: String(username || ''),
          kind,
          target: String(target || '').slice(0, 160),
          count: 1,
          meta: meta || {},
        });
        if (list.length > KEEP) list.length = KEEP;
      }

      await writeAll(list);
    });
  } catch (err) {
    console.error('[trace] 写入失败：', err.message);
    return null;
  }

  return true;
}

/**
 * 查访问流水。
 *
 * @param {{limit?:number, userId?:string, target?:string, kind?:string, since?:number}} [opts]
 */
export async function list({ limit = 200, userId = '', target = '', kind = '', since = 0 } = {}) {
  const all = await readAll();

  let out = all;
  if (userId) out = out.filter(e => e.userId === userId || e.username === userId);
  if (target) out = out.filter(e => e.target === target);
  if (kind) out = out.filter(e => e.kind === kind);
  if (since) out = out.filter(e => (e.ts || 0) >= since);

  return {
    total: all.length,
    rows: out.slice(0, Math.max(1, Math.min(500, limit))),
  };
}

/** 某道题被谁看过 —— 泄露追溯时最常问的那句。 */
export async function viewers(target, limit = 100) {
  const all = await readAll();

  /* 同一个人可能有多条（合并窗口之外），汇总成一条 */
  const by = new Map();
  for (const e of all) {
    if ((e.target || '') !== target) continue;
    const cur = by.get(e.userId) || {
      userId: e.userId, username: e.username, times: 0, lastAt: 0,
    };
    cur.times += e.count || 1;
    cur.lastAt = Math.max(cur.lastAt, e.lastAt || e.ts || 0);
    by.set(e.userId, cur);
  }

  return [...by.values()]
    .sort((a, b) => b.lastAt - a.lastAt)
    .slice(0, Math.max(1, Math.min(200, limit)));
}
