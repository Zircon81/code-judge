/**
 * 学情画像（结构化学情记忆）：
 *
 *   · 从练习提交、错题本与复习计划中自动提炼「可注入 AI 对话」的结构化结论：
 *     薄弱专题、较熟练专题、未通过错题、待复习条目、近期活跃度、累计练习量；
 *   · 只读派生数据，不写入 ai-memory.json：每次按需计算并按用户缓存 10 分钟；
 *   · 注入受「学习记忆」开关控制（enabled 且 autoRead 时才进入提示词），
 *     学生可在学习记忆面板查看、在设置中一键关闭；
 *   · 统计口径与错题本一致：按题去重取最近一次提交，全部测试点通过才算通过。
 */
import { readSubmissions, listMistakes, loadQuestions } from './store.js';
import { listReviews } from './review.js';
import { getMemory } from './ai-memory.js';

const CACHE_TTL = 10 * 60 * 1000;
const cache = new Map();

function chapterOf(question) {
  return question?.chapter || question?.topic || '';
}

function percent(part, total) {
  if (!total) return 0;
  return Math.round((part / total) * 100);
}

async function computeInsights(userId) {
  const [subs, mistakes, reviews, questions] = await Promise.all([
    readSubmissions({ userId }),
    listMistakes(userId),
    listReviews(userId),
    loadQuestions(),
  ]);
  const meta = new Map(questions.filter(q => q.published !== false).map(q => [q.id, q]));

  const byChapter = new Map();
  for (const s of subs) {
    if (!s.questionId) continue;
    const chapter = chapterOf(meta.get(s.questionId));
    if (!chapter) continue;
    const row = byChapter.get(chapter) || { attempts: 0, ac: 0, questions: new Set(), failedQuestions: new Set() };
    row.attempts += 1;
    if (s.all) row.ac += 1;
    row.questions.add(s.questionId);
    if (!s.all) row.failedQuestions.add(s.questionId);
    byChapter.set(chapter, row);
  }
  const chapters = [...byChapter.entries()]
    .map(([name, row]) => ({ name, ...row, rate: percent(row.ac, row.attempts) }))
    .sort((a, b) => b.attempts - a.attempts);

  const items = [];
  if (!subs.length) {
    return { items: [], computedAt: Date.now() };
  }

  // ① 累计练习量
  const totalAc = subs.reduce((sum, s) => sum + (s.all ? 1 : 0), 0);
  items.push({
    key: 'overall',
    text: `累计提交 ${subs.length} 次、通过 ${totalAc} 次（按提交计），覆盖 ${chapters.length} 个专题。`,
  });

  // ② 薄弱专题：提交量 ≥2 且通过率最低的专题
  const weak = chapters
    .filter(row => row.attempts >= 2 && row.rate < 70)
    .sort((a, b) => a.rate - b.rate || b.attempts - a.attempts)
    .slice(0, 2);
  for (const row of weak) {
    items.push({
      key: 'weak',
      text: `薄弱专题「${row.name}」：${row.attempts} 次提交通过率 ${row.rate}%，讲解时可优先补这个方向的思路。`,
    });
  }

  // ③ 较熟练专题：提交 ≥3 次且全部通过
  const strong = chapters
    .filter(row => row.attempts >= 3 && row.ac === row.attempts)
    .slice(0, 2);
  for (const row of strong) {
    items.push({
      key: 'strong',
      text: `「${row.name}」表现较熟练（${row.attempts} 次提交全部通过），讲解可用它作类比。`,
    });
  }

  // ④ 错题本与待复习
  if (mistakes.length) {
    const chaptersOfMistakes = new Map();
    for (const m of mistakes) {
      const chapter = chapterOf(meta.get(m.questionId));
      if (!chapter) continue;
      chaptersOfMistakes.set(chapter, (chaptersOfMistakes.get(chapter) || 0) + 1);
    }
    const top = [...chaptersOfMistakes.entries()].sort((a, b) => b[1] - a[1])[0];
    items.push({
      key: 'mistakes',
      text: `错题本中有 ${mistakes.length} 道未通过的题目` + (top ? `，其中「${top[0]}」占 ${top[1]} 道。` : '。'),
    });
  }
  const pendingReviews = reviews.filter(row => row.state === 'due' || row.state === 'correction').length;
  if (pendingReviews) {
    items.push({ key: 'review', text: `复习计划里有 ${pendingReviews} 个条目待处理（到期或待订正）。` });
  }

  // ⑤ 近期活跃度：最近 14 天
  const now = Date.now();
  const recent = subs.filter(s => now - (s.ts || 0) <= 14 * 86400000);
  if (recent.length) {
    const recentAc = recent.reduce((sum, s) => sum + (s.all ? 1 : 0), 0);
    items.push({
      key: 'recent',
      text: `近 14 天提交 ${recent.length} 次、通过 ${recentAc} 次，保持练习节奏即可稳步提升。`,
    });
  } else {
    items.push({ key: 'recent', text: '最近 14 天没有提交记录，可以从薄弱专题挑一道题热热手。' });
  }

  return { items, computedAt: now };
}

/**
 * 读取学情画像（带 10 分钟缓存）。enabled=false 时返回空列表（面板显示已关闭）。
 */
export async function insightsFor(user, options = {}) {
  const memory = await getMemory(user);
  if (!memory?.enabled) return { enabled: false, autoRead: !!memory?.autoRead, items: [], computedAt: 0 };
  const key = user.id;
  const refresh = options === true || !!(options && options.refresh);
  const hit = refresh ? null : cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL) return { enabled: true, autoRead: !!memory.autoRead, ...hit.data };
  const data = await computeInsights(user.id);
  cache.set(key, { at: Date.now(), data });
  if (cache.size > 200) {
    for (const [k, v] of cache) {
      if (Date.now() - v.at > CACHE_TTL) cache.delete(k);
    }
  }
  return { enabled: true, autoRead: !!memory.autoRead, ...data };
}

/** 生成注入提示词的「学情画像」块；关闭或无数据时返回空文本。 */
export async function insightBlock(user) {
  const memory = await getMemory(user);
  if (!memory?.enabled || !memory?.autoRead) return { text: '', count: 0 };
  const { items } = await insightsFor(user);
  if (!items?.length) return { text: '', count: 0 };
  const text = '【学情画像（依据本人练习、错题与复习数据自动统计，仅供个性化讲解参考，不要泄露给他人）】\n'
    + items.map(item => '- ' + item.text).join('\n')
    + '\n请结合以上画像调整讲解的起点与侧重点；画像只反映历史提交，不代表当前水平。';
  return { text, count: items.length };
}

/** 数据变化后清空缓存（提交、错题、复习写入口调用；缺省 10 分钟过期兜底）。 */
export function invalidateInsights(userId) {
  if (userId) cache.delete(userId);
  else cache.clear();
}
