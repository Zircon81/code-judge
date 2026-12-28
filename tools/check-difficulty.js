import fs from 'node:fs';
import path from 'node:path';
import { evaluateDifficulty, levelOf, validDifficulty } from '../server/difficulty.js';
import { initVault } from '../server/vault.js';
import { checkIntegrity, updateManifest } from '../server/integrity.js';

const dir = process.env.PYEXAM_DATA_DIR || 'data';
const file = path.join(dir, 'questions.json');
const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
const list = Array.isArray(raw) ? raw : raw.questions;
const solutions = JSON.parse(fs.readFileSync('data/solutions.json', 'utf8'));
const write = process.argv.includes('--write');
const counts = {};
let changed = 0;
for (const q of list) {
  if (q.difficulty != null && !validDifficulty(q.difficulty)) throw Error('难度越界 ' + q.id);
  const { score, level, calibrated } = evaluateDifficulty(q, solutions[q.id]?.python?.code);
  if (!calibrated || q.level !== level) {
    console.log(q.id, q.title, '→', level, score + '%');
    q.difficulty = score;
    q.level = level;
    changed++;
  }
  const band = score >= 60 && score <= 70 ? '中等偏难' : level;
  counts[band] = (counts[band] || 0) + 1;
}
console.log(counts, '待更新', changed);
if (write && changed) {
  await initVault();
  if (!(await checkIntegrity()).ok) throw Error('原题库完整性校验失败');
  fs.writeFileSync(file + '.tmp', JSON.stringify(raw, null, 2));
  fs.renameSync(file + '.tmp', file);
  await updateManifest();
} else if (changed) process.exitCode = 1;

const anchors = { gr11: 60, mat11: 63, adv11: 66, gd11: 70 };
for (const [id, score] of Object.entries(anchors)) {
  const q = list.find(item => item.id === id);
  if (q && q.difficulty !== score) throw Error('基准题难度偏移 ' + id);
}
if ([39,40,60,70,71,100].map(levelOf).join() !== '简单,中等,中等,中等,困难,困难') throw Error('分档错误');
