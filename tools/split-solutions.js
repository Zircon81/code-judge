/**
 * 把参考答案从「公开题库」搬到「服务端私有文件」。
 *
 *   data/questions.json  →  保留题目和测试用例，去掉参考解法
 *   data/solutions.json         →  只放服务端，不在 public 下，HTTP 取不到
 *
 * 幂等：反复跑不会丢数据，也不会在题库里留下残余。
 * 用法：node tools/split-solutions.js
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const QUESTIONS = path.join(ROOT, 'data', 'questions.json');
const SOLUTIONS = path.join(ROOT, 'data-test', 'solutions.json');

const questions = JSON.parse(await readFile(QUESTIONS, 'utf8'));

let solutions = {};
try {
  solutions = JSON.parse(await readFile(SOLUTIONS, 'utf8')) || {};
} catch {
  solutions = {};
}

let moved = 0;
for (const q of questions) {
  if (q.solution) {
    // 题库里已有的优先（那是刚验证过能过测试点的那份）
    solutions[q.id] = q.solution;
    delete q.solution;
    moved++;
  }
}

// 补齐：题库里没有、但私有文件里已有的，保留私有文件里的
const missing = questions.filter(q => !solutions[q.id]).map(q => q.id);

await writeFile(QUESTIONS, JSON.stringify(questions, null, 2), 'utf8');
await writeFile(SOLUTIONS, JSON.stringify(solutions, null, 2), 'utf8');

console.log('题库条目:', questions.length);
console.log('本次从题库搬出:', moved);
console.log('私有答案解析数:', Object.keys(solutions).length);
console.log('题库里是否还有 solution:', questions.some(q => 'solution' in q));
if (missing.length) console.log('⚠ 缺少答案的题目:', missing.join(', '));
console.log('写入:', path.relative(ROOT, QUESTIONS), '/', path.relative(ROOT, SOLUTIONS));
