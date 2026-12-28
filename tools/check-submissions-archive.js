/**
 * 提交归档（JSON 后端冷热分离）。
 *
 *   ① 早于阈值的提交按月移出活跃文件，历史查询合并归档、总数不丢
 *   ② 幂等可重跑
 *   ③ 活跃文件只留近期记录
 *   ④ 按月分桶落盘
 *
 * 用法：node tools/check-submissions-archive.js
 */
import { rm, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');

/*
 * store.js 读的是 PYEXAM_DATA_DIR（不是 PYEXAM_TEST_DIR）。
 * 必须在 import 之前设好，否则归档会落到真实 data/ 上 —— 一次误跑就把
 * 真实提交归档、活跃文件被改写。
 */
process.env.PYEXAM_DATA_DIR = DATA_DIR;
process.env.PYEXAM_SUBMISSIONS_STORE = 'json';

const {
  addSubmission, archiveSubmissions, readSubmissions, initializeSubmissionStorage,
} = await import('../server/store.js');

await rm(DATA_DIR, { recursive: true, force: true });

const DAY = 86400000;
const now = Date.now();

const make = (id, ts, questionId) => ({
  id, ts, userId: 'u_arch', questionId, passed: 1, total: 4, all: false,
  verdict: 'WA', scope: 'practice', code: 'print(1)', codeHash: 'h' + id,
});

const out = {};
try {
  out.store = await initializeSubmissionStorage();

  await addSubmission(make('s_old1', now - 100 * DAY, 'b01'));
  await addSubmission(make('s_old2', now - 50 * DAY, 'b02'));
  await addSubmission(make('s_new', now, 'b03'));

  const totalBefore = (await readSubmissions({})).length;

  const cutoff = now - 30 * DAY;
  const first = await archiveSubmissions({ olderThanMs: cutoff });
  out.first = { archived: first.archived, kept: first.kept, note: first.note };

  const after = await readSubmissions({});
  const activeSince = (await readSubmissions({ since: cutoff })).length;
  out.merged = { total: after.length, totalBefore, activeSince };

  const second = await archiveSubmissions({ olderThanMs: cutoff });
  out.idempotent = { archived: second.archived, kept: second.kept };

  out.archiveFiles = await readdir(path.join(DATA_DIR, 'archive')).catch(() => []);
} catch (e) {
  out.fatal = e.message;
} finally {
  await rm(DATA_DIR, { recursive: true, force: true });
}

out.verdict = {
  jsonBackend: out.store === 'JSON',
  archivesOldOnly: out.first?.archived === 2 && out.first?.kept === 1,
  historyMerged: out.merged?.total === out.merged?.totalBefore && out.merged?.total === 3,
  activeKeptRecent: out.merged?.activeSince === 1,
  idempotent: out.idempotent?.archived === 0,
  monthlyBuckets: (out.archiveFiles || []).some(f => /^submissions-\d{4}-\d{2}\.json$/.test(f)),
  noFatal: !out.fatal,
};
out.verdict.allPass = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allPass) process.exitCode = 1;
