/**
 * 组卷引擎的进阶能力。
 *
 * 验五件事，每件都是「不做的话学生能感觉到」的：
 *   ① 专题均衡 —— 别一套卷子全来自同一个专题
 *   ② 近期去重 —— 刚做完的题别立刻又出
 *   ③ 难度曲线 —— gradient 单调递增、wave 中间见顶
 *   ④ 耗时估算 —— 按难度经验值累加
 *   ⑤ 单题替换 —— 换掉的那道不重复、难度对得上
 *
 * 不起服务，直接 import paper.js 跑纯函数，几秒出结果。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const paper = await import(
  'file://' + path.join(ROOT, 'server', 'paper.js').replace(/\\/g, '/') + '?t=' + Date.now()
);

const raw = JSON.parse(fs.readFileSync('data/questions.json', 'utf8'));
const questions = Array.isArray(raw) ? raw : raw.questions;
const byId = new Map(questions.map(q => [q.id, q]));

const LEVEL_ORDER = { 简单: 0, 中等: 1, 困难: 2 };
const out = {};

/*
 * 造一个「学过所有专题」的学生。
 *
 * 每个专题只做 4 道 —— 必须留出新题。
 * 一开始我取前 60 道当「做过」，结果这些题覆盖的专题里
 * 剩下的题一道都没有，fresh 恒为 0，自测卷的 40/60 根本没法成立。
 * 那是测试数据的问题，不是引擎的问题。
 */
const seenIds = new Set();
{
  const perTopic = new Map();
  for (const q of questions) {
    const n = perTopic.get(q.topic) || 0;
    if (n < 4) {
      seenIds.add(q.id);
      perTopic.set(q.topic, n + 1);
    }
  }
}

/* ① 专题均衡 */
{
  const r = paper.buildPaper({ questions, seenIds, size: 10, seed: 42 });
  const t = {};
  for (const id of r.questionIds) {
    const q = byId.get(id);
    if (q) t[q.topic] = (t[q.topic] || 0) + 1;
  }
  out.balance = {
    topics: t,
    coverage: Object.keys(t).length,
    maxPerTopic: Math.max(...Object.values(t), 0),
  };
}

/* ② 近期去重：把最近 20 道标记为近期，看还能不能避开 */
{
  const recent = new Set(questions.slice(0, 20).map(q => q.id));
  const r = paper.buildPaper({ questions, seenIds, size: 10, recentIds: recent, seed: 7 });
  out.recent = {
    used: r.questionIds.filter(id => recent.has(id)).length,
    recentUsedStat: r.stats.recentUsed,
    total: r.questionIds.length,
  };
}

/* ③ 难度曲线 */
{
  const g = paper.buildPaper({ questions, seenIds, size: 10, curve: 'gradient', seed: 3 });
  const gRanks = g.questionIds.map(id => LEVEL_ORDER[byId.get(id)?.level] ?? 1);
  const monotonic = gRanks.every((v, i) => i === 0 || gRanks[i - 1] <= v);

  const w = paper.buildPaper({ questions, seenIds, size: 10, curve: 'wave', seed: 5 });
  const wLevels = w.questionIds.map(id => byId.get(id)?.level);
  const hardIdx = wLevels.reduce((acc, lv, i) => (lv === '困难' ? acc.concat(i) : acc), []);
  const easyIdx = wLevels.reduce((acc, lv, i) => (lv === '简单' ? acc.concat(i) : acc), []);

  out.curve = {
    gradientLevels: g.questionIds.map(id => byId.get(id)?.level),
    gradientMonotonic: monotonic,
    waveLevels: wLevels,
    /* wave 的简单题应该分布在两端，不该全挤在开头 */
    waveEasySpread: easyIdx.length >= 2
      ? (easyIdx.some(i => i < wLevels.length / 2) && easyIdx.some(i => i >= wLevels.length / 2))
      : true,
    waveHasHard: hardIdx.length > 0,
  };
}

