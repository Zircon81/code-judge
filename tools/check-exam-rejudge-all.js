/**
 * 按全部考试提交重判。
 *
 * 验收路径：
 *   ① 同一考生在同一题交两次（一次通过、一次未通过），记录里两份都要留档
 *   ② 修订用例（直接改题库期望输出），使新旧用例下的「最佳提交」互换
 *   ③ 预览：只回报分数变化，不写盘 —— 预览后成绩仍是原值
 *   ④ 确认：按全部提交重判后取最佳，选中互换后的那一份
 *   ⑤ 已发布成绩始终可查，重判留下变更记录
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const DIR = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9860 + Math.floor(Math.random() * 10));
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
/* 参考解：重判前的验收会用它对跑新用例 */
if (fs.existsSync(path.join(ROOT, 'data', 'solutions.json'))) {
  fs.copyFileSync(path.join(ROOT, 'data', 'solutions.json'), path.join(DIR, 'solutions.json'));
}
for (const f of ['users.json', 'submissions.json', 'exams.json', 'drafts.json', 'classes.json',
  'assignments.json', 'papers.json', 'notes.json', 'favorites.json']) {
  fs.writeFileSync(path.join(DIR, f), '[]', 'utf8');
}

/* b01 的原始用例，改完要能恢复 */
const QFILE = path.join(DIR, 'questions.json');
const original = JSON.parse(fs.readFileSync(QFILE, 'utf8'));
const q01 = (Array.isArray(original) ? original : original.questions).find(q => q.id === 'b01');
const originalTests = JSON.parse(JSON.stringify(q01.tests));
out.originalTestCount = originalTests.length;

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
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
};

/**
 * 轮询判题任务直到结束。
 *
 * 返回 job 的 result（预览与正式重判都走这条通道）；
 * 失败时返回 `{ ok: false, error }`，调用方据此判断「成绩不该变」。
 */
async function waitJob(token, job, tries = 240) {
  let cur = job;
  for (let i = 0; i < tries; i++) {
    if (cur?.status === 'done') return cur.result;
    if (cur?.status === 'failed') return { ok: false, error: cur.error || '判题任务失败' };
    await sleep(500);
    const r = await api(token, '/api/admin/judge-jobs/' + encodeURIComponent(cur?.id || ''));
    if (!r.data) return null;
    cur = r.data;
  }
  return null;
}

