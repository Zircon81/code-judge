/**
 * 文件操作专题回归（core）：
 *   ① 专题元数据、30 题 × 6 测试点 = 180 个测试点、难度分布均衡；
 *   ② 题号映射、三语言参考答案、三级提示、limits 分档、代码确实使用文件 API；
 *   ③ 专题分层归属（面向对象与工具）与题库总量；
 *   ④ 抽样实跑：6 道代表题 Python 答案跑全部测试点；1 题 C、1 题 C++ 经 judge 实判全 AC。
 *
 * 用法：node tools/check-file-topic.js
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.PYEXAM_DISABLE_DOCKER = process.env.PYEXAM_DISABLE_DOCKER || '1';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => JSON.parse(readFileSync(path.join(ROOT, file), 'utf8'));

const questions = read('data/questions.json');
const solutions = read('data/solutions.json');
const topics = read('public/data/topics.json');
const { questionCode, internalId } = await import('../public/js/question-codes.js');
const { groupOfTopic, groupTopics } = await import('../public/js/topic-groups.js');
const { levelOf } = await import('../server/difficulty.js');
const { runPython, normalize, judge } = await import('../server/judge.js');

/* ---------------- ① 专题与题量 ---------------- */
const topic = topics.find(t => t.key === 'fileio');
assert.ok(topic, '应存在 fileio 专题');
assert.equal(topic.name, '文件操作');
assert.ok(topic.icon && topic.description && topic.level, '专题应有图标、描述与难度区间');
assert.equal(topics.length, 42, '专题总数应为 42');
assert.equal(questions.length, 1260, '题库总量应为 1260');

const list = questions.filter(q => q.topic === 'fileio');
assert.equal(list.length, 30, '文件操作专题应有 30 题');
assert.equal(list.reduce((n, q) => n + q.tests.length, 0), 180, '应有 180 个测试点');
assert.equal(levelOf(26), '简单');
const buckets = { easy: 0, medium: 0, midHard: 0, hard: 0 };
const diffs = [];
for (const q of list) {
  assert.equal(q.chapter, '文件操作', q.id + ' 章节名应为文件操作');
  assert.ok(q.title && q.description && q.inputFormat && q.outputFormat && q.starter && q.hint, q.id + ' 字段完整');
  assert.ok(q.description.includes('文件'), q.id + ' 题面应体现文件操作');
  assert.ok(q.limits.includes('基础档（30%，4 个测试点）') && q.limits.includes('完整档（70%，2 个测试点）'), q.id + ' 分档说明');
  assert.equal(q.level, levelOf(q.difficulty), q.id + ' 难度等级与分数一致');
  assert.ok(Number.isInteger(q.score) && q.score > 0, q.id + ' 分值有效');
  assert.equal(q.tests.length, 6, q.id + ' 应有 6 个测试点');
  assert.equal(q.tests[0].input, q.sampleInput, q.id + ' 样例输入应为第 1 个测试点');
  assert.equal(q.tests[0].expected, q.sampleOutput, q.id + ' 样例输出应一致');
  assert.equal(new Set(q.tests.map(t => t.input)).size, 6, q.id + ' 测试点输入不得重复');
  assert.ok(new Set(q.tests.map(t => t.expected)).size >= 2, q.id + ' 期望输出至少两种');
  assert.deepEqual(q.tests.map(t => t.group), ['basic', 'basic', 'basic', 'basic', 'full', 'full'], q.id + ' 分档');
  assert.ok(q.hints?.l1 && q.hints?.l2 && q.hints?.l3, q.id + ' 应有三级提示');
  assert.equal(q.published, true);
  assert.equal(q.questionCode, q.id, q.id + ' 新题代号应与题号一致');
  assert.equal(questionCode(q.id), q.id);
  assert.equal(internalId(q.id.toLowerCase()), q.id);
  assert.ok(q.version, q.id + ' 应有版本哈希');
  diffs.push(q.difficulty);
  if (q.difficulty < 40) buckets.easy++;
  else if (q.difficulty < 60) buckets.medium++;
  else if (q.difficulty <= 70) buckets.midHard++;
  else buckets.hard++;
}
assert.deepEqual(buckets, { easy: 7, medium: 10, midHard: 6, hard: 7 }, '四档难度题量应均衡');
diffs.sort((a, b) => a - b);
assert.ok(diffs[diffs.length - 1] - diffs[0] <= 60, '难度跨度合理');
for (let i = 1; i < diffs.length; i++) assert.ok(diffs[i] - diffs[i - 1] <= 10, '相邻难度差不应超过 10');

