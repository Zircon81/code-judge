/**
 * 难度校准：用真实提交的通过情况，对人工难度做「小步、可复核」的修正。
 *
 * 证据来自练习/自测提交与考试作答。按「考生」去重统计通过人数：
 * 同一考生多次提交只记一次（有过任意一次全部通过即算通过），
 * 因为反复尝试本身就是学习过程的一部分。
 *
 * 方法：Beta 收缩。
 *   p_prior = 1 - difficulty/100            （现有难度隐含的通过率）
 *   p_post  = (passUsers + w * p_prior) / (users + w)
 *   d_imp   = round(100 * (1 - p_post))
 *   新难度  = clamp(d_imp, difficulty - maxShift, difficulty + maxShift)
 *
 * 约束：
 *   - 证据不足（考生 < minUsers 且 作答 < minAttempts）不改，保持人工评估；
 *   - 基准题（gr11 / mat11 / adv11 / gd11）固定不动；
 *   - 结果须保持专题难度均衡：相邻难度差 ≤ maxGap、四个难度段每段 ≥ minBand 题
 *     （与 tools/check-balance.js 的口径一致），否则放弃该题调整。
 */
import { levelOf, validDifficulty } from './difficulty.js';

export const ANCHOR_IDS = ['gr11', 'mat11', 'adv11', 'gd11'];

export const DEFAULT_OPTIONS = {
  maxShift: 4,      // 单次校准最多移动的分数
  priorWeight: 2,   // 先验权重（伪考生数）
  minUsers: 2,      // 至少多少名去重考生
  minAttempts: 5,   // 或至少这么多次作答
  maxGap: 10,       // 专题内相邻难度差上限
  minBand: 2,       // 专题内每个难度段下限
};

const band = score => (score < 40 ? 0 : score < 60 ? 1 : score <= 70 ? 2 : 3);

/** 把提交记录与考试作答汇总成每题证据。 */
export function collectEvidence(submissions = [], exams = []) {
  const map = new Map();
  const entry = qid => {
    let e = map.get(qid);
    if (!e) {
      e = { users: new Map(), attempts: 0, passed: 0, examAttempts: 0 };
      map.set(qid, e);
    }
    return e;
  };
  for (const s of submissions || []) {
    if (!s?.questionId || !s.userId) continue;
    const e = entry(s.questionId);
    const ok = s.all === true;
    e.users.set(s.userId, (e.users.get(s.userId) || false) || ok);
    e.attempts++;
    if (ok) e.passed++;
  }
  for (const exam of exams || []) {
    for (const [uid, answers] of Object.entries(exam?.answers || {})) {
      if (!uid || !answers) continue;
      for (const [qid, answer] of Object.entries(answers)) {
        if (!answer || typeof answer.all !== 'boolean') continue;
        const e = entry(qid);
        e.users.set(uid, (e.users.get(uid) || false) || answer.all);
        e.attempts++;
        e.examAttempts++;
        if (answer.all) e.passed++;
      }
    }
  }
  const out = new Map();
  for (const [qid, e] of map) {
    const passUsers = [...e.users.values()].filter(Boolean).length;
    out.set(qid, {
      users: e.users.size,
      passUsers,
      attempts: e.attempts,
      passed: e.passed,
      examAttempts: e.examAttempts,
    });
  }
  return out;
}

/** 单题统计；无证据时返回零值。 */
export function statsOf(evidence, options = {}) {
  const o = { ...DEFAULT_OPTIONS, ...options };
  const e = evidence || { users: 0, passUsers: 0, attempts: 0, passed: 0, examAttempts: 0 };
  return {
    ...e,
    sufficient: e.users >= o.minUsers || e.attempts >= o.minAttempts,
  };
}

/** 按通过率给出单题的建议难度（尚未检查均衡约束）。 */
export function candidateFor(question, stats, options = {}) {
  const o = { ...DEFAULT_OPTIONS, ...options };
  const from = question.difficulty;
  const priorPass = 1 - from / 100;
  const smoothed = (stats.passUsers + o.priorWeight * priorPass) / (stats.users + o.priorWeight);
  const implied = Math.round(100 * (1 - smoothed));
  const to = Math.max(1, Math.min(100, Math.max(from - o.maxShift, Math.min(from + o.maxShift, implied))));
  return { from, to, delta: to - from, implied };
}

