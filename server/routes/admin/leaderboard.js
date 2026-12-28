/**
 * 由 server/index.js 的 handleApi 按领域拆分而来。
 * 路由匹配顺序、错误文案、状态码与响应封装保持与拆分前一致；共享依赖经 $ctx 注入。
 */
export function createAdminLeaderboardRoutes($ctx) {
  const { buildLeaderboard, loadQuestions, listClasses, sendJson } = $ctx;
  return async function adminLeaderboardRoutes(req, res, url, parts, route, method, action) {
    {

  /*
   * 排行榜（旧入口）。
   *
   * 原来这里有一套独立实现，只按「通过题数」排 —— 和 /api/leaderboard
   * 的加权总分口径完全不一样，同一个用户在两处会看到不同名次。
   *
   * 现在统一转调新实现：入口保留（可能有外部脚本还在用），
   * 但数据源只有一个，不会再出现「两个榜单两种名次」。
   */
  if (action === 'leaderboard' && method === 'GET') {
    const classId = url.searchParams.get('classId') || '';
    const board = await buildLeaderboard({ classId, adminAll: true });
    const classes = (await listClasses()).map(({id,name}) => ({id,name}));
    const all = await loadQuestions();

    const rows = board.rows.map(r => ({
      rank: r.rank,
      /* 展示用昵称；username 保留给需要认账号的调用方 */
      nickname: r.nickname,
      username: r.username,
      role: r.role,
      solved: r.solvedCount,
      submissions: r.attempts,
      lastAt: r.lastAt,
      userId: r.userId,
      /* 新口径的几个分项，老调用方取不到时忽略即可 */
      total: r.total,
      practiceScore: r.practiceScore,
      activeScore: r.activeScore,
      examScore: r.examScore,
    }));

    return sendJson(res, 200, {
      rows,
      questionTotal: all.length, classes,
      scoring: board.scoring,
    });
  }
    }
  };
}
