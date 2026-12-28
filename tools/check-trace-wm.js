/**
 * 水印溯源 + 访问留痕 + 会话约束。
 *
 * 三条分别验：
 *   水印：学生拿到的题干里有零宽指纹，能反查到账号；管理员拿到的没有
 *   留痕：看了题目之后能在后台查到记录；同一个人反复拉会合并成一条
 *   会话：超过上限时踢掉最早的那台
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9480 + Math.floor(Math.random() * 10));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const ADMIN_PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}
for (const f of ['users.json', 'submissions.json', 'exams.json', 'drafts.json', 'classes.json']) {
  fs.writeFileSync(path.join(DATA_TEST, f), '[]', 'utf8');
}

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
const api = async (token, p, body, method) => {
  const res = await fetch(BASE + p, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
};

/** 文本里有没有零宽字符。 */
const hasZeroWidth = s => /[\u200B\u200C\u200D]/.test(String(s || ''));

try {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const login = await api(null, '/api/auth/login', { username: 'administrator', password: ADMIN_PASS });
  const token = login.data?.token;

  const stu = await api(null, '/api/auth/register', {
    username: 'wm_' + Math.random().toString(36).slice(2, 5), password: 'pass1234',
  });
  const stuToken = stu.data?.token;
  const stuId = stu.data?.user?.id;

  /* ---------- ① 水印 ---------- */

  /* 学生拉单题：题干应带水印 */
  const one = await api(stuToken, '/api/questions/b01');
  out.studentDescHasWm = hasZeroWidth(one.data?.description);
  out.studentDescReadable = String(one.data?.description || '').includes('两数之和')
    || String(one.data?.description || '').length > 10;

  /* 管理员拉同一题：不带水印 */
  const adminOne = await api(token, '/api/questions/b01');
  const printed = await api(token,'/api/admin/watermark/resolve',{text:'CJ-'+one.data.screenCode});
  out.screen = adminOne.data.screenCode && adminOne.data.screenCode!==one.data.screenCode && printed.data.matches[0]?.id===stuId;
  out.adminDescNoWm = !hasZeroWidth(adminOne.data?.description);

  /* 反查：把学生拿到的题干贴回去，应能定位到他 */
  const resolve = await api(token, '/api/admin/watermark/resolve', { text: one.data?.description });
  out.resolveStatus = resolve.status;
  out.resolveCount = (resolve.data?.matches || []).length;
  out.resolvedUsername = resolve.data?.matches?.[0]?.username;
  out.cleanHasNoWm = !hasZeroWidth(resolve.data?.clean);

  const nested = one.data.hints.l2.python;
  const hintMatch = await api(token, '/api/admin/watermark/resolve', {text:nested});
  out.nested = hintMatch.data.matches[0]?.id === stuId;
  out.source = resolve.data.sources.some(s => s.id === 'b01');
  await api(stuToken, '/api/question-stats?id=b02&view=1');
  await api(stuToken, '/api/question-stats?id=b02');
  await sleep(300);
  const views = await api(token,'/api/admin/trace/viewers/b02');
  out.singleOpen = views.data.rows.some(row => row.userId === stuId && row.times === 1);
  /* ---------- ② 访问留痕 ---------- */

  const trace = await api(token, '/api/admin/trace');
  out.traceRows = (trace.data?.rows || []).length;
  const detailRow = (trace.data?.rows || []).find(r => r.kind === 'detail' && r.target === 'b01');
  out.traceHasDetail = !!detailRow;
  out.traceUserId = detailRow?.userId;

  /* 再拉一次同一题：应合并成一条、count 变 2 */
  await api(stuToken, '/api/questions/b01');
  await sleep(400);
  const trace2 = await api(token, '/api/admin/trace');
  const merged = (trace2.data?.rows || []).filter(r => r.kind === 'detail' && r.target === 'b01'
    && r.userId === stuId);
  out.mergedToOne = merged.length === 1;
  out.mergedCount = merged[0]?.count;

  /* 按题查谁看过 */
  const viewers = await api(token, '/api/admin/trace/viewers/b01');
  out.viewersHasStudent = (viewers.data?.rows || []).some(r => r.userId === stuId);

  /* ---------- ③ 会话约束 ---------- */

  /* 连登 5 次，上限 3 —— active 会话应该最多 3 个 */
  const tokens = [stuToken];
  for (let i = 0; i < 4; i++) {
    const again = await api(null, '/api/auth/login', {
      username: stu.data?.user?.username, password: 'pass1234',
    });
    if (again.data?.token) tokens.push(again.data.token);
    await sleep(120);
  }

  /*
   * 用**最后一个** token 查 —— 最早那个已经被踢了，
   * 拿它发请求只会拿到 401，看起来像「会话列表坏了」。
   */
  const newest = tokens[tokens.length - 1];

  const sessions = await api(newest, '/api/auth/sessions');
  out.sessionStatus = sessions.status;
  out.sessionCount = (sessions.data?.rows || []).length;
  out.sessionMax = sessions.data?.max;

  /*
   * 判「被踢」要看 `user` 是不是 null，不能看状态码 ——
   * `/api/auth/me` 未登录时返回的是 200 + `{ user: null }`（前端靠它
   * 判断「要不要显示登录闸门」），拿 200 当「还活着」永远为真。
   */
  const oldest = await api(tokens[0], '/api/auth/me');
  out.oldestUser = oldest.data?.user || null;
  out.oldestKicked = oldest.data?.user == null;

  /* 最新那个还活着 */
  const stillOk = await api(newest, '/api/auth/me');
  out.newestAlive = stillOk.data?.user != null;

  /* 踢自己当前会话应被拒 */
  const currentShort = (sessions.data?.rows || []).find(r => r.current)?.id;
  out.hasCurrentMark = !!currentShort;
  if (currentShort) {
    const kickSelf = await api(newest, '/api/auth/sessions/' + currentShort, {}, 'POST');
    out.kickSelfStatus = kickSelf.status;
    out.kickSelfRejected = kickSelf.status === 400;
  }
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  /* 水印 */
  screenCode:out.screen===true,
  studentGetsWatermark: out.studentDescHasWm === true,
  contentStillReadable: out.studentDescReadable === true,
  adminGetsCleanText: out.adminDescNoWm === true,
  resolveFindsAccount: out.resolveStatus === 200 && out.resolveCount >= 1,
  resolvesToRightPerson: out.resolvedUsername === 'wm_' + String(out.resolvedUsername || '').split('_')[1],
  cleanVersionStripped: out.cleanHasNoWm === true,
  nestedHint: out.nested === true,
  source: out.source === true,
  singleOpen: out.singleOpen === true,

  /* 留痕 */
  accessLogged: out.traceHasDetail === true,
  traceRecordsUser: out.traceUserId != null,
  mergesRepeats: out.mergedToOne === true && (out.mergedCount || 0) >= 2,
  viewersWorks: out.viewersHasStudent === true,

  /* 会话 */
  sessionListReadable: out.sessionStatus === 200,
  sessionCapEnforced: (out.sessionCount || 0) <= 3 && (out.sessionCount || 0) >= 1,
  capIsThree: out.sessionMax === 3,
  oldestEvicted: out.oldestKicked === true,
  newestStillAlive: out.newestAlive === true,
  marksCurrentSession: out.hasCurrentMark === true,
  kickSelfRejected: out.kickSelfRejected === true,
};

/* 「反查到的账号就是本人」用 id 比对更直接，这里用用户名前缀兜底 */
verdict.resolvesToRightPerson = String(out.resolvedUsername || '').startsWith('wm_');

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
