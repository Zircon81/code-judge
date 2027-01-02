/**
 * 用户设置（跟账号走，不跟设备走）。
 *
 * 主题、编辑器字号、分栏比例、编辑器高度、初始模板开关……
 * 这些以前都存在 localStorage 里，于是：
 *
 *   · 换浏览器 / 换设备 → 全部恢复默认
 *   · 同一台机器换账号 → 串味（A 的深色主题被 B 继承）
 *
 * 现在服务端按 userId 存一份权威副本，本地只当缓存。
 * 「我的界面长什么样」应该是**跟着账号**的，不是跟着这台机器的。
 *
 * 值的形态刻意保持宽松（number / string / boolean / 对象都行），
 * 各模块自己校验 —— 这里只管存和取，不替业务做判断。
 */
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGate } from './gate.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
import { DATA_DIR } from './config.js';

const FILE = path.join(DATA_DIR, 'user-settings.json');

/** 单条设置最大字节数 —— 防止有人塞一大坨进来把文件撑爆。 */
const MAX_VALUE_BYTES = 64 * 1024;

/** 最多保留多少个键。 */
const MAX_KEYS = 200;

const gate = createGate(1);

async function readAll() {
  try {
    const raw = JSON.parse(await readFile(FILE, 'utf8'));
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

/**
 * 取某个用户的全部设置。
 *
 * @param {string} userId
 * @returns {Promise<object>} 没有记录时返回空对象
 */
export async function getSettings(userId) {
  if (!userId) return {};
  const all = await readAll();
  const rec = all[userId];
  return rec && typeof rec === 'object' ? rec : {};
}

/**
 * 合并保存某个用户的设置。
 *
 * 合并而不是覆盖 —— 前端可能只改一个键（字号），
 * 覆盖会把其它键（主题、分栏）抹掉。
 *
 * @param {string} userId
 * @param {object} patch
 * @returns {Promise<object>} 存完之后的完整设置
 */
export async function saveSettings(userId, patch) {
  if (!userId) throw Object.assign(new Error('缺少用户身份'), { status: 400 });

  const src = patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {};

  /* 丢掉过大或非法的值 */
  const clean = {};
  for (const [k, v] of Object.entries(src)) {
    if (typeof k !== 'string' || !k || k.length > 64) continue;
    if (v === undefined) continue;
    let size;
    try {
      size = Buffer.byteLength(JSON.stringify(v), 'utf8');
    } catch {
      continue;   /* 循环引用之类的，序列化不了就跳过 */
    }
    if (size > MAX_VALUE_BYTES) continue;
    clean[k] = v;
  }

  return gate.run(async () => {
    const all = await readAll();
    const cur = all[userId] && typeof all[userId] === 'object' ? all[userId] : {};

    const merged = { ...cur, ...clean, at: Date.now() };

    /* 键太多时丢最旧的（对象保序，插入顺序即写入顺序） */
    const keys = Object.keys(merged).filter(k => k !== 'at');
    if (keys.length > MAX_KEYS) {
      for (const k of keys.slice(0, keys.length - MAX_KEYS)) delete merged[k];
    }

    all[userId] = merged;

    await mkdir(DATA_DIR, { recursive: true });
    const tmp = FILE + '.tmp';
    await writeFile(tmp, JSON.stringify(all, null, 2), 'utf8');
    await rename(tmp, FILE);

    return merged;
  });
}

/** 删除某用户的设置（账号注销时调用）。 */
export async function deleteSettings(userId) {
  if (!userId) return false;
  return gate.run(async () => {
    const all = await readAll();
    if (!Object.hasOwn(all, userId)) return false;
    const next = { ...all };
    delete next[userId];
    await mkdir(DATA_DIR, { recursive: true });
    const tmp = FILE + '.tmp';
    await writeFile(tmp, JSON.stringify(next, null, 2), 'utf8');
    await rename(tmp, FILE);
    return true;
  });
}
