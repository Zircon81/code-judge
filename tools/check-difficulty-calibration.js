/**
 * 难度校准回归：
 *   ① 证据按考生去重，练习提交与考试作答都能计入
 *   ② 收缩估计 + 单次最大移动限制
 *   ③ 证据不足与基准题不动
 *   ④ 会破坏专题均衡（相邻难度差 / 分档下限）的调整被拒绝
 *   ⑤ 当前题库满足均衡约束，基准题难度未被改动
 * 用法：node tools/check-difficulty-calibration.js
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ANCHOR_IDS, DEFAULT_OPTIONS, candidateFor, collectEvidence, planCalibration,
  statsOf, verifyCalibration,
} from '../server/difficulty-calibration.js';
import { levelOf, validDifficulty } from '../server/difficulty.js';

/* ① 证据归并 */
const subs = [
  { questionId: 'q1', userId: 'u1', all: false },
  { questionId: 'q1', userId: 'u1', all: true },
  { questionId: 'q1', userId: 'u2', all: false },
];
const exams = [
  { answers: { u3: { q1: { all: true } }, u4: { q2: { all: false } } } },
  { answers: { u3: { q1: { all: false } } } },
];
const ev = collectEvidence(subs, exams);
assert.deepEqual(ev.get('q1'), { users: 3, passUsers: 2, attempts: 5, passed: 2, examAttempts: 2 });
assert.deepEqual(ev.get('q2'), { users: 1, passUsers: 0, attempts: 1, passed: 0, examAttempts: 1 });

/* ② 收缩估计与移动上限 */
const up = candidateFor({ difficulty: 50 }, { users: 2, passUsers: 0 }, DEFAULT_OPTIONS);
assert.equal(up.implied, 75);
assert.equal(up.to, 54, '单次最多上移 4 分');
const down = candidateFor({ difficulty: 50 }, { users: 10, passUsers: 8 }, DEFAULT_OPTIONS);
assert.equal(down.to, 46, '单次最多下移 4 分');
const small = candidateFor({ difficulty: 8 }, { users: 2, passUsers: 2 }, DEFAULT_OPTIONS);
assert.equal(small.to, 4, '先验收缩后小幅下调');

/* ③ 证据不足与基准题不动 */
const q = (id, difficulty, topic = 'T') => ({ id, title: id, topic, difficulty, level: levelOf(difficulty) });
const sparse = [
  q('s1', 50), q('s2', 50), q('s3', 50),
  q('gr11', 60),
];
const sparseEvidence = new Map([
  ['s1', { users: 1, passUsers: 0, attempts: 3, passed: 0, examAttempts: 0 }],
  ['gr11', { users: 2, passUsers: 0, attempts: 20, passed: 0, examAttempts: 0 }],
]);
const sparsePlan = planCalibration(sparse, sparseEvidence);
assert.equal(sparsePlan.changes.length, 0, '证据不足与基准题都不应产生调整');
assert.ok(sparsePlan.rows.some(r => r.id === 's1' && r.reason === '证据不足'));
assert.ok(sparsePlan.rows.some(r => r.id === 'gr11' && r.reason === '基准题固定'));
assert.equal(statsOf({ users: 1, passUsers: 1, attempts: 4, passed: 2 }).sufficient, false);
assert.equal(statsOf({ users: 1, passUsers: 1, attempts: 5, passed: 2 }).sufficient, true);

/* ④ 破坏均衡的调整被拒绝 */
// 专题内 40 → 50 → 60 相邻差已达 10；把 50 上调到 54 会让 40→54 的差变成 14。
const tight = [
  q('t05', 5), q('t15', 15), q('t25', 25), q('t35', 35),
  q('t40', 40), q('t50', 50), q('t60', 60), q('t70', 70),
  q('t80', 80), q('t90', 90), q('t95', 95),
];
const tightEvidence = new Map([['t50', { users: 2, passUsers: 0, attempts: 2, passed: 0, examAttempts: 0 }]]);
const tightPlan = planCalibration(tight, tightEvidence);
assert.equal(tightPlan.changes.length, 0, '会破坏均衡的调整必须被拒绝');
assert.ok(tightPlan.rows.some(r => r.id === 't50' && r.reason === '受均衡约束未调整'));

/* ⑤ 当前题库本身满足约束 */
const questions = JSON.parse(readFileSync(new URL('../data/questions.json', import.meta.url), 'utf8'));
for (const item of questions) {
  assert.ok(validDifficulty(item.difficulty), '难度越界 ' + item.id);
  assert.equal(item.level, levelOf(item.difficulty), '档位不一致 ' + item.id);
}
const anchors = Object.fromEntries(ANCHOR_IDS.map(id => [id, questions.find(item => item.id === id)?.difficulty]));
assert.deepEqual(anchors, { gr11: 60, mat11: 63, adv11: 66, gd11: 70 });
assert.deepEqual(verifyCalibration(questions, { expectedAnchors: anchors }), [], '当前题库应满足均衡约束与基准题约定');

console.log('难度校准回归通过：证据 4 项、收缩 3 项、约束 5 项');
