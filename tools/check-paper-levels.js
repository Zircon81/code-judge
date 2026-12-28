/**
 * 组卷的难度梯度。
 *
 * 之前学生只练过「基础语法」时，真题卷和自测卷清一色简单题 ——
 * 因为题库里 basics / strings / lists / functions 四个专题
 * 各 10 道、全是简单，而组卷只从「学过的专题」里抽。
 *
 * 修法：
 *   · 真题卷不限专题（模拟真实考试就该覆盖全部考点）
 *   · 自测卷保留「学过的优先」，但某档不够时从其它专题借
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = process.cwd();
const { buildPaper, buildMockPaper } = await import(
  pathToFileURL(path.join(ROOT, 'server', 'paper.js')).href
);

const bank = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'questions.json'), 'utf8'));
const list = Array.isArray(bank) ? bank : bank.questions;
const byId = new Map(list.map(q => [q.id, q]));

const levels = ids => ids.map(id => byId.get(id)?.level).filter(Boolean);
const kinds = ids => [...new Set(levels(ids))];

/* 只练过 basics 的学生 —— 这正是触发 bug 的场景 */
const basicsSeen = new Set(
  list.filter(q => q.topic === 'basics').slice(0, 3).map(q => q.id),
);

const mock = buildMockPaper({ questions: list, seenIds: basicsSeen, size: 6 });
const auto = buildPaper({ questions: list, seenIds: basicsSeen, size: 10 });
const fresh = buildPaper({ questions: list, seenIds: new Set(), size: 10 });

const mockKinds = kinds(mock.questionIds);
const autoKinds = kinds(auto.questionIds);
const freshKinds = kinds(fresh.questionIds);

/* 题库里每个难度的总量，用来判断「是不是真的难度不够」 */
const stock = {};
for (const q of list) stock[q.level] = (stock[q.level] || 0) + 1;

const out = {
  stock,
  mock: { levels: levels(mock.questionIds), kinds: mockKinds },
  auto: { levels: levels(auto.questionIds), kinds: autoKinds, warnings: auto.warnings || [] },
  fresh: { levels: levels(fresh.questionIds), kinds: freshKinds },
};

out.verdict = {
  /* 题库本身三档齐全 —— 不是数据缺失 */
  stockHasAllLevels: stock['简单'] > 0 && stock['中等'] > 0 && stock['困难'] > 0,

  /*
   * 真题卷三档齐全。
   *
   * 只验「有中等题」不够：一个只加了一道中等的实现也能过，
   * 而真题卷的形状是 2/2/2（简单/中等/困难），应该三档都有。
   */
  mockHasAllLevels: mockKinds.length === 3,

  /* 自测卷同理 */
  autoHasAllLevels: autoKinds.length === 3,

  /* 一题没做过的新学生也要能拿到有梯度的卷子 */
  freshHasAllLevels: freshKinds.length === 3,

  /*
   * 借题时要说明。
   *
   * 悄悄从「没学过的专题」抽题会让人以为学过的都会了 ——
   * 那句 warnings 是唯一的提示。
   */
  autoExplainsBorrowing: (()=>{
    const reduced=list.filter(q=>q.topic!=='basics'||q.level==='简单');
    const borrowed=buildPaper({questions:reduced,seenIds:basicsSeen,size:10});
    return borrowed.questionIds.some(id=>byId.get(id)?.topic!=='basics')&&(borrowed.warnings||[]).some(w=>/从其他专题补了/.test(w));
  })(),
};

/* 反向验证：显式指定专题时不该跨专题借 */
const scoped = buildPaper({
  questions: list,
  seenIds: basicsSeen,
  size: 8,
  topics: ['basics'],
});
const scopedTopics = [...new Set(scoped.questionIds.map(id => byId.get(id)?.topic))];
out.scoped = { topics: scopedTopics };
out.verdict.scopedStaysInTopic = scopedTopics.length === 1 && scopedTopics[0] === 'basics';

/* ---- 自定义难度 ---- */

/* 新学生 + 只练困难：基础专题题量不足时允许跨专题 */
const hardOnly = buildPaper({ questions: list, seenIds: new Set(), size: 8, levels: ['困难'] });
const hardLevels = [...new Set(levels(hardOnly.questionIds))];

/* 中 + 难两档 */
const midHard = buildPaper({ questions: list, seenIds: new Set(), size: 10, levels: ['中等', '困难'] });
const midHardLevels = [...new Set(levels(midHard.questionIds))];

/* 真题卷也接受难度限定 */
const mockHard = buildMockPaper({ questions: list, seenIds: basicsSeen, size: 4, levels: ['困难'] });

/* 构造基础专题缺少困难题的场景，避免依赖实际题库分布。 */
const scopedHard = buildPaper({
  questions: list.filter(q => q.topic !== 'basics' || q.level !== '困难'),
  seenIds: basicsSeen,
  size: 5,
  topics: ['basics'],
  levels: ['困难'],
});

out.custom = {
  hardOnly: { count: hardOnly.questionIds.length, levels: hardLevels, warnings: hardOnly.warnings || [] },
  midHard: { count: midHard.questionIds.length, levels: midHardLevels },
  mockHard: { count: mockHard.questionIds.length, levels: [...new Set(levels(mockHard.questionIds))] },
  scopedHard: { count: scopedHard.questionIds.length },
};

out.verdict = {
  ...out.verdict,

  /* 只勾困难：拿到的每一道都得是困难，且不能是 0 题 */
  customHardOnlyWorks: hardOnly.questionIds.length > 0
    && hardLevels.length === 1 && hardLevels[0] === '困难',

  /* 只勾中+难：不该混进简单题 */
  customMidHardExcludesEasy: midHard.questionIds.length > 0
    && midHardLevels.every(l => l === '中等' || l === '困难'),

  customMockRespectsLevels: mockHard.questionIds.length > 0
    && [...new Set(levels(mockHard.questionIds))].every(l => l === '困难'),

  /*
   * 指定专题时，难度限定可能筛到 0 题 —— 这是**正确**的：
   * 用户既然点名了专题，就不该偷偷从别处补。
   */
  customScopedCanBeEmpty: scopedHard.questionIds.length === 0,
  challengeTopics: ['trees', 'geometry', 'combinatorics', 'games'].every(topic => {
    const paper = buildPaper({ questions: list, seenIds: new Set(), size: 2, topics: [topic], levels: ['困难'] });
    return new Set(paper.questionIds).size === 2 && paper.questionIds.every(id => byId.get(id)?.topic === topic);
  }),
  classDesignOnly: (() => {
    const paper = buildPaper({ questions: list, seenIds: new Set(), size: 6, topics: ['classes'], levels: ['困难'] });
    return new Set(paper.questionIds).size === 6 && paper.questionIds.every(id => {
      const q = byId.get(id);
      return q.topic === 'classes' && q.level === '困难' && q.difficulty > 70;
    });
  })(),
  oopHardOnly: (() => {
    const paper = buildPaper({ questions: list, seenIds: new Set(), size: 8, topics: ['oop'], levels: ['困难'] });
    return paper.questionIds.length === 8 && paper.questionIds.every(id => {
      const q = byId.get(id);
      return q.topic === 'oop' && q.level === '困难' && q.difficulty > 75;
    });
  })(),
};

out.verdict.allOk = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allOk) process.exitCode = 1;
