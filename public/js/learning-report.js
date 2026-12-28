function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function learningReport(report, { onPractice, detailed = false } = {}) {
  const panel = element('section', undefined, 'review-section');
  panel.append(element('h3', '考后学情报告'));
  if (!report.people) {
    panel.append(element('p', '没有可统计的考生记录。', 'note'));
    return panel;
  }
  if (detailed) panel.append(element('p', '统计 ' + report.people + ' 名考生', 'metric'));
  if (report.summary) {
    const summary = element('div', undefined, 'learning-summary');
    for (const [label, value] of [['已作答题次',report.summary.attempted],['通过题次',report.summary.passed],['未答题次',report.summary.unanswered]]) {
      const metric = element('div');metric.append(element('strong',String(value)),element('small',label));summary.append(metric);
    }
    panel.append(summary);
  }
  const grid = element('div', undefined, 'learning-grid');
  const topics = element('div', undefined, 'stat-block');
  topics.append(element('h4', '专题通过率'));
  for (const topic of report.topics) {
    const line = element('div', undefined, 'learning-line');
    const bar = element('progress');
    bar.max = 100;
    bar.value = topic.percent ?? 0;
    bar.setAttribute('aria-label', topic.title + '通过率');
    line.append(
      element('span', topic.title), bar,
      element('span', topic.passed + '/' + topic.count + ' · ' + (topic.percent === null ? '—' : topic.percent + '%')),
    );
    topics.append(line);
    if (topic.attemptRate != null) {
      const reason = Object.entries(topic.failures || {}).sort((a,b)=>b[1]-a[1])[0];
      const stats = [`作答率 ${topic.attemptRate}%`, `已答通过率 ${topic.attemptedPassRate == null ? '—' : topic.attemptedPassRate+'%'}`];
      if(reason)stats.push(`主要错因 ${report.verdictLabels[reason[0]]}（${reason[1]}）`);
      topics.append(element('small',stats.join(' · '),'learning-topic-meta'));
    }
  }
  grid.append(topics);

  const reasons = element('div', undefined, 'stat-block');
  reasons.append(element('h4', '失败类型'));
  const entries = Object.entries(report.reasons).sort((a, b) => b[1] - a[1]);
  for (const [key, count] of entries) {
    reasons.append(element('p', report.verdictLabels[key] + ' · ' + count + ' 题次', 'note'));
  }
  if (!entries.length) reasons.append(element('p', '没有已作答且未通过的题次。', 'note'));
  grid.append(reasons);
  panel.append(grid);

  if (detailed) {
    const details = element('details', undefined, 'review-section');
    details.append(element('summary', '逐题作答与失败类型'));
    const rows = element('ul', undefined, 'learning-list');
    for (const item of report.questions) {
      const counts = Object.entries(item.failures).map(([key, count]) => report.verdictLabels[key] + ' ' + count).join('、');
      rows.append(element('li', [
        item.questionId + ' · ' + item.title,
        '作答 ' + item.attempted + ' 人',
        '通过 ' + item.passed + ' 人',
        '未答 ' + item.unanswered + ' 人',
        counts,
      ].filter(Boolean).join(' · ')));
    }
    details.append(rows);
    panel.append(details);
  }

  const practice = element('div', undefined, 'stat-block');
  practice.append(element('h4', '建议补练'));
  for (const item of report.practice) {
    const label = item.id + ' · ' + item.title + ' · ' + item.topic;
    if (!onPractice) {
      practice.append(element('p', label, 'note'));
      continue;
    }
    const link = element('button', label, 'tiny');
    link.type = 'button';
    link.addEventListener('click', () => onPractice(item.id));
    practice.append(link);
  }
  if (!report.practice.length) practice.append(element('p', '暂无需要补练的同专题题目。', 'note'));
  panel.append(practice);
  return panel;
}
