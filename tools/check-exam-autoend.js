/**
 * 考试提前结束：所有应考人都交卷。
 *
 * 时间到只是「最迟结束」，不是唯一条件。一场 60 分钟的考试，
 * 全班 20 分钟交完，剩下 40 分钟还锁着所有人的练习页，
 * 老师也收不了卷（收卷按钮只在 active 时出现）。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (8460 + Math.floor(Math.random() * 20));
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

const bank = JSON.parse(fs.readFileSync(path.join(DATA_TEST, 'questions.json'), 'utf8'));
const list = Array.isArray(bank) ? bank : bank.questions;
const q0 = list[0];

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

async function api(token, pathname, body, method) {
  const res = await fetch(BASE + pathname, {
    method: method || (body ? 'POST' : 'GET'),
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
}

const out = {};

try {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const admin = await api(null, '/api/auth/login', {
    username: 'administrator',
    password: 'test-admin-pass',
  });
  const adminToken = admin.data?.token;

  /* 两个学生 */
  const r1 = await api(null, '/api/auth/register', {
    username: 'a_' + Math.random().toString(36).slice(2, 6),
    password: 'pass1234',
    nickname: '甲同学',
  });
  const r2 = await api(null, '/api/auth/register', {
    username: 'b_' + Math.random().toString(36).slice(2, 6),
    password: 'pass1234',
    nickname: '乙同学',
  });

  const u1 = { id: r1.data.user.id, token: r1.data.token };
  const u2 = { id: r2.data.user.id, token: r2.data.token };

  out.registered = { a: !!u1.id, b: !!u2.id };

  /* 发布一场考试，指定这两个人，时长 1 小时 */
  const start = await api(adminToken, '/api/exam/start', {
    title: '提前结束测试',
    questionIds: [q0.id],
    durationMs: 3600000,
    participants: [u1.id, u2.id],
  });

  const examId = start.data?.exam?.id;
  out.created = {
    status: start.status,
    participants: start.data?.exam?.participants?.length ?? 0,
    examStatus: start.data?.exam?.status,
  };

  /* 甲交卷 → 还应该有一个人在考，状态仍 active */
  await api(u1.token, '/api/exam/finish', {});
  await sleep(300);

  const afterOne = await api(adminToken, '/api/exam/list');
  const e1 = (Array.isArray(afterOne.data) ? afterOne.data : []).find(e => e.id === examId);
  out.afterOneSubmit = { status: e1?.status };

  /* 乙交卷 → 两人都交了，应立刻结束 */
  await api(u2.token, '/api/exam/finish', {});
  await sleep(300);

  const afterBoth = await api(adminToken, '/api/exam/list');
  const e2 = (Array.isArray(afterBoth.data) ? afterBoth.data : []).find(e => e.id === examId);
  out.afterBothSubmit = {
    status: e2?.status,
    /* 时间上离 endsAt 还有一个小时 */
    hoursLeft: e2?.endsAt ? Math.round((e2.endsAt - Date.now()) / 3600000) : 0,
  };

  /* 考试模式也该退出了 */
  const mode = await api(u1.token, '/api/mode');
  out.modeAfter = mode.data?.mode;

  /* ---- 不在名单里的人进不了考试 ---- */
  const outsider = await api(null, '/api/auth/register', {
    username: 'c_' + Math.random().toString(36).slice(2, 6),
    password: 'pass1234',
    nickname: '丙同学',
  });

  fs.writeFileSync(path.join(DATA_TEST, 'exams.json'), '[]', 'utf8');
  await sleep(200);

  const scoped = await api(adminToken, '/api/exam/start', {
    title: '只考甲乙',
    questionIds: [q0.id],
    durationMs: 3600000,
    participants: [u1.id, u2.id],
  });

  out.scoped = { id: scoped.data?.exam?.id, status: scoped.data?.exam?.status };

  const modeIn = await api(u1.token, '/api/mode');
  const modeOut = await api(outsider.data?.token, '/api/mode');

  out.modeGating = {
    /* 名单内：考试模式 */
    inside: modeIn.data?.mode,
    /* 名单外：练习模式，不该被拉进考场 */
    outside: modeOut.data?.mode,
    outsideHasExam: !!modeOut.data?.exam,
  };

  /* ---- 不指定应考人：应考人 = 全体学生 ---- */
  fs.writeFileSync(path.join(DATA_TEST, 'exams.json'), '[]', 'utf8');
  await sleep(200);

  const open = await api(adminToken, '/api/exam/start', {
    title: '不指定应考人',
    questionIds: [q0.id],
    durationMs: 3600000,
  });

  out.openExam = {
    status: open.data?.exam?.status,
    participants: open.data?.exam?.participants?.length ?? 0,
  };

  /* 三个学生（甲乙丙）都在场，先交两个 —— 应该还开着 */
  await api(u1.token, '/api/exam/finish', {});
  await api(u2.token, '/api/exam/finish', {});
  await sleep(300);

  const openMid = await api(adminToken, '/api/exam/list');
  const om = (Array.isArray(openMid.data) ? openMid.data : []).find(e => e.id === open.data?.exam?.id);
  out.openMid = { status: om?.status };

  /* 第三个也交 —— 全体交完，应提前结束 */
  await api(outsider.data?.token, '/api/exam/finish', {});
  await sleep(300);

  const openAfter = await api(adminToken, '/api/exam/list');
  const oe = (Array.isArray(openAfter.data) ? openAfter.data : []).find(e => e.id === open.data?.exam?.id);
  out.openAfterSubmit = { status: oe?.status };

  /*
   * 紧接着再发一场，时间窗和上一场重叠。
   *
   * 上一场已经 ended（全部交卷），虽然 endsAt 还在未来，
   * 但没人占着 —— 不该继续拦新考试。
   */
  const reuse = await api(adminToken, '/api/exam/start', {
    title: '紧接着再来一场',
    questionIds: [q0.id],
    durationMs: 3600000,
  });

  out.reuse = {
    status: reuse.status,
    examStatus: reuse.data?.exam?.status,
    error: reuse.data?.error || '',
  };

  /*
   * 已结束考试（endsAt 仍在未来）同样不该挡着修改另一场未开始考试的时间。
   *
   * startExam 已经按 statusOf 排除了 ended，但 updateExam 的冲突检查还在
   * 只比时间窗，改排期会被一场早已全部交卷的考试误报「时间重叠」。
   */
  fs.writeFileSync(path.join(DATA_TEST, 'exams.json'), '[]', 'utf8');
  await sleep(250);
  const endedStart = await api(adminToken, '/api/exam/start', {
    title: '已全部交卷的考试',
    questionIds: [q0.id],
    durationMs: 3600000,
    participants: [u1.id],
  });
  const endedId = endedStart.data?.exam?.id;
  await api(u1.token, '/api/exam/finish', {});
  await sleep(250);
  const endedList = await api(adminToken, '/api/exam/list');
  const endedExam = (Array.isArray(endedList.data) ? endedList.data : []).find(e => e.id === endedId);

  const laterStart = Date.now() + 4 * 3600000;
  const pendingExam = await api(adminToken, '/api/exam/start', {
    title: '待改期的考试',
    questionIds: [q0.id],
    durationMs: 30 * 60000,
    startAt: laterStart,
    participants: [u1.id],
  });
  const pendingId = pendingExam.data?.exam?.id;
  const reschedule = await api(adminToken, '/api/admin/exams/' + pendingId, {
    startAt: Date.now() + 10 * 60000,
  }, 'PATCH');
  out.rescheduleAfterEnded = {
    endedStatus: endedExam?.status,
    endedWindowStillFuture: (endedExam?.endsAt || 0) > Date.now(),
    pendingStatus: pendingExam.data?.exam?.status,
    patchStatus: reschedule.status,
    newStartAt: reschedule.data?.startAt || 0,
    error: reschedule.data?.error || '',
  };
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

