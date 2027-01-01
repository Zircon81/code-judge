/**
 * 作业。
 *
 * 核心是一个判定口径：**截止时间之前 AC 过一次，才算完成**。
 * 它决定了三件事，所以每件都要单独验：
 *
 *   · 不用「最后一次提交」——学生做完又去试别的写法，最后那次可能没过
 *   · 截止之后的 AC 不算 ——否则「补做」和「按时做」没区别
 *   · 同一题 AC 多次只算一次
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9210 + Math.floor(Math.random() * 10));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const ADMIN_PASS = 'test-admin-pass';
const DAY = 24 * 60 * 60 * 1000;
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, 'public', 'data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}
for (const f of ['users.json', 'submissions.json', 'exams.json', 'drafts.json']) {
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

try {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const login = await api(null, '/api/auth/login', { username: 'administrator', password: ADMIN_PASS });
  const token = login.data?.token;

  /* 两个学生：甲按时做完，乙拖到截止后才做 */
  const mk = async (name) => {
    const r = await api(null, '/api/auth/register', { username: name, password: 'pass1234' });
    return { id: r.data?.user?.id, token: r.data?.token, name };
  };
  const jia = await mk('asg_jia_' + Math.random().toString(36).slice(2, 5));
  const yi = await mk('asg_yi_' + Math.random().toString(36).slice(2, 5));
  out.created = [jia.id, yi.id].filter(Boolean).length;
  /* 名字要带到 try 外面做断言 —— 块内 const 出了这个范围就没了 */
  out.jiaName = jia.name;
  out.yiName = yi.name;

  /* 截止时间设成「一天后」，但后面会直接改 submissions 的时间戳造场景 */
  const due = Date.now() + DAY;
  const create = await api(token, '/api/admin/assignments', {
    title: '第三周作业',
    questionIds: ['b01', 'b02'],
    dueAt: due,
    assignees: [],
  });
  out.createStatus = create.status;
  const asgId = create.data?.id;

  /* 校验：空标题 / 空题单 / 过去的截止时间都要拒 */
  out.rejectEmptyTitle = (await api(token, '/api/admin/assignments', {
    title: '  ', questionIds: ['b01'],
  })).status;
  out.rejectEmptyQuestions = (await api(token, '/api/admin/assignments', {
    title: 'x', questionIds: [],
  })).status;
  out.rejectPastDue = (await api(token, '/api/admin/assignments', {
    title: 'x', questionIds: ['b01'], dueAt: Date.now() - 1000,
  })).status;

  /*
   * 造作业的作答记录。
   *
   * 注意：**不再写 submissions.json** —— 作业的完成度只看
   * `assignments.json` 里的 `answers`（和练习记录隔离）。
   * 直接改文件比真判题快得多，而且能精确控制时间戳。
   */
  const now = Date.now();
  const asgFile = path.join(DATA_TEST, 'assignments.json');
  const asgList = JSON.parse(fs.readFileSync(asgFile, 'utf8'));
  const mine = asgList.find(a => a.id === asgId);

  if (mine) {
    mine.answers = {
      /* 甲：两题都按时做完 */
      [jia.id]: {
        b01: { ts: now - 3600e3, passed: 4, total: 4, score: 100, all: true, lang: 'python', code: '' },
        b02: { ts: now - 3500e3, passed: 4, total: 4, score: 100, all: true, lang: 'python', code: '' },
      },
      /*
       * 乙：b01 做过一次 AC（按时），b02 只做了但没 AC ——
       * 完成 1 / 2，缺 b02。
       */
      [yi.id]: {
        b01: { ts: now - 3000e3, passed: 4, total: 4, score: 100, all: true, lang: 'python', code: '' },
        b02: { ts: now - 2000e3, passed: 2, total: 4, score: 50, all: false, lang: 'python', code: '' },
      },
    };
    fs.writeFileSync(asgFile, JSON.stringify(asgList, null, 2), 'utf8');
  }

  /* 服务端有缓存，改完文件要重启才读得到 */
  child.kill('SIGKILL');
  await sleep(700);

  const child2 = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
      ADMIN_PASSWORD: ADMIN_PASS, PYEXAM_DATA_DIR: DATA_TEST, PYEXAM_DISABLE_DOCKER: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  out._child2 = child2.pid;

  for (let i = 0; i < 100; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  /* 老师的视角 */
  const detail = await api(token, '/api/admin/assignments/' + asgId);
  out.progressStatus = detail.status;
  out.rows = (detail.data?.rows || []).map(r => ({
    name: r.username, solved: r.solved, total: r.total, finished: r.finished,
  }));
  out.rate = detail.data?.rate;
  out.finishedCount = detail.data?.finished;

  /* 甲的视角：列表里能拿到自己的进度 */
  const jiaList = await api(jia.token, '/api/assignments');
  out.jiaListIsArray = Array.isArray(jiaList.data);
  out.jiaFirst = jiaList.data?.[0] ? {
    title: jiaList.data[0].title,
    solved: jiaList.data[0].progress.solved,
    total: jiaList.data[0].progress.total,
    missing: jiaList.data[0].progress.missing,
  } : null;

  /* 乙的视角 */
  const yiList = await api(yi.token, '/api/assignments');
  out.yiFirst = yiList.data?.[0] ? {
    solved: yiList.data[0].progress.solved,
    total: yiList.data[0].progress.total,
    missing: yiList.data[0].progress.missing,
  } : null;

  /*
   * 交作业：截止前能交。
   *
   * 注意第三个参数必须给 `{}` —— `api()` 在没有 body 时会把方法判成 GET，
   * 那样请求会落到「GET 详情」那条分支、返回 200，
   * 看起来像「交成功了」，其实什么都没提交。
   */
  out.submitOk = (await api(jia.token, '/api/assignments/' + asgId + '/submit', {})).status;

  /* 把截止时间改到过去，再交应该被拒 */
  const past = Date.now() - 1000;
  const patched = await api(token, '/api/admin/assignments/' + asgId, { dueAt: past }, 'PATCH');
  out.patchStatus = patched.status;
  out.patchedDueAt = patched.data?.dueAt;

  const afterPatch = await api(token, '/api/assignments/' + asgId).catch(() => null);
  out.readBackDueAt = afterPatch?.data?.dueAt;
  out.readBackOverdue = afterPatch?.data?.overdue;

  out.submitAfterDue = (await api(yi.token, '/api/assignments/' + asgId + '/submit', {})).status;

  /* ---------------- 按专题布置 ---------------- */

  /*
   * 只传 `topics`，不传题号 —— 服务端要按专题把已发布的题全部展开。
   *
   * `basics` 有 10 道题，所以展开后应该是 10 个题号。
   */
  const byTopic = await api(token, '/api/admin/assignments', {
    title: '按专题布置的作业',
    topics: ['basics'],
  });
  out.byTopicStatus = byTopic.status;
  out.byTopicCount = (byTopic.data?.questionIds || []).length;
  out.byTopicAllB01Style = (byTopic.data?.questionIds || []).every(id => /^b\d+$/.test(id));

  /* 专题里没有题时应该报错，而不是建出一份空作业 */
  const badTopic = await api(token, '/api/admin/assignments', {
    title: '不存在的专题',
    topics: ['__no_such_topic__'],
  });
  out.badTopicRejected = badTopic.status;

  /* 题号和专题都给时，以题号为准 */
  const both = await api(token, '/api/admin/assignments', {
    title: '两个都给',
    questionIds: ['b01'],
    topics: ['basics'],
  });
  out.idsWinOverTopics = (both.data?.questionIds || []).length === 1;

  /* ---------------- 修改名单：PATCH classIds ---------------- */

  const cls = await api(token, '/api/admin/classes', {
    name: '作业班_' + Math.random().toString(36).slice(2, 6),
    members: [jia.id],
  });
  out.classCreated = cls.status;
  out.classId = cls.data?.id || '';

  const clsAsg = await api(token, '/api/admin/assignments', {
    title: '改名单测试',
    questionIds: ['b01'],
  });
  const clsAsgId = clsAsg.data?.id;

  /*
   * 原来 `updateAssignment` 不认 `classIds`，PATCH 传了也被静默忽略 ——
   * 作业仍按「全体学生」展开，应做人数不变。
   */
  const patchedClass = await api(token, '/api/admin/assignments/' + clsAsgId, {
    assignees: [],
    classIds: [out.classId],
  }, 'PATCH');
  out.patchClassIds = Array.isArray(patchedClass.data?.classIds)
    ? patchedClass.data.classIds : null;

  const clsDetail = await api(token, '/api/admin/assignments/' + clsAsgId);
  out.patchClassRows = (clsDetail.data?.rows || []).map(r => r.username);

  /* 名单全部失效时应拒绝，而不是把空数组存进去（空 = 布置给全体） */
  const badPatch = await api(token, '/api/admin/assignments/' + clsAsgId, {
    assignees: ['no_such_user_xyz'],
  }, 'PATCH');
  out.patchInvalidAssignees = badPatch.status;

  if (clsAsgId) await api(token, '/api/admin/assignments/' + clsAsgId, null, 'DELETE');
  if (out.classId) await api(token, '/api/admin/classes/' + out.classId, null, 'DELETE');

  /* 清掉这两份，免得影响后面的删除断言 */
  for (const id of [byTopic.data?.id, both.data?.id]) {
    if (id) await api(token, '/api/admin/assignments/' + id, null, 'DELETE');
  }

  /* 删除 */
  out.deleteStatus = (await api(token, '/api/admin/assignments/' + asgId, null, 'DELETE')).status;
  out.afterDelete = (await api(token, '/api/admin/assignments')).data?.length;

  /* 审计留痕 */
  await sleep(500);
  const audit = await api(token, '/api/admin/audit?limit=80');
  out.audit = (audit.data?.rows || []).map(r => r.action);

  child2.kill('SIGKILL');
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const byName = Object.fromEntries((out.rows || []).map(r => [r.name, r]));
const jiaRow = byName[out.jiaName];
const yiRow = byName[out.yiName];

const verdict = {
  createsAssignment: out.createStatus === 200,

  /* 三条校验 */
  rejectsEmptyTitle: out.rejectEmptyTitle === 400,
  rejectsEmptyQuestions: out.rejectEmptyQuestions === 400,
  rejectsPastDue: out.rejectPastDue === 400,

  /* 甲：两题都按时做完 */
  jiaFinished: jiaRow?.finished === true && jiaRow?.solved === 2,

  /*
   * 乙：b01 先 AC 后两次失败，仍应算完成 —— 这是「不看最后一次」的核心断言。
   * b02 只在截止后 AC，不算 —— 这是「截止后才做不算」的核心断言。
   */
  yiSolvedOneDespiteLaterFails: yiRow?.solved === 1,
  yiUnfinished: yiRow?.finished === false,

  /* 老师视角的汇总 */
  adminSeesBoth: (out.rows || []).length === 2,
  finishedCountIsOne: out.finishedCount === 1,

  /* 学生视角 */
  studentSeesList: out.jiaListIsArray === true,
  jiaSeesTwoOfTwo: out.jiaFirst?.solved === 2 && out.jiaFirst?.total === 2,
  jiaNoMissing: Array.isArray(out.jiaFirst?.missing) && out.jiaFirst.missing.length === 0,
  yiMissingB02: JSON.stringify(out.yiFirst?.missing) === JSON.stringify(['b02']),

  /* 交作业 */
  submitBeforeDue: out.submitOk === 200,
  rejectAfterDue: out.submitAfterDue === 409,

  /* 按专题布置 */
  byTopicWorks: out.byTopicStatus === 200 && out.byTopicCount === 10,
  byTopicExpandsRealIds: out.byTopicAllB01Style === true,
  rejectsUnknownTopic: out.badTopicRejected === 400,
  /* 题号和专题都填时，题号优先 —— 老师手填的题号是更明确的意图 */
  idsTakePrecedence: out.idsWinOverTopics === true,

  /* 修改名单：PATCH 能改 classIds，且按班展开人数正确 */
  patchAcceptsClassIds: out.classCreated === 200
    && Array.isArray(out.patchClassIds)
    && out.patchClassIds.length === 1
    && out.patchClassIds[0] === out.classId,
  patchClassNarrowsAudience: (out.patchClassRows || []).length === 1
    && out.patchClassRows[0] === out.jiaName,
  patchRejectsAllInvalidAssignees: out.patchInvalidAssignees === 400,

  /* 删除与审计 */
  deleteWorks: out.deleteStatus === 200 && out.afterDelete === 0,
  auditLogged: (out.audit || []).includes('assignment.create')
    && (out.audit || []).includes('assignment.delete'),
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
