/** 逐题限制、语言区分、子任务分档与加权部分分回归。只读题库；判题用临时子进程。 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { scoreTests, defaultGroups } from '../server/pro-judge.js';
import { judgeLimits } from '../server/limits.js';
import { judge } from '../server/judge.js';

const questions = JSON.parse(fs.readFileSync(new URL('../data/questions.json', import.meta.url), 'utf8'));
assert.equal(questions.length, 1020);

const tierLabel = { basic: '基础档', medium: '进阶档', full: '完整档' };
const shapes = new Set();
const splits = new Set();
const timeValues = new Set();
const pythonTimeValues = new Set();
const memoryValues = new Set();
const pythonMemoryValues = new Set();

for (const q of questions) {
  /* 每题独立、按语言区分的严格限制 */
  assert.ok(Number.isInteger(q.timeLimitMs) && q.timeLimitMs >= 200 && q.timeLimitMs <= 5000, `${q.id} timeLimitMs`);
  assert.ok(Number.isInteger(q.pythonTimeLimitMs) && q.pythonTimeLimitMs >= q.timeLimitMs && q.pythonTimeLimitMs <= 5000, `${q.id} pythonTimeLimitMs`);
  assert.ok(Number.isInteger(q.memoryLimitMb) && q.memoryLimitMb >= 16 && q.memoryLimitMb <= 512, `${q.id} memoryLimitMb`);
  assert.ok(Number.isInteger(q.pythonMemoryLimitMb) && q.pythonMemoryLimitMb >= q.memoryLimitMb && q.pythonMemoryLimitMb <= 512, `${q.id} pythonMemoryLimitMb`);
  timeValues.add(q.timeLimitMs);
  pythonTimeValues.add(q.pythonTimeLimitMs);
  memoryValues.add(q.memoryLimitMb);
  pythonMemoryValues.add(q.pythonMemoryLimitMb);

  /* 分档顺序：basic（必含公开样例）→ 可选 medium → full；同档权重一致且合计 100 */
  const order = ['basic', 'medium', 'full'];
  let lastGroup = -1;
  let currentGroup = '';
  let currentWeight = 0;
  const groups = new Map();
  for (const test of q.tests) {
    assert.ok(order.includes(test.group), `${q.id} 未知分档 ${test.group}`);
    const index = order.indexOf(test.group);
    assert.ok(index >= lastGroup, `${q.id} 分档顺序错误`);
    if (test.group !== currentGroup) {
      currentGroup = test.group;
      currentWeight = test.weight;
    }
    assert.equal(test.weight, currentWeight, `${q.id} 同档权重不一致`);
    assert.ok(Number.isInteger(test.weight) && test.weight > 0 && test.weight <= 100, `${q.id} 权重非法`);
    lastGroup = index;
    const entry = groups.get(test.group) || { weight: test.weight, count: 0 };
    entry.count += 1;
    groups.set(test.group, entry);
  }
  assert.equal(q.tests[0].group, 'basic', `${q.id} 公开样例须在基础档`);
  assert.ok(groups.has('basic') && groups.has('full'), `${q.id} 缺少基础档或完整档`);
  const weightSum = [...groups.values()].reduce((sum, item) => sum + item.weight, 0);
  assert.equal(weightSum, 100, `${q.id} 各档权重合计应为 100`);
  const names = [...groups.keys()];
  assert.deepEqual(names, [...groups.keys()].sort((a, b) => order.indexOf(a) - order.indexOf(b)), `${q.id} 档位顺序`);
  shapes.add(names.join('/'));
  splits.add(names.map(name => groups.get(name).weight).join('/'));

  /* 数据范围逐档写明分值、测试点数量与约束 */
  const lines = q.limits.split('\n');
  assert.equal(lines.length, names.length, `${q.id} 数据范围行数应与档数一致`);
  names.forEach((name, index) => {
    const { weight, count } = groups.get(name);
    const match = /^(基础档|进阶档|完整档)（(\d+)%，(\d+) 个测试点）：(?:保证 )?([^\n]+?)。?$/.exec(lines[index]);
    assert.ok(match, `${q.id} 第 ${index + 1} 行分档说明格式错误：${lines[index]}`);
    assert.equal(match[1], tierLabel[name], `${q.id} 档位名称`);
    assert.equal(Number(match[2]), weight, `${q.id} 档位权重`);
    assert.equal(Number(match[3]), count, `${q.id} 档位测试点数量`);
    assert.ok(match[4].trim().length >= 2, `${q.id} 约束为空`);
    assert.ok(!/NaN|Infinity|100\s*[−-]\s*\d/.test(lines[index]), `${q.id} 约束异常`);
  });
}

/* 确认不是全站共用的少数粗放档位 */
assert.equal(shapes.size, 2, '应同时存在两档与三档题目');
assert.ok(splits.size >= 30, `逐题权重应足够分散（当前 ${splits.size} 种）`);
assert.ok(timeValues.size >= 3, `C/C++ 时限应逐题变化（当前 ${timeValues.size} 种）`);
assert.ok(pythonTimeValues.size >= 5, `Python 时限应逐题变化（当前 ${pythonTimeValues.size} 种）`);
assert.ok(memoryValues.size >= 4, `内存限制应逐题变化（当前 ${memoryValues.size} 种）`);
assert.ok(pythonMemoryValues.size >= 3, `Python 内存限制应逐题变化（当前 ${pythonMemoryValues.size} 种）`);