/* ④ 耗时估算 */
{
  const r = paper.buildPaper({ questions, seenIds, size: 10, seed: 11 });
  const manual = r.questionIds
    .map(id => byId.get(id)?.level)
    .reduce((s, lv) => s + ({ 简单: 5, 中等: 10, 困难: 20 }[lv] || 0), 0);
  out.estimate = { stat: r.stats.estimatedMinutes, manual, match: r.stats.estimatedMinutes === manual };
}

/* ⑤ 单题替换 */
{
  const base = paper.buildPaper({ questions, seenIds, size: 8, seed: 21 });
  const targetId = base.questionIds[0];
  const target = byId.get(targetId);

  const r = paper.replaceQuestion({ questions, currentIds: base.questionIds, targetId, seed: 22 });
  const got = byId.get(r.questionIds[0]);

  out.replace = {
    ok: !!r.replaced,
    from: r.replaced?.from,
    to: r.replaced?.to,
    sameLength: r.questionIds.length === base.questionIds.length,
    /* 位置不变：换的是第 0 道，新题也应该在第 0 道 */
    positionKept: r.questionIds[0] === r.replaced?.to,
    noDuplicate: new Set(r.questionIds).size === r.questionIds.length,
    notStillThere: !r.questionIds.includes(targetId),
    /* 同专题同难度优先，至少难度要对得上 */
    sameLevel: got?.level === target?.level,
    sameTopic: got?.topic === target?.topic,
  };
}

/* ⑥ 两套引擎的「同」与「不同」 */

/*
 * 用户的要求是：两者都用组卷引擎，但**规则不同**，别混在一起。
 *
 * 相同点（共用底层能力）：
 *   · 只从学过的专题出题
 *   · 专题均衡，不偏科
 *   · 避开刚做过的题
 *
 * 不同点（各自的产品定位）：
 *   自测卷  10 题、难度 3:4:3、40% 做过 + 60% 新题、打散
 *   真题卷   6 题、难度 2:2:2、不区分做过没做过、由易到难
 */
{
  const auto = paper.buildPaper({ questions, seenIds, size: 10, seed: 77 });
  const mock = paper.buildMockPaper({ questions, seenIds, size: 6, seed: 77 });

  const aLevels = auto.questionIds.map(id => byId.get(id)?.level);
  const mLevels = mock.questionIds.map(id => byId.get(id)?.level);

  const aTopics = new Set(auto.questionIds.map(id => byId.get(id)?.topic));
  const mTopics = new Set(mock.questionIds.map(id => byId.get(id)?.topic));

  const mRanks = mLevels.map(l => LEVEL_ORDER[l] ?? 1);
  const aRanks = aLevels.map(l => LEVEL_ORDER[l] ?? 1);

  out.twoEngines = {
    autoSize: auto.questionIds.length,
    mockSize: mock.questionIds.length,
    autoLevels: aLevels,
    mockLevels: mLevels,
    autoTopics: aTopics.size,
    mockTopics: mTopics.size,
    autoSeen: auto.stats.seen,
    autoFresh: auto.stats.fresh,
    mockByLevel: mock.stats.byLevel,

    /* 自测卷必须两种都有；真题卷不做这个承诺 */
    autoHasBoth: auto.stats.seen > 0 && auto.stats.fresh > 0,
    /* 真题卷由易到难；自测卷打散所以通常不是单调的 */
    mockMonotonic: mRanks.every((v, i) => i === 0 || mRanks[i - 1] <= v),
    autoUsuallyNotMonotonic: !aRanks.every((v, i) => i === 0 || aRanks[i - 1] <= v),

    /* 真题卷的 2/2/2 形状 */
    mockShape: ['简单', '中等', '困难'].every(k => (mock.stats.byLevel?.[k] || 0) === 2),
  };
}

/* ⑦ 薄弱专题加权 */

