/** 本地题面一致性检查。只读运行题库，不修改题目或判题数据。 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { embed } from '../server/watermark.js';
import { statementParts, matchesQuestion, optionLabel } from '../public/js/statement.js';
import { questionCode, internalId } from '../public/js/question-codes.js';
import { difficultyLabel } from '../public/js/format.js';

const source = JSON.parse(await readFile(new URL('../data/questions.json', import.meta.url),'utf8'));
const questions = source.questions || source;
const counts = {total:questions.length, type:0, explanation:0, model:0};
const codes = new Set();
for (const q of questions) {
  const plain = statementParts(q.description);
  for (const field of [plain.type,plain.body,plain.explanation,q.inputFormat,q.outputFormat,q.limits]) {
    assert(field?.trim(),q.id);
  }
  assert.match(q.questionCode,/^[A-Z0-9]+(?:-[A-Z0-9]+)+$/,q.id);
  assert(!codes.has(q.questionCode),q.id);
  codes.add(q.questionCode);
  assert.equal(questionCode(q.id),q.questionCode);
  assert.equal(internalId(q.questionCode.toLowerCase()),q.id);
  assert(matchesQuestion(q,q.questionCode.toLowerCase()));
  assert(optionLabel(q,0).includes(q.questionCode));
  const examples = q.tests.filter(test => typeof test.input === 'string' && test.input === q.sampleInput);
  assert(examples.length, q.id + ' 的样例输入缺少对应测试点');
  for (const test of examples) assert.equal(test.expected.trim(),q.sampleOutput.trim(),q.id);
  if (['classes','oop'].includes(q.topic)) assert(plain.model,q.id);
  assert(!q.description.includes('\\n\\n'),q.id);
  const marked = embed(q.description,'statement-check');
  const actual = statementParts(marked);
  const strip = text => text.replace(/[\u200b-\u200d]/g,'');
  for (const key of Object.keys(plain)) assert.equal(strip(actual[key]), plain[key],q.id + ' ' + key);
  const marks = text => text.match(/[\u200b-\u200d]/g)?.length || 0;
  assert.equal(marks(Object.values(actual).join('')), marks(marked),q.id);
  for (const key of ['type','explanation','model']) if (plain[key]) counts[key]++;
  assert(matchesQuestion({...q,description:marked},[q.id,plain.type,q.chapter].join(' ')),q.id);
  assert(optionLabel(q,0,true).includes(difficultyLabel(q)),q.id);
}
assert.deepEqual(statementParts('**题型**：区间统计\n\n正文\n\n**样例说明**：示例\n\n**类设计**：实现类'), {
  type:'区间统计', body:'正文', model:'实现类', explanation:'示例',
});
console.log(counts);
