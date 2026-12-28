/**
 * 考试期间 /api/questions 只下发本场考试的题。
 *
 * 上一轮已经把 tests[].expected 脱敏了，但学生仍然能看到全部 185 题的题面 ——
 * 那等于提前看到后面要考的题，也是「哪些题没考」这种信息。
 *
 * 四条一起验：
 *   ① 考试期间只返回题单里的题
 *   ② 单题接口对超纲题目拒绝（口径和判题接口一致）
 *   ③ 题单为空时不过滤（配置不完整时不该让人看到空题库）
 *   ④ 练习时照常返回全部（别把功能做坏）
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (8240 + Math.floor(Math.random() * 20));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'solutions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}
fs.writeFileSync(path.join(DATA_TEST, 'users.json'), '[]', 'utf8');
fs.writeFileSync(path.join(DATA_TEST, 'submissions.json'), '[]', 'utf8');
fs.writeFileSync(path.join(DATA_TEST, 'exams.json'), '[]', 'utf8');

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: 'test-admin-pass',
    PYEXAM_DATA_DIR: DATA_TEST,
    PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});

async function api(token, pathname) {
  const res = await fetch(BASE + pathname, {
    headers: token ? { Authorization: 'Bearer ' + token } : {},
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
}

const out = {};
const rnd = () => Math.random().toString(36).slice(2, 6);

try {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const reg = await fetch(BASE + '/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'scope_' + rnd(), password: 'pass1234' }),
  }).then(r => r.json());
  const token = reg?.token;

  /* ---- 练习模式：应该看到全部已发布题 ---- */
  const practice = await api(token, '/api/questions');
  const pList = Array.isArray(practice.data) ? practice.data : [];
  out.practice = { status: practice.status, count: pList.length };

  /* ---- 造一场只考 3 道题的考试 ---- */
  const bank = JSON.parse(fs.readFileSync(path.join(DATA_TEST, 'questions.json'), 'utf8'));
  const all = Array.isArray(bank) ? bank : bank.questions;
  const picked = all.slice(0, 3).map(q => q.id);
  const outsider = all[10].id;
  const now = Date.now();

  const writeExams = ids => {
    fs.writeFileSync(path.join(DATA_TEST, 'exams.json'), JSON.stringify([{
      id: 'exam_scope',
      title: '题单范围测试',
      questionIds: ids,
      startAt: now - 60000,
      endsAt: now + 3600000,
      durationMs: 3600000,
      createdBy: 'admin',
      createdAt: now - 120000,
      answers: {},
      submitted: {},
      violations: {},
    }], null, 2), 'utf8');
  };

  writeExams(picked);
  await sleep(400);

  /* ---- 考试模式：只返回题单里的 3 题 ---- */
  const exam = await api(token, '/api/questions');
  const eList = Array.isArray(exam.data) ? exam.data : [];

  out.exam = {
    status: exam.status,
    count: eList.length,
    ids: eList.map(q => q.id),
    /* 超纲题不该出现 */
    hasOutsider: eList.some(q => q.id === outsider),
    /* 题单里的都要在 */
    missing: picked.filter(id => !eList.some(q => q.id === id)),
  };

  /* ---- 单题接口：题单内 200，超纲 404 ---- */
  const inside = await api(token, `/api/questions/${picked[0]}`);
  const outside = await api(token, `/api/questions/${outsider}`);

  out.single = {
    insideStatus: inside.status,
    outsideStatus: outside.status,
    outsideError: outside.data?.error || '',
  };

  /* ---- 组卷接口：考试期间应拒绝 ---- */
  const paper = await fetch(BASE + '/api/practice/paper', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + token,
    },
    body: JSON.stringify({ mode: 'mock', size: 6 }),
  });
  let paperData = null;
  try { paperData = await paper.json(); } catch { paperData = null; }

  out.paper = {
    status: paper.status,
    error: paperData?.error || '',
    /* 真拒了就不该带题号列表 */
    leakedIds: Array.isArray(paperData?.ids) ? paperData.ids.length : 0,
  };

  /* ---- 题单为空：不过滤，退化成全部 ---- */
  writeExams([]);
  await sleep(400);

  const emptyScope = await api(token, '/api/questions');
  out.emptyScope = {
    status: emptyScope.status,
    count: Array.isArray(emptyScope.data) ? emptyScope.data.length : -1,
  };
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

out.verdict = {
  practiceReturnsAll: (out.practice?.count ?? 0) > 10,

  /* ① 只返回题单里的题 */
  examScopedToIds: out.exam?.count === 3,
  examHidesOutsider: out.exam?.hasOutsider === false,
  examKeepsAllPicked: (out.exam?.missing?.length ?? -1) === 0,

  /* ② 单题接口口径 */
  singleInsideOk: out.single?.insideStatus === 200,
  singleOutsideRejected: out.single?.outsideStatus === 404,
  /* 拒绝理由要说明「不在考试范围」，而不是含糊的「题目不存在」 */
  outsideErrorExplains: /考试范围/.test(out.single?.outsideError || ''),

  /* ③ 题单为空时退化成全部，不是 0 题 */
  emptyScopeFallsBack: (out.emptyScope?.count ?? 0) > 10,

  /* ④ 组卷接口在考试期间也拒绝，且不返回任何题号 */
  paperBlocked: out.paper?.status === 403,
  paperLeaksNoIds: out.paper?.leakedIds === 0,
};
out.verdict.allOk = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allOk) process.exitCode = 1;