function topicScores(questions, overrides) {
  const groups = new Map();
  for (const q of questions) {
    const score = overrides.has(q.id) ? overrides.get(q.id) : q.difficulty;
    if (!groups.has(q.topic)) groups.set(q.topic, []);
    groups.get(q.topic).push(score);
  }
  for (const scores of groups.values()) scores.sort((a, b) => a - b);
  return groups;
}

function balanced(scores, { maxGap, minBand }) {
  const counts = [0, 0, 0, 0];
  for (let i = 0; i < scores.length; i++) {
    counts[band(scores[i])]++;
    if (i && scores[i] - scores[i - 1] > maxGap) return false;
  }
  return counts.every(count => count >= minBand);
}

/**
 * 生成校准计划（纯函数，不写盘）。
 * 返回 rows（每题一行：含未调整原因）、changes（实际会改的题）。
 */
export function planCalibration(questions, evidence, options = {}) {
  const o = { ...DEFAULT_OPTIONS, ...options };
  const anchors = new Set(o.anchors || ANCHOR_IDS);
  const rows = [];
  const proposals = [];

  for (const q of questions) {
    if (!validDifficulty(q.difficulty)) throw Error('难度越界 ' + q.id);
    const stats = statsOf(evidence.get(q.id), o);
    const base = { id: q.id, title: q.title, topic: q.topic, from: q.difficulty, ...stats };
    if (anchors.has(q.id)) {
      if (stats.attempts) rows.push({ ...base, to: q.difficulty, delta: 0, reason: '基准题固定' });
      continue;
    }
    if (!stats.sufficient) {
      if (stats.attempts) rows.push({ ...base, to: q.difficulty, delta: 0, reason: '证据不足' });
      continue;
    }
    const cand = candidateFor(q, stats, o);
    if (cand.to === q.difficulty) {
      rows.push({ ...base, to: cand.to, delta: 0, implied: cand.implied, reason: '与先验一致' });
      continue;
    }
    proposals.push({ q, base, cand });
  }

  // 证据更强（考生更多、作答更多）的先接受，让约束竞争有确定顺序。
  proposals.sort((a, b) => b.base.users - a.base.users || b.base.attempts - a.base.attempts || Math.abs(b.cand.delta) - Math.abs(a.cand.delta));

  const overrides = new Map();
  const changes = [];
  for (const { q, base, cand } of proposals) {
    const pending = new Map(overrides);
    pending.set(q.id, cand.to);
    const scores = topicScores(questions, pending).get(q.topic);
    if (!balanced(scores, o)) {
      rows.push({ ...base, to: q.difficulty, delta: 0, implied: cand.implied, reason: '受均衡约束未调整' });
      continue;
    }
    overrides.set(q.id, cand.to);
    const row = { ...base, to: cand.to, delta: cand.delta, implied: cand.implied, reason: '通过率校准' };
    rows.push(row);
    changes.push(row);
  }

  rows.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || b.attempts - a.attempts);
  return { options: o, rows, changes, evidenceQuestions: evidence.size };
}

/** 校准后校验（与 check-balance / check-difficulty 的口径保持一致）。 */
export function verifyCalibration(questions, options = {}) {
  const o = { ...DEFAULT_OPTIONS, ...options };
  const groups = topicScores(questions, new Map());
  const problems = [];
  for (const [topic, scores] of groups) {
    for (let i = 1; i < scores.length; i++) {
      if (scores[i] - scores[i - 1] > o.maxGap) problems.push(`${topic} 相邻难度差 ${scores[i] - scores[i - 1]} > ${o.maxGap}`);
    }
    const counts = [0, 0, 0, 0];
    for (const s of scores) counts[band(s)]++;
    if (counts.some(count => count < o.minBand)) problems.push(`${topic} 存在少于 ${o.minBand} 题的难度段`);
  }
  for (const q of questions) {
    if (!validDifficulty(q.difficulty)) problems.push(`${q.id} 难度越界`);
    if (q.level !== levelOf(q.difficulty)) problems.push(`${q.id} 档位与难度不一致`);
  }
  const anchors = new Set(options.anchors || ANCHOR_IDS);
  const expected = options.expectedAnchors || {};
  for (const id of anchors) {
    const q = questions.find(item => item.id === id);
    if (q && expected[id] !== undefined && q.difficulty !== expected[id]) problems.push(`基准题 ${id} 难度被改动`);
  }
  return problems;
}
