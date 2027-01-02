/**
 * 通知偏好（按用户持久化）。
 *
 * 为什么不能只放 localStorage：
 *
 *   localStorage 是**按 origin 隔离**的 —— 服务器重启后如果访问地址变了
 *   （localhost ↔ 127.0.0.1、端口改动、局域网 IP 变化），
 *   浏览器会当成另一个站点，本地那份直接读不到。
 *   「上课时按了静默，服务器重启回来发现又开始吵了」就是这么来的。
 *
 * 服务端存一份权威副本后：
 *   · 换地址、换浏览器、换设备都还在
 *   · 按 userId 隔离 —— A 用户设的静默不会影响 B 用户
 *     （原来 localStorage 只有一个全局 key，同一台机器换号登录会串）
 *
 * 前端仍保留 localStorage 缓存，用来「不联网也能立刻生效」和减少一次往返。
 */
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGate } from './gate.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
import { DATA_DIR } from './config.js';

const FILE = path.join(DATA_DIR, 'notify-prefs.json');

/** 只存这几个布尔开关，别的一概不收。 */
export const PREF_KEYS = ['enabled', 'silent', 'sound', 'native'];

/** 写文件串行，避免两个请求同时写互相覆盖。 */
const gate = createGate(1);

async function readAll() {
  try {
    const raw = JSON.parse(await readFile(FILE, 'utf8'));
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

/** 只保留认识的键，且只保留布尔值。 */
export function pickPref(input) {
  const out = {};
  const src = input && typeof input === 'object' ? input : {};
  for (const k of PREF_KEYS) {
    if (k in src) out[k] = !!src[k];
  }
  return out;
}

/**
 * 取某个用户的偏好。
 *
 * @param {string} userId
 * @returns {Promise<object|null>} 没有记录时返回 null（区别于「记录了但全是默认值」）
 */
export async function getPref(userId) {
  if (!userId) return null;
  const all = await readAll();
  const rec = all[userId];
  return rec && typeof rec === 'object' ? pickPref(rec) : null;
}

/**
 * 保存某个用户的偏好。
 *
 * @param {string} userId
 * @param {object} pref
 * @returns {Promise<object>} 存进去的内容（回读确认）
 */
export async function savePref(userId, pref) {
  if (!userId) throw Object.assign(new Error('缺少用户身份'), { status: 400 });

  const clean = pickPref(pref);

  return gate.run(async () => {
    const all = await readAll();
    all[userId] = { ...clean, at: Date.now() };

    await mkdir(DATA_DIR, { recursive: true });
    const tmp = FILE + '.tmp';
    await writeFile(tmp, JSON.stringify(all, null, 2), 'utf8');
    await rename(tmp, FILE);

    return clean;
  });
}

/** 删除某用户的通知偏好（账号注销时调用）。 */
export async function deletePref(userId) {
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