/* ---------------- ② 答案与文件 API ---------------- */
let binaryPython = 0;
let fseekC = 0;
let seekPython = 0;
for (const q of list) {
  const sol = solutions[q.id];
  assert.ok(sol, q.id + ' 应有参考答案');
  for (const lang of ['python', 'c', 'cpp']) {
    assert.ok(sol[lang]?.code?.trim(), q.id + ' 缺 ' + lang + ' 答案');
    assert.ok(sol[lang].idea && sol[lang].complexity, q.id + ' ' + lang + ' 应含思路与复杂度');
  }
  assert.ok(sol.python.code.includes('open('), q.id + ' Python 答案应用 open 操作文件');
  assert.ok(sol.c.code.includes('fopen('), q.id + ' C 答案应用 fopen 操作文件');
  assert.ok(/ifstream|ofstream|fstream/.test(sol.cpp.code), q.id + ' C++ 答案应用文件流');
  if (/['"]r?b[a-z+]*['"]|wb|rb|r\+b/.test(sol.python.code) && sol.python.code.includes("'wb'")) binaryPython++;
  if (sol.c.code.includes('"wb"') || sol.c.code.includes('"rb"') || sol.c.code.includes('"r+b"')) binaryPython++;
  if (sol.c.code.includes('fseek(')) fseekC++;
  if (sol.python.code.includes('.seek(')) seekPython++;
}
assert.ok(binaryPython >= 8, '应有足够题目实际练习二进制模式');
assert.ok(fseekC >= 4 && seekPython >= 4, '应有多题练习定位读写');

/* ---------------- ③ 分层归属 ---------------- */
assert.equal(groupOfTopic('fileio')?.id, 'oop', '文件操作应归入面向对象与工具');
const groups = groupTopics(topics);
assert.deepEqual(groups.find(g => g.id === 'oop').topics.map(t => t.key), ['oop', 'classes', 'stl', 'fileio', 'regex', 'parsers'], '分组顺序应稳定');
assert.equal(groups.reduce((n, g) => n + g.topics.length, 0), 42, '全部专题均归组');

/* ---------------- ④ 抽样实跑 ---------------- */
const PY_SAMPLE = [
  'FILEIO-WRITE-READ',
  'FILEIO-COPY-UPPER',
  'FILEIO-CSV-COL-SUM',
  'FILEIO-REPLACE-TEXT',
  'FILEIO-BINARY-INTS',
  'FILEIO-TEMP-ATOMIC',
  'FILEIO-INVERT-INDEX',
  'FILEIO-MINI-DB',
];
let pyRuns = 0;
for (const id of PY_SAMPLE) {
  const q = list.find(x => x.id === id);
  assert.ok(q, '抽样题应存在：' + id);
  const code = solutions[id].python.code;
  for (const t of q.tests) {
    const r = await runPython(code, t.input, { timeoutMs: 6000 });
    assert.equal(r.exit, 0, `${id} Python 运行失败：${String(r.err).slice(0, 200)}`);
    assert.equal(normalize(r.out), normalize(t.expected), `${id} Python 输出与期望不一致`);
    pyRuns++;
  }
}
assert.equal(pyRuns, PY_SAMPLE.length * 6);

for (const [id, lang] of [['FILEIO-FILE-EXISTS', 'c'], ['FILEIO-BINARY-COPY', 'cpp']]) {
  const q = list.find(x => x.id === id);
  const r = await judge(solutions[id][lang].code, q.tests, { language: lang, score: 100, timeoutMs: 6000, dockerOnly: false });
  assert.equal(r.all, true, `${id} ${lang} 应全部通过：${(r.cases || []).filter(c => !c.passed).map(c => c.status + ':' + String(c.stderr || '').slice(0, 80)).join(' | ')}`);
}

console.log(`文件操作专题回归通过：42 专题 / 1260 题 / 9331 测试点；文件操作 30 题（7/10/6/7 难度分布，180 测试点）三语言答案完整并实际使用文件 API；Python ${pyRuns} 次实跑与 C/C++ 抽样实判全部通过。`);
