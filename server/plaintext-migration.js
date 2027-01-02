/**
 * 历史明文数据的一次性加密迁移（启动时执行，幂等）。
 *
 * 在存储加密上线之前落盘的数据仍可能是明文：旧版提交/草稿/考试作答/笔记里的
 * 源码、旧版审计详情与 IP、旧版管理事件详情、旧版安全状态（IP/UA/设备指纹）、
 * 旧版自动备份快照，以及非严格模式期间未包裹的 RSA 私钥。部署升级后这些
 * 明文会长期留在磁盘上，等于绕过了整套 vault 加密。
 *
 * 本模块在 vault 初始化完成之后、任何业务存储打开之前运行：
 *   - 仅处理确实为明文的字段/文件，已加密的保持不变（幂等，可重复启动）；
 *   - 写入均走「临时文件 + 原子替换」，单文件失败只记日志、不阻断其余迁移；
 *   - SQLite 迁移后执行 secure_delete + WAL checkpoint + VACUUM，
 *     尽量清除空闲页与 WAL 中残留的旧明文。
 */
import { readFile, writeFile, rename, readdir, unlink, stat } from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR } from './config.js';
import { sealText, isSealed, vaultReady } from './vault.js';
import { encryptSnapshot, ENCRYPTED_FORMAT } from './backup.js';

const AUTO_BACKUP_RE = /^code-judge-auto-\d{8}-\d{6}\.json$/;

const sealed = value => (typeof value === 'string' && value && !isSealed(value) ? sealText(value) : value);

async function exists(file) {
  try { await stat(file); return true; } catch { return false; }
}

async function writeAtomic(file, text) {
  const tmp = file + '.migrate-' + process.pid + '.tmp';
  try {
    await writeFile(tmp, text, { encoding: 'utf8', mode: 0o600 });
    await rename(tmp, file);
  } catch (error) {
    await unlink(tmp).catch(() => null);
    throw error;
  }
}

/** 读 JSON 文件并应用变更函数；返回实际变更的字段数，无变化不写盘。 */
async function migrateJson(file, mutate) {
  if (!(await exists(file))) return 0;
  let data;
  try { data = JSON.parse(await readFile(file, 'utf8')); } catch { return 0; }
  let changed = 0;
  try { changed = mutate(data) || 0; } catch { return 0; }
  if (!changed) return 0;
  await writeAtomic(file, JSON.stringify(data, null, 2));
  return changed;
}

/** 递归加密 answers 子树里名为 code / stdin 的明文字符串。 */
function sealAnswerTree(node, count) {
  if (!node || typeof node !== 'object') return count;
  if (Array.isArray(node)) {
    for (const item of node) count = sealAnswerTree(item, count);
    return count;
  }
  for (const [key, value] of Object.entries(node)) {
    if ((key === 'code' || key === 'stdin') && typeof value === 'string' && value && !isSealed(value)) {
      node[key] = sealText(value);
      count += 1;
    } else if (value && typeof value === 'object') {
      count = sealAnswerTree(value, count);
    }
  }
  return count;
}

function answerLists(data) {
  const list = Array.isArray(data) ? data : Object.values(data && typeof data === 'object' ? data : {});
  return list.filter(item => item && typeof item === 'object' && item.answers && typeof item.answers === 'object');
}

async function migrateSubmissionArrays() {
  let changed = 0;
  const sealList = data => {
    let n = 0;
    if (!Array.isArray(data)) return 0;
    for (const record of data) {
      if (record && typeof record === 'object' && typeof record.code === 'string' && record.code && !isSealed(record.code)) {
        record.code = sealText(record.code);
        n += 1;
      }
    }
    return n;
  };
  changed += await migrateJson(path.join(DATA_DIR, 'submissions.json'), sealList);
  const archiveDir = path.join(DATA_DIR, 'archive');
  try {
    for (const name of await readdir(archiveDir)) {
      if (!/^submissions-\d{4}-\d{2}\.json$/.test(name)) continue;
      changed += await migrateJson(path.join(archiveDir, name), sealList);
    }
  } catch { /* 没有归档目录 */ }
  return changed;
}

