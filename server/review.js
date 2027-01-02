import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { createGate } from './gate.js';
import { loadQuestions, readSubmissions } from './store.js';

import { DATA_DIR as dataDir } from './config.js';
const file = path.join(dataDir, 'reviews.json');
const gate = createGate(1);
const delay = 3 * 86400000;
export const reviewReasons = {
  algorithm: '算法或思路', boundary: '边界条件', format: '输入输出格式',
  complexity: '时间复杂度', syntax: '语法或编译', runtime: '运行错误',
  memory: '内存占用', other: '其他',
};
const reasonFor = { CE: 'syntax', RE: 'runtime', TLE: 'complexity', MLE: 'memory' };
const reviewFocus = {
  algorithm: '写出算法成立的条件，再用一个反例检验。',
  boundary: '先检查最小规模、最大规模和特殊取值。',
  format: '对照输入输出格式，检查分隔符、空格和换行。',
  complexity: '估算最大输入下的运行时间，再检查最慢的循环。',
  syntax: '先独立编译，再核对报错行及其前一行。',
  runtime: '用最小能触发错误的输入检查索引、类型与空值。',
  memory: '估算最大输入下需要保存的数据量。',
  other: '复述上次出错的原因，再提交复习题。',
};

async function readTags() {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

export async function listReviews(userId, now = Date.now()) {
  const [questions, history, tags] = await Promise.all([
    loadQuestions(), readSubmissions({ userId }), readTags(),
  ]);
  const published = questions.filter(question => question.published !== false);
  const byId = new Map(published.map(question => [question.id, question]));
  const reasons = new Map(tags.filter(tag => tag.userId === userId).map(tag => [tag.questionId, tag.reason]));
  const plans = new Map();
  const passed = new Set();

  /*
   * 按时间正序回放。
   *
   * 原来写的是 `history.reverse()`，隐含假设 readSubmissions 返回新到旧 ——
   * 但它根本没排序：JSON 后端按文件里的数组顺序，SQLite 后端按查询顺序，
   * 两者都不保证时间序。顺序一旦反了，会先处理「订正通过」再处理「做错」，
   * 状态最后被改回 correction，于是所有错题永远停在待订正：
   * 三日复习从不安排，到期复习与复习已通过两态从不出现。
   *
   * 显式排序不依赖存储实现的返回顺序。
   */
  const ordered = [...history].sort((a, b) => (a.ts || 0) - (b.ts || 0));

  for (const submission of ordered) {
    const question = byId.get(submission.questionId);
    if (!question || !Number.isFinite(submission.ts)) continue;
    const row = plans.get(question.id);
    if (!submission.all) {
      plans.set(question.id, {
        questionId: question.id, title: question.title, verdict: submission.verdict || 'UNKNOWN',
        state: 'correction', ts: submission.ts,
      });
      continue;
    }

    passed.add(question.id);
    for (const plan of plans.values()) {
      if (plan.state === 'scheduled' && plan.followUpId === question.id && submission.ts >= plan.dueAt) {
        plan.state = 'mastered';
        plan.completedAt = submission.ts;
      }
    }
    if (row?.state === 'correction') {
      const candidates = published.filter(candidate => candidate.topic === question.topic && !passed.has(candidate.id));
      const followUp = candidates.find(candidate => candidate.level === question.level) || candidates[0] || question;
      Object.assign(row, {
        state: 'scheduled', dueAt: submission.ts + delay, correctedAt: submission.ts,
        followUpId: followUp.id, followUpTitle: followUp.title,
      });
    }
  }
  return [...plans.values()].map(row => {
    const reason = reasons.get(row.questionId) || reasonFor[row.verdict] || '';
    return {
      ...row, reason, focus: reviewFocus[reason] || '',
      state: row.state === 'scheduled' && row.dueAt <= now ? 'due' : row.state,
    };
  }).sort((a, b) => {
    const priority = { due: 0, correction: 1, scheduled: 2, mastered: 3 };
    return priority[a.state] - priority[b.state]
      || (a.state === 'scheduled' ? a.dueAt - b.dueAt : b.ts - a.ts);
  });
}

export async function saveReviewReason(userId, questionId, reason) {
  if (typeof reason !== 'string' || (reason && !Object.hasOwn(reviewReasons, reason))) {
    throw Object.assign(new Error('请选择有效的错因'), { status: 400 });
  }
  const review = (await listReviews(userId)).find(row => row.questionId === questionId);
  if (!review) {
    throw Object.assign(new Error('没有这道题的错题记录'), { status: 404 });
  }
  return gate.run(async () => {
    const all = (await readTags()).filter(tag => tag.userId !== userId || tag.questionId !== questionId);
    if (reason) all.push({ userId, questionId, reason });
    await mkdir(dataDir, { recursive: true });
    await writeFile(file + '.tmp', JSON.stringify(all), 'utf8');
    await rename(file + '.tmp', file);
    const effective = reason || reasonFor[review.verdict] || '';
    try {
      const { invalidateInsights } = await import('./ai-insight.js');
      invalidateInsights(userId);
    } catch { /* 画像缓存失效失败不影响错因保存 */ }
    return { reason: effective, focus: reviewFocus[effective] || '' };
  });
}

/** 删除某用户的复习标记（账号注销时调用）。 */
export async function deleteReviewsForUser(userId) {
  if (!userId) return 0;
  return gate.run(async () => {
    const tags = await readTags();
    const next = (Array.isArray(tags) ? tags : []).filter(tag => tag?.userId !== userId);
    const removed = (Array.isArray(tags) ? tags.length : 0) - next.length;
    if (removed > 0) {
      await mkdir(dataDir, { recursive: true });
      const tmp = file + '.tmp';
      await writeFile(tmp, JSON.stringify(next, null, 2), 'utf8');
      await rename(tmp, file);
    }
    return removed;
  });
}
