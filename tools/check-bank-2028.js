/**
 * 2028 题库扩容回归（7 个新专题 × 30 题）。
 * 覆盖专题元数据与分组、题号映射、测试点分组、三语言答案、提示与版本、
 * 清单签名与总量（1260 题 / 42 专题 / 9331 测试点）。
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { groupOfTopic } from '../public/js/topic-groups.js';
import { questionCode } from '../public/js/question-codes.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = rel => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const questions = readJson('data/questions.json');
const solutions = readJson('data/solutions.json');
const topics = readJson('public/data/topics.json');
const manifest = readJson('data/manifest.json');
const NEW_TOPICS = {
  bigint: { code: 'BIG-', group: 'algorithms' },
  probability: { code: 'PROB-', group: 'math' },
  matrix: { code: 'MAT-', group: 'math' },
  parsers: { code: 'PARSE-', group: 'oop' },
  'string-matching': { code: 'SMAT-', group: 'algorithms' },
  'segment-tree': { code: 'SEG-', group: 'structures' },
  'flow-matching': { code: 'FLOW-', group: 'structures' },
};
assert.equal(questions.length, 1260, '题库总量应为 1260');
assert.equal(topics.length, 42, '专题总数应为 42');
const totalTests = questions.reduce((n, q) => n + (q.tests || []).length, 0);
assert.equal(totalTests, 9331, '测试点总数应为 9331');
let added = 0;
for (const [key, meta] of Object.entries(NEW_TOPICS)) {
  const topic = topics.find(t => t.key === key);
  assert.ok(topic && topic.name && topic.icon && topic.description, '缺少专题元数据：' + key);
  assert.equal(groupOfTopic(key)?.id, meta.group, key + ' 领域归属不正确');
  const list = questions.filter(q => q.topic === key);
  assert.equal(list.length, 30, key + ' 应有 30 题');
  added += list.length;
  for (const q of list) {
    assert.ok(q.id.startsWith(meta.code), q.id + ' 题号前缀应匹配专题');
    assert.equal(q.questionCode, q.id, q.id + ' 公开题号应与 id 一致');
    assert.equal(questionCode(q.id), q.id, q.id + ' 映射应为自身');
    assert.ok(['简单', '中等', '困难'].includes(q.level), q.id + ' 难度等级');
    assert.ok(Number.isInteger(q.difficulty) && q.difficulty >= 1 && q.difficulty <= 100, q.id + ' 难度分数');
    assert.ok(q.description.startsWith('**题型**：') && q.description.includes('**样例说明**：'), q.id + ' 题面格式完整');
    assert.ok(q.tests.length >= 6, q.id + ' 至少 6 个测试点');
    const basic = q.tests.filter(t => t.group === 'basic'), full = q.tests.filter(t => t.group === 'full');
    assert.ok(basic.length >= 4 && full.length >= 2, q.id + ' 测试点分组');
    assert.equal(new Set(q.tests.map(t => t.input)).size, q.tests.length, q.id + ' 输入重复');
    assert.ok(new Set(q.tests.map(t => t.expected)).size >= 2, q.id + ' 期望输出不足两种');
    assert.equal(q.sampleInput, q.tests[0].input, q.id + ' 样例输入');
    assert.equal(String(q.sampleOutput || '').trim(), String(q.tests[0].expected || '').trim(), q.id + ' 样例输出');
    assert.ok(q.hints?.l1 && q.hints?.l2?.python && q.hints?.l2?.c && q.hints?.l2?.cpp, q.id + ' 提示 L1/L2');
    assert.ok(q.hints?.l3?.python && q.hints?.l3?.c && q.hints?.l3?.cpp, q.id + ' 提示 L3');
    assert.ok(q.version && /^[0-9a-f]+$/.test(q.version), q.id + ' 版本哈希');
    for (const lang of ['python', 'c', 'cpp']) assert.ok(solutions[q.id]?.[lang]?.code?.length > 20, q.id + ' ' + lang + ' 参考代码');
  }
}
assert.equal(added, 210, '新增 7 专题共 210 题');
assert.ok(manifest?.files?.['questions.json']?.sha256?.length === 64, '清单哈希');
console.log(JSON.stringify({ ok: true, totals: { questions: questions.length, topics: topics.length, testPoints: totalTests }, added }));
