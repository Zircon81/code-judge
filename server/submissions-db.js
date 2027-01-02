import path from 'node:path';
import { readFileSync } from 'node:fs';

function transaction(db, work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function openSubmissionsDb(DatabaseSync, dataDir, legacyPath) {
  const db = new DatabaseSync(path.join(dataDir, 'submissions.sqlite'));
  try {
    db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS submissions (
        seq INTEGER PRIMARY KEY,
        id TEXT NOT NULL UNIQUE,
        user_id TEXT,
        question_id TEXT,
        ts INTEGER NOT NULL,
        scope TEXT NOT NULL,
        passed_all INTEGER NOT NULL,
        code_hash TEXT,
        details TEXT NOT NULL,
        code TEXT
      );
      CREATE INDEX IF NOT EXISTS submissions_time ON submissions(ts DESC, seq DESC);
      CREATE INDEX IF NOT EXISTS submissions_user ON submissions(user_id, ts DESC, seq DESC);
      CREATE INDEX IF NOT EXISTS submissions_question ON submissions(question_id, ts DESC, seq DESC);
      CREATE INDEX IF NOT EXISTS submissions_scope_time ON submissions(scope, ts DESC, seq DESC);
      CREATE INDEX IF NOT EXISTS submissions_user_scope_time ON submissions(user_id, scope, ts DESC, seq DESC);
      CREATE INDEX IF NOT EXISTS submissions_dedupe ON submissions(user_id, question_id, code_hash, ts DESC);
      CREATE TABLE IF NOT EXISTS submission_migrations (source TEXT PRIMARY KEY);
    `);
    const insert = db.prepare(`
      INSERT INTO submissions (id, user_id, question_id, ts, scope, passed_all, code_hash, details, code)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const update = db.prepare(`
      UPDATE submissions SET ts = ?, details = ?, code = ? WHERE id = ?
    `);
    const single = db.prepare('SELECT details, code FROM submissions WHERE id = ?');
    const remove = db.prepare('DELETE FROM submissions WHERE id = ?');
    const duplicate = db.prepare(`
      SELECT details, code FROM submissions
      WHERE user_id IS ? AND question_id IS ? AND code_hash = ? AND ts > ? AND ts < ?
      ORDER BY ts DESC, seq DESC
    `);

    const encode = ({ code, ...details }) => [
      JSON.stringify(details), code === undefined ? null : JSON.stringify(code),
    ];
    const add = record => insert.run(
      record.id, record.userId ?? null, record.questionId ?? null, record.ts || 0,
      record.scope || 'practice', record.all ? 1 : 0, record.codeHash || null, ...encode(record),
    );
    const decode = row => ({
      ...JSON.parse(row.details),
      ...(row.code === null ? {} : { code: JSON.parse(row.code) }),
    });

    transaction(db, () => {
      if (db.prepare('SELECT 1 FROM submission_migrations WHERE source = ?').get('submissions.json')) return;
      let legacy = [];
      try {
        legacy = JSON.parse(readFileSync(legacyPath, 'utf8'));
        if (!Array.isArray(legacy)) throw new Error('历史提交文件必须是 JSON 数组');
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      for (const record of legacy.slice().reverse()) add(record);
      db.prepare('INSERT INTO submission_migrations (source) VALUES (?)').run('submissions.json');
    });

    return {
      read({ userId, userIds, questionId, scope, result, since, until, limit, offset = 0, withCode = false } = {}) {
        const where = [];
        const values = [];
        const filter = (clause, value) => { where.push(clause); values.push(value); };
        if (userId) filter('user_id = ?', userId);
        if (userIds?.length === 0) return [];
        if (userIds) {
          filter('user_id IN (SELECT value FROM json_each(?))', JSON.stringify(userIds));
        }
        if (questionId) filter('question_id = ?', questionId);
        if (scope) filter('scope = ?', scope);
        if (result === 'all' || result === 'fail') filter('passed_all = ?', result === 'all' ? 1 : 0);
        if (since !== undefined) filter('ts >= ?', since);
        if (until !== undefined) filter('ts < ?', until);
        const fields = withCode ? 'details, code' : `details, code IS NOT NULL AND code NOT IN ('null', '""') AS has_code`;
        const args = limit === undefined ? values : [...values, limit, offset];
        const rows = db.prepare(`
          SELECT ${fields} FROM submissions
          ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
          ORDER BY ts DESC, seq DESC
          ${limit === undefined ? '' : 'LIMIT ? OFFSET ?'}
        `).all(...args);
        return withCode ? rows.map(decode)
          : rows.map(row => ({ ...JSON.parse(row.details), hasCode: Boolean(row.has_code) }));
      },
      /** 统计符合条件的提交数（与 read 同一组筛选条件）。 */
      count({ userId, userIds, questionId, scope, result, since, until } = {}) {
        const where = [];
        const values = [];
        const filter = (clause, value) => { where.push(clause); values.push(value); };
        if (userId) filter('user_id = ?', userId);
        if (userIds?.length === 0) return 0;
        if (userIds) filter('user_id IN (SELECT value FROM json_each(?))', JSON.stringify(userIds));
        if (questionId) filter('question_id = ?', questionId);
        if (scope) filter('scope = ?', scope);
        if (result === 'all' || result === 'fail') filter('passed_all = ?', result === 'all' ? 1 : 0);
        if (since !== undefined) filter('ts >= ?', since);
        if (until !== undefined) filter('ts < ?', until);
        const row = db.prepare(`SELECT COUNT(*) AS n FROM submissions ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`).get(...values);
        return Number(row?.n) || 0;
      },
      /**
       * 原样导出全部记录（code 保持落盘时的形态，不解密）。
       *
       * 备份用。经过 read() 会走 store.js 的解密层，导出的就是明文源码；
       * 备份文件要能在磁盘之间搬运，不应该携带明文。
       */
      dump() {
        const rows = db.prepare('SELECT details, code FROM submissions ORDER BY ts DESC, seq DESC').all();
        return rows.map(decode);
      },
      get(id) {
        const row = single.get(id);
        return row ? decode(row) : null;
      },
      delete(id) {
        return remove.run(id).changes > 0;
      },
      /**
       * 关闭连接。
       *
       * 在线恢复用：数据文件要被整体替换，旧连接指向的是被替换掉的
       * inode，不关掉的话后续读写落在已删除的库上 —— 表现是
       * 「恢复后新提交全部消失」，而且日志里没有任何异常。
       */
      close() {
        try { db.close(); } catch { /* 已经关了就算了 */ }
      },
      add(record, dedupeWindow, matches, merge) {
        return transaction(db, () => {
          const ts = record.ts || 0;
          const recent = record.codeHash ? duplicate.all(
            record.userId ?? null, record.questionId ?? null, record.codeHash,
            ts - dedupeWindow, ts + dedupeWindow,
          ) : [];
          const existing = recent.map(decode).find(item => matches(item, record));
          if (existing) {
            const updated = merge(existing, record);
            update.run(updated.ts || 0, ...encode(updated), updated.id);
            return { record: updated, deduped: true };
          }
          add(record);
          return { record, deduped: false };
        });
      },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
