/**
 * 隐私与数据留存回归（v2.89）。
 *
 * 覆盖：
 *   ① 按天留存：审计 / 管理事件 / AI 会话按配置天数裁剪过期记录；
 *   ② 个人数据导出：本人导出可拿到资料、草稿、笔记、收藏、提交记录；
 *   ③ 账号注销：确认词与密码校验、失败提示、匿名化保留用户记录与提交/成绩；
 *      个人内容（草稿/笔记/收藏/AI 数据/设置/偏好）被清除，原密码无法登录；
 *   ④ 管理员代导出与代注销（危险操作二次确认 + 管理员密码）。
 *
 * 用法：node tools/check-privacy.js
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const out = {};
const verdict = {};
const record = (name, cond) => { out[name] = !!cond; verdict[name] = !!cond; };

/* ---------------- ① 纯模块：留存清理 ---------------- */
const UNIT_DIR = path.join(ROOT, 'data-test-privacy-unit');
try {
  fs.rmSync(UNIT_DIR, { recursive: true, force: true });
  fs.mkdirSync(UNIT_DIR, { recursive: true });
  process.env.PYEXAM_DATA_DIR = UNIT_DIR;
  process.env.PYEXAM_DISABLE_DOCKER = '1';
  const vault = await import('../server/vault.js');
  await vault.initVault();
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;
  const oldTs = now - 400 * day;
  fs.writeFileSync(path.join(UNIT_DIR, 'audit.json'), JSON.stringify([
    { id: 'new', ts: now, action: 'a', detail: 'n', ip: '', ok: true },
    { id: 'old', ts: oldTs, action: 'a', detail: 'o', ip: '', ok: true },
  ]));
  fs.writeFileSync(path.join(UNIT_DIR, 'admin-events.json'), JSON.stringify({
    updatedAt: now,
    events: [{ id: 'evt-new', at: now, title: '新事件' }, { id: 'evt-old', at: oldTs, title: '旧事件' }],
  }));
  fs.writeFileSync(path.join(UNIT_DIR, 'ai-chats.json'), JSON.stringify([
    { id: 'chat-new', owner: 'u1', title: 'new', updatedAt: now, messages: [] },
    { id: 'chat-pinned', owner: 'u1', title: 'pinned', updatedAt: oldTs, pinned: true, messages: [] },
    { id: 'chat-old', owner: 'u1', title: 'old', updatedAt: oldTs, messages: [] },
  ]));
  const privacy = await import('../server/privacy.js');
  const retention = await privacy.runRetention({ now });
  record('retentionCounts', retention.audit === 1 && retention.adminEvents === 1 && retention.aiChats === 1);
  const auditLeft = JSON.parse(fs.readFileSync(path.join(UNIT_DIR, 'audit.json'), 'utf8'));
  record('retentionAuditKeptRecent', auditLeft.length === 1 && auditLeft[0].id === 'new');
  const eventsLeft = JSON.parse(fs.readFileSync(path.join(UNIT_DIR, 'admin-events.json'), 'utf8'));
  record('retentionEventsKeptRecent', eventsLeft.events.length === 1 && eventsLeft.events[0].id === 'evt-new');
  const chatsLeft = JSON.parse(fs.readFileSync(path.join(UNIT_DIR, 'ai-chats.json'), 'utf8'));
  record('retentionChatsKeptRecentAndPinned', chatsLeft.length === 2 && !chatsLeft.some(c => c.id === 'chat-old'));
  const auditCheck = await import('../server/audit.js');
  record('retentionAuditChainStillValid', (await auditCheck.verifyChain()).ok === true);
} catch (error) {
  out.unitFatal = String(error.stack || error.message).slice(0, 400);
  verdict.unitFatal = false;
}

/* ---------------- ② HTTP 端到端：导出 + 注销 + 管理员代操作 ---------------- */
const SERVER_DIR = path.join(ROOT, 'data-test-privacy-server');
const PORT = 9440 + Math.floor(Math.random() * 40);
const BASE = 'http://127.0.0.1:' + PORT;
const ADMIN_PASS = 'Privacy-admin-pass-1';
fs.rmSync(SERVER_DIR, { recursive: true, force: true });
fs.mkdirSync(SERVER_DIR, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, 'public', 'data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(SERVER_DIR, f));
}
fs.writeFileSync(path.join(SERVER_DIR, 'solutions.json'), '{}', 'utf8');
fs.writeFileSync(path.join(SERVER_DIR, 'users.json'), '[]', 'utf8');