/*
 * 造一个「basics 很弱、strings 很强」的学生：
 *   basics  做了 10 次错 10 次，而且 30 天没碰   → 权重 1 + 2 + 1 = 4
 *   strings 做了 10 次全对，昨天刚做过            → 权重 1
 *
 * 组出来的卷子里 basics 应该明显多于 strings。
 *
 * 注意这是「概率倾斜」而不是「配额硬性分配」：
 * 权重 4 对 1 不等于 4:1 的道数，因为 pickBalanced 用的是
 * 「已取/权重 最小优先」，会平滑地把比值往回拉。
 */
{
  const now = Date.now();
  const topicStats = {
    basics: { attempts: 10, failed: 10, lastTs: now - 30 * 86400000 },
    strings: { attempts: 10, failed: 0, lastTs: now - 86400000 },
  };

  const r = paper.buildPaper({ questions, seenIds, size: 10, topicStats, seed: 99 });

  const cnt = {};
  for (const id of r.questionIds) {
    const t = byId.get(id)?.topic;
    if (t) cnt[t] = (cnt[t] || 0) + 1;
  }

  out.weighting = {
    byTopic: cnt,
    weak: cnt.basics || 0,
    strong: cnt.strings || 0,
  };
}

/* ⑧ 真题卷在题库充足时的形状 */

/*
 * check-paper-modes.js 那边走真实 API，学生只做过 basics，
 * 六道题全是简单题（那是正确降级）。但「正常情况」长什么样没验过。
 *
 * 这里直接给全库 + 全专题，确认 6 题确实是 2/2/2 且由易到难。
 */
{
  const allTopics = [...new Set(questions.map(q => q.topic))];
  const rich = paper.buildMockPaper({
    questions,
    seenIds,
    size: 6,
    topics: allTopics,
    seed: 123,
  });

  const levels = rich.questionIds.map(id => byId.get(id)?.level);
  const ranks = levels.map(l => LEVEL_ORDER[l] ?? 1);

  out.mockRich = {
    levels,
    byLevel: rich.stats.byLevel,
    monotonic: ranks.every((v, i) => i === 0 || ranks[i - 1] <= v),
    isTwoEach: ['简单', '中等', '困难'].every(k => (rich.stats.byLevel?.[k] || 0) === 2),
    warnings: rich.warnings,
  };
}

/* ⑨ 题池不足时不崩 */
{
  const tiny = questions.filter(q => q.topic === 'basics').slice(0, 3);
  const r = paper.buildPaper({ questions: tiny, seenIds: new Set(), size: 10, seed: 1 });
  out.tiny = {
    got: r.questionIds.length,
    hasWarning: Array.isArray(r.warnings) && r.warnings.length > 0,
  };
}

out.verdict = {
  /* 均衡：10 道题至少覆盖 5 个专题，且单一专题不超过 3 道 */
  topicBalanced: out.balance.coverage >= 5 && out.balance.maxPerTopic <= 3,

  /* 近期去重：近期题最多出现 2 道（题池够大时应该更少） */
  avoidsRecent: out.recent.used <= 2,

  gradientMonotonic: out.curve.gradientMonotonic === true,
  waveShape: out.curve.waveHasHard && out.curve.waveEasySpread,

  estimateCorrect: out.estimate.match === true,

  replaceWorks: out.replace.ok
    && out.replace.sameLength
    && out.replace.positionKept
    && out.replace.noDuplicate
    && out.replace.notStillThere
    && out.replace.sameLevel,

  tinyNoCrash: out.tiny.got === 3 && out.tiny.hasWarning,

  /* 两者共用底层：都不偏科 */
  bothBalanced: out.twoEngines.autoTopics >= 4 && out.twoEngines.mockTopics >= 3,

  /* 各自守住自己的规则 */
  /* 弱项倾斜：basics 的题应当多于 strings */
  weakWeighted: out.weighting.weak > out.weighting.strong,

  autoRule: out.twoEngines.autoSize === 10 && out.twoEngines.autoHasBoth,
  mockRule: out.twoEngines.mockSize === 6
    && out.twoEngines.mockMonotonic
    && out.twoEngines.mockShape,

  /* 题库充足时：6 题 = 2 简单 + 2 中等 + 2 困难，且由易到难 */
  mockShapeWhenRich: out.mockRich.isTwoEach === true
    && out.mockRich.monotonic === true
    && (out.mockRich.warnings || []).length === 0,
};

out.verdict.allOk = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allOk) process.exitCode = 1;
