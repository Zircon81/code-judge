/**
 * 排行榜：多维度加权求和。
 *
 * 四个维度，各自的防刷手段不一样：
 *
 *   做题分   每题取**历史最高分**求和，不是每次提交累加 ——
 *            累加的话，同一道题反复提交就能刷上去，和「掌握程度」无关。
 *
 *   通过奖励 通过题数 × 5。取「曾经全过」而非「最后一次通过」，
 *            一次做对和改到对，掌握程度没区别。
 *
 *   打卡分   有提交的不同日期数 × 2，**上限 100** ——
 *            不设上限的话，挂机脚本能把这栏刷成主要得分来源。
 *
 *   考试分   正式考试里全过的题按分值累加，**打五折并封顶 50**。
 *            同一道题在做题分里已经全额算过一次，考试再全额加
 *            等于双重计分；打折让它成为「额外奖励」而不是主得分。
 *
 * 刻意没有把「提交次数」算进去：那是活跃度不是能力，
 * 放进排行榜会鼓励无意义的反复提交。
 */
import { readSubmissions, loadQuestions } from './store.js';
import { listExams } from './exam.js';
import { listUsers } from './auth.js';
import { listClasses } from './class.js';

/** 各维度的权重与系数，集中在这里，调参不用翻代码。 */
export const SCORING = {
  /** 通过一道题给的分 */
  perSolved: 5,
  /** 每个活跃日的分 */
  perActiveDay: 2,
  /** 打卡分上限，防止挂机刷 */
  activeDayCap: 100,
  /** 考试分折扣：同一道题在做题分里已经算过 */
  examFactor: 0.5,
  /** 考试分上限：不让它喧宾夺主 */
  examCap: 50,
};

/**
 * 打卡只看最近多少天 —— 由上限反推。
 *
 * `activeDayCap / perActiveDay = 100 / 2 = 50`。
 *
 * 这样「每天打卡」正好在窗口末尾拿满 100 分，不用另外拍一个天数：
 * 改系数时窗口自动跟着变，不会出现「上限 100 但 30 天就能拿满」
 * 或者「要 200 天才能满」这种对不上的情况。
 *
 * 只算最近 50 天的原因：攒了两年的活跃天数一直累加，
 * 老用户光靠出勤就能压住新人，和当前水平无关。
 */
export const ACTIVE_WINDOW_DAYS = Math.round(
  SCORING.activeDayCap / SCORING.perActiveDay,
);

/**
 * 难度系数：做题分按它加权。
 *
 * 为什么要乘：判题分本身已经是「通过率 × 题目满分」（10~45 分），
 * 但光靠分值还不够 —— 做 10 道简单题（约 200 分）比做 2 道困难题
 * （90 分）分高，等于「数量压过质量」。乘上系数后，
 * 一道困难题满分的实际价值约等于三道简单题。
 *
 * 系数取 1 / 1.3 / 1.7 而不是 1 / 2 / 3：
 * 差距太大会让榜单只认最后那几道难题，前面的积累变得没意义。
 *
 * 用 level 而不是 difficulty（1~10 分）—— 榜单要对所有人可解释，
 * 「困难题 ×1.7」一句话说得清，「9 分题 ×1.63」说不清。
 */
export const LEVEL_FACTOR = {
  简单: 1,
  中等: 1.3,
  困难: 1.7,
};

/**
 * 某次提交属于哪一天。
 *
 * 按**提交者的本地时区**算，不是服务器时区。
 *
 * 用服务器时区的话，UTC+8 的学生凌晨 1 点做题会被算到前一天，
 * 23 点时又和第二天合并 —— 跨时区使用时活跃天数明显偏少。
 *
 * `getTimezoneOffset()` 返回「本地比 UTC 晚多少分钟」，UTC+8 是 -480，
 * 所以 `ts - offset * 60000` 才是本地时间。
 *
 * 老记录没有 tzOffset（早期版本不记），退回 0 = 服务器时区。
 *
 * @param {number} ts
 * @param {number} tzOffset
 */
export function dayKey(ts, tzOffset = 0) {
  const local = Number(ts) - (Number(tzOffset) || 0) * 60000;
  const d = new Date(local);
  if (Number.isNaN(d.getTime())) return '';

  // 用 toISOString 的日期部分，避免再手写 pad
  return d.toISOString().slice(0, 10);
}

/**
 * 算出所有用户的分数并排序。
 *
 * @param {{limit?:number, classId?:string}} [opts]
 *        classId 传了就只统计该班成员 —— 班级排行榜用。
 * @returns {Promise<{rows:Array, totalUsers:number, scoring:object, className?:string}>}
 */
