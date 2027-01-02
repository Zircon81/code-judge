/**
 * 离线工作台云同步：data/offline-sync.json。
 *
 * 每个用户仅保存一份最新快照（草稿、自测、记忆卡），由客户端完成合并：
 *   - GET /api/offline-sync（或 POST action=pull）返回 { exists, revision, updatedAt, deviceId, snapshot }；
 *   - POST action=push 必须携带读取时的 baseRevision；若云端 revision 已变化，
 *     返回 409 { conflict: true, revision, snapshot }，由客户端重新合并后重试；
 *   - 快照以 vault 加密后落盘（payload 为密文，外部看不到草稿或成绩内容）。
 * 数据文件结构：{ version: 1, users: { [userId]: { revision, updatedAt, deviceId, chars, payload } } }。
 */
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGate } from './gate.js';
import { sealText, openText } from './vault.js';
import { onReload } from './recovery.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
import { DATA_DIR as DIRECTORY, OFFLINE } from './config.js';
const FILE = path.join(DIRECTORY, 'offline-sync.json');
const writes = createGate(1, { maxPending: 8, waitMs: 120000 });
export const SNAPSHOT_KIND = 'code-judge-offline-workspace';
export const SNAPSHOT_VERSION = 2;
export const MAX_SNAPSHOT_CHARS = OFFLINE.maxSnapshotChars;

let cache = null;
onReload(() => { cache = null; }, 'offline-sync');

const fail = (message, status = 400) => { throw Object.assign(Error(message), { status }); };

async function readAll() {
  if (cache) return cache;
  try {
    const data = JSON.parse(await readFile(FILE, 'utf8'));
    cache = data && typeof data === 'object' && !Array.isArray(data) ? data : { version: 1, users: {} };
  } catch { cache = { version: 1, users: {} }; }
  if (!cache.users || typeof cache.users !== 'object' || Array.isArray(cache.users)) cache.users = {};
  return cache;
}
async function writeAll(data) {
  await mkdir(DIRECTORY, { recursive: true });
  await writeFile(FILE + '.tmp', JSON.stringify(data, null, 2), 'utf8');
  await rename(FILE + '.tmp', FILE);
  cache = data;
}
function validateSnapshot(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('同步快照格式无效');
  if (raw.kind !== SNAPSHOT_KIND || Number(raw.version) !== SNAPSHOT_VERSION) fail('同步快照类型或版本不受支持');
  if (!raw.drafts || typeof raw.drafts !== 'object' || Array.isArray(raw.drafts)) fail('同步快照缺少草稿数据');
  const payload = JSON.stringify(raw);
  if (payload.length > MAX_SNAPSHOT_CHARS) fail('同步数据过大（超过 ' + Number((MAX_SNAPSHOT_CHARS / 1_000_000).toFixed(1)) + ' MB），请精简草稿后再试');
  return payload;
}
function openEntry(entry) {
  try {
    const snapshot = JSON.parse(openText(entry.payload));
    return snapshot && typeof snapshot === 'object' ? snapshot : null;
  } catch { return null; }
}
function publicEntry(entry) {
  if (!entry) return { exists: false, revision: 0, updatedAt: 0, deviceId: '', snapshot: null };
  return {
    exists: true,
    revision: Number(entry.revision) || 0,
    updatedAt: Number(entry.updatedAt) || 0,
    deviceId: String(entry.deviceId || ''),
    snapshot: openEntry(entry),
  };
}

/** 读取本人云端快照。 */
export async function pullSync(user) {
  const data = await readAll();
  return publicEntry(data.users[user.id] || null);
}

/**
 * 推送合并后的快照（乐观并发）。
 * 返回 [status, body]：200 成功；409 云端版本已更新并附带当前快照；400 参数或快照无效。
 */
export async function pushSync(user, body = {}) {
  try {
    const baseRevision = Number(body.baseRevision);
    if (!Number.isInteger(baseRevision) || baseRevision < 0) fail('baseRevision 必须是非负整数');
    const deviceId = String(body.deviceId || '').trim().slice(0, 80);
    if (!deviceId) fail('缺少设备标识 deviceId');
    const payload = validateSnapshot(body.snapshot);
    return await writes.run(async () => {
      const data = await readAll();
      const current = data.users[user.id] || null;
      const currentRevision = current ? Number(current.revision) || 0 : 0;
      if (baseRevision !== currentRevision) {
        const currentPublic = current ? publicEntry(current) : { exists: false, revision: 0, updatedAt: 0, deviceId: '', snapshot: null };
        return [409, {
          error: '云端数据已更新，请合并后重试',
          conflict: true,
          exists: currentPublic.exists,
          revision: currentPublic.revision,
          updatedAt: currentPublic.updatedAt,
          deviceId: currentPublic.deviceId,
          snapshot: currentPublic.snapshot,
        }];
      }
      const now = Date.now();
      const revision = currentRevision + 1;
      const nextUsers = { ...data.users, [user.id]: { revision, updatedAt: now, deviceId, chars: payload.length, payload: sealText(payload) } };
      await writeAll({ version: 1, users: nextUsers });
      return [200, { ok: true, revision, updatedAt: now, deviceId, chars: payload.length }];
    });
  } catch (error) {
    return [error.status || 400, { error: error.message || '同步失败' }];
  }
}
