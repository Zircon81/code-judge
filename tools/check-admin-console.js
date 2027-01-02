/**
 * 后台升级回归（权限 / 危险操作保护 / 事件中心 / 质量分析 / 数据大屏 / 自动备份 / 实时推送）。
 *
 * ① 角色权限：admin 全权；teacher / assistant / proctor 按域读写；student 不可进后台；
 * ② 越权记审计（admin.forbidden）；
 * ③ 危险操作必须带确认词 + 原因 + 当前管理员密码，缺/错返回 403 与对应 code；
 * ④ 事件中心：安全处置产生事件、已读、清空（需确认）；事件落盘；
 * ⑤ 题库质量 / 数据大屏 / 自动备份（生成、列表、下载、非法文件名拒绝、权限）；
 * ⑥ WebSocket：管理员收到 admin.event，教师不会收到无权限域的事件；
 * ⑦ 接线：权限、确认头、事件推送、前端视图与样式。
 * 用法：node tools/check-admin-console.js
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, copyFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const srvDir = mkdtempSync(path.join(tmpdir(), 'judge-admin-console-'));
for (const f of ['questions.json']) copyFileSync(path.join(ROOT, 'data', f), path.join(srvDir, f));
for (const f of ['solutions.json', 'topics.json']) {
  const src = path.join(ROOT, 'public', 'data', f);
  if (existsSync(src)) copyFileSync(src, path.join(srvDir, f));
}
writeFileSync(path.join(srvDir, 'users.json'), '[]', 'utf8');
writeFileSync(path.join(srvDir, 'submissions.json'), '[]', 'utf8');
const questions = JSON.parse(readFileSync(path.join(srvDir, 'questions.json'), 'utf8'));
const QUESTION_TOTAL = questions.length;

const port = await new Promise((resolve, reject) => {
  const probe = net.createServer();
  probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const { port: p } = probe.address();
    probe.close(() => resolve(p));
  });
});
const BASE = `http://127.0.0.1:${port}`;
const ADMIN_PASS = 'test-console-admin-pass';
const USER_PASS = 'student-pass-2027';

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env, PORT: String(port), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: ADMIN_PASS, PYEXAM_DATA_DIR: srvDir,
    PYEXAM_DISABLE_DOCKER: '1', PYEXAM_TEST_MODE: '1', PYEXAM_AI_WARMUP: '0',
    PYEXAM_ADMIN_WEBHOOK_URL: '', PYEXAM_ADMIN_EVENT_KEEP: '50',
  },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

let wsList = [];
const summary = { checks: [] };
try {
  let ready = false;
  for (let i = 0; i < 120; i += 1) {
    await sleep(250);
    try { if ((await fetch(BASE + '/api/health')).ok) { ready = true; break; } } catch { /* waiting */ }
  }
  assert.ok(ready, '测试服务未启动：' + log.slice(-400));

  const call = async (token, method, p, body, extra = {}) => {
    const hasBody = body !== undefined && body !== null && !['GET', 'HEAD', 'DELETE'].includes(method) || (method === 'DELETE' && body !== undefined);
    const res = await fetch(BASE + p, {
      method,
      headers: {
        ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...extra,
      },
      ...(hasBody ? { body: JSON.stringify(body) } : {}),
    });
    let data = null;
    try { data = await res.json(); } catch { /* 无 JSON */ }
    return { status: res.status, data };
  };
  const GET = (token, p, extra = {}) => call(token, 'GET', p, undefined, extra);
  const POST = (token, p, body, extra = {}) => call(token, 'POST', p, body ?? {}, extra);
  const DEL = (token, p, extra = {}) => call(token, 'DELETE', p, undefined, extra);

  const confirmHeaders = (word, { reason = 'admin console regression', password = ADMIN_PASS, includeReason = true, includePassword = true } = {}) => ({
    'X-Admin-Confirm': word,
    ...(includeReason ? { 'X-Admin-Reason': encodeURIComponent(reason) } : {}),
    ...(includePassword ? { 'X-Admin-Password': password } : {}),
  });

  const login = await POST(null, '/api/auth/login', { username: 'administrator', password: ADMIN_PASS });
  assert.equal(login.status, 200, '内置管理员应能登录');
  const adminToken = login.data.token;
  assert.ok(adminToken, '登录应返回 token');

  /* 注册四个受限角色账号（同 IP 最多 4 个，恰好用满） */
  const register = async username => {
    const r = await POST(null, '/api/auth/register', { username, password: USER_PASS });
    assert.equal(r.status, 200, `${username} 应注册成功：` + (r.data?.error || ''));
    return { id: r.data.user.id, token: r.data.token, username };
  };
  const teacher = await register('console_teacher');
  const assistant = await register('console_assistant');
  const proctor = await register('console_proctor');
  const student = await register('console_student');

  const setRole = (user, role) => POST(adminToken, `/api/admin/users/${user.id}/role`, { role }, confirmHeaders('ROLE'));
  assert.equal((await setRole(teacher, 'teacher')).status, 200, '管理员应能把账号设为教师');
  assert.equal((await setRole(assistant, 'assistant')).status, 200, '管理员应能把账号设为助教');
  assert.equal((await setRole(proctor, 'proctor')).status, 200, '管理员应能把账号设为监考员');

  /* 重新登录取带新角色的会话 */
  const relogin = async user => {
    const r = await POST(null, '/api/auth/login', { username: user.username, password: USER_PASS });
    assert.equal(r.status, 200, `${user.username} 重新登录失败`);
    user.token = r.data.token;
  };
  await relogin(teacher);
  await relogin(assistant);
  await relogin(proctor);
  await relogin(student);

  /* ① 角色权限矩阵 */
  const adminPerms = await GET(adminToken, '/api/admin/permissions');
  assert.equal(adminPerms.status, 200);
  assert.equal(adminPerms.data.staff, true);
  assert.equal(adminPerms.data.super, true);
  for (const scope of ['overview', 'questions', 'exams', 'classes', 'users', 'security', 'audit', 'ai', 'system']) {
    assert.equal(adminPerms.data.scopes[scope], 'write', `管理员 ${scope} 应为 write`);
  }
  for (const view of ['dashboard', 'events', 'quality', 'system', 'security']) {
    assert.ok(adminPerms.data.views.includes(view), `管理员视图应包含 ${view}`);
  }

  const teacherPerms = await GET(teacher.token, '/api/admin/permissions');
  assert.equal(teacherPerms.status, 200);
  assert.equal(teacherPerms.data.staff, true);
  assert.equal(teacherPerms.data.role, 'teacher');
  assert.equal(teacherPerms.data.scopes.questions, 'write');
  assert.equal(teacherPerms.data.scopes.users, 'read');
  assert.equal(teacherPerms.data.scopes.system, 'none');
  assert.equal(teacherPerms.data.scopes.security, 'none');
  assert.ok(teacherPerms.data.views.includes('overview') && teacherPerms.data.views.includes('quality') && teacherPerms.data.views.includes('dashboard'));
  assert.ok(!teacherPerms.data.views.includes('system') && !teacherPerms.data.views.includes('security') && !teacherPerms.data.views.includes('audit'));

  assert.equal((await GET(teacher.token, '/api/admin/users')).status, 200, '教师可读用户名单（用于班级/作业）');
  assert.equal((await GET(teacher.token, '/api/admin/overview')).status, 200, '教师可看概览');
  assert.equal((await GET(teacher.token, '/api/admin/quality')).status, 200, '教师可看题库质量');
  assert.equal((await GET(teacher.token, '/api/admin/system')).status, 403, '教师不可访问系统状态');
  assert.equal((await GET(teacher.token, '/api/admin/security')).status, 403, '教师不可访问安全中心');
  assert.equal((await GET(teacher.token, '/api/admin/audit')).status, 403, '教师不可访问操作审计');
  const teacherDelete = await DEL(teacher.token, `/api/admin/users/${assistant.id}`);
  assert.equal(teacherDelete.status, 403, '教师不可删除用户');
  assert.equal(teacherDelete.data?.code, 'ADMIN_FORBIDDEN');
  const teacherRole = await POST(teacher.token, `/api/admin/users/${assistant.id}/role`, { role: 'student' });
  assert.equal(teacherRole.status, 403, '教师对用户只有只读权限');

  const assistantPerms = await GET(assistant.token, '/api/admin/permissions');
  assert.equal(assistantPerms.data.scopes.questions, 'read');
  assert.equal((await GET(assistant.token, '/api/admin/questions')).status, 200, '助教可读题库');
  const assistantEdit = await call(assistant.token, 'PUT', `/api/admin/questions/${encodeURIComponent(questions[0].id)}`, { title: 'tampered' });
  assert.equal(assistantEdit.status, 403, '助教只读题库，不能改题');
  assert.equal(assistantEdit.data?.code, 'ADMIN_FORBIDDEN');
  assert.equal((await GET(assistant.token, '/api/admin/system')).status, 403, '助教不可访问系统状态');

  assert.equal((await GET(proctor.token, '/api/exam/list')).status, 200, '监考员可看考试记录');
  assert.equal((await GET(teacher.token, '/api/exam/list')).status, 200, '教师可看考试记录');
  assert.equal((await GET(student.token, '/api/exam/list')).status, 403, '学生不可看全站考试记录');
  assert.equal((await GET(proctor.token, '/api/admin/quality')).status, 403, '监考员不可访问题库质量');
  const proctorPublish = await POST(proctor.token, '/api/admin/exams/validate-publish', { title: 'x', questionIds: [] });
  assert.equal(proctorPublish.status, 403);
  assert.ok(/监考员仅可执行监考相关操作/.test(proctorPublish.data?.error || ''), '监考员不能发布考试');
  const proctorConduct = await POST(proctor.token, '/api/admin/exams/nonexistent-exam/conduct', { action: 'warn' });
  assert.notEqual(proctorConduct.data?.code, 'ADMIN_FORBIDDEN', '监考员执行监考动作不应被权限层拦截');

  const studentPerms = await GET(student.token, '/api/admin/permissions');
  assert.equal(studentPerms.status, 403, '学生不可读取后台权限');
  assert.equal(studentPerms.data?.error, '需要管理员权限');
  assert.equal((await GET(student.token, '/api/admin/events')).status, 403, '学生不可读事件中心');
  assert.equal((await GET(student.token, '/api/admin/overview')).status, 403, '学生不可读后台概览');

  const auditForbidden = await GET(adminToken, '/api/admin/audit?limit=100&action=admin.forbidden');
  assert.equal(auditForbidden.status, 200);
  assert.ok(JSON.stringify(auditForbidden.data || {}).includes('admin.forbidden'), '越权请求应写入审计（admin.forbidden）');
  summary.checks.push('permissions', 'forbidden-audit');

  /* ①b 反作弊复核工作台：员工可读，教师/助教/监考员可提交复核；学生不可访问 */
  for (const token of [adminToken, teacher.token, assistant.token, proctor.token]) {
    const r = await GET(token, '/api/admin/proctor-review');
    assert.equal(r.status, 200, '后台员工应能读取复核队列：' + (r.data?.error || ''));
    assert.ok(Array.isArray(r.data?.items) && r.data?.summary && Array.isArray(r.data?.examOptions),
      '复核队列应返回 items / summary / examOptions');
  }
  const studentReview = await GET(student.token, '/api/admin/proctor-review');
  assert.equal(studentReview.status, 403, '学生不可访问复核工作台');
  const fakeClue = { examId: 'no-such-exam', uid: 'none', kind: 'geo-anomaly', at: 1234567890, status: 'confirmed', note: '不存在的线索' };
  for (const token of [teacher.token, assistant.token, proctor.token]) {
    const r = await POST(token, '/api/admin/proctor-review', fakeClue);
    assert.equal(r.status, 404, '通过权限校验后应因线索不存在返回 404');
    assert.notEqual(r.data?.code, 'ADMIN_FORBIDDEN', '员工提交复核不应被权限层拦截');
  }
  const badReviewStatus = await POST(proctor.token, '/api/admin/proctor-review', { ...fakeClue, status: 'weird' });
  assert.equal(badReviewStatus.status, 400, '非法复核结论应返回 400');
  const missingClue = await POST(proctor.token, '/api/admin/proctor-review', { status: 'pending' });
  assert.equal(missingClue.status, 400);
  assert.match(missingClue.data?.error || '', /线索标识/);
  summary.checks.push('proctor-review');

  /* ② 危险操作保护：用户删除 */
  const deleteTarget = assistant;
  {
    const missing = await DEL(adminToken, `/api/admin/users/${deleteTarget.id}`);
    assert.equal(missing.status, 403, '缺少确认信息应 403');
    assert.equal(missing.data?.code, 'ADMIN_CONFIRM_REQUIRED');
    assert.equal(missing.data?.danger?.word, 'DELETE');
    assert.equal(missing.data?.danger?.reason, true);
    assert.equal(missing.data?.danger?.password, true);

    const shortReason = await DEL(adminToken, `/api/admin/users/${deleteTarget.id}`, confirmHeaders('DELETE', { reason: 'x' }));
    assert.equal(shortReason.status, 403, '原因过短应 403');
    assert.equal(shortReason.data?.code, 'ADMIN_CONFIRM_INVALID');
    assert.ok(/原因/.test(shortReason.data?.error || ''));

    const wrongWord = await DEL(adminToken, `/api/admin/users/${deleteTarget.id}`, confirmHeaders('GO', { reason: '删除测试账号' }));
    assert.equal(wrongWord.status, 403);
    assert.equal(wrongWord.data?.code, 'ADMIN_CONFIRM_INVALID');

    const noPassword = await DEL(adminToken, `/api/admin/users/${deleteTarget.id}`, confirmHeaders('DELETE', { reason: '删除测试账号', includePassword: false }));
    assert.equal(noPassword.status, 403, '没有管理员密码应 403');
    assert.ok(/密码/.test(noPassword.data?.error || ''));

    const wrongPassword = await DEL(adminToken, `/api/admin/users/${deleteTarget.id}`, confirmHeaders('DELETE', { reason: '删除测试账号', password: 'wrong-password' }));
    assert.equal(wrongPassword.status, 403);
    assert.equal(wrongPassword.data?.code, 'ADMIN_CONFIRM_INVALID');
    assert.ok(/密码不正确/.test(wrongPassword.data?.error || ''));
    assert.equal((await GET(adminToken, '/api/admin/users')).data.some(u => u.id === deleteTarget.id), true, '未通过确认时账号仍在');

    const okDelete = await DEL(adminToken, `/api/admin/users/${deleteTarget.id}`, confirmHeaders('DELETE', { reason: '删除测试账号' }));
    assert.equal(okDelete.status, 200, '正确确认后应删除成功：' + (okDelete.data?.error || ''));
    assert.equal((await GET(adminToken, '/api/admin/users')).data.some(u => u.id === deleteTarget.id), false, '删除后账号应从列表消失');
    summary.checks.push('danger-delete');
  }

  /* 危险操作：重置密码（RESET：无需原因，需密码） */
  {
    const noHeaders = await POST(adminToken, `/api/admin/users/${proctor.id}/password`, {});
    assert.equal(noHeaders.status, 403);
    assert.equal(noHeaders.data?.code, 'ADMIN_CONFIRM_REQUIRED');
    assert.equal(noHeaders.data?.danger?.word, 'RESET');
    assert.equal(noHeaders.data?.danger?.reason, false);
    const reset = await POST(adminToken, `/api/admin/users/${proctor.id}/password`, {}, confirmHeaders('RESET', { includeReason: false }));
    assert.equal(reset.status, 200, '正确确认后应能重置密码：' + (reset.data?.error || ''));
    assert.ok(reset.data?.temporaryPassword, '重置应返回临时口令');
    summary.checks.push('danger-reset');
  }

  /* 危险操作：改角色（ROLE） —— 把被重置密码的监考员改成助教，再改回监考员 */
  {
    const missing = await POST(adminToken, `/api/admin/users/${proctor.id}/role`, { role: 'assistant' });
    assert.equal(missing.status, 403);
    assert.equal(missing.data?.danger?.word, 'ROLE');
    const changed = await POST(adminToken, `/api/admin/users/${proctor.id}/role`, { role: 'assistant' }, confirmHeaders('ROLE', { reason: '回归测试：调整角色' }));
    assert.equal(changed.status, 200, '正确确认后应能改角色');
    const restored = await POST(adminToken, `/api/admin/users/${proctor.id}/role`, { role: 'proctor' }, confirmHeaders('ROLE', { reason: '回归测试：恢复角色' }));
    assert.equal(restored.status, 200);
    summary.checks.push('danger-role');
  }

  /* 危险操作：安全策略（POLICY） */
  {
    const missing = await POST(adminToken, '/api/admin/security', { action: 'set-policy', strictness: 'standard' });
    assert.equal(missing.status, 403);
    assert.equal(missing.data?.code, 'ADMIN_CONFIRM_REQUIRED');
    assert.equal(missing.data?.danger?.kind, 'security.policy');
    assert.equal(missing.data?.danger?.word, 'POLICY');
    const ok = await POST(adminToken, '/api/admin/security', { action: 'set-policy', strictness: 'standard' }, confirmHeaders('POLICY', { reason: '回归测试：恢复标准策略' }));
    assert.equal(ok.status, 200, '正确确认后应能改安全策略：' + (ok.data?.error || ''));
    assert.equal(ok.data?.snapshot?.policy?.strictness, 'standard');
    summary.checks.push('danger-policy');
  }

  /* ③ 事件中心：安全处置产生事件 → 已读 → 清空（需确认） */
  {
    const list = await GET(adminToken, '/api/admin/events?limit=50');
    assert.equal(list.status, 200);
    assert.ok(Array.isArray(list.data.items), '事件列表应为数组');
    assert.ok(list.data.items.some(e => e.type === 'security.policy.set'), '安全策略调整应产生事件');
    assert.equal(typeof list.data.unread, 'number');
    assert.ok(list.data.total >= 1);
    assert.equal(list.data.webhook?.enabled, false, '未配置 Webhook 时应标记为未启用');

    const firstUnread = list.data.items.find(e => !e.read);
    assert.ok(firstUnread, '应存在未读事件');
    const readOne = await POST(adminToken, '/api/admin/events/read', { ids: [firstUnread.id] });
    assert.equal(readOne.status, 200);
    assert.ok(readOne.data.changed >= 1);
    const afterRead = await GET(adminToken, '/api/admin/events?limit=50');
    const hit = afterRead.data.items.find(e => e.id === firstUnread.id);
    assert.ok(hit?.read === true, '标记后该事件应为已读');

    const teacherList = await GET(teacher.token, '/api/admin/events?limit=20');
    assert.equal(teacherList.status, 200, '教师可查看工作台事件');
    const teacherRead = await POST(teacher.token, '/api/admin/events/read', {});
    assert.equal(teacherRead.status, 200, '只读角色也可标记事件已读');
    assert.equal((await POST(teacher.token, '/api/admin/events/clear', {})).status, 403, '教师不可清空事件中心');

    const missing = await POST(adminToken, '/api/admin/events/clear', {});
    assert.equal(missing.status, 403);
    assert.equal(missing.data?.danger?.word, 'CLEAR');
    const cleared = await POST(adminToken, '/api/admin/events/clear', {}, confirmHeaders('CLEAR', { reason: '回归测试：清空事件' }));
    assert.equal(cleared.status, 200, '正确确认后应能清空事件：' + (cleared.data?.error || ''));
    assert.ok(cleared.data.removed >= 1);
    const afterClear = await GET(adminToken, '/api/admin/events?limit=50');
    assert.equal(afterClear.data.total, 1, '清空后只保留“事件中心已清空”这一条记录');
    assert.equal(afterClear.data.items[0]?.type, 'events.clear');
    summary.checks.push('events');
  }

  /* ④ 题库质量分析 */
  {
    const q = await GET(adminToken, '/api/admin/quality');
    assert.equal(q.status, 200, '质量接口应 200：' + (q.data?.error || ''));
    assert.equal(q.data.summary.total, QUESTION_TOTAL, '质量分析覆盖全部题目');
    assert.equal(q.data.rows.length, QUESTION_TOTAL);
    assert.equal(q.data.summary.attempted + q.data.summary.unattempted, QUESTION_TOTAL, '已作答 + 无人作答 应等于总题数');
    const row = q.data.rows[0];
    for (const key of ['id', 'code', 'title', 'topic', 'level', 'published', 'attempts', 'accepted', 'passRate', 'learners', 'solvedUsers', 'avgAttempts', 'status']) {
      assert.ok(key in row, `质量行应包含 ${key}`);
    }
    assert.equal(q.data.rows.every(r => r.attempts === 0 && r.status === 'unattempted'), true, '无提交时所有题应为 unattempted');
    summary.checks.push('quality');
  }

  /* ⑤ 数据大屏 */
  {
    const d = await GET(adminToken, '/api/admin/dashboard?days=7');
    assert.equal(d.status, 200, '大屏接口应 200：' + (d.data?.error || ''));
    assert.equal(d.data.rows.length, 7, '近 7 天应返回 7 个日期桶');
    assert.equal(d.data.days, 7);
    assert.ok(d.data.totals && typeof d.data.totals.submissions === 'number');
    assert.ok(d.data.rows.every(r => typeof r.submissions === 'number' && typeof r.passRate === 'number'));
    assert.ok(d.data.rows[0].date <= d.data.rows[6].date, '日期应递增');
    const clamp = await GET(adminToken, '/api/admin/dashboard?days=999');
    assert.ok(clamp.data.rows.length <= 60, '天数应被限制在 60 以内');
    summary.checks.push('dashboard');
  }

  /* ⑥ 自动备份 */
  {
    const empty = await GET(adminToken, '/api/admin/backups');
    assert.equal(empty.status, 200);
    assert.ok(Array.isArray(empty.data.items));
    assert.ok(empty.data.keep >= 1 && empty.data.intervalMs >= 3600000);
    assert.equal((await GET(teacher.token, '/api/admin/backups')).status, 403, '教师不可访问备份');

    const run = await POST(adminToken, '/api/admin/backups/run', {});
    assert.equal(run.status, 200, '立即备份应成功：' + (run.data?.error || ''));
    assert.match(run.data.result.name, /^code-judge-auto-\d{8}-\d{6}\.json$/, '备份文件名应带时间戳');
    assert.ok(run.data.result.size > 1000, '备份文件应有内容');
    assert.ok(Array.isArray(run.data.items) && run.data.items.length >= 1);
    assert.ok(existsSync(path.join(srvDir, 'backups', 'auto', run.data.result.name)), '自动备份应写入 data/backups/auto');

    const rawFile = await fetch(BASE + '/api/admin/backups/file?name=' + encodeURIComponent(run.data.result.name), {
      headers: { Authorization: 'Bearer ' + adminToken },
    });
    assert.equal(rawFile.status, 200, '应能下载自动备份');
    const rawContainer = await rawFile.json();
    assert.equal(rawContainer?._meta?.format, 'code-judge-backup-enc-v1', '自动备份默认下载应为加密容器');
    assert.ok(rawContainer.sealed?.ct && !rawContainer.files, '加密容器不应泄露明文快照');

    const file = await fetch(BASE + '/api/admin/backups/file?name=' + encodeURIComponent(run.data.result.name) + '&decrypted=1', {
      headers: { Authorization: 'Bearer ' + adminToken },
    });
    assert.equal(file.status, 200, '应能下载自动备份');
    const snapshot = await file.json();
    assert.ok(snapshot.files && typeof snapshot.files === 'object', '备份应为含 files 的快照，实际 keys=' + Object.keys(snapshot || {}).join(','));
    assert.ok('questions.json' in snapshot.files, '快照应包含题库');

    const traversal = await GET(adminToken, '/api/admin/backups/file?name=' + encodeURIComponent('../users.json'));
    assert.equal(traversal.status, 400, '合法性校验应拒绝路径穿越');
    const absent = await GET(adminToken, '/api/admin/backups/file?name=code-judge-auto-20000101-000000.json');
    assert.equal(absent.status, 404, '不存在的备份应返回 404');
    summary.checks.push('backups');
  }

  /* ⑦ WebSocket 实时推送：管理员收到系统域事件，教师（无 system 权限）不收 */
  {
    const WS = globalThis.WebSocket;
    if (typeof WS === 'function') {
      const openWs = token => new Promise((resolve, reject) => {
        const ws = new WS(`ws://127.0.0.1:${port}/ws`, ['codejudge', 'auth.' + token]);
        const timer = setTimeout(() => { try { ws.close(); } catch { /* ignore */ } reject(new Error('WebSocket 连接超时')); }, 6000);
        ws.addEventListener('open', () => { clearTimeout(timer); resolve(ws); });
        ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('WebSocket 连接失败')); });
      });
      const waitFor = (ws, predicate, timeoutMs = 6000) => new Promise(resolve => {
        const timer = setTimeout(() => { ws.removeEventListener('message', onMsg); resolve(null); }, timeoutMs);
        const onMsg = ev => {
          let msg = null;
          try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : ''); } catch { return; }
          if (msg && predicate(msg)) {
            clearTimeout(timer);
            ws.removeEventListener('message', onMsg);
            resolve(msg);
          }
        };
        ws.addEventListener('message', onMsg);
      });

      const adminWs = await openWs(adminToken);
      wsList.push(adminWs);
      const teacherWs = await openWs(teacher.token);
      wsList.push(teacherWs);
      await sleep(300);

      const adminGot = waitFor(adminWs, m => m.type === 'admin.event' && m.event?.type === 'backup.auto');
      const teacherGot = waitFor(teacherWs, m => m.type === 'admin.event' && m.event?.type === 'backup.auto', 1500);
      const run = await POST(adminToken, '/api/admin/backups/run', {});
      assert.equal(run.status, 200);
      const [aMsg, tMsg] = await Promise.all([adminGot, teacherGot]);
      assert.ok(aMsg?.event?.title, '管理员应实时收到备份事件');
      assert.equal(tMsg, null, '教师不应收到系统域事件');
      summary.checks.push('realtime');
    }
  }

  /* ⑧ 接线断言 */
  {
    const read = rel => readFileSync(path.join(ROOT, rel), 'utf8');
    const adminHtml = read('public/admin.html');
    const adminJs = read('public/js/admin.js');
    const adminModules = readFileSync ? (await import('node:fs')).readdirSync(path.join(ROOT, 'public/js/admin'))
      .filter(name => name.endsWith('.js')).map(name => read('public/js/admin/' + name)).join('\n') : '';
    const adminAll = adminJs + '\n' + adminModules;
    const adminCss = read('public/css/admin.css');
    const apiJs = read('public/js/api.js');
    const realtimeJs = read('public/js/realtime.js');
    assert.ok(adminHtml.includes('css/admin.css'), '后台页面应加载后台专属样式');
    for (const view of ['dashboard', 'events', 'quality']) {
      assert.ok(adminHtml.includes(`data-view="${view}"`), `后台页面应包含 ${view} 视图`);
    }
    assert.ok(adminHtml.includes('id="adminEventBtn"') && adminHtml.includes('id="adminViewTitle"'), '顶栏事件入口与页面头应存在');
    assert.ok(adminHtml.includes('data-bulk-user="teacher"') && adminHtml.includes('value="proctor"'), '用户视图应支持新角色');
    assert.ok(adminJs.includes('mountAdminGuard') && adminJs.includes('bindInsights') && adminJs.includes('applyAdminPermissions'));
    assert.ok(adminAll.includes('async function loadDashboard') && adminAll.includes('async function loadQuality') && adminAll.includes('async function loadEvents'));
    assert.ok(adminJs.includes('role-select') && adminJs.includes('function canWrite'), '用户角色切换与只读控制应存在');
    assert.ok(apiJs.includes("ADMIN_CONFIRM_REQUIRED") && apiJs.includes('setAdminGuardHandler'), '请求层应处理危险操作二次确认');
    assert.ok(realtimeJs.includes('admin.event'), '实时客户端应处理管理事件');
    assert.ok(adminCss.includes('.view-head') && adminCss.includes('.admin-guard') && adminCss.includes('.dash-chart') && adminCss.includes('.ev-item'), '后台样式应包含页面头、确认弹层、大屏与事件中心');
    assert.ok(read('server/config.js').includes('ADMIN_ALERTS') && read('server/config.js').includes('PYEXAM_ADMIN_WEBHOOK_URL'));
    assert.ok(read('server/routes/admin/index.js').includes('canAdmin') && read('server/routes/admin/index.js').includes('permissionsFor'));
    assert.ok(read('server/ws.js').includes('pushToStaff'));
    assert.ok(read('server/admin-guard.js').includes('requireDanger') && read('server/admin-guard.js').includes('ADMIN_CONFIRM_REQUIRED'));
    assert.ok(read('server/admin-events.js').includes('recordAdminEvent') && read('server/admin-events.js').includes('admin.event'));
    summary.checks.push('wiring');
  }

  console.log(JSON.stringify({ ok: true, checks: summary.checks }, null, 1));
} finally {
  for (const ws of wsList) { try { ws.close(); } catch { /* ignore */ } }
  try { child.kill(); } catch { /* ignore */ }
  await sleep(400);
  try { rmSync(srvDir, { recursive: true, force: true }); } catch { /* ignore */ }
}
