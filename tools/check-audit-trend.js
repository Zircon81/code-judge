/**
 * 审计导出 + 7 天趋势。
 *
 * 审计导出验：路由没被 `action === 'audit'` 吃掉、是 CSV、带 BOM、
 *   动作名是中文、行数对得上。
 *
 * 趋势验：daily 长度恒为 7、分桶落到正确的天、没提交的那天是 0。
 *   ——「分桶错一天」是这类图表最常见的 bug，而界面上完全看不出来。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9090 + Math.floor(Math.random() * 10));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const ADMIN_PASS = 'test-admin-pass';
const DAY = 24 * 60 * 60 * 1000;
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}
for (const f of ['users.json', 'exams.json', 'drafts.json']) {
  fs.writeFileSync(path.join(DATA_TEST, f), '[]', 'utf8');
}

/*
 * 造提交：今天 5 条、1 天前 3 条、3 天前 2 条，其余几天为空。
 * 这样 daily 应该是 [0,0,0,2,0,3,5]（从旧到新 = 6天前..今天）。
 */
const now = Date.now();
const subs = [];
const plan = [
  { daysAgo: 0, count: 5 },
  { daysAgo: 1, count: 3 },
  { daysAgo: 3, count: 2 },
];
let seq = 0;
for (const { daysAgo, count } of plan) {
  for (let i = 0; i < count; i++) {
    seq += 1;
    subs.push({
      id: 's' + seq,
      /* 加一点偏移，别正好落在桶边界上 */
      ts: now - daysAgo * DAY - (i + 1) * 60000,
      userId: 'u1',
      questionId: 'b0' + (seq % 5),
      passed: 4, total: 4, score: 100, all: true,
      ms: 200, codeLength: 10, scope: 'practice', runs: 1,
    });
  }
}
fs.writeFileSync(path.join(DATA_TEST, 'submissions.json'), JSON.stringify(subs, null, 2), 'utf8');

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: ADMIN_PASS, PYEXAM_DATA_DIR: DATA_TEST, PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});

const out = {};
/* 危险操作二次确认头（见 server/admin-guard.js）：测试以管理员身份操作时自动补齐 */
const adminDangerHeaders = (p, method, body) => {
  const m = (method || (body ? 'POST' : 'GET')).toUpperCase();
  if (!String(p).startsWith('/api/admin/')) return {};
  const path = String(p).split('?')[0];
  const reason = encodeURIComponent('regression test');
  const full = word => ({ 'X-Admin-Confirm': word, 'X-Admin-Reason': reason, 'X-Admin-Password': ADMIN_PASS });
  if (m === 'POST' && (/^\/api\/admin\/users\/[^/]+\/role$/.test(path) || path === '/api/admin/users/bulk')) return full('ROLE');
  if (m === 'POST' && /^\/api\/admin\/users\/[^/]+\/password$/.test(path)) return full('RESET');
  if (m === 'DELETE' && (/^\/api\/admin\/users\/[^/]+$/.test(path) || path === '/api/admin/users/bulk-delete')) return full('DELETE');
  if (m === 'POST' && path === '/api/admin/users/bulk-delete') return full('DELETE');
  if (m === 'POST' && path === '/api/admin/restore/apply') return full('RESTORE');
  if (m === 'POST' && path === '/api/admin/integrity/resign') return full('RESIGN');
  if (m === 'POST' && path === '/api/admin/security' && String(body?.action || '') === 'set-policy') return full('POLICY');
  if (m === 'DELETE' && /^\/api\/admin\/(classes|exams)\/[^/]+$/.test(path)) return { 'X-Admin-Confirm': 'DELETE', 'X-Admin-Reason': reason };
  return {};
};

const api = async (token, p, body, method) => {
  const res = await fetch(BASE + p, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...adminDangerHeaders(p, method, body) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
};

try {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const login = await api(null, '/api/auth/login', { username: 'administrator', password: ADMIN_PASS });
  const token = login.data?.token;

  /* 造两条审计：一次改角色（成功）、一次删不存在用户（失败） */
  const s = await api(null, '/api/auth/register', {
    username: 'ad_' + Math.random().toString(36).slice(2, 5), password: 'pass1234',
  });
  if (s.data?.user?.id) {
    await api(token, `/api/admin/users/${s.data.user.id}/role`, { role: 'admin' });
  }
  await api(token, '/api/admin/users/u_nope', null, 'DELETE').catch(() => null);
  await sleep(600);

  /* ---------------- ① 审计导出 ---------------- */
  const res = await fetch(BASE + '/api/admin/audit/export', {
    headers: { Authorization: 'Bearer ' + token },
  });
  const buf = Buffer.from(await res.arrayBuffer());
  const text = buf.toString('utf8').replace(/^\uFEFF/, '');
  const lines = text.split(/\r?\n/).filter(Boolean);

  out.exportStatus = res.status;
  out.exportType = res.headers.get('content-type');
  out.exportDisposition = res.headers.get('content-disposition');
  out.hasBom = buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF;
  out.header = lines[0] || '';
  out.dataRows = Math.max(0, lines.length - 1);
  out.sample = lines.slice(1, 3);

  /* ---------------- ② 7 天趋势 ---------------- */
  const ov = await api(token, '/api/admin/overview');
  out.daily = ov.data?.daily;
  out.todayCount = ov.data?.todayCount;
  out.weekCount = ov.data?.weekCount;
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const daily = out.daily || [];
/*
 * daily 从「7 个数字」升级为「7 个对象」（count / passed / users / date）。
 * 这里取出次数序列，原断言的含义不变。
 */
const dailyCounts = daily.map(d => (typeof d === 'number' ? d : Number(d?.count) || 0));
const dailyPassed = daily.map(d => (typeof d === 'number' ? 0 : Number(d?.passed) || 0));

const verdict = {
  /* 审计导出 */
  exportOk: out.exportStatus === 200,
  exportIsCsv: /text\/csv/.test(out.exportType || ''),
  exportHasFilename: /filename\*=UTF-8''/.test(out.exportDisposition || ''),
  exportHasBom: out.hasBom === true,
  headerComplete: out.header === '时间,操作人,操作,对象,结果,说明,IP',
  /* 两条审计 → 两行数据 */
  exportRowCount: out.dataRows === 2,
  /* 动作名是中文，不是 user.role 这种内部标识 */
  actionIsChinese: (out.sample || []).some(l => /改角色|删用户/.test(l)),
  /* 失败那条也在 */
  includesFailure: (out.sample || []).some(l => l.includes('失败')),

  /* 7 天趋势 */
  dailyLengthSeven: daily.length === 7,
  /*
   * 期望 [0,0,0,2,0,3,5]：
   *   6 天前 0 / 5 天前 0 / 4 天前 0 / 3 天前 2 / 2 天前 0 / 1 天前 3 / 今天 5
   */
  dailyBucketsCorrect: JSON.stringify(dailyCounts) === JSON.stringify([0, 0, 0, 2, 0, 3, 5]),
  /* 每天还带通过次数与参与人数，前端据此画双段柱 */
  dailyHasPassed: daily.every(d => typeof d === 'object' && Number.isFinite(Number(d.passed))),
  dailyHasUsers: daily.every(d => typeof d === 'object' && Number.isFinite(Number(d.users))),
  dailyHasDate: daily.every(d => typeof d === 'object' && typeof d.date === 'string'),
  dailyPassedNotExceedCount: dailyPassed.every((p, i) => p <= dailyCounts[i]),
  todayMatches: dailyCounts[6] === out.todayCount,
  weekSumMatches: dailyCounts.reduce((a, b) => a + b, 0) === out.weekCount,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
