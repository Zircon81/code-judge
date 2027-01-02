/**
 * 路由契约回归（阶段 9.1）：
 *   ① 公共与认证路由：health / languages / pwa-network / crypto / auth
 *   ② 登录闸门与管理员权限：未登录 401、学生访问管理接口 403、未知接口 404
 *   ③ 受保护领域路由：mode/exam、questions/solution、judge/run、学习域、AI 域、管理各子域
 *   ④ 保持路径、方法、状态码、错误文案与响应结构，防止路由拆分引入行为漂移
 * 用法：node tools/check-routes.js
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_TEST = mkdtempSync(path.join(tmpdir(), 'judge-routes-'));
const PORT = Number(process.env.PYEXAM_TEST_PORT) || 5473;
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: PASS, PYEXAM_DATA_DIR: DATA_TEST,
    PYEXAM_TEST_MODE: '1', PYEXAM_AI_WARMUP: '0', PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

async function call(pathname, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  /* 危险操作二次确认（set-policy）：确认词 + 原因 + 管理员密码 */
  if (method === 'POST' && pathname === '/api/admin/security' && String(body?.action || '') === 'set-policy') {
    headers['X-Admin-Confirm'] = 'POLICY';
    headers['X-Admin-Reason'] = encodeURIComponent('routes regression test');
    headers['X-Admin-Password'] = PASS;
  }
  const res = await fetch(BASE + pathname, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data, headers: res.headers };
}

let passed = 0;
function check(name, fn) {
  try { fn(); passed += 1; }
  catch (error) { console.error('  [失败] ' + name + '：' + error.message); throw error; }
}
async function expect(pathname, opts, status, { error, test } = {}) {
  const res = await call(pathname, opts);
  passed += 1;
  const label = (opts?.method || 'GET') + ' ' + pathname;
  assert.equal(res.status, status, `${label} 状态码应为 ${status}，实际 ${res.status}：${JSON.stringify(res.data).slice(0, 160)}`);
  if (error !== undefined) assert.ok(String(res.data?.error || '').includes(error), `${label} 错误信息应包含「${error}」，实际 ${JSON.stringify(res.data)}`);
  if (test) assert.ok(test(res), `${label} 响应结构不符合契约`);
  return res;
}

