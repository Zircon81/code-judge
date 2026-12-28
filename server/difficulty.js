/** 难度百分制。题库对照基准逐题校准，组卷和积分保留三档。 */
export const LEVELS = ['简单', '中等', '困难'];
export function levelOf(score) {
  return score < 40 ? '简单' : score <= 70 ? '中等' : '困难';
}

export function validDifficulty(score) {
  return Number.isInteger(score) && score >= 1 && score <= 100;
}

// 未校准的题目只给初估。样例数量、排版和题解篇幅不应改变难度。
export function evaluateDifficulty(q, pythonCode = '') {
  if (validDifficulty(q.difficulty)) {
    return { score: q.difficulty, level: levelOf(q.difficulty), calibrated: true };
  }
  const text = [q.description, q.hint, pythonCode].join('\n');
  const methods = [
    [/最小费用流|费用最大流/, 95],
    [/数位动态规划|状态压缩|强连通分量|带权并查集/, 82],
    [/单调队列|单调栈|树状数组|线段树|区间动态规划|Dijkstra/i, 76],
    [/广度优先|深度优先|\b[BD]FS\b|deque\(|并查集|前缀和.*余数|埃氏筛|背包|dp\[/i, 63],
    [/二分|前缀和|贪心|递归|双指针|bisect|heapq/, 48],
  ];
  const base = ({ '简单': 25, '中等': 50, '困难': 80 })[q.level] ?? 25;
  const score = methods.find(([pattern]) => pattern.test(text))?.[1] ?? base;
  return { score, level: levelOf(score), calibrated: false };
}
