/**
 * 班级。
 *
 * 存的是「班里有哪些人」（`members`），而不是在用户上记「属于哪些班」。
 *
 * 两种存法各有代价，选这个的理由：
 *   · 一个学生可以同时属于行政班和教学班，反过来记要维护两处
 *   · 查「这个班有多少人」是作业/考试最常见的操作，正向存一次就能答
 *   · 代价是查「这个人属于哪些班」要遍历所有班 —— 但班级就十几个，
 *     一次内存遍历比维护索引简单得多
 *
 * 成员只存 userId。学生的昵称、账号从用户表取，
 * 不在班级里冗余一份 —— 改了昵称不该出现两份不一致的数据。
 */
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const DATA_DIR = process.env.PYEXAM_DATA_DIR
  ? path.resolve(process.env.PYEXAM_DATA_DIR)
  : path.join(ROOT, 'data');

const FILE = path.join(DATA_DIR, 'classes.json');

/** 班级数上限。教学场景十几个足够，再多说明有人在乱建。 */
const MAX_CLASSES = 100;

/* ---------------- 读写 ---------------- */

async function readAll() {
  try {
    const parsed = JSON.parse(await readFile(FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    if (err instanceof SyntaxError) {
      /* 文件坏了要留证据，而不是当成空数组把内容覆盖掉 */
      const backup = FILE + '.corrupt-' + Date.now();
      await rename(FILE, backup).catch(() => null);
      throw new Error(`classes.json 解析失败，已备份到 ${path.basename(backup)}`);
    }
    throw err;
  }
}

async function writeAll(list) {
  await mkdir(DATA_DIR, { recursive: true });
  const tmp = FILE + '.tmp';
  await writeFile(tmp, JSON.stringify(list, null, 2), 'utf8');
  await rename(tmp, FILE);
}

let chain = Promise.resolve();

function serial(fn) {
  const next = chain.then(fn, fn);
  chain = next.catch(() => null);
  return next;
}

/* ---------------- 查询 ---------------- */

export async function listClasses() {
  const all = await readAll();
  return [...all].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}

export async function getClass(id) {
  const all = await readAll();
  return all.find(c => c.id === id) || null;
}

/**
 * 某人属于哪些班。
 *
 * 返回班级对象数组。没有班级功能之前的所有用户都会得到空数组，
 * 调用方要把「不在任何班」当成正常状态处理。
 */
export async function classesOfUser(userId) {
  if (!userId) return [];
  const all = await readAll();
  return all.filter(c => (c.members || []).includes(userId));
}

/**
 * 把一批班级 id 展开成去重后的学生 id 数组。
 *
 * 作业和考试都用这个：布置给「1 班和 2 班」，实际要的是两份名单的并集。
 *
 * @param {string[]} classIds
 * @param {object[]} students 全体学生（用来过滤掉已删除的账号）
 */
export async function membersOfClasses(classIds, students = []) {
  const ids = Array.isArray(classIds) ? classIds.filter(Boolean) : [];
  if (!ids.length) return [];

  const all = await readAll();
  const alive = new Set(students.map(s => s.id));
  const out = new Set();

  for (const cls of all) {
    if (!ids.includes(cls.id)) continue;
    for (const uid of cls.members || []) {
      /* 成员表里可能有已经删除的账号，不能带到作业名单里 */
      if (alive.has(uid)) out.add(uid);
    }
  }

  return [...out];
}

/* ---------------- 写 ---------------- */

function uid() {
  return 'cls' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

export async function createClass(input = {}) {
  return serial(async () => {
    const name = String(input.name || '').trim();
    if (!name) throw Object.assign(new Error('班级名称不能为空'), { status: 400 });

    const list = await readAll();

    if (list.length >= MAX_CLASSES) {
      throw Object.assign(new Error(`最多 ${MAX_CLASSES} 个班级`), { status: 400 });
    }

    /* 重名会让「布置给 1 班」变成一件有歧义的事 */
    if (list.some(c => c.name === name)) {
      throw Object.assign(new Error('已有同名班级'), { status: 409 });
    }

    const item = {
      id: uid(),
      name,
      note: String(input.note || '').trim(),
      members: [...new Set((input.members || []).map(String).filter(Boolean))],
      createdAt: Date.now(),
      createdBy: String(input.createdBy || ''),
    };

    list.push(item);
    await writeAll(list);
    return item;
  });
}

export async function updateClass(id, patch = {}) {
  return serial(async () => {
    const list = await readAll();
    const item = list.find(c => c.id === id);
    if (!item) throw Object.assign(new Error('班级不存在'), { status: 404 });

    if (patch.name !== undefined) {
      const name = String(patch.name).trim();
      if (!name) throw Object.assign(new Error('班级名称不能为空'), { status: 400 });
      if (list.some(c => c.id !== id && c.name === name)) {
        throw Object.assign(new Error('已有同名班级'), { status: 409 });
      }
      item.name = name;
    }

    if (patch.note !== undefined) item.note = String(patch.note || '').trim();

    item.updatedAt = Date.now();
    await writeAll(list);
    return item;
  });
}

export async function removeClass(id) {
  return serial(async () => {
    const list = await readAll();
    const at = list.findIndex(c => c.id === id);
    if (at < 0) throw Object.assign(new Error('班级不存在'), { status: 404 });
    const [gone] = list.splice(at, 1);
    await writeAll(list);
    return gone;
  });
}

/**
 * 批量加人 / 移人。
 *
 * @param {string} id 班级 id
 * @param {string[]} userIds
 * @param {'add'|'remove'} mode
 */
export async function changeMembers(id, userIds, mode = 'add') {
  return serial(async () => {
    const list = await readAll();
    const item = list.find(c => c.id === id);
    if (!item) throw Object.assign(new Error('班级不存在'), { status: 404 });

    const ids = [...new Set((userIds || []).map(String).filter(Boolean))];
    if (!ids.length) throw Object.assign(new Error('没有选中学生'), { status: 400 });

    const set = new Set(item.members || []);
    let changed = 0;

    for (const uid of ids) {
      if (mode === 'add') {
        if (!set.has(uid)) { set.add(uid); changed += 1; }
      } else if (set.has(uid)) {
        set.delete(uid); changed += 1;
      }
    }

    item.members = [...set];
    item.updatedAt = Date.now();
    await writeAll(list);

    return { item, changed };
  });
}

/**
 * 用户被删除后清理成员表。
 *
 * 不做的话班级里会留一堆幽灵 id：班级显示「12 人」，
 * 实际点开只有 10 个能对上号，而作业按班级展开时又多出 2 个空号。
 */
export async function pruneMember(userId) {
  return serial(async () => {
    const list = await readAll();
    let touched = 0;

    for (const cls of list) {
      const before = (cls.members || []).length;
      cls.members = (cls.members || []).filter(id => id !== userId);
      if (cls.members.length !== before) touched += 1;
    }

    if (touched) await writeAll(list);
    return touched;
  });
}

/**
 * 给班级补上成员信息（昵称、账号），供后台表格显示。
 *
 * @param {object} cls
 * @param {object[]} users 全体用户
 */
export function decorate(cls, users = []) {
  const byId = new Map(users.map(u => [u.id, u]));

  const members = (cls.members || [])
    .map(id => byId.get(id))
    /* 已删除的账号直接过滤掉 —— 表格里显示「(已删除)」除了制造疑问没别的用 */
    .filter(Boolean)
    .map(u => ({
      id: u.id,
      username: u.username,
      nickname: u.nickname || u.username,
      lastLoginAt: u.lastLoginAt || 0,
    }));

  return {
    ...cls,
    memberCount: members.length,
    /* 详情页要用完整名单，列表页只用计数 */
    members,
  };
}
