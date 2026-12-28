/**
 * 概览页的班级完成率。
 *
 * 两个曾经混淆的口径：
 *
 *   ① 只有布置给这个班的作业才算它的「应做量」。
 *      原实现遍历全部作业、对本班每个人累加题数，于是别的班的作业
 *      也被算进来 —— 一个没被布置作业的班显示 0%，看起来像全班没做。
 *
 *   ② 没有任何应交作业时返回 null，前端显示「—」。
 *      「没布置」和「布置了一道没做」都是 0% 的话，老师无从判断。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const DIR = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9990 + Math.floor(Math.random() * 8));
const BASE = 'http://127.0.0.1:' + PORT;
const ADMIN_PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const out = {};

fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, 'public', 'data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DIR, f));
}
for (const f of ['users.json', 'submissions.json', 'exams.json', 'drafts.json', 'classes.json',
  'assignments.json', 'papers.json', 'notes.json', 'favorites.json']) {
  fs.writeFileSync(path.join(DIR, f), '[]', 'utf8');
}

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: ADMIN_PASS, PYEXAM_DATA_DIR: DIR, PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});

const api = async (token, p, body, method) => {
  const res = await fetch(BASE + p, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  return { status: res.status, data };
};

try {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const admin = await api(null, '/api/auth/login', { username: 'administrator', password: ADMIN_PASS });
  const adminToken = admin.data?.token;

  const s1 = await api(null, '/api/auth/register', { username: 'cr_a1', password: 'pass1234' });
  const s2 = await api(null, '/api/auth/register', { username: 'cr_a2', password: 'pass1234' });
  const s3 = await api(null, '/api/auth/register', { username: 'cr_b1', password: 'pass1234' });

  const ca = await api(adminToken, '/api/admin/classes', { name: '有作业班' });
  const cb = await api(adminToken, '/api/admin/classes', { name: '无作业班' });
  const caId = ca.data?.id;
  const cbId = cb.data?.id;

  await api(adminToken, `/api/admin/classes/${caId}/members`, {
    ids: [s1.data?.user?.id, s2.data?.user?.id], mode: 'add',
  });
  await api(adminToken, `/api/admin/classes/${cbId}/members`, {
    ids: [s3.data?.user?.id], mode: 'add',
  });

  /* 只给「有作业班」布置 2 道题 */
  await api(adminToken, '/api/admin/assignments', {
    title: '仅一班的作业', questionIds: ['b01', 'b02'], classIds: [caId],
    dueAt: Date.now() + 86400000,
  });

  /* s1 做对一题（从作业入口交） */
  const asgList = await api(adminToken, '/api/admin/assignments');
  const asgId = (Array.isArray(asgList.data) ? asgList.data : [])[0]?.id;

  await api(s1.data?.token, '/api/judge', {
    code: 'a,b=map(int,input().split())\nprint(a+b)',
    questionId: 'b01', language: 'python', assignmentId: asgId,
  });
  await sleep(500);

  const ov = await api(adminToken, '/api/admin/overview');
  const stats = ov.data?.classStats || [];
  const a = stats.find(x => x.id === caId) || {};
  const b = stats.find(x => x.id === cbId) || {};

  out.classWithAsg = a;
  out.classWithoutAsg = b;

  /* 一班的应做量 = 2 人 × 2 题 = 4；做对 1 题 → 25% */
  out.aMembers = a.members;
  out.aTotal = a.totalCount;
  out.aSolved = a.solvedCount;
  out.aRate = a.rate;

  /* 二班没有任何应交作业 → null，不是 0 */
  out.bMembers = b.members;
  out.bTotal = b.totalCount;
  out.bRate = b.rate;
  out.bRateIsNull = b.rate === null;

  /*
   * 再验一次：给二班真的布置一份作业，它的应做量才出现。
   *
   * 这一步用来区分「没布置」与「布置了没做」—— 前者是 null，
   * 后者是 0，两者在界面上必须长得不一样。
   */
  await api(adminToken, '/api/admin/assignments', {
    title: '仅二班的作业', questionIds: ['b01', 'b02'], classIds: [cbId],
    dueAt: Date.now() + 86400000,
  });
  await sleep(300);

  const ov2 = await api(adminToken, '/api/admin/overview');
  const b2 = (ov2.data?.classStats || []).find(x => x.id === cbId) || {};
  out.bAfterJoinTotal = b2.totalCount;
  out.bAfterJoinRate = b2.rate;

  /* 一班不该被这份新作业影响：它不在应交名单里 */
  const a2 = (ov2.data?.classStats || []).find(x => x.id === caId) || {};
  out.aTotalUnchanged = a2.totalCount;

} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  noFatal: !out.fatal,

  /* ① 有作业的班：应做量只算本班成员 */
  aHasTwoMembers: out.aMembers === 2,
  aTotalIsFour: out.aTotal === 4,
  aSolvedIsOne: out.aSolved === 1,
  aRateIs25: out.aRate === 25,

  /* ② 没作业的班：null 而不是 0 */
  bHasOneMember: out.bMembers === 1,
  bTotalIsZero: out.bTotal === 0,
  bRateIsNull: out.bRateIsNull === true,

  /* ③ 真的布置给二班之后，应做量才出现：1 人 × 2 题，且是 0%（做了但没做对） */
  bJoinTotalIsTwo: out.bAfterJoinTotal === 2,
  bJoinRateIsZero: out.bAfterJoinRate === 0,

  /* ④ 反向验证：给二班的作业不该算进一班 */
  aTotalUnchanged: out.aTotalUnchanged === 4,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
