/**
 * 后台并发编辑保护（乐观锁）回归。
 *
 * 覆盖：
 *   ① 题目：题目指纹随详情下发；PUT 带过期 expectedVersion → 409，带当前指纹 → 200；
 *      验收保存（validate）带过期指纹立即 409；把当前版本号当作 expectedVersion 也接受；
 *   ② 考试：PATCH 带过期 expectedUpdatedAt → 409，带当前 updatedAt → 200；
 *      验收发布修改考试带过期 expectedUpdatedAt → 409；
 *   ③ 安全策略：快照含 policy.revision；set-policy 带过期 revision → 409；成功后 revision 递增，
 *      旧 revision 再提交 → 409；
 *   ④ 接线：前端保存题目/考试/策略时携带版本字段，服务端路由读取并透传。
 * 用法：node tools/check-admin-concurrency.js
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, copyFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(path.join(tmpdir(), 'judge-admin-concurrency-'));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const ADMIN_PASS = 'test-lock-admin-pass';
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
  writeFileSync(path.join(dir, 'security.json'), '{}', 'utf8');

  child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env, PORT: String(port), HTTPS: '0', HOST: '127.0.0.1', ADMIN_PASSWORD: ADMIN_PASS,
      PYEXAM_DATA_DIR: dir, PYEXAM_DISABLE_DOCKER: '1', PYEXAM_TEST_MODE: '1', PYEXAM_AI_WARMUP: '0',
      PYEXAM_SUBMISSIONS_STORE: 'json',
    },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  let log = '';
  child.stdout.on('data', d => { log += d; });
  child.stderr.on('data', d => { log += d; });

  const call = async (token, p, body, method, headers = {}) => {
    const m = method || (body === undefined ? 'GET' : 'POST');
    const res = await fetch(base + p, {
      method: m,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers },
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

  /* ① 题目乐观锁 */
  const bank = JSON.parse(readFileSync(path.join(dir, 'questions.json'), 'utf8'));
  const list = Array.isArray(bank) ? bank : bank.questions;
  const q = list.find(item => item.published !== false) || list[0];
  const detail = await call(token, '/api/questions/' + q.id);
  assert.equal(detail.status, 200);
  assert.ok(detail.data.revision && detail.data.revision.length >= 8, '管理员题目详情应返回 revision 指纹');

  let r = await call(token, '/api/admin/questions/' + q.id, { title: '并发写入标题', expectedVersion: 'stale-revision' }, 'PUT');
  assert.equal(r.status, 409, '过期 expectedVersion 应 409：' + JSON.stringify(r.data));
  assert.equal(r.data?.code, 'CONFLICT');

  r = await call(token, '/api/admin/questions/' + q.id, { title: '并发写入标题', expectedVersion: detail.data.revision }, 'PUT');
  assert.equal(r.status, 200, '当前指纹保存应成功：' + JSON.stringify(r.data));
  assert.ok(Array.isArray(r.data.applied), '保存结果应返回 applied');

  /* 再用旧指纹保存（此时已过期）→ 409 */
  r = await call(token, '/api/admin/questions/' + q.id, { title: '第二次写入', expectedVersion: detail.data.revision }, 'PUT');
  assert.equal(r.status, 409, '内容变更后旧指纹应失效');

  /* 用题目 version 作为 expectedVersion 也接受（兼容旧调用） */
  const detail2 = await call(token, '/api/questions/' + q.id);
  r = await call(token, '/api/admin/questions/' + q.id, { title: '按版本号保存', expectedVersion: detail2.data.version }, 'PUT');
  assert.equal(r.status, 200, '按 version 作为 expectedVersion 应兼容');

  /* 验收保存：过期指纹在任务启动前直接 409 */
  r = await call(token, '/api/admin/questions/' + q.id + '/validate', {
    save: true, patch: { title: '验收保存' }, expectedVersion: 'expired',
  });
  assert.equal(r.status, 409, '验收保存带过期指纹应 409');

  /* ② 考试乐观锁 */
  const started = await call(token, '/api/exam/start', {
    title: '并发锁考试', questionIds: [q.id], durationMs: 1800000, startAt: Date.now() + 3600000,
  });
  assert.equal(started.status, 200, '创建考试失败：' + JSON.stringify(started.data));
  const examId = started.data.exam.id;
  const examDetail = await call(token, '/api/admin/exams/' + examId);
  assert.equal(examDetail.status, 200);
  const updatedAt = examDetail.data.exam.updatedAt;
  assert.ok(Number.isFinite(updatedAt), '考试详情应含 updatedAt');
  const baseTitle = examDetail.data.exam.title;

  r = await call(token, '/api/admin/exams/' + examId, { title: '过期的修改', expectedUpdatedAt: 1 }, 'PATCH');
  assert.equal(r.status, 409, '过期 expectedUpdatedAt 应 409：' + JSON.stringify(r.data));

  r = await call(token, '/api/admin/exams/' + examId, { title: '已更新的标题', expectedUpdatedAt: updatedAt }, 'PATCH');
  assert.equal(r.status, 200, '当前 updatedAt 修改应成功：' + JSON.stringify(r.data));
  assert.equal(r.data.title, '已更新的标题');

  /* 改完 updatedAt 变化，旧值再提交 → 409 */
  const examDetail2 = await call(token, '/api/admin/exams/' + examId);
  assert.notEqual(examDetail2.data.exam.updatedAt, updatedAt, '更新后 updatedAt 应变化');
  r = await call(token, '/api/admin/exams/' + examId, { title: '再次修改', expectedUpdatedAt: updatedAt }, 'PATCH');
  assert.equal(r.status, 409, '旧 updatedAt 再次提交应 409');

  /* 验收发布路径：带过期 expectedUpdatedAt → 409 */
  r = await call(token, '/api/admin/exams/validate-publish', {
    examId, title: '验收修改', expectedUpdatedAt: updatedAt + 999,
    questionIds: [q.id], durationMs: 1800000, startAt: Date.now() + 7200000,
  });
  assert.equal(r.status, 409, '验收发布带过期 expectedUpdatedAt 应 409');
  assert.ok(baseTitle);

  /* ③ 安全策略乐观锁 */
  const snap = await call(token, '/api/admin/security');
  assert.equal(snap.status, 200);
  const revision = snap.data.policy.revision;
  assert.equal(typeof revision, 'number', '安全策略快照应含 revision');
  const danger = word => ({
    'X-Admin-Confirm': word, 'X-Admin-Reason': encodeURIComponent('concurrency regression'),
    'X-Admin-Password': ADMIN_PASS,
  });
  r = await call(token, '/api/admin/security', {
    action: 'set-policy', strictness: 'strict', expectedPolicyRevision: revision + 1,
  }, 'POST', danger('POLICY'));
  assert.equal(r.status, 409, '过期策略 revision 应 409：' + JSON.stringify(r.data));

  r = await call(token, '/api/admin/security', {
    action: 'set-policy', strictness: 'strict', expectedPolicyRevision: revision,
  }, 'POST', danger('POLICY'));
  assert.equal(r.status, 200, '当前 revision 保存策略应成功：' + JSON.stringify(r.data));
  const nextRevision = r.data.snapshot?.policy?.revision;
  assert.ok(nextRevision > revision, '策略保存后 revision 应递增');

  r = await call(token, '/api/admin/security', {
    action: 'set-policy', strictness: 'loose', expectedPolicyRevision: revision,
  }, 'POST', danger('POLICY'));
  assert.equal(r.status, 409, '旧 revision 再次保存策略应 409');

  /* ④ 接线断言 */
  const read = rel => readFileSync(path.join(ROOT, rel), 'utf8');
  assert.ok(read('server/question-version.js').includes('questionRevision'), '应提供整题指纹函数');
  assert.ok(read('server/store.js').includes('questionRevision(current)'), 'saveQuestion 应按指纹比较');
  assert.ok(read('server/routes/admin/questions.js').includes('expectedVersion'), '题目 PUT 应读取 expectedVersion');
  assert.ok(read('server/routes/admin/judge.js').includes('expectedVersion'), '验收保存应校验 expectedVersion');
  const adminJs = read('public/js/admin.js');
  assert.ok(adminJs.includes('editingRevision') && adminJs.includes('expectedVersion'), '编辑表单应携带题目版本');
  assert.ok(adminJs.includes('editingExamUpdatedAt') && adminJs.includes('expectedUpdatedAt'), '考试编辑应携带 updatedAt');
  assert.ok(adminJs.includes('expectedPolicyRevision'), '策略保存应携带 revision');
  assert.ok(adminJs.includes("err.status === 409"), '保存失败应对 409 给出冲突提示');

  console.log(JSON.stringify({ ok: true, checks: ['question-lock', 'exam-lock', 'policy-lock', 'wiring'] }));
} finally {
  try { child?.kill(); } catch { /* ignore */ }
  await sleep(300);
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
