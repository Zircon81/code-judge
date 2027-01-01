/**
 * 卷子存档。
 *
 * 学生在自测卷 / 真题卷里做到一半，可能想「这套留着明天继续」，
 * 或者把几套常用的卷子存起来反复练。
 *
 * 存服务端而不是 localStorage：
 *   · 换设备、换浏览器还在
 *   · 清缓存不会丢
 *   · 和提交记录、错题统计放在一起，语义一致
 *
 * 数据量很小（每人最多 20 套，每套存一个题号数组），
 * 用 JSON 文件足够，不值得引入数据库。
 */
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { onReload } from './recovery.js';
import { createGate } from './gate.js';

/* 卷子存档同样是读改写整份文件，串行化防止多标签页并发保存/删除互相覆盖。 */
const writeGate = createGate(1);

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** 运行时可写目录，和 store.js 用同一套规则（测试可指向临时目录）。 */
const DATA_DIR = process.env.PYEXAM_DATA_DIR
  ? path.resolve(process.env.PYEXAM_DATA_DIR)
  : path.join(ROOT, 'data');

const FILE = path.join(DATA_DIR, 'papers.json');

/** 每人最多存几套 —— 再多就不是「常用的几套」了，反而难找。 */
const MAX_PER_USER = 20;

/** 卷子名长度上限，防止有人贴一整段话进去。 */
const MAX_NAME = 40;

let cache = null;

/* 在线恢复后清卷子缓存 */
onReload(() => { cache = null; }, 'papers');

async function readAll() {
  if (cache) return cache;
  try {
    const raw = await readFile(FILE, 'utf8');
    const data = JSON.parse(raw);
    cache = Array.isArray(data) ? data : [];
  } catch {
    // 文件不存在或内容损坏：按空处理，不要让整个接口挂掉
    cache = [];
  }
  return cache;
}

/**
 * 写盘 + 同步缓存。
 *
 * 和 exam.js / auth.js 一样：**先写文件成功，再更新缓存**。
 * 反过来写的话，磁盘满或权限不足时内存已是新值，
 * 接口返回成功，重启后那些「已保存」的卷子就消失了。
 */
async function writeAll(list) {
  await mkdir(DATA_DIR, { recursive: true });
  const tmp = FILE + '.tmp';
  await writeFile(tmp, JSON.stringify(list, null, 2), 'utf8');
  await rename(tmp, FILE);
  cache = list;
}

/** 该用户的全部卷子，最近更新的排前面。 */
export async function listPapers(userId) {
  if (!userId) return [];
  const all = await readAll();
  return all
    .filter(p => p.userId === userId)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

/**
 * 保存或更新一套卷子。
 *
 * 有 id 就更新（保留 createdAt），没 id 就新建。
 * 同名的卷子不自动合并 —— 学生可能就是想要两套同名的
 * 「第 3 章练习」，合并掉反而丢东西。
 *
 * @param {{ userId, id?, name?, ids: string[], mode?: string }} opts
 */
export async function savePaper({ userId, id = '', name = '', ids = [], mode = 'auto' } = {}) {
  if (!userId) throw Object.assign(new Error('未登录'), { status: 401 });

  const clean = (Array.isArray(ids) ? ids : [])
    .map(String)
    .filter(Boolean)
    .slice(0, 50);

  if (!clean.length) {
    throw Object.assign(new Error('卷子是空的，没有可保存的内容'), { status: 400 });
  }

  return writeGate.run(async () => {
    const now = Date.now();
    const list = await readAll();
    const mine = list.filter(p => p.userId === userId);

    const title = String(name || '').trim().slice(0, MAX_NAME)
      || `卷子 ${mine.length + 1}`;

    if (id) {
      const idx = list.findIndex(p => p.id === id && p.userId === userId);
      if (idx < 0) throw Object.assign(new Error('卷子不存在'), { status: 404 });

      const next = {
        ...list[idx],
        name: title,
        ids: clean,
        mode: String(mode || list[idx].mode || 'auto'),
        updatedAt: now,
      };
      list[idx] = next;
      await writeAll(list);
      return next;
    }

    if (mine.length >= MAX_PER_USER) {
      throw Object.assign(
        new Error(`最多保存 ${MAX_PER_USER} 套，请先删掉不用的`),
        { status: 409 },
      );
    }

    const paper = {
      id: 'p' + now.toString(36) + Math.random().toString(36).slice(2, 5),
      userId,
      name: title,
      ids: clean,
      mode: String(mode || 'auto'),
      createdAt: now,
      updatedAt: now,
    };

    list.push(paper);
    await writeAll(list);
    return paper;
  });
}

/** 删掉一套。只能删自己的。 */
export async function deletePaper({ userId, id } = {}) {
  if (!userId) throw Object.assign(new Error('未登录'), { status: 401 });

  return writeGate.run(async () => {
    const list = await readAll();
    const next = list.filter(p => !(p.id === id && p.userId === userId));

    if (next.length === list.length) {
      throw Object.assign(new Error('卷子不存在'), { status: 404 });
    }

    await writeAll(next);
    return true;
  });
}
