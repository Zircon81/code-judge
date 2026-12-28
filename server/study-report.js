const verdictLabels = {
  WA: '答案错误', TLE: '超时', RE: '运行错误', CE: '编译错误',
  MLE: '内存超限', UNKNOWN: '原因未记录',
};

export function buildLearningReport(examQuestions, liveQuestions, detailsByUser) {
  const people = detailsByUser.length;
  const topics = new Map();
  const byQuestion = new Map(examQuestions.map(question => {
    const topic = question.topic || '其他';
    if (!topics.has(topic)) {
      topics.set(topic, { topic, title: question.chapter || topic, passed: 0, count: 0, attempted: 0, failures: {} });
    }
    return [question.id, {
      questionId: question.id, title: question.title, topic, attempted: 0, passed: 0, failures: {},
    }];
  }));
  for (const details of detailsByUser) {
    for (const detail of details) {
      const row = byQuestion.get(detail.questionId);
      if (!row || !detail.attempts) continue;
      row.attempted += 1;
      if (detail.all) {
        row.passed += 1;
      } else {
        const verdict = Object.hasOwn(verdictLabels, detail.verdict) ? detail.verdict : 'UNKNOWN';
        row.failures[verdict] = (row.failures[verdict] || 0) + 1;
      }
    }
  }
  const reasons = {};
  const questions = [...byQuestion.values()].map(row => {
    const topic = topics.get(row.topic);
    topic.passed += row.passed;
    topic.count += people;
    topic.attempted += row.attempted;
    for (const [verdict, count] of Object.entries(row.failures)) {
      reasons[verdict] = (reasons[verdict] || 0) + count;
      topic.failures[verdict] = (topic.failures[verdict] || 0) + count;
    }
    return { ...row, unanswered: people - row.attempted };
  });
  const topicBreakdown = [...topics.values()].map(topic => ({
    ...topic, percent: topic.count ? Math.round(topic.passed / topic.count * 100) : null,
    attemptRate: topic.count ? Math.round(topic.attempted / topic.count * 100) : null,
    attemptedPassRate: topic.attempted ? Math.round(topic.passed / topic.attempted * 100) : null,
  })).sort((a, b) => (a.percent ?? 100) - (b.percent ?? 100));

  return {
    people, questions, topics: topicBreakdown, verdictLabels, reasons,
    summary: { attempted: questions.reduce((n,q)=>n+q.attempted,0), passed: questions.reduce((n,q)=>n+q.passed,0), unanswered: questions.reduce((n,q)=>n+q.unanswered,0) },
    practice: topicBreakdown.filter(topic => topic.percent !== null && topic.percent < 100)
      .flatMap(topic => liveQuestions.filter(question => question.published !== false
        && question.topic === topic.topic && !byQuestion.has(question.id))
        .slice(0, 2).map(({ id, title, level }) => ({ id, title, level, topic: topic.title }))),
  };
}