export async function buildLeaderboard({ limit = 50, classId = '', adminAll = false } = {}) {
  const [subs, allUsers, exams, questions] = await Promise.all([
    readSubmissions(),
    listUsers(),
    listExams().catch(() => []),
    loadQuestions().catch(() => []),
  ]);

  /*
   * 只统计考生与管理员（保留旧行为）。
   * 教师 / 助教 / 监考员是后台员工，不应出现在学生排行榜或班级排名里。
   */
  const users = allUsers.filter(u => u.role === 'student' || u.role === 'admin');

  /** 题目分值表，考试分要用。 */
  const scoreOf = new Map(
    (Array.isArray(questions) ? questions : []).map(q => [q.id, Number(q.score) || 0]),
  );

  /** 题目难度系数表，做题分要按它加权。 */
  const factorOf = new Map(
    (Array.isArray(questions) ? questions : []).map(q => [
      q.id,
      LEVEL_FACTOR[q.level] || 1,
    ]),
  );

  const byUser = new Map();

  /*
   * 班级过滤。
   *
   * 过滤发生在**建表之前**而不是之后 —— 后过滤的话，
   * 提交记录的遍历照样跑，只是白算一轮再扔掉；
   * 先拿到成员集合，不相关的用户直接不进表，省一遍遍历。
   */
  let memberSet = null;
  let className = '';

  if (classId) {
    const cls = await listClasses().catch(() => []);
    const c = (Array.isArray(cls) ? cls : []).find(x => x.id === classId);

    if (!c) {
      return {
        rows: [],
        totalUsers: 0,
        scoring: { ...SCORING, activeWindowDays: ACTIVE_WINDOW_DAYS },
        className: '',
        notFound: true,
      };
    }

    memberSet = new Set(c.members || []);
    className = c.name;
  }

  for (const u of users) {
    /* 不在这个班的人直接不进统计表 */
    if (memberSet && !memberSet.has(u.id)) continue;

    byUser.set(u.id, {
      userId: u.id,
      username: u.username,
      /*
       * 展示用昵称。榜单上显示这个，不显示用户名 ——
       * 用户名是登录凭据，公开在榜单上等于泄露了一半凭据。
       */
      nickname: u.nickname || u.username,
      role: u.role,
      /* 每题的最高分，最后求和 */
      bestByQuestion: new Map(),
      /* 曾经全过的题 */
      solved: new Set(),
      /* 活跃日 */
      days: new Set(),
      attempts: 0,
      /* 考试里全过的题（按分值累加） */
      examScore: 0,
      examCount: 0,
    });
  }

  /*
   * 打卡窗口的起点。
   *
   * 只统计最近 ACTIVE_WINDOW_DAYS 天 —— 攒了两年的活跃天数一直累加，
   * 老用户光靠出勤就能压住新人，和当前水平无关。
   */
  const activeCutoff = Date.now() - ACTIVE_WINDOW_DAYS * 86400000;

  for (const s of subs) {
    const rec = byUser.get(s.userId);
    if (!rec) continue;   // 用户被删了，历史记录留着但不再上榜

    rec.attempts += 1;
    if (adminAll) rec.lastAt = Math.max(rec.lastAt || 0, Number(s.ts) || 0);

    if (s.ts && s.ts >= activeCutoff) {
      const k = dayKey(s.ts, s.tzOffset);
      if (k) rec.days.add(k);
    }

    const qid = s.questionId;
    if (qid) {
      const best = rec.bestByQuestion.get(qid) || 0;
      const score = Number(s.score) || 0;
      if (score > best) rec.bestByQuestion.set(qid, score);
      if (s.all) rec.solved.add(qid);
    }
  }

  /*
   * 考试分。
   *
   * exams 里每场考试的 answers 形如：
   *   { userId: { questionId: { passed, total, all, ... } } }
   *
   * 只算全过的题 —— 和判题语义保持一致：
   * 部分通过给分会让「交了个能跑的壳」也有收益。
   *
   * 只统计已结束的考试（status === 'ended'）：
   * 进行中的考试成绩还会变，提前计入会让榜单来回跳。
   */
  for (const exam of Array.isArray(exams) ? exams : []) {
    if (exam.status !== 'ended') continue;

    const answers = exam.answers || {};
    for (const [userId, perQ] of Object.entries(answers)) {
      const rec = byUser.get(userId);
      if (!rec || !perQ || typeof perQ !== 'object') continue;

      let gained = 0;
      for (const [qid, a] of Object.entries(perQ)) {
        if (!a || !a.all) continue;
        gained += scoreOf.get(qid) || 0;
      }

      if (gained > 0) {
        rec.examScore += gained;
        rec.examCount += 1;
      }
    }
  }

  const rows = [...byUser.values()].map(rec => {
    /*
     * 做题分：每题最高分 × 难度系数，再求和。
     *
     * 和「每题最高分直接相加」的区别：那道公式里，一道困难题满分（45）
     * 只抵两道简单题（20×2）。乘上 1.7 之后抵三道半，
     * 榜单才能真正反映「把难题做出来了」。
     *
     * practiceRaw 保留原始分，前端悬停能看到「其中哪些是难题挣的」。
     */
    let practiceRaw = 0;
    let weighted = 0;

    for (const [qid, v] of rec.bestByQuestion) {
      practiceRaw += v;
      weighted += Math.round(v * (factorOf.get(qid) || 1));
    }

    /*
     * 「通过一题 +5」并进做题分，不再单列。
     *
     * 单独一栏时，它纯粹按数量算 —— 通过 10 道简单题 +50，
     * 通过 3 道困难题 +15，反而奖励了刷简单题。
     * 合并之后，这一份激励仍然存在，但和难度加权混在一起，
     * 没人能靠数量把它刷成主要得分来源。
     */
    const solvedBonus = rec.solved.size * SCORING.perSolved;
    const practiceScore = weighted + solvedBonus;

    const activeDays = rec.days.size;
    const activeScore = Math.min(SCORING.activeDayCap, activeDays * SCORING.perActiveDay);

    /* 考试分打折并封顶，避免和做题分双重计分 */
    const examContribution = Math.min(
      SCORING.examCap,
      Math.round(rec.examScore * SCORING.examFactor),
    );

    return {
      userId: rec.userId,
      /** 展示名：榜单、成绩单都用这个 */
      nickname: rec.nickname,
      /* 用户名仍返回，前端用它做「我」的匹配兜底，但**不显示** */
      username: rec.username,
      role: rec.role,
      /** 做题分 = 难度加权得分 + 通过奖励，计入总分 */
      practiceScore,
      /** 未加权的原始得分之和，仅供展示对照 */
      practiceRaw,
      /** 难度加权那部分（不含通过奖励），悬停说明用 */
      weightedScore: weighted,
      solvedCount: rec.solved.size,
      /** 通过奖励的数额，**已经含在 practiceScore 里**，不要重复加 */
      solvedBonus,
      activeDays,
      activeScore,
      examRaw: rec.examScore,
      examCount: rec.examCount,
      examScore: examContribution,
      attempts: rec.attempts,
      ...(adminAll ? { lastAt:rec.lastAt || 0 } : {}),
      /*
       * 总分只加四项：做题（已含通过奖励）+ 打卡 + 考试。
       *
       * 原来这里是 `practiceScore + solvedBonus + activeScore + exam`，
       * 而 practiceScore 合并后已经包含 solvedBonus —— 通过奖励被算了两遍。
       * 表格上表现为「做题 63 + 打卡 2 = 总分 75」，多出来的 10 正好是
       * 两道题的通过奖励。测试没发现，是因为断言也按错误公式写的。
       */
      total: practiceScore + activeScore + examContribution,
    };
  });

  /*
   * 排序键：总分 → 通过题数 → 做题分 → 用户名。
   *
   * 只按总分排的话，同分的人顺序每次刷新都变，看起来像在乱跳。
   * 后面几项是稳定的次级键。
   */
  rows.sort((a, b) => (
    b.total - a.total
    || b.solvedCount - a.solvedCount
    || b.practiceScore - a.practiceScore
    /* 用昵称排，和界面上看到的一致；用户名只在内部做关联 */
    || a.nickname.localeCompare(b.nickname, 'zh-Hans-CN')
  ));

  /* 名次：同分同名次，下一名跳号（1, 1, 3 而不是 1, 1, 2） */
  let lastTotal = null;
  let lastRank = 0;
  rows.forEach((r, i) => {
    if (r.total !== lastTotal) {
      lastRank = i + 1;
      lastTotal = r.total;
    }
    r.rank = lastRank;
  });

  return {
    rows: adminAll ? rows : rows.slice(0, Math.max(1, Math.min(200, limit))),
    /* 总人数在前端用来显示「第 3 / 25 名」，切片前记下来 */
    totalUsers: rows.length,
    /* activeWindowDays 让前端能说明「只算最近多少天」 */
    scoring: { ...SCORING, activeWindowDays: ACTIVE_WINDOW_DAYS },
    /* 班级榜时带上班名，前端标题用它 */
    className,
  };
}