async function migrateDrafts() {
  return migrateJson(path.join(DATA_DIR, 'drafts.json'), data => {
    let n = 0;
    if (!data || typeof data !== 'object') return 0;
    for (const drafts of Object.values(data)) {
      if (!drafts || typeof drafts !== 'object') continue;
      for (const draft of Object.values(drafts)) {
        if (!draft || typeof draft !== 'object') continue;
        for (const key of ['code', 'stdin']) {
          if (typeof draft[key] === 'string' && draft[key] && !isSealed(draft[key])) {
            draft[key] = sealText(draft[key]);
            n += 1;
          }
        }
      }
    }
    return n;
  });
}

async function migrateAnswers(name) {
  return migrateJson(path.join(DATA_DIR, name), data => {
    let n = 0;
    for (const item of answerLists(data)) n = sealAnswerTree(item.answers, n);
    return n;
  });
}

async function migrateNotesJson() {
  return migrateJson(path.join(DATA_DIR, 'notes.json'), data => {
    let n = 0;
    if (!Array.isArray(data)) return 0;
    for (const row of data) {
      if (!row || typeof row !== 'object') continue;
      for (const key of ['note', 'solution']) {
        if (typeof row[key] === 'string' && row[key] && !isSealed(row[key])) {
          row[key] = sealText(row[key]);
          n += 1;
        }
      }
    }
    return n;
  });
}

async function migrateSqlite(file, table, fields) {
  if (!(await exists(file))) return 0;
  let DatabaseSync;
  try { ({ DatabaseSync } = await import('node:sqlite')); } catch { return 0; }
  let db;
  try {
    db = new DatabaseSync(file);
    db.exec('PRAGMA busy_timeout=5000; PRAGMA secure_delete=ON;');
    const rows = db.prepare(`SELECT rowid AS __rowid, ${fields.join(', ')} FROM ${table}`).all();
    const updates = [];
    for (const row of rows) {
      for (const field of fields) {
        if (typeof row[field] === 'string' && row[field] && !isSealed(row[field])) {
          updates.push([sealText(row[field]), row.__rowid, field]);
        }
      }
    }
    if (!updates.length) return 0;
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const [value, rowid, field] of updates) {
        db.prepare(`UPDATE ${table} SET ${field} = ? WHERE rowid = ?`).run(value, rowid);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    /* 尽量清除 WAL 与空闲页里残留的旧明文 */
    try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* 忽略 */ }
    try { db.exec('VACUUM'); } catch { /* 忽略 */ }
    return updates.length;
  } catch {
    return 0;
  } finally {
    try { db?.close(); } catch { /* 忽略 */ }
  }
}

/** 提交记录 SQLite：code 列是 JSON.stringify(明文/密文) 的形态 */
async function migrateSubmissionsSqlite() {
  const file = path.join(DATA_DIR, 'submissions.sqlite');
  if (!(await exists(file))) return 0;
  let DatabaseSync;
  try { ({ DatabaseSync } = await import('node:sqlite')); } catch { return 0; }
  let db;
  try {
    db = new DatabaseSync(file);
    db.exec('PRAGMA busy_timeout=5000; PRAGMA secure_delete=ON;');
    const rows = db.prepare('SELECT seq, code FROM submissions WHERE code IS NOT NULL').all();
    const updates = [];
    for (const row of rows) {
      let value;
      try { value = JSON.parse(row.code); } catch { value = row.code; }
      if (typeof value === 'string' && value && !isSealed(value)) {
        updates.push([JSON.stringify(sealText(value)), row.seq]);
      }
    }
    if (!updates.length) return 0;
    db.exec('BEGIN IMMEDIATE');
    try {
      const update = db.prepare('UPDATE submissions SET code = ? WHERE seq = ?');
      for (const args of updates) update.run(...args);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* 忽略 */ }
    try { db.exec('VACUUM'); } catch { /* 忽略 */ }
    return updates.length;
  } catch {
    return 0;
  } finally {
    try { db?.close(); } catch { /* 忽略 */ }
  }
}

/** 审计记录：detail / ip 字段加密（保留数组结构与链字段，不改变哈希链） */
async function migrateAudit() {
  const file = path.join(DATA_DIR, 'audit.json');
  if (!(await exists(file))) return 0;
  let list;
  try { list = JSON.parse(await readFile(file, 'utf8')); } catch { return 0; }
  if (!Array.isArray(list)) return 0;
  let n = 0;
  for (const record of list) {
    if (!record || typeof record !== 'object') continue;
    for (const key of ['detail', 'ip']) {
      if (typeof record[key] === 'string' && record[key] && !isSealed(record[key])) {
        record[key] = sealText(record[key]);
        n += 1;
      }
    }
  }
  if (n) await writeAtomic(file, JSON.stringify(list, null, 2));
  return n;
}