try {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const admin = await api(null, '/api/auth/login', { username: 'administrator', password: ADMIN_PASS });
  const adminToken = admin.data?.token;

  const stu = await api(null, '/api/auth/register', { username: 'rj_stu', password: 'pass1234' });
  const stuToken = stu.data?.token;
  const stuId = stu.data?.user?.id;

  /* 开考：只有 b01（求 a+b） */
  const exam = await api(adminToken, '/api/exam/start', {
    title: '重判考试', questionIds: ['b01'], durationMs: 900000,
  });
  const examId = exam.data?.exam?.id;

  /* 第一次：正确解，旧用例下通过（b01 为「两数之和」，一行两个整数） */
  const CODE_OK = 'a,b=map(int,input().split())\nprint(a+b)';
  const j1 = await api(stuToken, '/api/judge', { code: CODE_OK, questionId: 'b01', language: 'python' });
  out.firstJudge = j1.status;
  out.firstAll = j1.data?.all;

  /* 第二次：减法解，旧用例下不通过（判题冷却 5 秒，等过去） */
  await sleep(5200);
  const CODE_ALT = 'a,b=map(int,input().split())\nprint(a-b)';
  const j2 = await api(stuToken, '/api/judge', { code: CODE_ALT, questionId: 'b01', language: 'python' });
  out.secondJudge = j2.status;
  out.secondAll = j2.data?.all;

  /* 交卷并结束，重判要求考试已结束 */
  await api(stuToken, '/api/exam/finish', {});
  await api(adminToken, '/api/exam/end', { examId });

  /* ① 两份提交都留档 */
  const detail = await api(adminToken, '/api/admin/exams/' + examId);
  const answer = detail.data?.exam?.answers?.[stuId]?.b01;
  out.historyCount = Array.isArray(answer?.history) ? answer.history.length : 0;
  out.historyHasBoth = out.historyCount === 2
    && answer.history.some(h => h.all === true)
    && answer.history.some(h => h.all === false);
  out.scoreBefore = answer?.all ? detail.data?.exam?.questions?.find(q => q.id === 'b01')?.score : 0;

  /*
   * ② 修订用例：期望输出改为差值，使「最佳提交」从第一份变为第二份。
   *
   * 同时要改公开样例与参考解 —— 重判前会先用参考解跑一遍新用例做验收，
   * 只改用例的话参考解（加法）会被判失败，整次重判被拒绝。
   */
  const raw = JSON.parse(fs.readFileSync(QFILE, 'utf8'));
  const list = Array.isArray(raw) ? raw : raw.questions;
  const target = list.find(q => q.id === 'b01');
  target.tests = originalTests.map(t => {
    const nums = String(t.input).trim().split(/\s+/).map(Number);
    return { input: t.input, expected: String((nums[0] || 0) - (nums[1] || 0)) };
  });
  target.sampleOutput = String(
    (Number(String(target.sampleInput).trim().split(/\s+/)[0]) || 0)
    - (Number(String(target.sampleInput).trim().split(/\s+/)[1]) || 0),
  );
  fs.writeFileSync(QFILE, JSON.stringify(raw, null, 2), 'utf8');

  /* 参考解同步改成减法，否则验收阶段就会拦下这次重判 */
  const SOLFILE = path.join(DIR, 'solutions.json');
  const originalSolutions = fs.existsSync(SOLFILE) ? fs.readFileSync(SOLFILE, 'utf8') : '';
  if (originalSolutions) {
    const sols = JSON.parse(originalSolutions);
    if (sols.b01) {
      for (const lang of Object.keys(sols.b01)) {
        const cur = sols.b01[lang]?.code || '';
        if (!cur) continue;
        sols.b01[lang].code = cur
          .replace(/print\(a \+ b\)/, 'print(a - b)')
          .replace(/printf\("%d\\n", a \+ b\)/, 'printf("%d\\n", a - b)')
          .replace(/cout << a \+ b/, 'cout << a - b');
      }
      fs.writeFileSync(SOLFILE, JSON.stringify(sols, null, 2), 'utf8');
    }
  }
  out.testsRewritten = true;

  /* ③ 预览：不写盘 */
  const pv = await api(adminToken, `/api/admin/exams/${examId}/rejudge`, {
    questionId: 'b01', reason: '修订用例：期望输出改为差值', preview: true,
  });
  out.previewStatus = pv.status;
  const pvJob = pv.data?.id ? await waitJob(adminToken, pv.data) : null;
  const pvResult = pvJob?.result || pvJob;
  out.previewOk = pvResult?.ok === true;
  out.previewFlag = pvResult?.preview === true;
  out.previewAttempts = pvResult?.attemptCount;
  out.previewUsers = pvResult?.userCount;

  const change = (pvResult?.changes || []).find(c => c.userId === stuId);
  out.previewChange = change;
  /* 选中的应是第二次提交（下标 1），且在新用例下通过 */
  out.pickedSecond = change?.attempt === 1;
  out.newAll = change?.after?.all === true;

  /* 预览后成绩未变 —— 仍是最初那次的结果 */
  const afterPreview = await api(adminToken, '/api/admin/exams/' + examId);
  out.scoreAfterPreview = afterPreview.data?.exam?.answers?.[stuId]?.b01?.all;
  out.previewDidNotWrite = out.scoreAfterPreview === true;

  /* ④ 确认：写盘 */
  const ap = await api(adminToken, `/api/admin/exams/${examId}/rejudge`, {
    questionId: 'b01', reason: '修订用例：期望输出改为差值',
  });
  out.applyStatus = ap.status;
  const apJob = ap.data?.id ? await waitJob(adminToken, ap.data) : null;
  const apResult = apJob?.result || apJob;
  out.applyOk = apResult?.ok === true;

  const finalDetail = await api(adminToken, '/api/admin/exams/' + examId);
  const finalAnswer = finalDetail.data?.exam?.answers?.[stuId]?.b01;
  out.finalAll = finalAnswer?.all;
  out.finalPassed = finalAnswer?.passed;
  out.finalTotal = finalAnswer?.total;
  out.finalQueryable = finalDetail.status === 200;

  /*
   * 重判记录在成绩接口里。
   * 详情接口（/api/admin/exams/:id）为了体积会把 rejudgeHistory 剔除，
   * 那里读到的永远是空数组。
   */
  const results = await api(adminToken, `/api/admin/exams/${examId}/results`);
  out.resultsStatus = results.status;
  out.rejudgeEvents = (results.data?.rejudgeHistory || []).length;

  /* ⑤ 失败场景：把用例改成非法结构，重判应失败且不改成绩 */
  const raw2 = JSON.parse(fs.readFileSync(QFILE, 'utf8'));
  const list2 = Array.isArray(raw2) ? raw2 : raw2.questions;
  list2.find(q => q.id === 'b01').tests = 'not-an-array';
  fs.writeFileSync(QFILE, JSON.stringify(raw2, null, 2), 'utf8');

  const bad = await api(adminToken, `/api/admin/exams/${examId}/rejudge`, {
    questionId: 'b01', reason: '故意破坏用例',
  });
  out.badStatus = bad.status;
  const badJob = bad.data?.id ? await waitJob(adminToken, bad.data) : null;
  out.badResultOk = (badJob?.result || badJob)?.ok;

  const afterBad = await api(adminToken, '/api/admin/exams/' + examId);
  out.scoreSurvivesFailure = afterBad.data?.exam?.answers?.[stuId]?.b01?.all === finalAnswer?.all;

  /* 恢复题库与参考解，避免影响同目录下的后续人工排查 */
  fs.writeFileSync(QFILE, JSON.stringify(original, null, 2), 'utf8');
  try {
    const SOLFILE2 = path.join(DIR, 'solutions.json');
    if (fs.existsSync(SOLFILE2)) {
      const src = path.join(ROOT, 'data', 'solutions.json');
      if (fs.existsSync(src)) fs.copyFileSync(src, SOLFILE2);
    }
  } catch { /* 忽略 */ }

} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  noFatal: !out.fatal,

  /* ① 每次提交都留档 */
  twoAttemptsStored: out.historyCount === 2,
  historyCoversBothOutcomes: out.historyHasBoth === true,
  firstPassedOriginally: out.firstAll === true,
  secondFailedOriginally: out.secondAll === false,

  /* ③ 预览 */
  previewAccepted: out.previewStatus === 202,
  previewIsPreview: out.previewFlag === true,
  previewCountsAttempts: out.previewAttempts === 2,
  previewCountsUsers: out.previewUsers === 1,
  previewDidNotWrite: out.previewDidNotWrite === true,

  /* ④ 选对互换后的提交 */
  pickedSecondAttempt: out.pickedSecond === true,
  newJudgementPasses: out.newAll === true,
  applySucceeded: out.applyOk === true,
  finalPasses: out.finalAll === true,
  finalHasCounts: Number(out.finalTotal) > 0,

  /* ⑤ 成绩可查 + 失败不改成绩 */
  historyRecorded: (out.rejudgeEvents || 0) >= 1,
  resultsQueryable: out.resultsStatus === 200,
  finalQueryable: out.finalQueryable === true,
  failureKeepsScore: out.scoreSurvivesFailure === true,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