try {
  let ready = false;
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(BASE + '/api/health'); if (r.ok) { ready = true; break; } } catch { /* retry */ }
    await sleep(250);
  }
  if (!ready) throw Error('测试服务未就绪：' + log.slice(-500));
  await sleep(300);

  /* ① 公共与认证路由 */
  const health = await expect('/api/health', {}, 200, { test: r => r.data?.ok === true && r.data?.limits && r.data?.isolation && typeof r.data?.questions === 'number' });
  const publicQuestions = await expect('/api/questions', {}, 401, { error: '请先登录' });
  check('未登录 /api/questions 返回 401 needLogin', () => assert.equal(publicQuestions.data.needLogin, true));
  await expect('/api/mode', {}, 401, { error: '请先登录' });
  await expect('/api/admin/overview', {}, 401, { error: '请先登录' });
  await expect('/api/languages', {}, 200, { test: r => Array.isArray(r.data?.languages) && r.data.languages.length >= 1 });
  await expect('/api/pwa-network', {}, 200, { test: r => r.data && typeof r.data.id === 'string' });
  await expect('/api/crypto/pubkey', {}, 200, { test: r => typeof r.data?.pem === 'string' && r.data?.alg === 'RSA-OAEP-256' });
  await expect('/api/crypto/handshake', { method: 'POST', body: {} }, 400, { error: '缺少会话密钥' });
  await expect('/api/auth/unknown', {}, 404, { error: '未知的认证接口' });
  const wrongLogin = await call('/api/auth/login', { method: 'POST', body: { username: 'administrator', password: 'wrong-pass' } });
  check('错误密码登录应被拒绝', () => assert.ok(wrongLogin.status >= 400 && wrongLogin.status < 500 && !wrongLogin.data?.token));
  await expect('/api/no-such-path', {}, 401, { error: '请先登录' });

  const adminLogin = await expect('/api/auth/login', { method: 'POST', body: { username: 'administrator', password: PASS } }, 200, { test: r => typeof r.data?.token === 'string' });
  const A = adminLogin.data.token;
  const register = await expect('/api/auth/register', { method: 'POST', body: { username: 'route_stu', password: 'route-pass-1234' } }, 200, { test: r => typeof r.data?.token === 'string' && r.data?.user?.role === 'student' });
  const S = register.data.token;
  await expect('/api/auth/me', { token: A }, 200, { test: r => r.data?.user?.role === 'admin' });
  await expect('/api/unknown', { token: S }, 404, { error: '未知接口：/api/unknown' });

  /* ② 权限与题库 / 判题 / 学习域 */
  await expect('/api/admin/overview', { token: S }, 403, { error: '需要管理员权限' });
  await expect('/api/admin/unknown', { token: A }, 404, { error: '未知的管理接口' });
  await expect('/api/admin/security', {}, 401, { error: '请先登录' });
  await expect('/api/admin/security', { token: S }, 403, { error: '需要管理员权限' });
  await expect('/api/admin/security', { token: A }, 200, { test: res => res.data && Array.isArray(res.data.blockedIps) && Array.isArray(res.data.lockedAccounts) && Array.isArray(res.data.events) && typeof res.data.stats?.events24h === 'number' });
  await expect('/api/admin/security', { method: 'POST', body: { action: 'ban-ip', ip: 'not-an-ip' }, token: A }, 400, { error: 'IP 地址格式不正确' });
  await expect('/api/admin/security', { method: 'POST', body: { action: 'ban-ip', ip: '127.0.0.1', minutes: 5 }, token: A }, 400, { error: '本机回环地址不参与 IP 封禁' });
  await expect('/api/admin/security', { method: 'POST', body: { action: 'clear-events' }, token: A }, 200, { test: res => res.data?.ok === true && Array.isArray(res.data?.snapshot?.events) });
  await expect('/api/admin/security/lookup?ip=8.8.8.8', { token: A }, 200, { test: res => res.data?.ip === '8.8.8.8' && res.data?.network?.type === 'datacenter' });
  await expect('/api/admin/security/lookup?ip=not-an-ip', { token: A }, 400, { error: 'IP 地址格式不正确' });
  await expect('/api/admin/security', { method: 'POST', body: { action: 'set-policy', strictness: 'strict' }, token: A }, 200, { test: res => res.data?.policy?.strictness === 'strict' && res.data?.snapshot?.policy?.effective?.challengeScore === 30 });
  await expect('/api/admin/security', { method: 'POST', body: { action: 'set-policy', strictness: 'standard' }, token: A }, 200, { test: res => res.data?.snapshot?.policy?.strictness === 'standard' && res.data?.snapshot?.policy?.effective?.challengeScore === 45 });
  await expect('/api/security/telemetry', { method: 'POST', body: {} }, 401, { error: '请先登录' });
  await expect('/api/security/telemetry', { method: 'POST', body: { signals: { webdriver: false } }, token: S }, 200, { test: res => res.data?.ok === true });
  const questions = await expect('/api/questions', { token: S }, 200, { test: r => Array.isArray(r.data) && r.data.length > 0 });
  await expect('/api/questions', { method: 'HEAD', token: S }, 200);
  const qid = questions.data[0].id;
  await expect('/api/mode', { token: S }, 200, { test: r => r.data?.mode === 'practice' && r.data?.exam === null });
  await expect('/api/solution', { token: S }, 400, { error: '缺少题号' });
  await expect('/api/solution/no-such-question', { token: S }, 404, { error: '题目不存在' });
  await expect('/api/question-stats', { token: S }, 400, { error: '缺少 id' });
  await expect('/api/question-stats?id=' + encodeURIComponent(qid), { token: S }, 200, { test: r => r.data && typeof r.data === 'object' });
  await expect('/api/heatmap', { token: S }, 200, { test: r => Array.isArray(r.data?.days) && r.data?.summary });
  await expect('/api/daily', { token: S }, 200, { test: r => r.data?.question?.id });
  await expect('/api/mistakes', { token: S }, 200, { test: r => Array.isArray(r.data?.mistakes) });
  await expect('/api/judge/progress/no-such-job', { token: S }, 404, { error: '判题任务不存在' });
  await expect('/api/judge', { method: 'POST', body: {}, token: S }, 400, { error: '代码为空' });
  await expect('/api/run', { method: 'POST', body: {}, token: S }, 400, { error: '代码为空' });
  await expect('/api/submissions', { token: S }, 200, { test: r => Array.isArray(r.data) });
  await expect('/api/stats', { token: S }, 200, { test: r => typeof r.data?.totalSubmissions === 'number' });

  /* 学习域 */
  await expect('/api/drafts', { token: S }, 200);
  await expect('/api/drafts', { method: 'POST', body: {}, token: S }, 400, { error: '缺少 questionId 或 lang' });
  await expect('/api/assignments', { token: S }, 200, { test: r => Array.isArray(r.data) });
  await expect('/api/user/settings', { token: S }, 200, { test: r => r.data?.settings && typeof r.data.settings === 'object' });
  await expect('/api/user/settings', { method: 'POST', body: { patch: {} }, token: S }, 200, { test: r => r.data?.settings !== undefined });
  await expect('/api/notify/pref', { token: S }, 200, { test: r => 'pref' in (r.data || {}) });
  await expect('/api/notify/pref', { method: 'POST', body: { pref: {} }, token: S }, 200, { test: r => 'pref' in (r.data || {}) });
  await expect('/api/notes', { token: S }, 200);
  await expect('/api/leaderboard', { token: S }, 200, { test: r => Array.isArray(r.data?.rows) });
  await expect('/api/favorites', { token: S }, 200, { test: r => Array.isArray(r.data) });
  await expect('/api/practice', { token: S }, 404, { error: '未知的 practice 操作' });

  /* AI 域（不触发真实模型推理） */
  await expect('/api/tutor-status', { token: S }, 200, { test: r => Array.isArray(r.data?.catalog) });
  await expect('/api/chat', { method: 'POST', body: { action: 'list' }, token: S }, 200, { test: r => Array.isArray(r.data?.chats) && typeof r.data?.archivedCount === 'number' });
  await expect('/api/chat', { method: 'POST', body: { action: 'get', id: 'no-such-chat' }, token: S }, 404, { error: '对话不存在' });
  await expect('/api/chat', { method: 'POST', body: { action: 'unknown' }, token: S }, 400, { error: '请选择对话操作' });
  await expect('/api/ai-memory', { token: S }, 200, { test: r => r.data?.preferences && typeof r.data?.enabled === 'boolean' });
  await expect('/api/ai-usage-detail', { token: S }, 200, { test: r => r.data?.quota && Array.isArray(r.data?.days) });
  await expect('/api/ai-quota', { token: S }, 200, { test: r => r.data?.windows });
  await expect('/api/user/ai-provider', { token: S }, 200, { test: r => Array.isArray(r.data?.presets) && typeof r.data?.allowed === 'boolean' });
  await expect('/api/ai-prompts', { method: 'POST', body: { action: 'list' }, token: S }, 403, { error: '仅管理员可用' });
  await expect('/api/ai-prompts', { method: 'POST', body: { action: 'list' }, token: A }, 200, { test: r => Array.isArray(r.data?.prompts) && r.data.prompts.length >= 20 });
  await expect('/api/ai-landing', { method: 'POST', body: { action: 'parse' }, token: S }, 403, { error: '仅管理员可用' });
  await expect('/api/question-ai', { method: 'POST', body: { queries: [] }, token: S }, 400, { error: '请提供 1～500 字' });
  await expect('/api/tutor-validate', { method: 'POST', body: {}, token: S }, 403, { error: '仅管理员可用' });
  await expect('/api/ai-management', { token: A }, 200, { test: r => r.data?.config && r.data?.status });

  /* 管理各子域（system / users / classes / assignments / operations / questions / exams / leaderboard / judge） */
  await expect('/api/admin/overview', { token: A }, 200, { test: r => typeof r.data?.questionCount === 'number' && r.data?.questionCount > 0 });
  await expect('/api/admin/users', { token: A }, 200, { test: r => Array.isArray(r.data) && r.data.some(u => u.username === 'route_stu') });
  await expect('/api/admin/classes', { token: A }, 200, { test: r => Array.isArray(r.data) });
  await expect('/api/admin/assignments', { token: A }, 200, { test: r => Array.isArray(r.data) });
  await expect('/api/admin/leaderboard', { token: A }, 200, { test: r => Array.isArray(r.data?.rows) && r.data?.scoring });
  await expect('/api/admin/system', { token: A }, 200, { test: r => r.data?.run && typeof r.data.run.startedAt === 'number' });
  await expect('/api/admin/judge-status', { token: A }, 200, { test: r => r.data?.isolation && r.data?.queue });
  await expect('/api/admin/judge-jobs/no-such-job', { token: A }, 404, { error: '任务不存在' });
  await expect('/api/admin/judge-lab', { method: 'POST', body: { task: 'no-such-lab' }, token: A }, 400, { error: '未知实验任务' });
  await expect('/api/admin/ai-usage', { token: A }, 200, { test: r => Array.isArray(r.data?.days) && r.data?.today });
  await expect('/api/admin/ai-dashboard?days=7', { token: A }, 200, { test: r => r.data?.usage?.totals && r.data?.activity && r.data?.evaluation?.models });
  await expect('/api/admin/exam-summary', { method: 'POST', body: {}, token: A }, 400, { error: '缺少考试编号' });
  await expect('/api/admin/class-draft', { method: 'POST', body: {}, token: A }, 404, { error: '班级不存在' });
  await expect('/api/admin/restore/status', { token: A }, 200, { test: r => typeof r.data?.phase === 'string' });
  await expect('/api/admin/audit', { token: A }, 200, { test: r => Array.isArray(r.data?.rows) && typeof r.data?.total === 'number' });
  await expect('/api/admin/trace', { token: A }, 200, { test: r => Array.isArray(r.data?.rows) });
  await expect('/api/admin/integrity/check', { token: A }, 200, { test: r => r.data && typeof r.data?.ok === 'boolean' });
  await expect('/api/admin/questions', { token: A }, 200, { test: r => Array.isArray(r.data?.questions) && r.data.questions.length === questions.data.length });
  await expect('/api/admin/questions/export', { token: A }, 200, { test: r => Array.isArray(r.data?.questions) && r.data.questions.length === questions.data.length });
  await expect('/api/admin/questions/no-such/validate', { method: 'POST', body: {}, token: A }, 404, { error: '题目不存在' });
  await expect('/api/admin/questions/import', { method: 'POST', body: [], token: A }, 400, { error: '导入内容必须是非空数组' });
  await expect('/api/admin/exams/validate-publish', { method: 'POST', body: { questionIds: 'bad' }, token: A }, 400, { error: '考试题单必须是数组' });
  await expect('/api/admin/exams/no-such-exam', { token: A }, 404, { error: '考试不存在' });
  await expect('/api/admin/exams/no-such-exam', { method: 'PATCH', body: {}, token: A }, 404, { error: '考试不存在' });
  await expect('/api/admin/exams', { token: A }, 404, { error: '未知的管理接口' });

  console.log(`路由契约回归通过：公共/认证、权限与学习域、AI 域、管理各子域共 ${passed} 项接口契约断言`);
} catch (error) {
  console.error('路由契约回归失败：', error.message);
  if (log) console.error(log.slice(-1500));
  process.exitCode = 1;
} finally {
  child.kill();
  await sleep(400);
  try { rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 忽略清理失败 */ }
}
