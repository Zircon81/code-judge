/**
 * 增量整站快照。
 *
 * 在「上一次整站快照」的基础上，只打包自那以来变化的文件；未变化的文件
 * 在产物里记一个引用（`{ _ref: true }`），恢复时必须连同基线一起提供。
 *
 * 用法：
 *   node tools/backup-incremental.js --base <上次整站快照.json> --out <输出.json>
 *
 * 数据目录默认 data/，可用 PYEXAM_DATA_DIR 指定。
 */
import { readFile, writeFile } from 'node:fs/promises';
import { buildSnapshot } from '../server/backup.js';
import { exportSubmissionsSealed } from '../server/store.js';

const args = process.argv.slice(2);
const at = name => {
  const i = args.indexOf('--' + name);
  return i >= 0 ? args[i + 1] : '';
};

const baseFile = at('base');
const outFile = at('out');

if (!baseFile || !outFile) {
  console.error('用法：node tools/backup-incremental.js --base <上次整站快照.json> --out <输出.json>');
  process.exit(1);
}

let base;
try {
  base = JSON.parse(await readFile(baseFile, 'utf8'));
} catch (e) {
  console.error('基线文件读取失败：' + e.message);
  process.exit(1);
}

const snapshot = await buildSnapshot('full', { exportSubmissions: exportSubmissionsSealed }, { base });
await writeFile(outFile, JSON.stringify(snapshot, null, 2), 'utf8');

const refs = Object.values(snapshot.files).filter(f => f && typeof f === 'object' && f._ref).length;
console.log(JSON.stringify({
  incremental: snapshot._meta.incremental,
  files: Object.keys(snapshot.files).length,
  referenced: refs,
  changed: Object.keys(snapshot.files).length - refs,
  out: outFile,
}, null, 1));
