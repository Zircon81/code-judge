/**
 * 管理端数据驾驶舱聚合：按本地日期统计最近 N 天的提交、通过、活跃与新增用户。
 * 只做聚合，不落盘；调用方传入 users / exams 避免重复读取。
 */
import { readSubmissions } from './store.js';

const DAY_MS = 24 * 60 * 60 * 1000;

function localDate(ts) {
  const d = new Date(ts);
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function startOfDay(ts) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/**
 * @param {{users?: Array, exams?: Array, days?: number, now?: number}} [options]
 */
export async function buildAdminDashboard({ users = [], exams = [], days = 14, now = Date.now() } = {}) {
  const count = Math.max(1, Math.min(60, Number(days) || 14));
  const today = startOfDay(now);
  const since = today - (count - 1) * DAY_MS;

  const buckets = new Map();
  for (let i = 0; i < count; i++) {
    const date = localDate(since + i * DAY_MS);
    buckets.set(date, { date, submissions: 0, accepted: 0, activeUsers: new Set(), newUsers: 0, exams: 0 });
  }
  const inRange = ts => typeof ts === 'number' && ts >= since && ts <= now + DAY_MS;

  let submissions = null;
  try { submissions = await readSubmissions({ since, withCode: false }); } catch { submissions = []; }
  const activeAll = new Set();
  for (const s of submissions || []) {
    const ts = s.ts || 0;
    if (!inRange(ts)) continue;
    const bucket = buckets.get(localDate(ts));
    if (!bucket) continue;
    bucket.submissions += 1;
    if (s.all) bucket.accepted += 1;
    if (s.userId) { bucket.activeUsers.add(s.userId); activeAll.add(s.userId); }
  }

  for (const user of users || []) {
    const ts = user?.createdAt || 0;
    if (!inRange(ts)) continue;
    const bucket = buckets.get(localDate(ts));
    if (bucket) bucket.newUsers += 1;
  }
  for (const exam of exams || []) {
    const ts = exam?.startAt || exam?.createdAt || 0;
    if (!inRange(ts)) continue;
    const bucket = buckets.get(localDate(ts));
    if (bucket) bucket.exams += 1;
  }

  const rows = [...buckets.values()].map(b => ({
    date: b.date,
    submissions: b.submissions,
    accepted: b.accepted,
    passRate: b.submissions ? Math.round((b.accepted / b.submissions) * 1000) / 10 : 0,
    activeUsers: b.activeUsers.size,
    newUsers: b.newUsers,
    exams: b.exams,
  }));

  const totalSubmissions = rows.reduce((n, r) => n + r.submissions, 0);
  const totalAccepted = rows.reduce((n, r) => n + r.accepted, 0);
  const totalNewUsers = rows.reduce((n, r) => n + r.newUsers, 0);
  const totalExams = rows.reduce((n, r) => n + r.exams, 0);

  /* 后半段与前半段对比：给界面一个「在涨还是在跌」的直观信号 */
  const half = Math.floor(rows.length / 2) || 1;
  const older = rows.slice(0, half);
  const newer = rows.slice(-half);
  const sum = (list, key) => list.reduce((n, r) => n + r[key], 0);
  const trend = key => {
    const before = sum(older, key);
    const after = sum(newer, key);
    if (!before) return after ? 100 : 0;
    return Math.round(((after - before) / before) * 100);
  };

  return {
    generatedAt: now,
    days: count,
    rows,
    totals: {
      submissions: totalSubmissions,
      accepted: totalAccepted,
      passRate: totalSubmissions ? Math.round((totalAccepted / totalSubmissions) * 1000) / 10 : 0,
      activeUsers: activeAll.size,
      newUsers: totalNewUsers,
      exams: totalExams,
    },
    trend: {
      submissions: trend('submissions'),
      activeUsers: trend('activeUsers'),
    },
  };
}
