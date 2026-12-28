/**
 * 班级学情：把「这个班整体怎么样」压成一份只读报告。
 *
 * 数据全部来自现有提交记录，不新增存储：
 *   · 每人对每道已发布题是否通过（取所有提交里的 all=true）
 *   · 最近一次提交时间
 *   · 按专题汇总「通过人次 / 应通过人次」
 *
 * 口径与考后学情报告一致：只统计已发布的题，未作答按未通过算。
 */

/** 低于这个掌握度算「薄弱专题」。 */
export const MASTERY_THRESHOLD = 60;

const DAY = 24 * 60 * 60 * 1000;

/**
 * @param {object} opts
 * @param {{id:string,name:string,note?:string,members?:string[]}} opts.classInfo
 * @param {Array<{id:string,username:string,nickname?:string}>} opts.users
 * @param {Array<object>} opts.questions
 * @param {Array<{userId:string,questionId:string,all:boolean,ts:number}>} opts.submissions
 * @param {number} [opts.now]
 */
export function buildClassAnalytics({ classInfo, users, questions, submissions, now = Date.now() }) {
  const memberIds = new Set(classInfo.members || []);
  const people = users.filter(user => memberIds.has(user.id));
  const bank = questions.filter(question => question.published !== false);
  const byId = new Map(bank.map(question => [question.id, question]));
  const topicNames = [...new Set(bank.map(question => question.topic || '其他'))];

  const passed = new Map(people.map(user => [user.id, new Set()]));
  const lastActive = new Map();

  for (const record of submissions) {
    if (!memberIds.has(record.userId) || !byId.has(record.questionId)) continue;
    if (record.all) passed.get(record.userId)?.add(record.questionId);
    const ts = Number(record.ts) || 0;
    if (ts > (lastActive.get(record.userId) || 0)) lastActive.set(record.userId, ts);
  }

  const total = bank.length;
  const students = people.map(user => {
    const set = passed.get(user.id) || new Set();
    const last = lastActive.get(user.id) || 0;
    const byTopic = {};
    for (const question of bank) {
      if (!set.has(question.id)) continue;
      const topic = question.topic || '其他';
      byTopic[topic] = (byTopic[topic] || 0) + 1;
    }
    return {
      userId: user.id,
      username: user.username,
      nickname: user.nickname || user.username,
      passed: set.size,
      total,
      unsolved: total - set.size,
      lastActive: last,
      inactive30: !last || (now - last) > 30 * DAY,
      byTopic,
    };
  }).sort((a, b) => b.unsolved - a.unsolved
    || a.passed - b.passed
    || String(a.username).localeCompare(String(b.username)));

  const memberCount = people.length;
  const topics = topicNames.map(topic => {
    const group = bank.filter(question => (question.topic || '其他') === topic);
    let passedPairs = 0;
    let allPassed = 0;
    for (const user of people) {
      const set = passed.get(user.id) || new Set();
      const hit = group.filter(question => set.has(question.id)).length;
      passedPairs += hit;
      if (group.length && hit === group.length) allPassed += 1;
    }
    const expected = memberCount * group.length;
    return {
      topic,
      title: group[0]?.chapter || topic,
      questions: group.length,
      passedPairs,
      expected,
      percent: expected ? Math.round(passedPairs / expected * 100) : 0,
      allPassed,
      members: memberCount,
    };
  }).sort((a, b) => a.percent - b.percent || String(a.topic).localeCompare(String(b.topic)));

  const active30 = students.filter(student => !student.inactive30).length;
  const averagePassed = memberCount
    ? Math.round(students.reduce((sum, student) => sum + student.passed, 0) / memberCount * 10) / 10
    : 0;

  return {
    class: { id: classInfo.id, name: classInfo.name, note: classInfo.note || '' },
    summary: {
      members: memberCount,
      active30,
      averagePassed,
      total,
      weakest: topics.filter(topic => topic.percent < MASTERY_THRESHOLD).slice(0, 3),
    },
    topics,
    students,
    threshold: MASTERY_THRESHOLD,
    at: now,
  };
}

/**
 * 班级周期汇总：近 N 天提交活跃度 + 已发布教学资料按学期聚合。
 * 纯函数，输入由调用方传入；不改变 buildClassAnalytics 的统计口径。
 *
 * @param {object} opts
 * @param {{id:string,name:string,members?:string[]}} opts.classInfo
 * @param {Array<object>} opts.users
 * @param {Array<{userId:string,ts:number,all?:boolean}>} opts.submissions
 * @param {Array<{term?:string,updatedAt?:number,createdAt?:number}>} [opts.materials]
 * @param {number} [opts.now]
 * @param {number} [opts.days]
 */
export function buildClassPeriod({
  classInfo,
  users = [],
  submissions = [],
  materials = [],
  now = Date.now(),
  days = 30,
} = {}) {
  const memberIds = new Set(classInfo?.members || []);
  const alive = new Set(users.map(user => user.id));
  const spanDays = Number.isFinite(Number(days)) && Number(days) > 0 ? Math.round(Number(days)) : 30;
  const since = now - spanDays * DAY;

  let submissionCount = 0;
  let passedCount = 0;
  const active = new Set();
  for (const record of submissions || []) {
    if (!memberIds.has(record.userId) || !alive.has(record.userId)) continue;
    const ts = Number(record.ts) || 0;
    if (ts < since || ts > now) continue;
    submissionCount += 1;
    if (record.all) passedCount += 1;
    active.add(record.userId);
  }

  const terms = new Map();
  for (const item of materials || []) {
    const term = String(item.term || '').trim() || '未标注学期';
    const current = terms.get(term) || { term, materials: 0, updatedAt: 0 };
    current.materials += 1;
    current.updatedAt = Math.max(
      current.updatedAt,
      Number(item.updatedAt) || Number(item.createdAt) || 0,
    );
    terms.set(term, current);
  }

  return {
    days: spanDays,
    from: since,
    to: now,
    members: [...memberIds].filter(id => alive.has(id)).length,
    activeStudents: active.size,
    submissions: submissionCount,
    passed: passedCount,
    materials: Array.isArray(materials) ? materials.length : 0,
    terms: [...terms.values()].sort(
      (a, b) => b.updatedAt - a.updatedAt || a.term.localeCompare(b.term),
    ),
  };
}
