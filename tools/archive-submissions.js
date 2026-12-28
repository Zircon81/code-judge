/**
 * 提交归档命令行（JSON 后端）。
 *
 * 用法：
 *   node tools/archive-submissions.js --older-than 90           # 归档 90 天前的提交
 *   node tools/archive-submissions.js --before <毫秒时间戳>      # 归档指定时间戳之前的提交
 *
 * 归档目标在 data/archive/（按 data 目录走，可用 PYEXAM_DATA_DIR 指定）。
 * SQLite 后端无需归档，命令会如实打印「不需要归档」。
 */
import { archiveSubmissions, initializeSubmissionStorage } from '../server/store.js';

const args = process.argv.slice(2);
const at = name => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : '';
};

const store = await initializeSubmissionStorage();
const days = Number(at('--older-than'));
const before = Number(at('--before'));

let olderThanMs = before || 0;
if (!olderThanMs && days > 0) olderThanMs = Date.now() - days * 86400000;
if (!olderThanMs) {
  console.error('用法：node tools/archive-submissions.js --older-than <天数> 或 --before <毫秒时间戳>');
  process.exit(1);
}

const result = await archiveSubmissions({ olderThanMs });
console.log(JSON.stringify({
  store,
  olderThan: new Date(olderThanMs).toLocaleString(),
  ...result,
}, null, 1));
