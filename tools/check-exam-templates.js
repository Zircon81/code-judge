/**
 * 考试模板与定时任务回归（真实服务 + 临时数据目录）。
 *
 * 覆盖：
 *   ① 模板：列表 / 新建 / 同名覆盖更新 / 字段校验 / 删除 / 不存在 404；
 *   ② 权限：学生不可访问模板与任务；教师可建模板；监考员不可创建任务但可查看；
 *   ③ 定时任务：时间与类型校验、模板展开快照、取消、重复取消 409；
 *   ④ 调度执行：到点自动发布考试（创建 exam 并进入 active）→ 到点自动收卷（ended）；
 *      不存在的考试收卷记为 failed 并写 error；
 *   ⑤ 接线：路由注册、权限映射、页面视图与按钮、前端 API、服务启动挂载调度器。
 * 用法：node tools/check-exam-templates.js
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, copyFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(path.join(tmpdir(), 'judge-exam-templates-'));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const ADMIN_PASS = 'test-tpl-admin-pass';

const port = await new Promise((resolve, reject) => {
  const probe = net.createServer();
  probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const { port: p } = probe.address();
    probe.close(() => resolve(p));
  });
});
const base = `http://127.0.0.1:${port}`;
let child = null;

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
      PYEXAM_SCHEDULER_TICK_MS: '300', PYEXAM_SCHEDULER_ENABLED: '1', PYEXAM_SCHEDULER_KEEP: '50',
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
  assert.equal(admin.status, 200, '管理员登录失败：' + JSON.stringify(admin.data));
  const adminToken = admin.data.token;

  const bank = JSON.parse(readFileSync(path.join(dir, 'questions.json'), 'utf8'));
  const list = Array.isArray(bank) ? bank : bank.questions;
  const published = list.filter(q => q.published !== false);
  const q1 = published[0].id;
  const q2 = published[1].id;

  const register = async (username) => {
    const r = await call(null, '/api/auth/register', { username, password: 'geoPass8657' }, 'POST');
    assert.equal(r.status, 200, '注册失败：' + JSON.stringify(r.data));
    return r.data;
  };
  const stu = await register('tpl_stu');
  const teacher = await register('tpl_teacher');
  const proctor = await register('tpl_proctor');
  const danger = word => ({
    'X-Admin-Confirm': word, 'X-Admin-Reason': encodeURIComponent('template regression'),
    'X-Admin-Password': ADMIN_PASS,
  });
  assert.equal((await call(adminToken, `/api/admin/users/${teacher.user.id}/role`, { role: 'teacher' }, 'POST', danger('ROLE'))).status, 200);
  assert.equal((await call(adminToken, `/api/admin/users/${proctor.user.id}/role`, { role: 'proctor' }, 'POST', danger('ROLE'))).status, 200);

  /* ① 模板 CRUD */
  let r = await call(adminToken, '/api/admin/templates');
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.items, []);

  r = await call(adminToken, '/api/admin/templates', {
    name: '期中模板', title: '期中考试（模板）', questionIds: [q1, q2, q1],
    durationMs: 1800000, language: 'python', participants: [stu.user.id], classIds: [], note: '回归用',
  });
  assert.equal(r.status, 201, '新建模板应 201：' + JSON.stringify(r.data));
  const tpl = r.data.template;
  assert.ok(tpl.id.startsWith('tpl-'));
  assert.deepEqual(tpl.questionIds, [q1, q2], '题单应去重');
  assert.equal(tpl.createdBy, 'administrator');
  assert.equal(r.data.items.length, 1);

  r = await call(adminToken, '/api/admin/templates', {
    id: tpl.id, name: '期中模板（改）', title: '期中考试（模板）', questionIds: [q2],
    durationMs: 2400000, language: 'cpp', participants: [], classIds: [],
  });
  assert.equal(r.status, 200, '更新模板应 200');
  assert.equal(r.data.template.id, tpl.id, '更新应保持同一 id');
  assert.equal(r.data.template.name, '期中模板（改）');
  assert.deepEqual(r.data.template.questionIds, [q2]);

  r = await call(adminToken, '/api/admin/templates', { name: '   ', title: 'x' });
  assert.equal(r.status, 400, '空模板名称应 400');
  r = await call(adminToken, '/api/admin/templates', { name: '坏题单', questionIds: 'not-array' });
  assert.equal(r.status, 400, '非数组题单应 400');

  /* ② 权限 */
  assert.equal((await call(stu.token, '/api/admin/templates')).status, 403, '学生不可看模板');
  assert.equal((await call(stu.token, '/api/admin/tasks')).status, 403, '学生不可看任务');
  assert.equal((await call(teacher.token, '/api/admin/templates')).status, 200, '教师可看模板');
  const teacherTpl = await call(teacher.token, '/api/admin/templates', { name: '教师模板', title: '教师模板', questionIds: [q1], durationMs: 900000 });
  assert.equal(teacherTpl.status, 201, '教师（exams 写）可建模板');
  assert.equal((await call(proctor.token, '/api/admin/templates')).status, 200, '监考员可看模板');
  const proctorTpl = await call(proctor.token, '/api/admin/templates', { name: '监考员模板', title: 'x' });
  assert.equal(proctorTpl.status, 403, '监考员不可建模板');
  await call(adminToken, `/api/admin/templates/${teacherTpl.data.template.id}`, undefined, 'DELETE');

  /* ③ 任务校验与取消 */
  const future = Date.now() + 60000;
  assert.equal((await call(adminToken, '/api/admin/tasks', { kind: 'publish', at: Date.now() - 1000, payload: { questionIds: [q1] } })).status, 400, '过去时间应 400');
  assert.equal((await call(adminToken, '/api/admin/tasks', { kind: 'weird', at: future, payload: {} })).status, 400, '未知类型应 400');
  assert.equal((await call(adminToken, '/api/admin/tasks', { kind: 'end', at: future, payload: {} })).status, 400, '收卷缺 examId 应 400');
  assert.equal((await call(proctor.token, '/api/admin/tasks', { kind: 'publish', at: future, payload: { title: 'x', questionIds: [q1] } })).status, 403, '监考员不可建任务');

  const tplTask = await call(adminToken, '/api/admin/tasks', { kind: 'publish', at: future, templateId: tpl.id });
  assert.equal(tplTask.status, 201, '按模板排任务应成功：' + JSON.stringify(tplTask.data));
  assert.equal(tplTask.data.task.payload.title, '期中考试（模板）', '任务应展开模板标题');
  assert.deepEqual(tplTask.data.task.payload.questionIds, [q2], '任务应展开模板题单');
  assert.equal(tplTask.data.task.templateName, '期中模板（改）');
  assert.ok(tplTask.data.summary.pending >= 1);

  const cancelId = tplTask.data.task.id;
  r = await call(adminToken, `/api/admin/tasks/${cancelId}`, undefined, 'DELETE');
  assert.equal(r.status, 200);
  assert.equal(r.data.task.status, 'cancelled');
  assert.equal(r.data.task.cancelledBy, 'administrator');
  r = await call(adminToken, `/api/admin/tasks/${cancelId}`, undefined, 'DELETE');
  assert.equal(r.status, 409, '已取消任务不可重复取消');

  /* ④ 定时发布 → 定时收卷 → 失败路径 */
  const dueAt = Date.now() + 900;
  r = await call(adminToken, '/api/admin/tasks', {
    kind: 'publish', at: dueAt,
    payload: { title: '定时发布回归', questionIds: [q1], durationMs: 600000, language: 'cpp', participants: [stu.user.id] },
  });
  assert.equal(r.status, 201, '定时发布任务创建失败：' + JSON.stringify(r.data));
  const publishTaskId = r.data.task.id;

  const waitTask = async (id, status, timeoutMs = 15000) => {
    const start = Date.now();
    let last = null;
    while (Date.now() - start < timeoutMs) {
      const data = await call(adminToken, '/api/admin/tasks?limit=100');
      last = (data.data?.items || []).find(t => t.id === id);
      if (last && last.status === status) return last;
      await sleep(250);
    }
    throw new Error(`等待任务 ${id} 变为 ${status} 超时，最后状态：` + JSON.stringify(last));
  };
  const donePublish = await waitTask(publishTaskId, 'done');
  assert.equal(donePublish.kind, 'publish');
  assert.ok(donePublish.result?.examId, '定时发布结果应含 examId');
  assert.equal(donePublish.result.examStatus, 'active', '到点发布后考试应为进行中');
  const examId = donePublish.result.examId;

  const exams = await call(adminToken, '/api/exam/list');
  const created = (exams.data || []).find(e => e.id === examId);
  assert.ok(created && created.title === '定时发布回归', '考试列表应出现定时发布的考试');
  assert.equal(created.status, 'active');

  /* 定时收卷：先排一个远期任务并验证列表，再排一个马上到点的 */
  r = await call(adminToken, '/api/admin/tasks', { kind: 'end', at: Date.now() + 900, payload: { examId } });
  assert.equal(r.status, 201, '定时收卷任务创建失败：' + JSON.stringify(r.data));
  const endTaskId = r.data.task.id;
  const doneEnd = await waitTask(endTaskId, 'done');
  assert.equal(doneEnd.result.examStatus, 'ended');
  const examsAfter = await call(adminToken, '/api/exam/list');
  assert.equal((examsAfter.data || []).find(e => e.id === examId)?.status, 'ended', '到点收卷后考试应为已结束');

  r = await call(adminToken, '/api/admin/tasks', { kind: 'end', at: Date.now() + 700, payload: { examId: 'no-such-exam' } });
  assert.equal(r.status, 201);
  const failed = await waitTask(r.data.task.id, 'failed');
  assert.match(failed.error || '', /不存在|已结束/, '不存在的考试收卷应记为失败并说明原因');

  assert.ok(existsSync(path.join(dir, 'exam-tasks.json')), '任务应落盘 exam-tasks.json');
  assert.ok(existsSync(path.join(dir, 'exam-templates.json')), '模板应落盘 exam-templates.json');
  const persisted = JSON.parse(readFileSync(path.join(dir, 'exam-tasks.json'), 'utf8'));
  assert.ok(Array.isArray(persisted.tasks) && persisted.tasks.length >= 4, '任务历史应保留');

  /* 删除模板 */
  r = await call(adminToken, `/api/admin/templates/${tpl.id}`, undefined, 'DELETE');
  assert.equal(r.status, 200);
  assert.equal((await call(adminToken, `/api/admin/templates/${tpl.id}`, undefined, 'DELETE')).status, 404, '删除不存在的模板应 404');

  /* ⑤ 接线断言 */
  const read = rel => readFileSync(path.join(ROOT, rel), 'utf8');
  const routes = read('server/routes/admin/index.js');
  assert.ok(routes.includes('createAdminSchedulerRoutes'), '管理路由应注册模板与任务路由');
  const perms = read('server/admin-permissions.js');
  assert.ok(perms.includes("templates: 'exams'") && perms.includes("tasks: 'exams'"), '模板与任务归属 exams 权限域');
  assert.ok(perms.includes("scheduler: 'exams'"), '定时任务视图归属 exams 权限域');
  const html = read('public/admin.html');
  for (const marker of ['data-view="scheduler"', 'id="taskTable"', 'id="tplSelect"', 'id="scheduleExamBtn"', 'id="newExamScheduleAt"']) {
    assert.ok(html.includes(marker), '后台页面应包含 ' + marker);
  }
  const adminJs = read('public/js/admin.js');
  const schedulerJs = read('public/js/admin/scheduler.js');
  assert.ok(adminJs.includes('createScheduler') && adminJs.includes('loadTemplates') && adminJs.includes('scheduleExamPublish'), '后台前端应接入模板与定时发布');
  assert.ok(schedulerJs.includes('loadTasks') && schedulerJs.includes('adminCancelTask'), '定时任务视图模块应包含加载与取消');
  const apiJs = read('public/js/api.js');
  for (const fn of ['adminTemplates', 'adminSaveTemplate', 'adminDeleteTemplate', 'adminTasks', 'adminCreateTask', 'adminCancelTask']) {
    assert.ok(apiJs.includes(fn), '前端 API 应包含 ' + fn);
  }
  assert.ok(read('server/index.js').includes('startScheduler('), '服务启动应挂载调度器');
  assert.ok(read('server/config.js').includes('PYEXAM_SCHEDULER_TICK_MS'), '调度间隔应来自集中配置');

  console.log(JSON.stringify({
    ok: true,
    checks: ['templates', 'permissions', 'validation', 'cancel', 'publish-task', 'end-task', 'failed-task', 'wiring'],
    createdExam: examId,
  }));
} finally {
  try { child?.kill(); } catch { /* ignore */ }
  await sleep(300);
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}
