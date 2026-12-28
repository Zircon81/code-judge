/**
 * 增量整站快照。
 *
 *   ① 在基线（上次整站快照）上只打包变化的文件，未变化文件记引用
 *   ② verifySnapshot 对引用文件跳过内容校验、仍判快照可用
 *   ③ restoreSnapshot 连同基线一起恢复，未变化文件内容从基线取回
 *
 * 用法：node tools/check-incremental-backup.js
 */
import { rm, readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
process.env.PYEXAM_DATA_DIR = DATA_DIR;

const { buildSnapshot, restoreSnapshot, verifySnapshot } = await import('../server/backup.js');

const deps = { exportSubmissions: () => Promise.resolve('[]') };

await rm(DATA_DIR, { recursive: true, force: true });
await mkdir(DATA_DIR, { recursive: true });

const out = {};
try {
  await writeFile(path.join(DATA_DIR, 'users.json'), JSON.stringify([{ id: 'u1', username: 'alice' }]), 'utf8');
  await writeFile(path.join(DATA_DIR, 'questions.json'), JSON.stringify([{ id: 'b01', title: 'v1' }]), 'utf8');

  const full = await buildSnapshot('full', deps);
  out.full = {
    incremental: full._meta.incremental,
    files: Object.keys(full.files),
    usersStored: typeof full.files['users.json'] === 'string',
  };

  /* 改一道题，再生成增量 */
  await writeFile(path.join(DATA_DIR, 'questions.json'), JSON.stringify([{ id: 'b01', title: 'v2' }]), 'utf8');
  const inc = await buildSnapshot('full', deps, { base: full });
  out.inc = {
    incremental: inc._meta.incremental,
    usersRef: inc.files['users.json']?._ref === true,
    questionsStored: typeof inc.files['questions.json'] === 'string'
      && inc.files['questions.json'].includes('v2'),
    refCount: Object.values(inc.files).filter(f => f && typeof f === 'object' && f._ref).length,
  };

  const verified = await verifySnapshot(inc);
  out.verifyOk = verified.ok === true;

  /* 破坏现有文件后，用「基线 + 增量」恢复 */
  await writeFile(path.join(DATA_DIR, 'questions.json'), 'BROKEN', 'utf8');
  await writeFile(path.join(DATA_DIR, 'users.json'), 'BROKEN', 'utf8');
  await restoreSnapshot(inc, {}, full);

  const q = JSON.parse(await readFile(path.join(DATA_DIR, 'questions.json'), 'utf8'));
  const u = JSON.parse(await readFile(path.join(DATA_DIR, 'users.json'), 'utf8'));
  out.restored = {
    questions: q[0]?.title,
    users: u[0]?.id,
  };
} catch (e) {
  out.fatal = e.message;
} finally {
  await rm(DATA_DIR, { recursive: true, force: true });
}

out.verdict = {
  fullIsSelfContained: out.full?.incremental === false && out.full?.usersStored === true,
  incMarked: out.inc?.incremental === true,
  unchangedReferenced: out.inc?.usersRef === true,
  changedStored: out.inc?.questionsStored === true,
  atLeastOneRef: (out.inc?.refCount || 0) >= 1,
  verifySkipsRefs: out.verifyOk === true,
  restoreMergesBase: out.restored?.questions === 'v2' && out.restored?.users === 'u1',
  noFatal: !out.fatal,
};
out.verdict.allPass = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allPass) process.exitCode = 1;
