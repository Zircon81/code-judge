/**
 * 题目收藏。
 *
 * 用途很朴素：做题时遇到「这题有意思，以后再看」或者「这题没做出来，
 * 回头补」，标一下。比翻历史记录找半天靠谱。
 *
 * 存成 { userId: [...题号] } 的映射而不是扁平数组：
 * 收藏是「集合」语义，去重和判存在都是 O(1)。
 */
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { onReload } from './recovery.js';
import { createGate } from './gate.js';

/* 同一用户的快速连点/多标签页并发会同时读改写同一个文件，串行化避免丢收藏或写坏临时文件。 */
const writeGate = createGate(1);

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** 运行时可写目录，和 store.js 用同一套规则。 */
import { DATA_DIR } from './config.js';

const FILE = path.join(DATA_DIR, 'favorites.json');

/** 每人最多收藏多少题。再多就不叫「收藏」了。 */
const MAX_PER_USER = 200;

let cache = null;

/* 在线恢复后清收藏缓存 */
onReload(() => { cache = null; }, 'favorites');

async function readAll() {
  if (cache) return cache;
  try {
    const raw = await readFile(FILE, 'utf8');
    const data = JSON.parse(raw);
    // 兼容「数组」和「映射」两种形态：早期版本可能存过数组
    if (Array.isArray(data)) {
      cache = {};
    } else {
      cache = data && typeof data === 'object' ? data : {};
    }
  } catch {
    cache = {};
  }
  return cache;
}

async function writeAll(map) {
  await mkdir(DATA_DIR, { recursive: true });
  const tmp = FILE + '.tmp';
  await writeFile(tmp, JSON.stringify(map, null, 2), 'utf8');
  await rename(tmp, FILE);
  cache = map;
}

/** 该用户收藏的题号，最近的在前。 */
export async function listFavorites(userId) {
  if (!userId) return [];
  const all = await readAll();
  const arr = Array.isArray(all[userId]) ? all[userId] : [];
  return arr.slice();
}

/**
 * 加 / 取消收藏（切换）。
 *
 * 做成 toggle 而不是 add/remove 两个接口：前端只有一颗星，
 * 点一下就是要「反过来」，不需要自己判断当前状态。
 *
 * @returns {{favorited:boolean, count:number}}
 */
export async function toggleFavorite(userId, questionId) {
  if (!userId) throw Object.assign(new Error('未登录'), { status: 401 });
  if (!questionId) throw Object.assign(new Error('缺少题号'), { status: 400 });

  return writeGate.run(async () => {
    const all = await readAll();
    const arr = Array.isArray(all[userId]) ? all[userId].slice() : [];

    const i = arr.indexOf(questionId);
    let favorited;
    if (i >= 0) {
      arr.splice(i, 1);
      favorited = false;
    } else {
      if (arr.length >= MAX_PER_USER) {
        throw Object.assign(
          new Error(`最多收藏 ${MAX_PER_USER} 道，请先取消一些`),
          { status: 409 },
        );
      }
      arr.unshift(questionId);   // 最近收藏的排前面
      favorited = true;
    }

    all[userId] = arr;
    await writeAll(all);
    return { favorited, count: arr.length };
  });
}

/** 清空某用户的收藏（账号注销时调用）。 */
export async function clearFavorites(userId) {
  if (!userId) return false;
  return writeGate.run(async () => {
    const all = await readAll();
    if (!Object.hasOwn(all, userId)) return false;
    const next = { ...all };
    delete next[userId];
    await writeAll(next);
    return true;
  });
}
