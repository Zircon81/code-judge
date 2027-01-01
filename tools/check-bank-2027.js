/**
 * 2027 题库扩容回归（8 个新专题 × 30 题）。
 *
 * 覆盖：专题元数据与分组归属、每题 6+ 测试点且基础/完整档分组权重正确、
 * 样例输入/输出与首个测试点一致、三语言参考答案完整、三级提示与版本已生成、
 * 题目清单签名与总量（1050 题 / 35 专题 / 8071 测试点）。
 * 用法：node tools/check-bank-2027.js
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
  pointers: { code: 'PTR-', group: 'fundamentals' },
  structs: { code: 'STRUCT-', group: 'fundamentals' },
  'linked-list': { code: 'LIST-', group: 'structures' },
  'divide-conquer': { code: 'DC-', group: 'algorithms' },
  'exceptions-generators': { code: 'PYGEN-', group: 'fundamentals' },
  trie: { code: 'TRIE-', group: 'structures' },
  regex: { code: 'REGEX-', group: 'oop' },
  encoding: { code: 'ENC-', group: 'algorithms' },
};

assert.equal(questions.length, 1050, '题库总量应为 1050');
assert.equal(topics.length, 35, '专题总数应为 35');
const totalTests = questions.reduce((n, q) => n + (q.tests || []).length, 0);
assert.equal(totalTests, 8071, '测试点总数应为 8071');

const codes = new Set();
for (const q of questions) {
  assert.ok(q.questionCode && /^[A-Z0-9]+(?:-[A-Z0-9]+)+$/.test(q.questionCode), q.id + ' 题号格式');
  assert.ok(!codes.has(q.questionCode), q.id + ' 题号重复');
  codes.add(q.questionCode);
  assert.equal(q.questionCode, questionCode(q.id), q.id + ' 题号应与映射一致');
}

let added = 0;
for (const [topicKey, meta] of Object.entries(NEW_TOPICS)) {
  const topic = topics.find(t => t.key === topicKey);
  assert.ok(topic, '缺少专题元数据：' + topicKey);
  assert.ok(topic.name && topic.icon && topic.description, topicKey + ' 元数据不完整');
  assert.equal(groupOfTopic(topicKey)?.id, meta.group, topicKey + ' 领域归属不正确');
  const list = questions.filter(q => q.topic === topicKey);
  assert.equal(list.length, 30, topicKey + ' 应有 30 题');
  added += list.length;
  for (const q of list) {
    assert.ok(q.id.startsWith(meta.code), q.id + ' 题号前缀应匹配专题');
    assert.equal(q.questionCode, q.id, q.id + ' 新题 id 与公开题号一致');
    assert.ok(q.published === true, q.id + ' 应已发布');
    assert.ok(['简单', '中等', '困难'].includes(q.level), q.id + ' 难度等级');
    assert.ok(Number.isInteger(q.difficulty) && q.difficulty >= 1 && q.difficulty <= 100, q.id + ' 难度分数');
    assert.ok(Number.isFinite(q.timeLimitMs) && q.timeLimitMs >= 100, q.id + ' 时间限制');
    assert.ok(Number.isFinite(q.memoryLimitMb) && q.memoryLimitMb >= 16, q.id + ' 内存限制');
    assert.ok(q.description.startsWith('**题型**：'), q.id + ' 题面应包含题型');
    assert.ok(q.description.includes('**样例说明**：'), q.id + ' 题面应包含样例说明');
    assert.ok(q.inputFormat.trim() && q.outputFormat.trim() && q.limits.trim(), q.id + ' 输入/输出/限制说明完整');
    assert.ok((q.tests || []).length >= 6, q.id + ' 至少 6 个测试点');
    const basic = q.tests.filter(t => t.group === 'basic');
    const full = q.tests.filter(t => t.group === 'full');
    assert.ok(basic.length >= 4, q.id + ' 基础档至少 4 个测试点');
    assert.ok(full.length >= 2, q.id + ' 完整档至少 2 个测试点');
    assert.equal(basic.length + full.length, q.tests.length, q.id + ' 测试点分组完整');
    assert.ok(basic.every(t => t.weight > 0) && full.every(t => t.weight > 0), q.id + ' 权重为正');
    assert.equal(q.sampleInput, q.tests[0].input, q.id + ' 样例输入应为首个测试点');
    assert.equal(String(q.sampleOutput || '').trim(), String(q.tests[0].expected || '').trim(), q.id + ' 样例输出应与首个测试点一致');
    const inputs = new Set(q.tests.map(t => t.input));
    assert.equal(inputs.size, q.tests.length, q.id + ' 测试点输入应互不相同');
    assert.ok(new Set(q.tests.map(t => t.expected)).size >= 2, q.id + ' 期望输出应至少两种');
    assert.ok(q.hints?.l1 && q.hints?.l2?.python && q.hints?.l2?.c && q.hints?.l2?.cpp, q.id + ' 三级提示不完整');
    assert.ok(q.hints?.l3?.python && q.hints?.l3?.c && q.hints?.l3?.cpp, q.id + ' L3 提示不完整');
    const sol = solutions[q.id];
    assert.ok(sol, q.id + ' 缺少参考答案');
    for (const lang of ['python', 'c', 'cpp']) {
      assert.ok(typeof sol[lang]?.code === 'string' && sol[lang].code.length > 20, q.id + ' ' + lang + ' 参考代码不完整');
    }
    assert.ok(q.version && /^[0-9a-f]+$/.test(q.version), q.id + ' 版本哈希');
  }
}
assert.equal(added, 240, '新增 8 个专题共 240 题');
assert.ok(manifest?.files?.['questions.json']?.sha256, '清单应记录题库哈希');
assert.equal(manifest.files['questions.json'].sha256.length, 64, '清单哈希长度');

console.log(JSON.stringify({
  ok: true,
  totals: { questions: questions.length, topics: topics.length, testPoints: totalTests },
  addedTopics: Object.keys(NEW_TOPICS),
  added,
}));
