/**
 * 题库质量分析。
 *
 * 用全量提交记录给每道题算一组教学指标，帮助老师找出：
 *   · 没人做的题（unattempted，可能被遗漏或太难）
 *   · 卡住大多数人的题（hard，通过率低且样本足够）
 *   · 几乎人人都会的题（easy，可作为热身或降低权重）
 * 口径：passRate 按提交次数算（通过次数 / 总提交），userPassRate 按人数算
 * （至少通过过一次的人数 / 作答人数），avgAttempts 是「通过者平均提交了几次」。
 */
import { readSubmissions } from './store.js';
import { questionCode } from '../public/js/question-codes.js';

const HARD_MIN_ATTEMPTS = 20;
const HARD_MAX_PASS_RATE = 0.2;
const EASY_MIN_ATTEMPTS = 30;
const EASY_MIN_PASS_RATE = 0.95;

function ratio(part, whole) {
  if (!whole) return 0;
  return Math.round((part / whole) * 10000) / 10000;
}

/**
 * @param {{questions?: Array, now?: number, submissions?: Array}} [options]
 *        questions 由调用方传入（已加载的题库），避免重复读盘
 */
export async function buildQuestionQuality({ questions = [], now = Date.now(), submissions = null } = {}) {
  const list = submissions || await readSubmissions({ withCode: false });
  const byQuestion = new Map();

  for (const s of list) {
    if (!s || !s.questionId) continue;
    let stat = byQuestion.get(s.questionId);
    if (!stat) {
      stat = { attempts: 0, accepted: 0, users: new Map(), lastAt: 0 };
      byQuestion.set(s.questionId, stat);
    }
    stat.attempts += 1;
    if (s.all) stat.accepted += 1;
    if ((s.ts || 0) > stat.lastAt) stat.lastAt = s.ts || 0;
    if (s.userId) {
      let user = stat.users.get(s.userId);
      if (!user) { user = { attempts: 0, solved: false }; stat.users.set(s.userId, user); }
      user.attempts += 1;
      if (s.all) user.solved = true;
    }
  }

  const rows = [];
  let totalAttempts = 0;
  let totalAccepted = 0;
  const summary = { total: 0, attempted: 0, unattempted: 0, hard: 0, easy: 0, normal: 0 };

  for (const q of questions) {
    const stat = byQuestion.get(q.id) || { attempts: 0, accepted: 0, users: new Map(), lastAt: 0 };
    let solvers = 0;
    let solverAttempts = 0;
    for (const user of stat.users.values()) {
      if (user.solved) { solvers += 1; solverAttempts += user.attempts; }
    }
    const passRate = ratio(stat.accepted, stat.attempts);
    const userPassRate = ratio(solvers, stat.users.size);

    let status = 'normal';
    if (stat.attempts === 0) status = 'unattempted';
    else if (stat.attempts >= HARD_MIN_ATTEMPTS && passRate < HARD_MAX_PASS_RATE) status = 'hard';
    else if (stat.attempts >= EASY_MIN_ATTEMPTS && passRate >= EASY_MIN_PASS_RATE) status = 'easy';

    totalAttempts += stat.attempts;
    totalAccepted += stat.accepted;
    summary.total += 1;
    summary[status] += 1;

    rows.push({
      id: q.id,
      code: questionCode(q.id) || q.id,
      title: q.title || '',
      topic: q.topic || '',
      level: q.level || '',
      difficulty: q.difficulty ?? null,
      published: q.published !== false,
      tests: Array.isArray(q.tests) ? q.tests.length : 0,
      attempts: stat.attempts,
      accepted: stat.accepted,
      passRate,
      learners: stat.users.size,
      solvedUsers: solvers,
      userPassRate,
      avgAttempts: solvers ? Math.round((solverAttempts / solvers) * 10) / 10 : 0,
      lastAt: stat.lastAt || 0,
      status,
    });
  }

  summary.totalAttempts = totalAttempts;
  summary.totalAccepted = totalAccepted;
  summary.overallPassRate = ratio(totalAccepted, totalAttempts);

  return { generatedAt: now, summary, rows };
}
