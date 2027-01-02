/**
 * 后台服务端分页与检索回归。
 *
 * 覆盖：
 *   ① 题库：paged=1 返回 total/page/pageSize/totalPages/summary/topics，
 *      关键词、专题、难度、状态筛选与排序、越界页钳制；不带 paged 时仍返回原数组；
 *   ② 用户：服务端关键词/角色筛选、排序、分页、summary；原数组兼容；
 *   ③ 提交记录：paged=1 返回真实 total 与总页数（不再靠多取一条猜），
 *      按用户筛选、按结果筛选、越界页钳制；原数组兼容；
 *   ④ 审计：limit/offset 分页返回 total/matched/rows；
 *   ⑤ 接线：路由读取 paged 参数、存储层计数函数、前端提交列表使用 paged 请求。
 * 用法：node tools/check-admin-pagination.js
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, copyFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(path.join(tmpdir(), 'judge-admin-pagination-'));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const ADMIN_PASS = 'test-page-admin-pass';
let child = null;

const port = await new Promise((resolve, reject) => {
  const probe = net.createServer();
  probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const { port: p } = probe.address();
    probe.close(() => resolve(p));
  });
});
const base = `http://127.0.0.1:${port}`;

try {
  for (const f of ['questions.json']) copyFileSync(path.join(ROOT, 'data', f), path.join(dir, f));
  for (const f of ['solutions.json', 'topics.json']) {
    const src = path.join(ROOT, 'public', 'data', f);
    if (existsSync(src)) copyFileSync(src, path.join(dir, f));
  }
  writeFileSync(path.join(dir, 'users.json'), '[]', 'utf8');
  writeFileSync(path.join(dir, 'submissions.json'), '[]', 'utf8');
  writeFileSync(path.join(dir, 'exams.json'), '[]', 'utf8');

  child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env, PORT: String(port), HTTPS: '0', HOST: '127.0.0.1', ADMIN_PASSWORD: ADMIN_PASS,
      PYEXAM_DATA_DIR: dir, PYEXAM_DISABLE_DOCKER: '1', PYEXAM_TEST_MODE: '1', PYEXAM_AI_WARMUP: '0',
      PYEXAM_SUBMISSIONS_STORE: 'json', PYEXAM_SCHEDULER_ENABLED: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  let log = '';
  child.stdout.on('data', d => { log += d; });
  child.stderr.on('data', d => { log += d; });

  const call = async (token, p, body, method) => {
    const m = method || (body === undefined ? 'GET' : 'POST');
    const res = await fetch(base + p, {
      method: m,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    let data = null;
    try { data = await res.json(); } catch { /* ignore */ }
    return { status: res.status, data };
  };

  let ready = false;
  for (let i = 0; i < 120; i += 1) {
    await sleep(250);
    try { if ((await fetch(base + '/api/health')).ok) { ready = true; break; } } catch { /* waiting */ }
  }
  assert.ok(ready, '测试服务应启动成功：' + log.slice(-400));
  const admin = await call(null, '/api/auth/login', { username: 'administrator', password: ADMIN_PASS }, 'POST');
  const token = admin.data.token;
  assert.ok(token);

  /* 注册 4 个学生，并写入 25 条提交（其中 10 条通过） */
  const students = [];
  for (let i = 0; i < 4; i += 1) {
    const r = await call(null, '/api/auth/register', { username: 'page_stu' + i, password: 'geoPass8657' }, 'POST');
    assert.equal(r.status, 200, '注册失败：' + JSON.stringify(r.data));
    students.push(r.data.user);
  }
  const bank = JSON.parse(readFileSync(path.join(dir, 'questions.json'), 'utf8'));
  const questions = Array.isArray(bank) ? bank : bank.questions;
  const qid = questions[0].id;
  const subs = Array.from({ length: 25 }, (_, i) => ({
    id: 'sub-' + i,
    userId: students[i % students.length].id,
    questionId: qid,
    ts: Date.now() - (25 - i) * 1000,
    all: i % 5 < 2,
    language: 'python',
    scope: i % 2 === 0 ? 'practice' : 'exam',
    status: i % 5 < 2 ? 'accepted' : 'wrong_answer',
    code: 'print(1)',
  }));
  writeFileSync(path.join(dir, 'submissions.json'), JSON.stringify(subs), 'utf8');

  /* ① 题库分页 */
  let r = await call(token, '/api/admin/questions?paged=1&pageSize=5&page=2');
  assert.equal(r.status, 200);
  assert.equal(r.data.questions.length, 5, '第 2 页应返回 5 题');
  assert.equal(r.data.total, questions.length, '题库 total 应为全量题数');
  assert.equal(r.data.page, 2);
  assert.equal(r.data.pageSize, 5);
  assert.equal(r.data.totalPages, Math.ceil(questions.length / 5));
  assert.equal(r.data.summary.total, questions.length);
  assert.ok(Array.isArray(r.data.topics) && r.data.topics.length > 0, '应返回专题清单');
  const firstOnPage = r.data.questions[0].questionCode;

  r = await call(token, '/api/admin/questions?paged=1&pageSize=10&page=99999');
  assert.equal(r.data.page, r.data.totalPages, '越界页应钳制到最后一页');
  assert.ok(r.data.questions.length >= 1);

  const topic = questions[0].topic;
  r = await call(token, `/api/admin/questions?paged=1&pageSize=100&topic=${encodeURIComponent(topic)}`);
  assert.ok(r.data.total > 0 && r.data.total < questions.length, '按专题筛选应缩小结果集');
  assert.ok(r.data.questions.every(q => q.topic === topic), '筛选结果应全部属于该专题');

  const draft = await call(token, '/api/admin/questions?paged=1&pageSize=5&status=draft');
  assert.equal(draft.data.total, draft.data.summary.draft, 'draft 状态总数应等于 summary.draft');
  assert.ok(draft.data.questions.every(q => !q.published));

  r = await call(token, '/api/admin/questions?paged=1&pageSize=20&q=' + encodeURIComponent(questions[0].title.slice(0, 4)));
  assert.ok(r.data.total >= 1, '关键词检索应命中');

  r = await call(token, '/api/admin/questions?paged=1&pageSize=5&sort=attempts');
  const attempts = r.data.questions.map(q => q.attempts);
  assert.deepEqual(attempts, attempts.slice().sort((a, b) => b - a), '按提交次数降序排序应生效');

  const legacyQ = await call(token, '/api/admin/questions');
  assert.ok(Array.isArray(legacyQ.data.questions) && legacyQ.data.questions.length === questions.length, '不带 paged 应保持原数组返回');

  /* ② 用户分页 */
  r = await call(token, '/api/admin/users?paged=1&pageSize=2&page=1&role=student&sort=username');
  assert.equal(r.status, 200);
  assert.equal(r.data.items.length, 2);
  assert.equal(r.data.total, 4, '学生总数应为 4');
  assert.equal(r.data.totalPages, 2);
  assert.ok(r.data.items.every(u => u.role === 'student' && Array.isArray(u.classes)));
  assert.equal(r.data.summary.students, 4);
  assert.equal(r.data.summary.total, 5, '含管理员共 5 个账号');
  const names = r.data.items.map(u => u.username);
  assert.deepEqual(names, names.slice().sort((a, b) => a.localeCompare(b)), '按账号升序排序应生效');

  r = await call(token, '/api/admin/users?paged=1&pageSize=10&q=page_stu2');
  assert.equal(r.data.total, 1, '用户名关键词应只命中 1 个账号');
  assert.equal(r.data.items[0].username, 'page_stu2');

  r = await call(token, '/api/admin/users?paged=1&pageSize=10&role=teacher');
  assert.equal(r.data.total, 0);

  const legacyU = await call(token, '/api/admin/users');
  assert.ok(Array.isArray(legacyU.data) && legacyU.data.length === 5, '不带 paged 应返回用户数组');

  /* ③ 提交记录分页 */
  r = await call(token, '/api/admin/submissions?paged=1&limit=10&page=2');
  assert.equal(r.status, 200);
  assert.equal(r.data.total, 25);
  assert.equal(r.data.items.length, 10);
  assert.equal(r.data.totalPages, 3);
  assert.equal(r.data.page, 2);

  r = await call(token, '/api/admin/submissions?paged=1&limit=10&page=99');
  assert.equal(r.data.page, 3);
  assert.equal(r.data.items.length, 5, '最后一页应返回余下 5 条');

  r = await call(token, '/api/admin/submissions?paged=1&limit=50&result=all');
  assert.equal(r.data.total, 10, '仅通过筛选应统计 10 条');

  r = await call(token, '/api/admin/submissions?paged=1&limit=50&scope=exam');
  assert.equal(r.data.total, 12, '考试来源应为 12 条');

  r = await call(token, '/api/admin/submissions?paged=1&limit=50&user=page_stu1');
  const expectedStu1 = subs.filter(s => s.userId === students[1].id).length;
  assert.equal(r.data.total, expectedStu1, '按考生筛选总数应与种子数据一致');

  const legacyS = await call(token, '/api/admin/submissions?limit=7');
  assert.ok(Array.isArray(legacyS.data) && legacyS.data.length === 7, '不带 paged 应返回原数组');

  /* ④ 审计分页（先写一条会产生审计记录的操作） */
  const tplRes = await call(token, '/api/admin/templates', { name: '分页测试模板', title: '分页测试', questionIds: [qid] });
  assert.equal(tplRes.status, 201, '模板创建应成功：' + JSON.stringify(tplRes.data));
  await sleep(400);
  r = await call(token, '/api/admin/audit?limit=2&offset=0');
  assert.equal(r.status, 200);
  assert.ok(Array.isArray(r.data.rows) && r.data.rows.length <= 2);
  assert.ok(r.data.total >= 1);
  assert.equal(typeof r.data.matched, 'number');

  /* ⑤ 接线断言 */
  const read = rel => readFileSync(path.join(ROOT, rel), 'utf8');
  assert.ok(read('server/routes/admin/questions.js').includes("url.searchParams.get('paged') === '1' || url.searchParams.has('page')"), '题库路由应支持 paged 分页');
  assert.ok(read('server/routes/admin/users.js').includes('totalPages'), '用户路由应返回总页数');
  assert.ok(read('server/routes/admin/operations.js').includes('countSubmissions(filters)'), '提交路由应统计总数');
  assert.ok(read('server/store.js').includes('export async function countSubmissions'), '存储层应提供提交计数');
  assert.ok(read('server/submissions-db.js').includes('count({'), 'SQLite 存储应实现计数');
  const adminJs = read('public/js/admin.js');
  assert.ok(adminJs.includes('paged: true') && adminJs.includes('共 ' + "' + total + ' 条"), '提交列表前端应使用服务端分页与总数');
  const apiJs = read('public/js/api.js');
  assert.ok(apiJs.includes('adminQuestionsPaged') && apiJs.includes('adminUsersPaged'), '前端应提供题库与用户分页 API');

  console.log(JSON.stringify({ ok: true, checks: ['questions', 'users', 'submissions', 'audit', 'wiring'] }));
} finally {
  try { child?.kill(); } catch { /* ignore */ }
  await sleep(300);
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