/** 管理事件：详情加密（兼容数组与 { events } 两种容器） */
async function migrateAdminEvents() {
  const file = path.join(DATA_DIR, 'admin-events.json');
  if (!(await exists(file))) return 0;
  let parsed;
  try { parsed = JSON.parse(await readFile(file, 'utf8')); } catch { return 0; }
  const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.events) ? parsed.events : null);
  if (!list) return 0;
  let n = 0;
  for (const event of list) {
    if (event && typeof event.detail === 'string' && event.detail && !isSealed(event.detail)) {
      event.detail = sealText(event.detail);
      n += 1;
    }
  }
  if (!n) return 0;
  await writeAtomic(file, JSON.stringify(Array.isArray(parsed) ? list : { ...parsed, events: list }, null, 2));
  return n;
}

/** 安全状态：整文件密文容器（{ enc:'v1', data:'enc:v1:…' }） */
async function migrateSecurityState() {
  const file = path.join(DATA_DIR, 'security.json');
  if (!(await exists(file))) return 0;
  let parsed;
  try { parsed = JSON.parse(await readFile(file, 'utf8')); } catch { return 0; }
  if (!parsed || typeof parsed !== 'object' || parsed.enc === 'v1') return 0;
  const body = JSON.stringify({ enc: 'v1', data: sealText(JSON.stringify(parsed)) });
  await writeAtomic(file, body);
  return 1;
}

/** 腾讯位置服务 Key 文件：明文 → vault 密文（tencent-map.js 读取时自动解密） */
async function migrateTencentMapKey() {
  const file = path.join(DATA_DIR, 'tencent-map.key');
  if (!(await exists(file))) return 0;
  const raw = (await readFile(file, 'utf8')).trim();
  if (!raw || isSealed(raw)) return 0;
  await writeAtomic(file, sealText(raw));
  return 1;
}

/** 旧版自动备份：把明文快照原地替换为加密容器 */
async function migrateAutoBackups() {
  const dir = path.join(DATA_DIR, 'backups', 'auto');
  let names = [];
  try { names = await readdir(dir); } catch { return 0; }
  let n = 0;
  for (const name of names) {
    if (!AUTO_BACKUP_RE.test(name)) continue;
    const file = path.join(dir, name);
    try {
      const parsed = JSON.parse(await readFile(file, 'utf8'));
      if (!parsed || typeof parsed !== 'object') continue;
      if (parsed._meta?.format === ENCRYPTED_FORMAT) continue;
      if (!parsed.files || typeof parsed.files !== 'object') continue;
      const encrypted = encryptSnapshot(parsed);
      if (encrypted === parsed) continue;
      await writeAtomic(file, JSON.stringify(encrypted));
      n += 1;
    } catch { /* 单份备份异常不影响其余文件 */ }
  }
  return n;
}

/**
 * 执行全部明文迁移。
 * @returns {Promise<Record<string, number>>} 各类别实际加密/重写的条目数
 */
export async function migratePlaintextAtRest() {
  const report = {
    submissionsJson: 0, drafts: 0, exams: 0, assignments: 0, notesJson: 0,
    notesSqlite: 0, submissionsSqlite: 0, audit: 0, adminEvents: 0,
    securityState: 0, autoBackups: 0, tencentMapKey: 0,
  };
  if (!vaultReady()) return report;

  const steps = [
    ['submissionsJson', migrateSubmissionArrays],
    ['drafts', migrateDrafts],
    ['exams', () => migrateAnswers('exams.json')],
    ['assignments', () => migrateAnswers('assignments.json')],
    ['notesJson', migrateNotesJson],
    ['notesSqlite', () => migrateSqlite(path.join(DATA_DIR, 'notes.sqlite'), 'notes', ['note', 'solution'])],
    ['submissionsSqlite', migrateSubmissionsSqlite],
    ['audit', migrateAudit],
    ['adminEvents', migrateAdminEvents],
    ['securityState', migrateSecurityState],
    ['tencentMapKey', migrateTencentMapKey],
    ['autoBackups', migrateAutoBackups],
  ];
  for (const [key, work] of steps) {
    try {
      report[key] = await work();
    } catch (error) {
      report[key] = -1;
      console.error(`[migrate] ${key} 明文迁移失败：`, error.message);
    }
  }
  return report;
}
