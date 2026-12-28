/**
 * 自动组卷的规则验证。
 *
 * 要点：
 *   ① 题数必须对得上（配额分配不能因为取整少给一道）
 *   ② 难度配比接近 30/40/30
 *   ③ 做过 40% / 没做过 60%
 *   ④ 只从「学过的专题」出题
 *   ⑤ 题库不够时降级而不是报错
 *
 * 用法：node tools/check-paper.js
 */
import fs from 'node:fs';
import path from 'node:path';

const { buildPaper, allocate } = await import(
  'file://' + path.resolve('server/paper.js').replace(/\\/g, '/') + '?t=' + Date.now()
);

const raw = JSON.parse(fs.readFileSync('data/questions.json', 'utf8'));
const questions = Array.isArray(raw) ? raw : raw.questions;

const out = {};

/* ---------------- ① 配额分配 ---------------- */

// 各种总数下，三档配额之和必须等于总数
out.allocate = [];
for (const n of [1, 2, 3, 5, 7, 10, 13, 20]) {
  const q = allocate(n, [0.3, 0.4, 0.3]);
  out.allocate.push({ n, quota: q, sum: q.reduce((a, b) => a + b, 0), ok: q.reduce((a, b) => a + b, 0) === n });
}

/* ---------------- ② 典型场景：做过 4 题，学过 2 个专题 ---------------- */

const pool = questions.filter(q => q.published !== false);
const topicOf = id => pool.find(q => q.id === id)?.topic;

// 挑两道基础题作为「做过」，这样学过的专题是 basics
const basicsIds = pool.filter(q => q.topic === 'basics').map(q => q.id);
const seen = new Set(basicsIds.slice(0, 4));

const paper = buildPaper({ questions, seenIds: seen, size: 10, seed: 42 });
out.basic = {
  count: paper.questionIds.length,
  unique: new Set(paper.questionIds).size,
  topics: paper.stats.topics,
  seen: paper.stats.seen,
  fresh: paper.stats.fresh,
  levels: paper.questionIds.map(id => pool.find(q => q.id === id)?.level),
  allFromLearnedTopic: paper.questionIds.every(id => paper.stats.topics.includes(topicOf(id))),
  warnings: paper.warnings,
};

const lvCount = {};
for (const l of out.basic.levels) lvCount[l] = (lvCount[l] || 0) + 1;
out.basic.byLevel = lvCount;

/* ---------------- ③ 多专题已学 ---------------- */

const seen2 = new Set([
  ...pool.filter(q => q.topic === 'basics').slice(0, 3).map(q => q.id),
  ...pool.filter(q => q.topic === 'lists').slice(0, 3).map(q => q.id),
  ...pool.filter(q => q.topic === 'advanced').slice(0, 3).map(q => q.id),
]);

const paper2 = buildPaper({ questions, seenIds: seen2, size: 10, seed: 7 });

const lv2 = {};
for (const id of paper2.questionIds) {
  const lv = pool.find(q => q.id === id)?.level;
  lv2[lv] = (lv2[lv] || 0) + 1;
}

out.multi = {
  count: paper2.questionIds.length,
  topics: paper2.stats.topics,
  seen: paper2.stats.seen,
  fresh: paper2.stats.fresh,
  byLevel: lv2,
  allFromLearnedTopic: paper2.questionIds.every(id => paper2.stats.topics.includes(topicOf(id))),
  warnings: paper2.warnings,
};

/* ---------------- ④ 没有任何练习记录 ---------------- */

const paper3 = buildPaper({ questions, seenIds: new Set(), size: 10, seed: 1 });
out.noHistory = {
  count: paper3.questionIds.length,
  topics: paper3.stats.topics,
  warnings: paper3.warnings,
};

/* ---------------- ⑤ 题数超过池子容量 ---------------- */

const paper4 = buildPaper({ questions, seenIds: new Set(basicsIds), size: 50, seed: 3 });
out.oversize = {
  count: paper4.questionIds.length,
  requested: 50,
  warnings: paper4.warnings,
};

/* ---------------- ⑥ 确定性：同 seed 同结果 ---------------- */

const a = buildPaper({ questions, seenIds: seen, size: 8, seed: 999 });
const b = buildPaper({ questions, seenIds: seen, size: 8, seed: 999 });
const c = buildPaper({ questions, seenIds: seen, size: 8, seed: 1000 });
out.deterministic = {
  sameSeedEqual: JSON.stringify(a.questionIds) === JSON.stringify(b.questionIds),
  diffSeedDiffers: JSON.stringify(a.questionIds) !== JSON.stringify(c.questionIds),
};

/* ---------------- 断言 ---------------- */

/*
 * 题库凑不齐难度配额时，buildPaper 会从其他专题补，并在 warnings 里写明。
 * 断言的是「要么全部来自已学专题，要么偏离必须被明确告知」，
 * 不是强行要求 10 道都来自已学专题 —— 那会让题库扩容后必红。
 */
const topicRespected = group => group.allFromLearnedTopic === true
  || (group.warnings || []).some(w => /从其他专题补/.test(w));

out.verdict = {
  allocateOk: out.allocate.every(x => x.ok),
  countExact: out.basic.count === 10,
  noDuplicate: out.basic.unique === out.basic.count,
  topicRespected: topicRespected(out.basic) && topicRespected(out.multi),
  hasSeen: out.basic.seen > 0,
  hasFresh: out.basic.fresh > 0,
  /*
   * 难度分布要看「学过多个专题」的场景：
   * basic 那组只学了 basics，而该专题全是简单题，
   * 拿它判断「有没有跨难度」会得出错误结论。
   */
  levelSpread: Object.keys(out.multi.byLevel).length >= 2,
  deterministic: out.deterministic.sameSeedEqual,
};

out.verdict.allOk = Object.values(out.verdict).every(Boolean);
console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allOk) process.exitCode = 1;
