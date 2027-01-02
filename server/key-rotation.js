/**
 * 密钥轮换与历史密文批量重加密（停服维护）。
 *
 * vault 轮换：
 *   1. 旧 vault 密钥进入 vault.keyring.json（仅用于解密历史数据/旧外部备份）；
 *   2. 生成新 vault.key 作为唯一写入密钥；
 *   3. 重加密 data 下全部 enc:v1 字段（JSON、SQLite、seal-key、地图 Key、自动备份容器）；
 *   4. 用新派生密钥重算审计哈希链 + PoW，并重签完整性清单。
 *   5. 旧密钥保留在 keyring 中（最多 8 把）；确认不再需要解密旧外部备份后可人工离线移除。
 *
 * pepper 轮换（平滑迁移）：
 *   旧 pepper 进入 pepper.keyring.json，新 pepper 写入 pepper.key；
 *   服务端校验密码时依次尝试当前与旧 pepper，旧 pepper 命中的账号在下次登录成功时自动重哈希为新 pepper。
 */
import { readFile, writeFile, rename, readdir, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { DATA_DIR } from './config.js';
import {
  openText, sealText, isSealed, rotateVaultKeyMaterial, vaultReady, restrictKeyFile,
} from './vault.js';
import { unwrapSnapshot, encryptSnapshot, ENCRYPTED_FORMAT } from './backup.js';

const PEPPER_FILE = path.join(DATA_DIR, 'pepper.key');
const PEPPER_KEYRING = path.join(DATA_DIR, 'pepper.keyring.json');
const SKIP_FILES = new Set(['vault.keyring.json', 'pepper.keyring.json', 'manifest.json', 'questions.json', 'solutions.json', 'public-statistics.json']);
const AUTO_BACKUP_RE = /^code-judge-auto-\d{8}-\d{6}\.json$/;

async function writeAtomic(file, text) {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = file + '.rotate-' + process.pid + '.tmp';
  await writeFile(tmp, text, { encoding: 'utf8', mode: 0o600 });
  await rename(tmp, file);
  try { await restrictKeyFile(file); } catch { /* 忽略 */ }
}

function reencryptStrings(node, stats) {
  if (typeof node === 'string') {
    if (!isSealed(node)) return node;
    const plain = openText(node);
    if (!plain) return node;
    stats.fields += 1;
    return sealText(plain);
  }
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i += 1) node[i] = reencryptStrings(node[i], stats);
    return node;
  }
  if (node && typeof node === 'object') {
    for (const key of Object.keys(node)) node[key] = reencryptStrings(node[key], stats);
    return node;
  }
  return node;
}

async function rotateJsonFile(file, stats) {
  let raw;
  try { raw = await readFile(file, 'utf8'); } catch { return; }
  let data;
  try { data = JSON.parse(raw); } catch { return; }
  const before = stats.fields;
  reencryptStrings(data, stats);
  if (stats.fields > before) {
    await writeAtomic(file, JSON.stringify(data, null, 2));
    stats.jsonFiles += 1;
  }
}

async function rotateSqliteSubmissions(stats) {
  const file = path.join(DATA_DIR, 'submissions.sqlite');
  let DatabaseSync;
  try { ({ DatabaseSync } = await import('node:sqlite')); } catch { return; }
  let db;
  try {
    db = new DatabaseSync(file);
    db.exec('PRAGMA busy_timeout=5000;');
    const rows = db.prepare('SELECT seq, code FROM submissions WHERE code IS NOT NULL').all();
    const updates = [];
    for (const row of rows) {
      let value;
      try { value = JSON.parse(row.code); } catch { continue; }
      if (typeof value === 'string' && isSealed(value)) {
        const plain = openText(value);
        if (plain) updates.push([JSON.stringify(sealText(plain)), row.seq]);
      }
    }
    if (updates.length) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const update = db.prepare('UPDATE submissions SET code = ? WHERE seq = ?');
        for (const args of updates) update.run(...args);
        db.exec('COMMIT');
      } catch (err) { db.exec('ROLLBACK'); throw err; }
      stats.sqlite += updates.length;
      try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); db.exec('VACUUM'); } catch { /* 忽略 */ }
    }
  } catch { /* 文件不存在或只读 */ } finally { try { db?.close(); } catch { /* 忽略 */ } }
}

