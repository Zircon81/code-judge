import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { levelOf, validDifficulty } from '../server/difficulty.js';
import { questionVersion } from '../server/question-version.js';
import { internalId, questionCode as publicCode } from '../public/js/question-codes.js';

const read = file => JSON.parse(readFileSync(new URL('../' + file, import.meta.url), 'utf8'));
const questions = read('data/questions.json');
const solutions = read('data/solutions.json');
const topics = read('public/data/topics.json');
const groups = new Map(topics.map(t => [t.key, []]));
const ids = new Set(), codes = new Set();
let cases = 0;
for (const q of questions) {
  const { id, questionCode, difficulty, tests } = q;
  assert(id && !ids.has(id), '重复或缺失题号 ' + id);
  assert(questionCode && !codes.has(questionCode), '重复或缺失代号 ' + id);
  ids.add(id);
  codes.add(questionCode);
  assert(groups.has(q.topic), '专题不存在 ' + id);
  assert(validDifficulty(difficulty) && levelOf(difficulty) === q.level, '难度异常 ' + id);
  groups.get(q.topic).push(difficulty);
  cases += tests.length;
  // 旧题沿用短 ID，扩充题直接用公开代号存储。
  if (id !== questionCode) continue;
  assert.equal(publicCode(id), questionCode);
  assert.equal(internalId(questionCode.toLowerCase()), id);
  assert.equal(q.version, questionVersion(q), id);
  assert(tests.length >= 6 && tests.some(t => t.input === q.sampleInput && t.expected === q.sampleOutput), id);
  assert.equal(new Set(tests.map(t => t.input)).size, tests.length, id);
  assert(new Set(tests.map(t => t.expected)).size >= 2, id);
  for (const lang of ['python', 'c', 'cpp']) assert(solutions[id]?.[lang]?.code?.trim(), id + ' ' + lang);
}

const rows = topics.map(({key, name}) => {
  const scores = groups.get(key).sort((a,b) => a-b);
  const counts = [0,0,0,0];
  for (const v of scores) counts[v < 40 ? 0 : v < 60 ? 1 : v <= 70 ? 2 : 3]++;
  const gap = Math.max(0, ...scores.slice(1).map((v,i) => v - scores[i]));
  assert(scores.length >= 30, name + ' 少于 30 题');
  assert(Math.min(...counts) >= 2, name + ' 有难度段少于 2 题');
  assert(gap <= 10, name + ' 相邻难度差超过 10');
  return {专题:name, 题数:scores.length, 简单:counts[0], 中等:counts[1], 中等偏难:counts[2], 困难:counts[3], 最大间隔:gap};
});
console.table(rows);
const sizes = rows.map(r => r.题数);
console.log(questions.length + ' 道题，' + cases + ' 个测试点，专题题量最大差 ' + (Math.max(...sizes)-Math.min(...sizes)));
