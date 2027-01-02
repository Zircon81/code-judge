/**
 * 题目笔记与个人题解。
 *
 * 两者结构一样，都是「某人对某题写的一段话」，区别在语义：
 *   note      随手记 —— 卡在哪、想到什么、下次注意什么
 *   solution  复盘总结 —— 为什么这么做、复杂度、有没有更优解
 *
 * 合成一个文件而不是两个：查的时候总是「这道题我的记录」，
 * 分开存反而要读两次。
 *
 * 不限制题解必须通过后才能写。练习阶段「写下来才发现没懂」很常见，
 * 强行卡住只会让人放弃记录。
 */
import { mkdir, readFile, writeFile, rename, unlink, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { onReload } from './recovery.js';
import { createGate } from './gate.js';
import { sealText, openText, vaultReady } from './vault.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** 运行时可写目录，和 store.js 用同一套规则。 */
import { DATA_DIR } from './config.js';

const FILE = path.join(DATA_DIR, 'notes.json');
const DB_FILE = path.join(DATA_DIR, 'notes.sqlite');
const RESTORE_MARKER = path.join(DATA_DIR, 'notes.restore');

/** 单条内容上限。够写一篇短题解，又不至于把 JSON 撑爆。 */
const MAX_LEN = 4000;

let cache = null;
const writes = createGate(1);

/* 在线恢复后清笔记缓存 */
let databasePromise;
onReload(async () => {
  cache = null;
  const pending=databasePromise;databasePromise=undefined;
  if(pending)(await pending)?.close();
}, 'notes');

async function existingFile(file){
  return stat(file).then(()=>true).catch(error=>{if(error.code==='ENOENT')return false;throw error;});
}
function database(){
  databasePromise ||= (async()=>{
    const mode=process.env.PYEXAM_NOTES_STORE || (process.env.PYEXAM_DATA_DIR?'auto':'sqlite');
    const exists=await existingFile(DB_FILE);
    if(mode==='json'||mode==='auto'&&!exists)return null;
    let DatabaseSync;
    try{({DatabaseSync}=await import('node:sqlite'));}
    catch(error){if(!exists&&error.code==='ERR_UNKNOWN_BUILTIN_MODULE')return null;throw error;}
    await mkdir(DATA_DIR,{recursive:true});
    const db=new DatabaseSync(DB_FILE);
    try{
      db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
        CREATE TABLE IF NOT EXISTS notes(user_id TEXT NOT NULL, question_id TEXT NOT NULL, note TEXT NOT NULL, solution TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(user_id,question_id));
        CREATE TABLE IF NOT EXISTS notes_meta(key TEXT PRIMARY KEY);`);
      const restorePending=await existingFile(RESTORE_MARKER);
      if(restorePending||!db.prepare('SELECT 1 FROM notes_meta WHERE key=?').get('legacy')){
        let rows=[];
        try{rows=JSON.parse(await readFile(FILE,'utf8'));}catch(error){if(restorePending||error.code!=='ENOENT')throw error;}
        if(!Array.isArray(rows))throw Error('历史笔记文件格式无效');
        db.exec('BEGIN IMMEDIATE');
        try{
          db.exec('DELETE FROM notes');
          const insert=db.prepare('INSERT OR REPLACE INTO notes VALUES(?,?,?,?,?)');
          for(const row of rows){if(!row.userId||!row.questionId)throw Error('历史笔记缺少账号或题号');const sealed=value=>vaultReady()&&value&&!String(value).startsWith('enc:v1:')?sealText(String(value)):value||'';insert.run(row.userId,row.questionId,sealed(row.note),sealed(row.solution),row.updatedAt||0);}
          db.prepare('INSERT OR IGNORE INTO notes_meta VALUES(?)').run('legacy');
          db.exec('COMMIT');
        }catch(error){db.exec('ROLLBACK');throw error;}
        await unlink(RESTORE_MARKER).catch(error=>{if(error.code!=='ENOENT')throw error;});
      }
      return db;
    }catch(error){db.close();throw error;}
  })().catch(error=>{databasePromise=undefined;throw error;});
  return databasePromise;
}
const selectFields='user_id AS userId, question_id AS questionId, note, solution, updated_at AS updatedAt';
export async function initializeNotesStorage(){return (await database())?'SQLite':'JSON';}
export async function exportNotesSealed(){
  const db=await database();
  return JSON.stringify(db?db.prepare('SELECT '+selectFields+' FROM notes ORDER BY user_id,question_id').all():await readAll(),null,2);
}


async function readAll() {
  if (cache) return cache;
  try {
    const raw = await readFile(FILE, 'utf8');
    const data = JSON.parse(raw);
    cache = Array.isArray(data) ? data : [];
  } catch (error) {
    if(error.code!=='ENOENT')throw error;
    cache = [];
  }
  return cache;
}

async function writeAll(list) {
  await mkdir(DATA_DIR, { recursive: true });
  const tmp = FILE + '.tmp';
  await writeFile(tmp, JSON.stringify(list, null, 2), 'utf8');
  await rename(tmp, FILE);
  cache = list;
}

const keyOf = (userId, questionId) => `${userId}::${questionId}`;

/**
 * 取某人对某题的记录。
 *
 * 两个字段在磁盘上是密文（与提交记录同一套 `sealText`），此处解密后返回。
 * openText 对无前缀的内容原样返回，早期写下的明文笔记仍可读。
 *
 * @returns {{note:string, solution:string, updatedAt:number}|null}
 */
export async function getNote(userId, questionId) {
  if (!userId || !questionId) return null;
  const db=await database();
  const hit = db?db.prepare('SELECT '+selectFields+' FROM notes WHERE user_id=? AND question_id=?').get(userId,questionId):(await readAll()).find(x => keyOf(x.userId, x.questionId) === keyOf(userId, questionId));
  if (!hit) return null;
  return {
    note: hit.note ? openText(hit.note) : '',
    solution: hit.solution ? openText(hit.solution) : '',
    updatedAt: hit.updatedAt || 0,
  };
}

/**
 * 该用户所有笔记，按题号索引 —— 前端一次拉全，切题不用再请求。
 */
export async function listNotes(userId) {
  if (!userId) return {};
  const db=await database();
  const all = db?db.prepare('SELECT '+selectFields+' FROM notes WHERE user_id=?').all(userId):await readAll();
  const out = {};
  for (const item of all) {
    if (item.userId !== userId) continue;
    out[item.questionId] = {
      note: item.note ? openText(item.note) : '',
      solution: item.solution ? openText(item.solution) : '',
      updatedAt: item.updatedAt || 0,
    };
  }
  return out;
}

/**
 * 写入。两个字段都空就删掉整条 —— 留着一堆空记录没有意义。
 *
 * @param {{userId:string, questionId:string, note?:string, solution?:string}} opts
 */
export function saveNote(options = {}) {
  return writes.run(() => saveNoteUnlocked(options));
}

async function saveNoteUnlocked({ userId, questionId, note, solution } = {}) {
  if (!userId) throw Object.assign(new Error('未登录'), { status: 401 });
  if (!questionId) throw Object.assign(new Error('缺少题号'), { status: 400 });

  const db=await database();
  const all = db?[]:[...await readAll()];
  const k = keyOf(userId, questionId);
  const idx = all.findIndex(x => keyOf(x.userId, x.questionId) === k);

  /*
   * 未传的字段沿用旧值 —— 旧值在磁盘上是密文，必须先解密。
   *
   * 直接沿用密文会有两个后果：判断「是否清空」时密文永远非空，
   * 于是删不掉记录；写回时再加密一次，变成双重密文。
   */
  const prev = db?db.prepare('SELECT '+selectFields+' FROM notes WHERE user_id=? AND question_id=?').get(userId,questionId):idx >= 0 ? all[idx] : null;
  const prevNote = prev?.note ? openText(prev.note) : '';
  const prevSolution = prev?.solution ? openText(prev.solution) : '';

  const nextNote = note === undefined ? prevNote : String(note).slice(0, MAX_LEN);
  const nextSolution = solution === undefined ? prevSolution : String(solution).slice(0, MAX_LEN);

  // 清空即删除
  if (!nextNote.trim() && !nextSolution.trim()) {
    if(db)db.prepare('DELETE FROM notes WHERE user_id=? AND question_id=?').run(userId,questionId);
    else if (idx >= 0) {
      all.splice(idx, 1);
      await writeAll(all);
    }
    return { note: '', solution: '', updatedAt: 0 };
  }

  /* 笔记与个人题解同样属于学生产出的内容，落盘前加密 */
  const record = {
    userId,
    questionId,
    note: nextNote ? sealText(nextNote) : '',
    solution: nextSolution ? sealText(nextSolution) : '',
    updatedAt: Date.now(),
  };

  if(db)db.prepare('INSERT OR REPLACE INTO notes VALUES(?,?,?,?,?)').run(userId,questionId,record.note,record.solution,record.updatedAt);
  else {
    if (idx >= 0) all[idx] = record;
    else all.push(record);
    await writeAll(all);
  }
  return { note: nextNote, solution: nextSolution, updatedAt: record.updatedAt };
}

/** 删除某用户的全部笔记（账号注销时调用）。 */
export async function deleteNotesForUser(userId) {
  if (!userId) return 0;
  return writes.run(async () => {
    const db = await database();
    if (db) {
      const info = db.prepare('DELETE FROM notes WHERE user_id=?').run(userId);
      return Number(info?.changes || 0);
    }
    const all = await readAll();
    const next = all.filter(item => item.userId !== userId);
    const removed = all.length - next.length;
    if (removed > 0) await writeAll(next);
    return removed;
  });
}