const mat11 = questions.find(q => q.id === 'mat11');
assert.equal(mat11.limits, '基础档（22%，6 个测试点）：保证 4 ≤ n ≤ 100。\n完整档（78%，2 个测试点）：保证 4 ≤ n ≤ 10⁶。');
assert.equal(mat11.timeLimitMs, 1000);
assert.equal(mat11.pythonTimeLimitMs, 1200);
assert.equal(mat11.memoryLimitMb, 16);
assert.equal(mat11.pythonMemoryLimitMb, 48);
const bx17 = questions.find(q => q.id === 'bx17');
assert.deepEqual([bx17.timeLimitMs, bx17.pythonTimeLimitMs, bx17.memoryLimitMb, bx17.pythonMemoryLimitMb], [1300, 2500, 24, 48]);
assert.match(bx17.limits, /^基础档（16%，10 个测试点）：保证 1 ≤ n ≤ 10，0 ≤ 元素 < 2³⁰。\n进阶档（35%，1 个测试点）：保证 1 ≤ n ≤ 300，0 ≤ 元素 < 2³⁰。\n完整档（49%，1 个测试点）：保证 1 ≤ n ≤ 10⁵，0 ≤ 元素 < 2³⁰。$/);
console.log(JSON.stringify({
  questions: questions.length,
  shapes: [...shapes],
  splits: splits.size,
  timeValues: [...timeValues].sort((a, b) => a - b),
  memoryValues: [...memoryValues].sort((a, b) => a - b),
  mat11: mat11.limits,
}));

/* 按语言选择限制：缺失字段回退严格默认值 */
const sampleLimits = judgeLimits(mat11, {}, 'cpp');
assert.equal(sampleLimits.timeoutMs, 1000);
assert.equal(sampleLimits.memKb, 16 * 1024);
const samplePy = judgeLimits(mat11, {}, 'python');
assert.equal(samplePy.timeoutMs, 1200);
assert.equal(samplePy.memKb, 48 * 1024);
const legacyCpp = judgeLimits({}, {}, 'cpp');
assert.equal(legacyCpp.timeoutMs, 800);
assert.equal(legacyCpp.memKb, 32 * 1024);
const legacyPy = judgeLimits({}, {}, 'python');
assert.equal(legacyPy.timeoutMs, 1200);
assert.equal(legacyPy.memKb, 48 * 1024);
const examFallback = judgeLimits({ timeLimitMs: 1000, memoryLimitMb: 24 }, { timeoutMs: 1500, memKb: 64 * 1024 }, 'python');
assert.equal(examFallback.timeoutMs, 1200);
assert.equal(examFallback.memKb, 48 * 1024);

/* 子任务权重：三档逐级给分，同档全部通过才拿该档权重 */
const grouped = [
  { group: 'basic', weight: 20 },
  { group: 'basic', weight: 20 },
  { group: 'medium', weight: 30 },
  { group: 'medium', weight: 30 },
  { group: 'full', weight: 50 },
  { group: 'full', weight: 50 },
];
assert.equal(scoreTests(grouped, [{ passed: true }, { passed: true }, { passed: false }, { passed: false }, { passed: false }, { passed: false }], 10), 2);
assert.equal(scoreTests(grouped, [{ passed: true }, { passed: true }, { passed: true }, { passed: true }, { passed: false }, { passed: false }], 10), 5);
assert.equal(scoreTests(grouped, [{ passed: true }, { passed: false }, { passed: true }, { passed: true }, { passed: true }, { passed: true }], 10), 8);
assert.equal(scoreTests(grouped, grouped.map(() => ({ passed: true })), 10), 10);
const auto = defaultGroups([{ input: '1' }, { input: '2' }, { input: '3' }, { input: '4' }]);
assert.deepEqual(auto.map(t => [t.group, t.weight]), [['basic', 40], ['basic', 40], ['full', 60], ['full', 60]]);
assert.equal(defaultGroups(grouped), grouped, '已有分档不被旧默认逻辑覆盖');

/* 真实执行：高耗时算法在完整档超时，只拿基础档部分分 */
const tests = [
  { input: 'small', expected: '3', group: 'basic', weight: 22 },
  { input: 'large', expected: '3', group: 'full', weight: 78 },
];
const code = `import time, sys\nif sys.stdin.read().strip() == 'large': time.sleep(1.5)\nprint(3)\n`;
const outcome = await judge(code, tests, { score: 10, language: 'python', timeoutMs: 900, memKb: 48 * 1024 });
assert.equal(outcome.cases[0].passed, true);
assert.equal(outcome.cases[0].group, 'basic');
assert.equal(outcome.cases[1].status, 'TLE');
assert.equal(outcome.cases[1].group, 'full');
assert.equal(outcome.score, 2);
assert.equal(outcome.professionalScore, 2);
assert.equal(outcome.all, false);
console.log(JSON.stringify({ partialScore: outcome.score, statuses: outcome.cases.map(c => c.status) }));
console.log('逐题限制、分档权重与加权部分分回归通过');