out.verdict = {
  participantsSaved: out.created?.participants === 2,

  /* 只交一个人时不能结束 —— 否则一交卷就把别人踢出来 */
  staysActiveWhileOthers: out.afterOneSubmit?.status === 'active',

  /* 全部交完立刻结束，虽然离截止还有一小时 */
  endsWhenAllSubmitted: out.afterBothSubmit?.status === 'ended'
    && (out.afterBothSubmit?.hoursLeft ?? 0) > 0,

  /* 整场结束后考试模式退出，学生能回去练习 */
  modeLeavesExam: out.modeAfter === 'practice',

  /*
   * 不在名单里的人进不了考试。
   *
   * 名单外的人如果也被拉进考试模式，他会看到倒计时和锁屏，
   * 但一道题都做不了（/api/questions 已收窄到题单）——
   * 那是最糟的一种体验。
   */
  outsiderStaysInPractice: out.modeGating?.outside === 'practice'
    && out.modeGating?.outsideHasExam === false,
  insiderEntersExam: out.modeGating?.inside === 'exam',

  /*
   * 不指定应考人 = 全体学生都是应考人。
   *
   * 「所有学生都能参加」反过来也成立：所有人都交了，就该结束。
   * 上一版不指定时永远等时间到，一场 60 分钟的考试全班 20 分钟交完，
   * 剩下的 40 分钟还锁着所有人的练习页。
   */
  openExamHasNoParticipants: out.openExam?.participants === 0,
  openExamStaysWhileSomeoneLeft: out.openMid?.status === 'active',
  openExamEndsWhenAllDone: out.openAfterSubmit?.status === 'ended',

  /*
   * 提前结束的考试不该继续挡着新考试。
   *
   * 它状态是 ended，但 endsAt 还在未来 —— 只比时间窗的话，
   * 一场早就没人做的考试会一直报「时间重叠」。
   */
  endedExamFreesSlot: out.reuse?.status === 200
    && out.reuse?.examStatus === 'active',

  /* 同一规则也适用于修改未开始考试的排期：已结束考试即使 endsAt 在未来也不挡路 */
  endedExamDoesNotBlockReschedule: out.rescheduleAfterEnded?.endedStatus === 'ended'
    && out.rescheduleAfterEnded?.endedWindowStillFuture === true
    && out.rescheduleAfterEnded?.pendingStatus === 'pending'
    && out.rescheduleAfterEnded?.patchStatus === 200
    && out.rescheduleAfterEnded?.newStartAt > 0,
};
out.verdict.allOk = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allOk) process.exitCode = 1;