const env = { ...process.env };
for (const key of Object.keys(env)) {
  if (key.startsWith('PYEXAM_') || key === 'ADMIN_PASSWORD') delete env[key];
}
const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...env,
    PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: ADMIN_PASS, PYEXAM_DATA_DIR: SERVER_DIR,
    PYEXAM_DISABLE_DOCKER: '1', PYEXAM_AI_WARMUP: '0', PYEXAM_TEST_MODE: '1',
    PYEXAM_RATE_LIMIT_AUTH_MAX: '200',
  },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let stderr = '';
child.stderr.on('data', chunk => { stderr += chunk.toString(); });

async function api(pathname, { method = 'GET', body, token, headers = {} } = {}) {
  const h = { ...headers };
  if (token) h.Authorization = 'Bearer ' + token;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const res = await fetch(BASE + pathname, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  let data = null;
  try { data = await res.json(); } catch { /* 非 JSON */ }
  return { status: res.status, data };
}

try {
  let up = false;
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) { up = true; break; } } catch { /* 等待 */ }
  }
  record('serverUp', up);
  if (!up) throw new Error('服务未启动：' + stderr.slice(0, 500));

  const adminLogin = await api('/api/auth/login', { method: 'POST', body: { username: 'administrator', password: ADMIN_PASS } });
  const adminToken = adminLogin.data?.token;
  record('adminLogin', adminLogin.status === 200 && !!adminToken);

  const reg = await api('/api/auth/register', { method: 'POST', body: { username: 'privacy_student', password: 'Student-pass-123', nickname: '隐私同学' } });
  const studentToken = reg.data?.token;
  const studentId = reg.data?.user?.id;
  record('registerStudent', reg.status === 200 && !!studentToken && !!studentId);

  /* 构造学生数据：草稿 / 笔记 / 收藏 / 提交记录（直接写入活跃提交文件模拟成绩） */
  const draftRes = await api('/api/drafts', { method: 'POST', token: studentToken, body: { questionId: 'b01', lang: 'python', code: 'print("privacy-draft")' } });
  const noteRes = await api('/api/notes', { method: 'POST', token: studentToken, body: { questionId: 'b01', note: '我的笔记内容', solution: '我的题解' } });
  const favRes = await api('/api/favorites', { method: 'POST', token: studentToken, body: { questionId: 'b01' } });
  record('seedStudentData', draftRes.status === 200 && noteRes.status === 200 && favRes.status === 200);
  const submission = {
    id: 'privacy-sub-1', userId: studentId, questionId: 'b01', language: 'python', code: 'print(1)',
    ts: Date.now(), all: false, passed: 0, total: 1, status: 'WA', score: 0,
  };
  fs.writeFileSync(path.join(SERVER_DIR, 'submissions.json'), JSON.stringify([submission], null, 2));

  /* 导出 */
  const exportRes = await api('/api/privacy/export', { token: studentToken });
  const exported = exportRes.data || {};
  record('exportStatus', exportRes.status === 200 && exported.format === 'code-judge-privacy-export-v1');
  record('exportProfile', exported.profile?.username === 'privacy_student' && exported.profile?.nickname === '隐私同学');
  record('exportDrafts', JSON.stringify(exported.drafts || {}).includes('privacy-draft'));
  record('exportNotes', JSON.stringify(exported.notes || {}).includes('我的笔记内容'));
  record('exportFavorites', Array.isArray(exported.favorites) && exported.favorites.includes('b01'));
  record('exportSubmissions', Array.isArray(exported.submissions) && exported.submissions.some(s => s.id === 'privacy-sub-1' && s.code === 'print(1)'));
  record('exportNoSecrets', !JSON.stringify(exported.profile || {}).includes('hash') && !JSON.stringify(exported.profile || {}).includes('salt'));

  /* 注销：校验失败路径 */
  const noAuth = await api('/api/privacy/delete', { method: 'POST', body: { password: 'Student-pass-123', confirm: 'DELETE' } });
  record('deleteRequiresLogin', noAuth.status === 401);
  const badConfirm = await api('/api/privacy/delete', { method: 'POST', token: studentToken, body: { password: 'Student-pass-123', confirm: 'NOPE' } });
  record('deleteRejectsBadConfirm', badConfirm.status === 400 && badConfirm.data?.code === 'PRIVACY_CONFIRM');
  const badPass = await api('/api/privacy/delete', { method: 'POST', token: studentToken, body: { password: 'Wrong-pass-123', confirm: 'DELETE' } });
  record('deleteRejectsBadPassword', badPass.status === 403 && badPass.data?.code === 'PRIVACY_PASSWORD');

  /* 管理员代导出 */
  const adminExport = await api(`/api/admin/users/${studentId}/export`, { token: adminToken });
  record('adminExport', adminExport.status === 200 && adminExport.data?.profile?.id === studentId);

  /* 本人注销成功 */
  const del = await api('/api/privacy/delete', { method: 'POST', token: studentToken, body: { password: 'Student-pass-123', confirm: 'DELETE' } });
  record('deleteSuccess', del.status === 200 && del.data?.ok === true && del.data?.anonymized === true);

  /* 旧 token 失效、无法再登录 */
  const meAfter = await api('/api/auth/me', { token: studentToken });
  record('deleteRevokesSessions', meAfter.status === 401 || meAfter.data?.user === null);
  const relogin = await api('/api/auth/login', { method: 'POST', body: { username: 'privacy_student', password: 'Student-pass-123' } });
  record('deletedCannotLoginByOldName', relogin.status === 401);

  /* 匿名化：用户记录保留、显示为已注销，提交记录与成绩仍保留 */
  const usersAfter = await api('/api/admin/users?paged=1&page=1&pageSize=100', { token: adminToken });
  const listAfter = usersAfter.data?.items || usersAfter.data || [];
  const anon = Array.isArray(listAfter) ? listAfter.find(u => u.id === studentId) : null;
  record('anonymizedUserKept', !!anon && anon.anonymized === true && anon.nickname === '已注销用户' && String(anon.username).startsWith('deleted-') && anon.role === 'student');
  const subsAfter = JSON.parse(fs.readFileSync(path.join(SERVER_DIR, 'submissions.json'), 'utf8'));
  record('gradesKeptAfterDelete', subsAfter.some(s => s.id === 'privacy-sub-1' && s.userId === studentId));

  /* 个人内容确实被清除 */
  const draftsFile = JSON.parse(fs.readFileSync(path.join(SERVER_DIR, 'drafts.json'), 'utf8'));
  const notesFile = JSON.parse(fs.readFileSync(path.join(SERVER_DIR, 'notes.json'), 'utf8'));
  const favFile = JSON.parse(fs.readFileSync(path.join(SERVER_DIR, 'favorites.json'), 'utf8'));
  record('personalContentCleared',
    !Object.hasOwn(draftsFile, studentId)
    && !notesFile.some(n => n.userId === studentId)
    && !Object.hasOwn(favFile, studentId));

  /* 管理员代注销（危险操作确认） */
  const reg2 = await api('/api/auth/register', { method: 'POST', body: { username: 'privacy_student2', password: 'Student-pass-456', nickname: '第二位' } });
  const student2Id = reg2.data?.user?.id;
  const adminDelNoConfirm = await api(`/api/admin/users/${student2Id}/anonymize`, { method: 'POST', token: adminToken });
  record('adminAnonymizeRequiresDanger', adminDelNoConfirm.status === 403 && adminDelNoConfirm.data?.code === 'ADMIN_CONFIRM_REQUIRED');
  const adminDel = await api(`/api/admin/users/${student2Id}/anonymize`, {
    method: 'POST', token: adminToken,
    headers: {
      'X-Admin-Confirm': 'ANONYMIZE',
      'X-Admin-Reason': encodeURIComponent('隐私回归测试'),
      'X-Admin-Password': ADMIN_PASS,
    },
  });
  record('adminAnonymizeSuccess', adminDel.status === 200 && adminDel.data?.ok === true);

  /* 审计记录注销动作（审计异步写入，稍等落盘） */
  await sleep(500);
  const audit = await api('/api/admin/audit?limit=100', { token: adminToken });
  const auditText = JSON.stringify(audit.data?.rows || []);
  record('auditLogged', auditText.includes('privacy.delete') && auditText.includes('user.privacy.anonymize'));
} catch (error) {
  out.serverFatal = String(error.stack || error.message).slice(0, 500);
  verdict.serverFatal = false;
} finally {
  child.kill('SIGKILL');
  await sleep(300);
  try { fs.rmSync(SERVER_DIR, { recursive: true, force: true }); } catch { /* 占用忽略 */ }
  try { fs.rmSync(UNIT_DIR, { recursive: true, force: true }); } catch { /* 忽略 */ }
}

const failed = Object.entries(out).filter(([, value]) => !value);
console.log(JSON.stringify({ ...out, allOk: failed.length === 0 }, null, 1));
if (failed.length) process.exitCode = 1;
