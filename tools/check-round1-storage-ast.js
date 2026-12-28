import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';

const data = await mkdtemp(path.join(os.tmpdir(), 'judge-round1-'));
process.env.PYEXAM_DATA_DIR = data;
process.env.PYEXAM_NOTES_STORE = 'sqlite';
const { initVault, sealText } = await import('../server/vault.js');
await initVault();
const original = [{ userId: 'student', questionId: 'q1', note: sealText('迁移探针'), solution: '', updatedAt: 123 }];
await writeFile(path.join(data, 'notes.json'), JSON.stringify(original));
const { initializeNotesStorage, getNote, saveNote, listNotes, exportNotesSealed } = await import('../server/notes.js');
assert.equal(await initializeNotesStorage(), 'SQLite');
assert.equal((await getNote('student', 'q1')).note, '迁移探针');
const { buildSnapshot,restoreSnapshotOnline } = await import('../server/backup.js');
const beforeChanges=await buildSnapshot('full');
await Promise.all(Array.from({ length: 15 }, (_, i) => saveNote({ userId: 'student', questionId: 'p' + i, note: '并发记录' + i })));
assert.equal(Object.keys(await listNotes('student')).length, 16);
assert.equal(JSON.parse(await exportNotesSealed()).length, 16);
assert.equal(JSON.parse(await readFile(path.join(data, 'notes.json'), 'utf8')).length, 1);
const snapshot = await buildSnapshot('full');
assert.equal(JSON.parse(snapshot.files['notes.json']).length, 16);
assert.ok(!snapshot.files['notes.json'].includes('迁移探针'));
const restored=await restoreSnapshotOnline(beforeChanges);
assert.ok(restored.restored,JSON.stringify(restored));
const { finishReload } = await import('../server/recovery.js');
assert.ok((await finishReload()).ok);
assert.equal(Object.keys(await listNotes('student')).length, 1);
await saveNote({ userId: 'student', questionId: 'q1', note: '' });
assert.equal(await getNote('student', 'q1'), null);
await finishReload();

const worker = new Worker(new URL('../server/similarity-worker.js', import.meta.url), { execArgv: [] });
async function scan(language, a, b) {
  const result = await new Promise((resolve, reject) => {
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.postMessage({ qid: 'q', groups: [
      { userId: 'a', versions: [{ language, plain: a, at: 1 }] },
      { userId: 'b', versions: [{ language, plain: b, at: 2 }] },
    ], opts: { threshold: .65, partial: true } });
  });
  assert.ok(!result.error, result.error);
  return result;
}
try {
  const python = await scan('python', 'def f(n):\n s=0\n for i in range(n):\n  if i%2==0:\n   s+=i*i\n return s\nprint(f(20))',
    'def g(k):\n t=0\n # comment\n for j in range(k):\n  if j%2==0:\n   t+=j*j\n return t\nprint(g(20))');
  assert.equal(python.stats.astParsed, 2);
  assert.equal(python.pairs[0].ast, 100);
  assert.ok(python.pairs[0].astEvidence.length);
  for (const language of ['c', 'cpp']) {
    const result = await scan(language, 'int f(int n){int s=0; for(int i=0;i<n;i++){if(i%2==0)s+=i*i;}return s;}',
      'int g(int k){int t=0; for(int j=0;j<k;j++){if(j%2==0)t+=j*j;}return t;}');
    assert.equal(result.stats.astParsed, 2);
    assert.equal(result.pairs[0].ast, 100);
    assert.ok(result.pairs[0].astEvidence.length);
  }
  const invalid = await scan('python', 'def f(:', 'def g(:');
  assert.equal(invalid.stats.astFallback, 2);
  assert.ok(invalid.pairs.every(pair => pair.ast === null));
} finally { await worker.terminate(); }
console.log('笔记迁移、加密、并发、备份恢复及三语言语法树查重通过');
