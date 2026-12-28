/**
 * 给题库补 version 字段（一次性迁移，可重入）。
 *
 * version = 测试点 + starter 的短哈希。老数据没有这个字段，
 * 判题记录里的 questionVersion 会是空串；跑一次本脚本即可补齐。
 *
 * 用法：
 *   node tools/stamp-question-versions.js          # 只看差异
 *   node tools/stamp-question-versions.js --write  # 写盘并更新完整性清单
 */
import { readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { questionVersion } from '../server/question-version.js';
import { updateManifest } from '../server/integrity.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = process.env.PYEXAM_DATA_DIR
  ? path.resolve(process.env.PYEXAM_DATA_DIR)
  : path.join(ROOT, 'data');
const FILE = path.join(DATA_DIR, 'questions.json');

const list = JSON.parse(await readFile(FILE, 'utf8'));
let changed = 0;
const samples = [];
for (const question of list) {
  const version = questionVersion(question);
  if (question.version !== version) {
    if (samples.length < 5) samples.push(`${question.id}: ${question.version || '(无)'} -> ${version}`);
    question.version = version;
    changed += 1;
  }
}

const write = process.argv.includes('--write');
if (write && changed) {
  const tmp = FILE + '.tmp';
  await writeFile(tmp, JSON.stringify(list, null, 2), 'utf8');
  await rename(tmp, FILE);
  await updateManifest();
}

console.log(JSON.stringify({
  total: list.length,
  changed,
  written: write && changed > 0,
  samples,
}, null, 1));
