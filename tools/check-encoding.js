/**
 * 编码与校验专题回归（30 题 / 184 测试点）。
 *
 * 覆盖：专题元数据与领域归属、题号前缀与公开映射、题量与测试点分组权重、
 * 代表性样例输出（进制/Base64/URL/CRC32/Luhn/ISBN/RLE/LEB128/UTF-8/UTF-16/莫斯/BCD）、
 * 三语言参考答案、三级提示与版本哈希、题库清单。
 * 用法：node tools/check-encoding.js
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

const topic = topics.find(t => t.key === 'encoding');
assert.ok(topic, '缺少 encoding 专题元数据');
assert.equal(topic.name, '编码与校验');
assert.ok(topic.icon && topic.description, '专题元数据应完整');
assert.equal(groupOfTopic('encoding')?.id, 'algorithms', '编码与校验应归入算法与实现领域');

const list = questions.filter(q => q.topic === 'encoding');
assert.equal(list.length, 30, '编码与校验专题应有 30 题');
assert.equal(list.reduce((n, q) => n + q.tests.length, 0), 184, '编码与校验专题应有 184 个测试点');

const expectedSamples = {
  'ENC-BIN-TO-DEC': '45',
  'ENC-DEC-TO-BIN': '101101',
  'ENC-HEX-TO-DEC': '45',
  'ENC-DEC-TO-HEX': '2D',
  'ENC-RADIX-CONVERT': '45',
  'ENC-BASE64-ENCODE': 'TWFu',
  'ENC-BASE64-DECODE': 'Man',
  'ENC-URL-ENCODE': 'hello%20world',
  'ENC-URL-DECODE': 'hello world',
  'ENC-HEX-ENCODE': '414243',
  'ENC-HEX-DECODE': 'ABC',
  'ENC-SUM-CHECK': 'C6',
  'ENC-XOR-CHECK': '40',
  'ENC-CRC32': 'cbf43926',
  'ENC-LUHN-VALID': 'YES',
  'ENC-ISBN13-VALID': 'YES',
  'ENC-RLE-ENCODE': 'a3b2c1',
  'ENC-RLE-DECODE': 'aaabbc',
  'ENC-VARINT-ENCODE': '00',
  'ENC-VARINT-DECODE': '0',
  'ENC-UTF8-ENCODE': '41',
  'ENC-UTF8-DECODE': 'U+0041',
  'ENC-UTF8-LENGTH': '1',
  'ENC-UTF8-VALID': 'YES',
  'ENC-UTF16-SURROGATE': '0041',
  'ENC-MORSE-ENCODE': '... --- ...',
  'ENC-MORSE-DECODE': 'SOS',
  'ENC-ROT13': 'Uryyb, Jbeyq!',
  'ENC-BCD-ENCODE': '12 34',
  'ENC-BCD-DECODE': '1234',
};

const byId = new Map(list.map(q => [q.id, q]));
for (const [id, sample] of Object.entries(expectedSamples)) {
  const q = byId.get(id);
  assert.ok(q, '缺少题目：' + id);
  assert.equal(q.questionCode, id, id + ' 题号应与 id 一致');
  assert.equal(q.sampleOutput.trim(), sample, id + ' 样例输出不符');
  assert.equal(questionCode(id), id, id + ' 公开题号映射应返回自身');
  assert.ok(q.id.startsWith('ENC-'), id + ' 应使用 ENC- 前缀');
  assert.ok(q.description.startsWith('**题型**：') && q.description.includes('**样例说明**：'), id + ' 题面格式完整');
  assert.ok(q.hints?.l1 && q.hints?.l2?.python && q.hints?.l2?.c && q.hints?.l2?.cpp, id + ' 三级提示 L1/L2 不完整');
  assert.ok(q.hints?.l3?.python && q.hints?.l3?.c && q.hints?.l3?.cpp, id + ' 三级提示 L3 不完整');
  assert.ok(q.version && /^[0-9a-f]+$/.test(q.version), id + ' 版本哈希缺失');
  const sol = solutions[id];
  assert.ok(sol, id + ' 缺少参考答案');
  for (const lang of ['python', 'c', 'cpp']) {
    assert.ok(typeof sol[lang]?.code === 'string' && sol[lang].code.length > 20, id + ' ' + lang + ' 参考代码不完整');
  }
  const basic = q.tests.filter(t => t.group === 'basic');
  const full = q.tests.filter(t => t.group === 'full');
  assert.ok(basic.length >= 4 && full.length >= 2, id + ' 测试点应至少 4 基础 + 2 完整');
  assert.equal(basic.length + full.length, q.tests.length, id + ' 测试点分组应完整');
  assert.equal(new Set(q.tests.map(t => t.input)).size, q.tests.length, id + ' 测试输入应互不相同');
  assert.ok(new Set(q.tests.map(t => t.expected)).size >= 2, id + ' 期望输出应至少两种');
}

const totalTests = questions.reduce((n, q) => n + (q.tests || []).length, 0);
assert.equal(questions.length, 1050, '题库总量应为 1050');
assert.equal(topics.length, 35, '专题总数应为 35');
assert.equal(totalTests, 8071, '测试点总数应为 8071');
assert.ok(manifest?.files?.['questions.json']?.sha256, '清单应记录题库哈希');
assert.equal(manifest.files['questions.json'].sha256.length, 64, '清单哈希长度');

console.log(JSON.stringify({ ok: true, topic: 'encoding', questions: list.length, testPoints: list.reduce((n, q) => n + q.tests.length, 0) }));