async function rotateSqliteNotes(stats) {
  const file = path.join(DATA_DIR, 'notes.sqlite');
  let DatabaseSync;
  try { ({ DatabaseSync } = await import('node:sqlite')); } catch { return; }
  let db;
  try {
    db = new DatabaseSync(file);
    db.exec('PRAGMA busy_timeout=5000;');
    const rows = db.prepare('SELECT rowid AS rid, note, solution FROM notes').all();
    const noteUpdate = db.prepare('UPDATE notes SET note = ?, solution = ? WHERE rowid = ?');
    let changed = 0;
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const row of rows) {
        let { note, solution } = row;
        if (typeof note === 'string' && isSealed(note)) {
          const plain = openText(note);
          if (plain) { note = sealText(plain); changed += 1; }
        }
        if (typeof solution === 'string' && isSealed(solution)) {
          const plain = openText(solution);
          if (plain) { solution = sealText(plain); changed += 1; }
        }
        if (note !== row.note || solution !== row.solution) noteUpdate.run(note, solution, row.rid);
      }
      db.exec('COMMIT');
    } catch (err) { db.exec('ROLLBACK'); throw err; }
    if (changed) {
      stats.sqlite += changed;
      try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); db.exec('VACUUM'); } catch { /* 忽略 */ }
    }
  } catch { /* 忽略 */ } finally { try { db?.close(); } catch { /* 忽略 */ } }
}

async function rotateAutoBackups(stats) {
  const dir = path.join(DATA_DIR, 'backups', 'auto');
  let names = [];
  try { names = await readdir(dir); } catch { return; }
  for (const name of names) {
    if (!AUTO_BACKUP_RE.test(name)) continue;
    const file = path.join(dir, name);
    try {
      const parsed = JSON.parse(await readFile(file, 'utf8'));
      if (parsed?._meta?.format !== ENCRYPTED_FORMAT) continue;
      const plain = unwrapSnapshot(parsed);
      const next = encryptSnapshot(plain);
      await writeAtomic(file, JSON.stringify(next));
      stats.autoBackups += 1;
    } catch (err) {
      throw new Error(`自动备份 ${name} 重加密失败：${err.message}`);
    }
  }
}

/** 轮换 vault.key 并重加密全部历史密文 + 重算审计链/完整性清单。 */
export async function rotateVaultKey() {
  if (!vaultReady()) throw new Error('vault 未初始化');
  const rotation = await rotateVaultKeyMaterial();
  const stats = { fields: 0, jsonFiles: 0, sqlite: 0, autoBackups: 0, auditRechained: 0, manifest: false };

  const root = await readdir(DATA_DIR);
  for (const name of root) {
    if (!name.endsWith('.json') || SKIP_FILES.has(name)) continue;
    await rotateJsonFile(path.join(DATA_DIR, name), stats);
  }
  /* 归档提交 */
  try {
    const archiveDir = path.join(DATA_DIR, 'archive');
    for (const name of await readdir(archiveDir)) {
      if (name.endsWith('.json')) await rotateJsonFile(path.join(archiveDir, name), stats);
    }
  } catch { /* 无归档 */ }

  /* 地图 Key（顶层纯密文字符串文件） */
  const mapKey = path.join(DATA_DIR, 'tencent-map.key');
  try {
    const raw = (await readFile(mapKey, 'utf8')).trim();
    if (isSealed(raw)) {
      const plain = openText(raw);
      if (plain) { await writeAtomic(mapKey, sealText(plain)); stats.fields += 1; }
    }
  } catch { /* 未配置 */ }

  await rotateSqliteSubmissions(stats);
  await rotateSqliteNotes(stats);
  await rotateAutoBackups(stats);

  /* 审计链与完整性清单依赖 vault 派生密钥，必须用新密钥重算 */
  const { rechain } = await import('./audit.js');
  stats.auditRechained = await rechain();
  const { updateManifest } = await import('./integrity.js');
  await updateManifest();
  stats.manifest = true;
  return { rotation: { keyringSize: rotation.keyringSize }, stats };
}

/** 轮换 pepper：旧值归档到 pepper.keyring.json，新值写入 pepper.key。 */
export async function rotatePepper() {
  let current = '';
  try { current = (await readFile(PEPPER_FILE, 'utf8')).trim(); } catch { /* 尚无 pepper */ }
  if (!/^[0-9a-fA-F]{64}$/.test(current)) {
    throw new Error('pepper.key 缺失或格式无效，无法轮换（请先正常启动一次服务生成 pepper）');
  }
  let ring = [];
  try {
    const parsed = JSON.parse(await readFile(PEPPER_KEYRING, 'utf8'));
    ring = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.keys) ? parsed.keys : []);
  } catch { ring = []; }
  ring = [current, ...ring.filter(x => typeof x === 'string' && /^[0-9a-fA-F]{64}$/.test(x) && x !== current)].slice(0, 16);
  await writeAtomic(PEPPER_KEYRING, JSON.stringify({ updatedAt: Date.now(), keys: ring }, null, 2));
  const fresh = randomBytes(32).toString('hex');
  await writeAtomic(PEPPER_FILE, fresh);
  return { previousCount: ring.length, rotatedAt: Date.now() };
}
