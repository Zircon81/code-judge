import { createGate } from './gate.js';
import { LIMITS } from './limits.js';
import { loadQuestions, readSubmissions } from './store.js';
import { buildLearningReport } from './study-report.js';
import { summarizeVerdict } from './judge-jobs.js';
import { onReload } from './recovery.js';
import { presenceForExam } from './exam-presence.js';
import { screenForExam } from './exam-screen.js';
import { enrichMonitoringGeo } from './exam-geo.js';
import { EXAM_GEO } from './config.js';
/**
 * 考试：下发、时间窗、作答记录。
 *
 * 与上一版的区别：考试是「管理员下发的多场记录」，不是全局唯一的一场。
 * 每场有自己的开始时间与时长，学生只能参加「当前时间窗内」的那一场。
 *
 * 时间窗严格按 startAt ≤ now < endsAt 判断，不靠定时器：
 * 服务重启、机器休眠后恢复，状态都能立刻正确。
 */
import { readFile, writeFile, mkdir, rename, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/*
 * 读用户表只为了两件事：算出「全体学生」用于结束判定，
 * 以及判断某人是否在应考人名单里。auth.js 不 import exam.js，
 * 没有循环依赖。
 */
import { listUsers, findUserById } from './auth.js';
import { signCode, openPrivateKey } from './signing.js';
import { sealText, openText } from './vault.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * 单场考试单题保留的提交份数上限。
 *
 * 修订用例后的重判需要拿到考生在这道题上的全部提交 ——
 * 只留最佳作答时，若最佳是在旧用例下偶然通过的，换用例后可能
 * 还不如另一次提交，而那次提交早已被覆盖。
 *
 * 单场考试单题的实际提交次数远低于此，超出时丢最早的。
 */
const MAX_ATTEMPTS_PER_QUESTION = 20;

/** 与 store.js 一致：测试用 PYEXAM_DATA_DIR 指向临时目录。 */
import { DATA_DIR } from './config.js';
const EXAMS_FILE = path.join(DATA_DIR, 'exams.json');

const DEFAULT_DURATION_MS = 60 * 60 * 1000;
const MIN_DURATION_MS = 60 * 1000;
const MAX_DURATION_MS = 8 * 60 * 60 * 1000;
/** 最多保留多少场历史考试，避免文件无限增长。 */
const MAX_EXAMS = 200;

let cache = null;

/* 在线恢复后清考试缓存：不清会继续用旧名单判定「能不能进考场」 */
onReload(() => {
  cache = null;
  cacheKey = '';
  knownStudentIds = [];
}, 'exam');

/**
 * 缓存对应的文件版本（mtime + 大小）。
 *
 * 原来只判 `if (cache) return cache` —— 等于「读过一次就永不重读」。
 * 运维直接改 exams.json（补考、清数据）后不重启服务，看到的还是旧内容。
 *
 * 和 store.js 的题库缓存同一种毛病，这里一并修掉。
 */
let cacheKey = '';

const examWrites = createGate(1);

async function readAll() {
  let key = '';
  try {
    const st = await stat(EXAMS_FILE);
    key = `${st.mtimeMs}:${st.size}`;
  } catch {
    // stat 失败（文件还没建）就当作空，不用缓存
    cache = null;
    cacheKey = '';
  }

  if (cache && key && key === cacheKey) return cache;

  try {
    const raw = await readFile(EXAMS_FILE, 'utf8');
    const data = JSON.parse(raw);
    cache = Array.isArray(data) ? data : [];
  } catch {
    cache = [];
  }
  cacheKey = key;
  return cache;
}

/**
 * 写盘 + 同步缓存。
 *
 * 顺序很重要：**先写文件成功，再更新缓存**。
 *
 * 反过来写（先 cache = list）会有一个隐蔽后果：
 * 磁盘满、权限不足、杀毒软件锁文件时 writeFile/rename 抛错，
 * 但 cache 已经是新值。这一次请求看起来成功了（上层拿到的返回值是对的），
 * 之后所有读操作也都读到新值 —— 直到进程重启，从旧文件重建缓存，
 * 那批「已经成功」的修改全部消失，而且没有任何日志留下。
 *
 * 现在失败会在这一行抛出，调用方拿到错误，内存状态保持不变。
 */
async function writeAll(list) {
  await mkdir(DATA_DIR, { recursive: true });
  const tmp = EXAMS_FILE + '.tmp';
  await writeFile(tmp, JSON.stringify(list, null, 2), 'utf8');
  await rename(tmp, EXAMS_FILE);
  cache = list;
}

/**
 * 每场考试在某一时刻的状态。
 *
 * 自测卷（unlimited）没有时间窗，交卷前一直是 active。
 * 它的 endsAt 存 0 作为哨兵 —— 存 Infinity 会变成 null，
 * 存一个很远的未来数又会让「剩余时间」显示成几万小时。
 */
function statusOf(exam, now = Date.now()) {
  if (exam.unlimited) return 'ended' === exam.closed ? 'ended' : 'active';
  if (now < exam.startAt) return 'pending';
  if (now >= exam.endsAt) return 'ended';

  /*
   * 提前结束：所有应考人都交了卷。
   *
   * 时间到只是「最迟结束」，不是唯一条件。一场 60 分钟的考试，
   * 全班 20 分钟就交完了，剩下 40 分钟系统还锁着所有人的练习页，
   * 老师也收不了卷（收卷按钮只在 active 时出现）—— 没有意义。
   *
   * 应考人怎么定：
   *   · 指定了 → 就是那几个
   *   · 没指定 → **全体学生**（「所有学生都能参加」意味着名单就是全集）
   *
   * 用 `every` 而不是比较人数：participants 里可能有已删除的账号，
   * 那些永远不会出现在 submitted 里，按人数比会永远不相等。
   * 只检查「列表里每个人都交了」，删掉的账号自然满足。
   */
  const people = Array.isArray(exam.participants) && exam.participants.length
    ? exam.participants
    : knownStudentIds;

  if (people.length) {
    const submitted = exam.submitted || {};
    if (people.every(id => submitted[id])) return 'ended';
  }

  return 'active';
}

/**
 * 全体学生 id 的缓存。
 *
 * 不指定应考人时，应考人就是「所有学生」—— 这个集合只有读盘才知道，
 * 而 `statusOf` 是同步纯函数，不能等 IO。
 *
 * 所以由 `getMode()` 在每次取模式时刷新一次（它是 async，能读用户表）。
 * 过期带来的偏差是「刚注册的学生没被算进名单」，最多影响一次结束判定 ——
 * 下一次 getMode 就修正了。
 *
 * 只存学生：管理员是监考方，不参加考试。
 */
let knownStudentIds = [];

/** 刷新全体学生缓存。由 getMode 调用，也可以由调用方主动触发。 */
export function setKnownStudents(ids) {
  knownStudentIds = Array.isArray(ids) ? ids.map(String) : [];
}

function decorate(exam, now = Date.now()) {
  const { questionSnapshot, rejudgeHistory, ...metadata } = exam;
  const status = statusOf(exam, now);
  return {
    ...metadata,
    hasQuestionSnapshot: Array.isArray(questionSnapshot),
    status,
    active: status === 'active',
    // 自测卷没有截止时间，剩余时间恒为 0（前端据此显示「不限时」）
    remainingMs: (!exam.unlimited && status === 'active') ? exam.endsAt - now : 0,
    startsInMs: status === 'pending' ? exam.startAt - now : 0,
  };
}

async function lockQuestions(ids, previous = []) {
  const available = new Map((await loadQuestions()).map(question => [question.id, question]));
  const locked = new Map(previous.map(question => [question.id, question]));
  const selected = ids.length ? ids : [...available.values()]
    .filter(question => question.published !== false)
    .map(question => question.id);
  const questions = selected.map(id => locked.get(id) || available.get(id));
  if (!questions.length || questions.some(question => !question || question.published === false)) {
    throw Object.assign(new Error('考试题单必须包含已发布的有效题目'), { status: 400 });
  }
  return structuredClone(questions);
}

export async function prepareExamQuestions(ids, examId) {
  const snapshot = examId ? await questionsForExam(examId) : null;
  return lockQuestions([...new Set((ids || []).map(String))], snapshot || []);
}

export async function questionsForExam(examId) {
  const exam = (await readAll()).find(item => item.id === examId);
  return exam?.questionSnapshot || null;
}

function includesStudent(exam, userId) {
  const participants = Array.isArray(exam.participants) ? exam.participants : [];
  return !participants.length || participants.includes(String(userId));
}

/**
 * 当前进行中的「排期考试」。
 *
 * 注意这里**排除自测卷**（unlimited）：
 * 自测卷是某个学生自己发起的，不该让整个系统进入考试模式 ——
 * 那会把别人的练习页也锁上，而且管理员从此排不了正式考试。
 * 自测卷的状态由前端按自己的记录单独维护。
 *
 * @param {string} [userId] 传入后会按应考人过滤：不在名单里就返回练习模式。
 *   不传表示「不区分用户」（管理员后台、内部调用）。
 */
export async function getMode(userId = '') {
  const now = Date.now();

  /*
   * 刷新「全体学生」缓存（结束判定要用）。
   *
   * 放在 getMode 里而不是模块加载时：学生随时会注册，
   * 加载时算一次的话，之后新注册的人永远不在名单里，
   * 那场考试就永远等不到「全部交卷」。
   */
  try {
    const users = await listUsers();
    setKnownStudents(users.filter(u => u.role === 'student').map(u => u.id));
  } catch { /* 读不到用户表就沿用上一次的 */ }

  const list = await readAll();
  const active = list.find(e => !e.unlimited && statusOf(e, now) === 'active');

  /*
   * 不在应考人名单里 → 这场考试与他无关。
   *
   * 原来 getMode 只看「系统里有没有考试在进行」，
   * 于是指定了应考人的考试会把全班都拉进考试模式 ——
   * 名单外的人进不去题（/api/questions 收窄了），
   * 却看到倒计时和锁屏，实际上什么都做不了。
   */
  if (active && userId && !includesStudent(active, userId)) {
    return { mode: 'practice', exam: null, nextExam: null };
  }

  if (!active) {
    // 给前端一个「接下来还有考试」的提示
    const pending = list
      .filter(e => statusOf(e, now) === 'pending')
      .sort((a, b) => a.startAt - b.startAt)[0];
    return {
      mode: 'practice',
      exam: null,
      nextExam: pending ? {
        id: pending.id,
        title: pending.title,
        startAt: pending.startAt,
        startsInMs: pending.startAt - now,
      } : null,
    };
  }
  return { mode: 'exam', exam: decorate(active, now), nextExam: null };
}

/**
 * 系统里有没有正在进行中的考试。
 *
 * 注意这是**全局**判断，不区分用户 —— 用于「管理员能不能排新考试」
 * 这类与具体人无关的场景。
 *
 * 需要「这个人是不是在考试中」时用 isExamActiveFor(userId)：
 * 指定了应考人的考试，名单外的人不该被当成考生
 * （否则他练习时判题会被剥掉题面和 expected）。
 */
export async function isExamActive() {
  const { mode } = await getMode();
  return mode === 'exam';
}

/** 这个用户此刻是否处于考试中（会按应考人名单过滤）。 */
export async function isExamActiveFor(userId) {
  const { mode } = await getMode(userId);
  return mode === 'exam';
}

/** 全部考试，按开始时间倒序；管理员后台用。 */
export async function listExams() {
  const now = Date.now();

  /*
   * 也刷新一次学生缓存。
   *
   * 后台列表要用 statusOf 算「是否已结束」，而不指定应考人的考试
   * 靠 knownStudentIds 判断「全体都交了没」。如果只在 getMode 里刷新，
   * 老师打开后台看到的状态可能停在几分钟前 —— 明明已经全交完了，
   * 列表还显示「进行中」。
   */
  try {
    const users = await listUsers();
    setKnownStudents(users.filter(u => u.role === 'student').map(u => u.id));
  } catch { /* 读不到就沿用上一次的 */ }

  const list = await readAll();
  return list
    .slice()
    .sort((a, b) => b.startAt - a.startAt)
    .map(e => decorate(e, now));
}

/**
 * 下发一场考试。
 * @param {{title?:string, questionIds?:string[], startAt?:number, durationMs?:number, createdBy?:string}} input
 */
async function startExamUnlocked({
  title, questionIds, startAt, durationMs, createdBy, language,
  participants,
  /* 布置给了哪些班级。只用于显示，名单已经展开进 participants 了 */
  classIds,
  unlimited = false,
  verifiedSnapshot,
} = {}) {
  const now = Date.now();
  const span = Math.min(
    MAX_DURATION_MS,
    Math.max(MIN_DURATION_MS, Number(durationMs) || DEFAULT_DURATION_MS)
  );
  // 允许立即开始，也允许预定；不允许把开始时间设到过去太久
  const begin = Math.max(now - 60 * 1000, Number(startAt) || now);

  const list = structuredClone(await readAll());

  /*
   * 时间窗重叠检查只对「排期考试」生效。
   *
   * 自测卷是学生随时发起的，没有固定窗口；如果也参与冲突检查，
   * 一个人开了自测卷，管理员就没法排正式考试了（反过来也一样）。
   */
  if (!unlimited) {
    /*
     * 已结束的考试不再占用时间窗。
     *
     * 这里必须看 statusOf 而不只是 endsAt —— 「全部交卷提前结束」
     * 之后状态已经是 ended，但 endsAt 还停在原定的未来时刻。
     * 只比时间窗的话，那场早就没人做的考试会一直挡着，
     * 报出来的错误还是「时间重叠」，而实际上根本没人占用。
     */
    const clash = list.find(e => !e.unlimited
      && statusOf(e, now) !== 'ended'
      && !(begin >= e.endsAt || begin + span <= e.startAt));

    if (clash) {
      throw Object.assign(
        new Error(`与已有考试「${clash.title}」时间重叠，请调整开始时间或时长`),
        { status: 409 }
      );
    }
  }

  const ids = Array.isArray(questionIds) ? [...new Set(questionIds.map(String))] : [];
  const questionSnapshot = unlimited ? undefined : verifiedSnapshot || await lockQuestions(ids);
  const exam = {
    id: 'e' + now.toString(36) + Math.random().toString(36).slice(2, 5),
    title: String(title || (unlimited ? '自测卷' : '模拟考试')).slice(0, 60),
    // 技术栈：这场考试用哪种语言作答。空表示不限，学生自己选。
    // 限定之后，学生端只显示对应语言的模板与参考答案。
    language: ['python', 'c', 'cpp'].includes(String(language || '').toLowerCase())
      ? String(language).toLowerCase()
      : '',
    // 必须去重：同一道题在题单里出现两次时，buildSummary 会把它算两遍，
    // 总分变成实际的两倍，题数也虚高。前端勾选正常时不会有重复，
    // 但接口是公开的，直接 POST 一份带重复 id 的数组就能触发。
    questionIds: questionSnapshot?.map(question => question.id) || ids,
    questionSnapshot,
    grading: questionSnapshot ? {
      version: 1,
      timeoutMs: LIMITS.timeoutMs,
      memKb: LIMITS.memKb,
    } : undefined,
    /*
     * 应考人（用户 id 列表）。空数组表示「不指定」——
     * 此时所有人都能参加，结束条件只按时间判断。
     *
     * 指定之后有两个效果：
     *   · 名单里的人全部交卷即提前结束（见 statusOf）
     *   · 不在名单里的人进不了这场考试
     */
    participants: Array.isArray(participants)
      ? [...new Set(participants.map(String).filter(Boolean))]
      : [],
    /*
     * 布置给了哪些班级。
     *
     * 名单（participants）已经按班级展开过了，这里留一份原始班级 id，
     * 只是为了让后台能显示「这场是 1 班和 2 班的」——
     * 光看一串 userId 看不出布置范围。
     */
    classIds: Array.isArray(classIds) ? [...new Set(classIds.map(String).filter(Boolean))] : [],
    startAt: begin,
    // 自测卷用 0 当哨兵：不设截止时间，交卷才算结束
    unlimited: !!unlimited,
    endsAt: unlimited ? 0 : begin + span,
    durationMs: unlimited ? 0 : span,
    createdBy: String(createdBy || ''),
    createdAt: now,
    /* 乐观锁版本：每次修改考试（含名称/时间/题单）都会更新 */
    updatedAt: now,
    answers: {},
  };

  list.push(exam);
  const trimmed = list.sort((a, b) => a.startAt - b.startAt).slice(-MAX_EXAMS);
  await writeAll(trimmed);
  return decorate(exam, now);
}

/**
 * 查看某场考试的完整信息（含题目清单）。
 * @returns {Promise<null|{exam:object, questions:Array, participants:number}>}
 */
export async function getExamDetail(examId, questions = []) {
  const list = await readAll();
  const exam = list.find(e => e.id === examId);
  if (!exam) return null;

  questions = exam.questionSnapshot || questions;
  const byId = new Map(questions.map(q => [q.id, q]));
  const ids = exam.questionIds.length ? exam.questionIds : questions.map(q => q.id);
  const picked = ids.map(id => {
    const q = byId.get(id);
    return {
      id,
      title: q ? q.title : '(题目已删除)',
      chapter: q ? (q.chapter || q.topic) : '',
      level: q ? q.level : '',
      difficulty: q?.difficulty,
      score: q ? q.score : 0,
      /* 快照里的题版号：改题后可据此确认这场考试仍按开考时的测试点 */
      version: q ? (q.version || '') : '',
    };
  });

  return {
    exam: decorate(exam),
    questions: picked,
    totalScore: picked.reduce((n, q) => n + (Number(q.score) || 0), 0),
    participants: Object.keys(exam.submitted || {}).length,
  };
}

/* ---------------- 查重 ---------------- */

/** Python 关键字与内建：归一化时保留，否则所有代码都会长得一样。 */
import {scanExam} from './similarity.js';

export async function comparison(examId, qid, a, b, ta, tb) {
  const exam = (await readAll()).find(e => e.id === examId);
  if (!exam?.questionIds.includes(qid) || a === b) return null;
  const rows = [a,b].map((uid,i) => {
    const ans=exam.answers?.[uid]?.[qid], at=Number(i?tb:ta);
    return !at || ans?.submittedAt===at ? ans : ans?.history?.find(h=>h.at===at);
  });
  if (!rows.every(row => row?.code)) return null;
  return rows.map(row => ({code:openText(row.code),at:row.submittedAt || row.at}));
}

/**
 * 某场考试的查重结果。
 *
 * 只比对同一道题的提交 —— 不同题目的代码本来就不该像。
 * @param {number} [threshold] 相似度阈值，默认 0.85
 */
export async function findSimilar(examId, threshold=.85, history=false, partial=false, semantic=false, cross=false, signal, qid) {
  const exam=(await readAll()).find(e=>e.id===examId);
  if(!exam) return null;
  if(qid&&!exam.questionIds.includes(qid)) throw Object.assign(new Error('题目不属于此场考试'),{status:400});
  return scanExam(exam,{threshold,history,partial,semantic:semantic||cross,cross,qid},openText,signal);
}

/**
 * 修改一场考试。
 *
 * 规则：
 *   未开始 → 名称、开始时间、时长、题目范围都能改；
 *   进行中 → 只能改名称（改时长/范围等于中途改规则，对已作答的人不公平）；
 *   已结束 → 不许改（成绩已经定了）。
 */
async function updateExamUnlocked(examId, patch = {}, verifiedSnapshot, expectedUpdatedAt) {
  const list = structuredClone(await readAll());
  const exam = list.find(e => e.id === examId);
  if (!exam) throw Object.assign(new Error('考试不存在'), { status: 404 });
  if (expectedUpdatedAt !== undefined && (exam.updatedAt ?? null) !== expectedUpdatedAt) {
    throw Object.assign(new Error('考试已发生变更，请重新载入后验收'), { status: 409 });
  }

  const status = statusOf(exam);
  const touchesSchedule = patch.startAt !== undefined
    || patch.durationMs !== undefined
    || patch.questionIds !== undefined;

  if (status === 'ended') {
    throw Object.assign(new Error('考试已结束，不能再修改'), { status: 409 });
  }
  if (status === 'active' && touchesSchedule) {
    throw Object.assign(new Error('考试正在进行，只能修改名称'), { status: 409 });
  }

  if (patch.title !== undefined) {
    exam.title = String(patch.title || '模拟考试').slice(0, 60);
  }

  if (status === 'active' && patch.language !== undefined
    && String(patch.language || '').toLowerCase() !== exam.language) {
    throw Object.assign(new Error('考试开始后不能修改指定语言'), { status: 409 });
  }
  if (patch.language !== undefined && status === 'pending') {
    const next = String(patch.language || '').toLowerCase();
    exam.language = ['python', 'c', 'cpp'].includes(next) ? next : '';
  }

  if (status === 'pending') {
    let begin = exam.startAt;
    let span = exam.durationMs;

    if (patch.startAt !== undefined) {
      const t = Number(patch.startAt);
      if (!Number.isFinite(t)) throw Object.assign(new Error('开始时间不合法'), { status: 400 });
      begin = t;
    }
    if (patch.durationMs !== undefined) {
      span = Math.min(MAX_DURATION_MS, Math.max(MIN_DURATION_MS, Number(patch.durationMs) || exam.durationMs));
    }

    /*
     * 改时间后仍不能与别的考试重叠。
     *
     * 与 startExam 同一口径：已结束的考试（含全班提前交卷但 endsAt 仍在未来）
     * 和自测卷不占用时间窗，否则一份早就结束的考试会一直挡着排期修改。
     */
    const now = Date.now();
    const clash = list.find(e => e.id !== exam.id && !e.unlimited
      && statusOf(e, now) !== 'ended'
      && !(begin >= e.endsAt || begin + span <= e.startAt));
    if (clash) {
      throw Object.assign(
        new Error(`与「${clash.title}」时间重叠，请调整开始时间或时长`),
        { status: 409 }
      );
    }

    exam.startAt = begin;
    exam.durationMs = span;
    exam.endsAt = begin + span;

    if (Array.isArray(patch.questionIds)) {
      const ids = [...new Set(patch.questionIds.map(String))];
      if (ids.join('\0') !== exam.questionIds.join('\0') || (verifiedSnapshot && !exam.questionSnapshot)) {
        exam.questionSnapshot = verifiedSnapshot || await lockQuestions(ids, exam.questionSnapshot);
        exam.questionIds = exam.questionSnapshot.map(question => question.id);
        exam.grading ||= { version: 1, timeoutMs: LIMITS.timeoutMs, memKb: LIMITS.memKb };
      }
    }
  }

  exam.updatedAt = Date.now();
  await writeAll(list);
  return decorate(exam);
}

/**
 * 删除一场考试。进行中的不允许删（先收卷），避免把正在答题的人的数据直接抹掉。
 */
async function removeExamUnlocked(examId) {
  const list = structuredClone(await readAll());
  const idx = list.findIndex(e => e.id === examId);
  if (idx < 0) throw Object.assign(new Error('考试不存在'), { status: 404 });

  if (statusOf(list[idx]) === 'active') {
    throw Object.assign(new Error('这场考试正在进行，请先收卷再删除'), { status: 409 });
  }

  list.splice(idx, 1);
  await writeAll(list);
  return true;
}

/** 管理员收卷：提前结束整场考试。返回考试本身，成绩由各考生分别查询。 */
async function endExamUnlocked(examId) {
  const list = structuredClone(await readAll());
  const exam = examId ? list.find(e => e.id === examId) : list.find(e => statusOf(e) === 'active');
  if (!exam) return null;

  exam.endsAt = Math.min(exam.endsAt, Date.now());
  exam.endedEarly = true;
  await writeAll(list);
  return decorate(exam);
}

/**
 * 某个考生交卷。
 * 只标记「我已交卷」并返回自己的成绩，**不结束整场考试** ——
 * 一个班同时在考时，别人还在答题。
 */
async function finishForUserUnlocked(userId, questions = []) {
  const now = Date.now();
  const list = structuredClone(await readAll());
  const exam = list.find(e => !e.unlimited && includesStudent(e, userId) && statusOf(e, now) === 'active');
  if (!exam) return null;

  if (!exam.submitted) exam.submitted = {};
  if (!exam.submitted[userId]) {
    exam.submitted[userId] = now;
    await writeAll(list);
  }
  return buildSummary(exam, questions, userId);
}

/**
 * 我参加过的考试，按结束时间倒序。列表只给摘要，不带代码。
 * @param {{page?:number, size?:number}} [opts] 分页；size 上限 50
 */
export async function historyForUser(userId, questions = [], opts = {}) {
  const empty = { exams: [], total: 0, page: 1, size: 10, totalPages: 1 };
  if (!userId) return empty;

  const size = Math.min(50, Math.max(1, Number(opts.size) || 10));
  const now = Date.now();
  const list = await readAll();

  const all = list
    .filter(e => (e.answers && e.answers[userId]) || (e.submitted && e.submitted[userId]))
    .sort((a, b) => b.endsAt - a.endsAt)
    .map(e => {
      const status = statusOf(e, now);
      const s = buildSummary(e, questions, userId);
      return {
        id: e.id,
        title: e.title,
        startAt: e.startAt,
        endsAt: e.endsAt,
        status,
        score: s.score,
        total: s.total,
        percent: s.percent,
        solved: s.solved,
        questionCount: (e.questionIds || []).length || questions.length,
        violations: s.violations,
        submittedAt: s.submittedAt,
      };
    });

  const total = all.length;
  const totalPages = Math.max(1, Math.ceil(total / size));
  const page = Math.min(Math.max(1, Number(opts.page) || 1), totalPages);
  const exams = all.slice((page - 1) * size, page * size);

  /*
   * 汇总统计基于全部记录，不受分页影响。
   *
   * 放在服务端而不是前端：前端只拿到当前页，用它算平均分会随翻页变化，
   * 同一份数据在不同页显示不同的「平均得分率」，比不给还糟。
   *
   * 无记录时各项为 0 且 bestPercent 为 null —— 「没考过」与「考了 0 分」
   * 必须能区分。
   */
  const summary = total
    ? {
      count: total,
      avgPercent: Math.round(all.reduce((n, e) => n + (Number(e.percent) || 0), 0) / total),
      bestPercent: all.reduce((n, e) => Math.max(n, Number(e.percent) || 0), 0),
      /* 满分场次：得分等于试卷总分；总分为 0 时不计 */
      fullMarks: all.filter(e => Number(e.total) > 0 && Number(e.score) >= Number(e.total)).length,
      violations: all.reduce((n, e) => n + (Number(e.violations) || 0), 0),
      lastEndsAt: all[0]?.endsAt || 0,
      lastTitle: all[0]?.title || '',
    }
    : {
      count: 0, avgPercent: 0, bestPercent: null, fullMarks: 0, violations: 0, lastEndsAt: 0, lastTitle: '',
    };

  return { exams, total, page, size, totalPages, summary };
}

/**
 * 一场考试里全体考生的成绩。管理员视图。
 *
 * @param {Map<string,string>} [nameOf] userId → **昵称**，用于展示。
 *   成绩单是给人看的名单，用昵称比用登录名自然；
 *   管理员要认账号时另有用户管理页，那里才显示用户名。
 */
export async function resultsForExam(examId, questions = [], nameOf = new Map()) {
  const list = await readAll();
  const exam = list.find(e => e.id === examId);
  if (!exam) return null;

  const userIds = [...new Set([
    ...Object.keys(exam.answers || {}),
    ...Object.keys(exam.submitted || {}),
  ])];
  const status = statusOf(exam);
  const presence = status === 'active' ? presenceForExam(exam.id) : new Map();
  const screens = status === 'active' ? screenForExam(exam.id) : new Map();
  const examQuestionIds = exam.questionIds?.length
    ? [...new Set(exam.questionIds)]
    : (exam.questionSnapshot || []).map(q => q.id);
  const rows = userIds.map(uid => {
    const s = buildSummary(exam, questions, uid, { withVerdicts: status === 'ended' });
    return {
      userId: uid,
      /* 展示名：昵称。老数据缺昵称时 nameOf 已经回退成用户名了 */
      nickname: nameOf.get(uid) || '(已删除)',
      score: s.score, deduction:s.deduction, rawScore:s.rawScore,
      total: s.total,
      percent: s.percent,
      solved: s.solved,
      questionCount: s.detail.length,
      violations: s.violations,
      submittedAt: s.submittedAt,
      detail: s.detail.map(d => ({
        questionId: d.questionId, score: d.score, max: d.max, all: d.all,
        attempts: d.attempts, verdict: d.verdict,
      })),
    };
  }).sort((a, b) => b.score - a.score || a.nickname.localeCompare(b.nickname, 'zh-Hans-CN'));

  // 平均分与及格率，管理员最常看这两个数
  const avg = rows.length ? Math.round(rows.reduce((n, r) => n + r.score, 0) / rows.length) : 0;
  const examQuestions = exam.questionSnapshot || questions.filter(q => !exam.questionIds.length || exam.questionIds.includes(q.id));
  const details = rows.map(row => row.detail);
  const observed = new Set(userIds);
  for (const participant of exam.participants || []) {
    if (!observed.has(participant)) details.push([]);
  }

  const monitorIds = [...new Set([...userIds, ...Object.keys(exam.violations || {}), ...Object.keys(exam.conduct || {}),
    ...(exam.participants?.length ? exam.participants : knownStudentIds)])];
  const monitorRow = uid => {
    const answers = exam.answers?.[uid] || {};
    const rowPresence = presence.get(uid) || null;
    const timingMap = new Map();
    for (const t of rowPresence?.timings || []) {
      if (!examQuestionIds.length || examQuestionIds.includes(t.id)) {
        timingMap.set(t.id, { questionId: t.id, firstAt: t.firstAt || 0, lastAt: t.lastAt || 0, attempts: 0, passed: false, submitAt: 0 });
      }
    }
    for (const [qid, ans] of Object.entries(answers)) {
      if (!ans || !(Number(ans.attempts) > 0)) continue;
      const history = Array.isArray(ans.history) ? ans.history : [];
      const times = history.map(item => Number(item?.at) || 0).filter(Boolean);
      if (ans.submittedAt) times.push(Number(ans.submittedAt) || 0);
      const firstAttempt = times.length ? Math.min(...times) : (Number(ans.submittedAt) || 0);
      const lastAttempt = times.length ? Math.max(...times) : (Number(ans.submittedAt) || 0);
      const cur = timingMap.get(qid) || { questionId: qid, firstAt: 0, lastAt: 0, attempts: 0, passed: false, submitAt: 0 };
      if (firstAttempt && (!cur.firstAt || firstAttempt < cur.firstAt)) cur.firstAt = firstAttempt;
      if (lastAttempt > cur.lastAt) cur.lastAt = lastAttempt;
      cur.attempts = Number(ans.attempts) || 0;
      cur.passed = !!ans.all;
      cur.submitAt = lastAttempt || cur.submitAt || 0;
      timingMap.set(qid, cur);
    }
    const questionTimings = [...timingMap.values()]
      .filter(t => t.firstAt || t.attempts)
      .sort((a, b) => (a.firstAt || Infinity) - (b.firstAt || Infinity) || String(a.questionId).localeCompare(String(b.questionId)));
    return {
      uid,
      name: nameOf.get(uid) || '(已删除)',
      ...examConduct(exam, uid),
      presence: rowPresence,
      screen: screens.get(uid) || null,
      answered: Object.values(answers).filter(a => (Number(a?.attempts) || 0) > 0).length,
      solved: Object.values(answers).filter(a => a?.all).length,
      questionCount: examQuestionIds.length,
      questionTimings,
      submitted: exam.submitted?.[uid] || 0,
      events: exam.violations?.[uid] || [],
      ledger: exam.conduct?.[uid]?.ledger || [],
      decisions: exam.conduct?.[uid]?.decisions || [],
      attempts: Object.values(answers).reduce((n, a) => n + (a?.attempts || 0), 0),
    };
  };

  const monitoring = monitorIds.map(monitorRow);
  await enrichMonitoringGeo(monitoring, exam.id);

  return {
    exam: {
      id: exam.id,
      title: exam.title,
      startAt: exam.startAt,
      endsAt: exam.endsAt,
      status, policy:exam.policy||defaults, unlimited:!!exam.unlimited,
      questionIds: exam.questionIds,
      questions: examQuestions.map(({ id, title }) => ({ id, title })),
    },
    rows,
    monitoring,
    stats: { count: rows.length, average: avg, maxTotal: rows[0]?.total || 0 },
    report: status === 'ended' ? buildLearningReport(examQuestions, questions, details) : null,
    rejudgeHistory: (exam.rejudgeHistory || []).map(event => ({
      ...event,
      changes: event.changes.map(change => ({ ...change, nickname: nameOf.get(change.userId) || '(已删除)' })),
      skipped: event.skipped.map(row => ({ ...row, nickname: nameOf.get(row.userId) || '(已删除)' })),
    })),
  };
}

/* ---------------- CSV ---------------- */

/** CSV 单元格转义：逗号、引号、换行都要包起来，引号翻倍。 */
function csvCell(v) {
  const raw = v === null || v === undefined ? '' : String(v);
  const s = typeof v === 'string' && (/^[\s\uFEFF]*[=+@-]/u.test(raw) || /^[\t\r\n]/.test(raw))
    ? "'" + raw
    : raw;
  return /[",\n\r]/.test(s) ? '"' + s.split('"').join('""') + '"' : s;
}

/** 二维数组 → CSV 文本。带 UTF-8 BOM，否则 Excel 打开中文是乱码。 */
export function toCsv(header, rows) {
  const lines = [header.map(csvCell).join(',')];
  for (const r of rows) lines.push(r.map(csvCell).join(','));
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

/**
 * 查我自己某一场考试的成绩。
 * @param {string} [examId] 不传则取最近一场
 * @returns {Promise<null|{summary:object, examStatus:string, answersVisible:boolean}>}
 */
export async function resultForUser(userId, questions = [], examId = null) {
  if (!userId) return null;
  const now = Date.now();
  const list = await readAll();

  const mine = list.filter(e =>
    (e.answers && e.answers[userId]) || (e.submitted && e.submitted[userId])
  );
  if (!mine.length) return null;

  const exam = examId
    ? mine.find(e => e.id === examId)
    : mine.sort((a, b) => b.endsAt - a.endsAt)[0];
  if (!exam) return null;

  const status = statusOf(exam, now);
  const ended = status === 'ended';
  const summary = buildSummary(exam, questions, userId, { withCode: ended });
  const solvedPractice = ended ? new Set((await readSubmissions({ userId, result: 'all' }))
    .map(record => record.questionId)) : null;

  return {
    // 只有整场结束后才把「我当时写的代码」一起返回。
    // 考试进行中即使本人已交卷也不给：同一台机器上别人可能还在考。
    summary,
    examStatus: status,
    answersVisible: ended,
    report: ended ? buildLearningReport(
      exam.questionSnapshot || questions.filter(q => !exam.questionIds.length || exam.questionIds.includes(q.id)),
      questions.filter(question => !solvedPractice.has(question.id)),
      [summary.detail],
    ) : null,
  };
}

/**
 * 按题给分。未作答记 0。
 * @param {string} userId 只统计这个人的作答（多考生共用一场考试时不能混算）
 * @param {{withCode?:boolean}} [opts] withCode 才会带上「我当时写的代码」
 */
export function buildSummary(exam, questions = [], userId = '', opts = {}) {
  const { withCode = false } = opts;
  questions = exam.questionSnapshot || questions;
  // 去重是第二道防线：早先创建的考试可能已经把重复 id 写进 exams.json 了，
  // 在这里再收一次，旧数据也不会出现「一题算两遍」。
  const ids = exam.questionIds.length
    ? [...new Set(exam.questionIds)]
    : questions.map(q => q.id);
  const scoreOf = new Map(questions.map(q => [q.id, Number(q.score) || 0]));
  const titleOf = new Map(questions.map(q => [q.id, q.title || '']));
  const mine = (exam.answers && exam.answers[userId]) || {};
  const myViolations = (exam.violations && exam.violations[userId]) || [];

  let total = 0;
  let got = 0;
  const detail = [];

  for (const id of ids) {
    const max = scoreOf.get(id) || 0;
    total += max;
    const ans = mine[id];
    const score = ans?.all ? max : Math.max(0,Math.min(max,Number(ans?.professionalScore)||0));
    got += score;
    const row = {
      questionId: id,
      title: titleOf.get(id) || '',
      score,
      max,
      passed: ans ? ans.passed : 0,
      count: ans ? ans.total : 0,
      all: !!(ans && ans.all),
      submittedAt: ans ? ans.submittedAt : null,
      attempts: ans ? (ans.attempts || 0) : 0,
      verdict: (withCode || opts.withVerdicts) && ans ? ans.verdict || (ans.all ? 'AC' : 'UNKNOWN') : undefined,
      violations: exam.conduct?.[userId]
        ? myViolations.filter(e => e.questionId === id && e.counted && !e.cleared).length : ans?.violations || 0,
    };
    /*
     * 源码只在明确要求时带上；调用方负责确保考试已结束。
     *
     * 磁盘上是密文（`enc:v1:…`），这里解密后再下发。
     * openText 对无前缀的内容原样返回，因此早期写下的明文记录仍可读。
     */
    if (withCode) row.code = ans && ans.code ? openText(ans.code) : '';
    detail.push(row);
  }

  return {
    id: exam.id,
    title: exam.title,
    startAt: exam.startAt,
    endsAt: exam.endsAt,
    userId,
    total,
    rawScore:got, deduction:Math.min(got,exam.conduct?.[userId]?.deduction||0),
    score: Math.max(0,got-(exam.conduct?.[userId]?.deduction||0)),
    percent: total ? Math.round((Math.max(0,got-(exam.conduct?.[userId]?.deduction||0)) / total) * 100) : 0,
    answered: detail.filter(d => d.attempts > 0).length,
    solved: detail.filter(d => d.all).length,
    violations: exam.conduct?.[userId] ? myViolations.filter(e=>e.counted && !e.cleared).length : myViolations.length,
    submittedAt: (exam.submitted && exam.submitted[userId]) || null,
    detail,
  };
}

/**
 * 记录一次作答，只保留该题最好成绩，并累计违规次数。按 userId 分开存。
 *
 * code 会跟着「最好成绩」一起快照下来：交卷后考生要看自己当时写的什么。
 * 存在服务端文件里而不是前端，只有在考试结束后才随成绩一起下发，
 * 所以考试期间翻 F12 也拿不到别人的代码。
 *
 * 源码落盘前加密（`sealText`），与练习提交走同一套存储加密：
 * 考试作答同样是学生源码，`exams.json` 被拷走时不应能直接读到内容。
 * 早期实现这里直接写明文，而练习提交是加密的 —— 两者口径不一致，
 * 且与「提交源码在磁盘上加密存储」的对外说明相悖。
 */
async function recordAnswerUnlocked(examId, questionId, outcome, userId, code = '', language = '') {
  const now = Date.now();
  const list = structuredClone(await readAll());
  const exam = list.find(e => e.id === examId);
  if (exam?.conduct?.[userId]?.frozenUntil>now) throw Object.assign(new Error('作答暂时冻结'),{status:423});
  if (!exam || statusOf(exam, now) !== 'active' || exam.submitted?.[userId]
    || !includesStudent(exam, userId)) {
    throw Object.assign(new Error('本场考试已停止接收该考生的提交'), { status: 409 });
  }

  if (!exam.answers) exam.answers = {};
  if (!exam.answers[userId]) exam.answers[userId] = {};
  const bucket = exam.answers[userId];

  const prev = bucket[questionId];

  /*
   * 给这次提交签名。
   *
   * 与提交记录同一套：用考生私钥对「用户 + 代码哈希 + 时间戳」做
   * ECDSA-SHA256 签名，绑死「谁在什么时候交了这份代码」。
   * 签不上（缺密钥/私钥解不开）不阻断 —— 签名是附加保障。
   */
  let signature = '';
  let signedAt = 0;
  try {
    const user = await findUserById(userId);
    const privateKey = openPrivateKey(user?.signKey?.private || '');
    if (privateKey) {
      signedAt = now;
      signature = signCode(privateKey, userId, code, now);
    }
  } catch { /* 忽略 */ }

  const plain = String(code || '');

  const attempt = {
    at: now,
    passed: Number(outcome.passed) || 0,
    total: Number(outcome.total) || 0,
    all: !!outcome.all,
    ...(Number.isFinite(outcome.professionalScore)?{professionalScore:outcome.professionalScore}:{}),
    code: plain ? sealText(plain) : '',
    /* 明文长度另存：加密后长度会变，重判时用它判断是否被截断 */
    codeLength: plain.length,
    codeComplete: true,
    language,
    verdict: summarizeVerdict(outcome),
    ...(signature ? { signedAt, signature } : {}),
  };

  /**
   * 每次提交都留档。
   *
   * 修订用例后重判需要拿到「这场考试里考生交过的全部代码」——
   * 只留最佳作答时，若最佳是在旧用例下偶然通过的，换用例后
   * 可能还不如另一次提交，而那次提交早已被覆盖。
   *
   * 上限 20 次：单场考试单题的实际提交次数远低于此，超出时丢最早的。
   */
  const last=prev?.history?.at(-1);
  if (!exam.unlimited && last && last.language===language && now-last.at<=15000 &&
      Number.isFinite(last.codeLength) && plain.length-last.codeLength>=300) {
    exam.violations ||= {};
    const events=exam.violations[userId] ||= [];
    events.push({at:now,kind:'growth',questionId,counted:false,delta:plain.length-last.codeLength,elapsed:now-last.at});
    if(events.length>200) events.shift();
    exam.conduct ||= {};
    exam.conduct[userId] ||= {strikes:0};
  }
  const history = [...(prev?.history || []), attempt].slice(-MAX_ATTEMPTS_PER_QUESTION);

  if (!prev?.submittedAt || (Number.isFinite(attempt.professionalScore)?attempt.professionalScore>(prev.professionalScore||0)||(attempt.professionalScore===(prev.professionalScore||0)&&attempt.passed>prev.passed):attempt.passed > prev.passed)) {
    bucket[questionId] = {
      ...attempt,
      submittedAt: now,
      attempts: (prev ? prev.attempts || 0 : 0) + 1,
      violations: prev ? prev.violations || 0 : 0,
      history,
    };
  } else {
    /* 成绩没变好：只更新总分与次数，最佳作答保持原样 */
    prev.total = attempt.total;
    prev.attempts = (prev.attempts || 0) + 1;
    prev.history = history;
  }
  await writeAll(list);
}

function requireEndedExam(exam, questionId) {
  if (!exam) throw Object.assign(new Error('考试不存在'), { status: 404 });
  if (statusOf(exam) !== 'ended') throw Object.assign(new Error('整场考试结束后才能重判'), { status: 409 });
  if (exam.questionIds.length && !exam.questionIds.includes(questionId)) {
    throw Object.assign(new Error('题目不在本场考试中'), { status: 404 });
  }
}

export async function planExamRejudge(examId, questionId) {
  const exam = (await readAll()).find(item => item.id === examId);
  requireEndedExam(exam, questionId);
  const question = (exam.questionSnapshot || await loadQuestions()).find(item => item.id === questionId);
  if (!question) throw Object.assign(new Error('无法确认本场考试该题分值'), { status: 404 });

  /*
   * 候选是「每人每次提交」，而不是「每人最佳作答」。
   *
   * 修订用例可能让原本失败的提交通过、也可能让原本通过的失败 ——
   * 只重判最佳作答时，新用例下真正最优的那次提交可能从未被评价过。
   */
  const candidates = [];
  const skipped = [];
  const current = {};
  let userCount = 0;

  for (const [userId, answers] of Object.entries(exam.answers || {})) {
    const answer = answers[questionId];
    if (!answer?.attempts) continue;

    /*
     * 新版记录带 history；旧记录只有单条，按单条处理。
     * 单条时用 submittedAt 作为时间，保证重判结果的排序与新版一致。
     */
    const attempts = Array.isArray(answer.history) && answer.history.length
      ? answer.history
      : [{
        at: answer.submittedAt || 0,
        passed: answer.passed,
        total: answer.total,
        all: answer.all,
        code: answer.code,
        codeLength: answer.codeLength,
        language: answer.language,
        codeComplete: answer.codeComplete,
      }];

    let usable = 0;
    for (const [index, a] of attempts.entries()) {
      const language = a.language || answer.language || exam.language;

      /*
       * 先解密再判断长度。
       *
       * 磁盘上是密文，密文比明文长得多；直接量 a.code.length 会让
       * 「明文 7900 字符」被误判为超过 8000 而当作已截断。
       * 新记录另有 codeLength 存明文长度，旧记录没有，退回量解密后的长度。
       */
      const plain = a.code ? openText(a.code) : '';
      const len = Number.isFinite(Number(a.codeLength)) ? Number(a.codeLength) : plain.length;
      const codeComplete = a.codeComplete === true
        || (a.codeComplete === undefined && len < 8000);

      if (!codeComplete || !plain || !['python', 'c', 'cpp'].includes(language)) {
        skipped.push({
          userId,
          attempt: index,
          reason: !codeComplete || !plain ? '源码缺失或可能已截断' : '原提交语言未记录',
        });
        continue;
      }

      candidates.push({
        userId,
        attempt: index,
        at: a.at || 0,
        code: plain,
        language,
        /* 旧用例下的结论，仅用于预览时对照 */
        previousPassed: Number(a.passed) || 0,
        previousTotal: Number(a.total) || 0,
      });
      usable += 1;
    }

    if (usable) {
      userCount += 1;
      /* 当前成绩，供预览时对比「本次重判前后」 */
      current[userId] = {
        passed: Number(answer.passed) || 0,
        total: Number(answer.total) || 0,
        all: !!answer.all,
        verdict: answer.verdict || (answer.all ? 'AC' : 'UNKNOWN'),
        score: answer.all ? question.score : Math.max(0,Math.min(question.score,Number(answer.professionalScore)||0)),
      };
    }
  }

  if (!candidates.length) throw Object.assign(new Error('本题没有可以重判的已保存作答'), { status: 409 });

  return {
    candidates,
    skipped,
    score: question.score,
    grading: exam.grading,
    revision: (exam.rejudgeHistory || []).length,
    /* 预览用：多少人、多少份提交参与了本次重判，以及各人当前成绩 */
    userCount,
    attemptCount: candidates.length,
    current,
  };
}

async function applyExamRejudgeUnlocked(examId, questionId, batch) {
  const list = structuredClone(await readAll());
  const exam = list.find(item => item.id === examId);
  requireEndedExam(exam, questionId);
  const history = exam.rejudgeHistory ||= [];
  if (history.length !== batch.revision) {
    throw Object.assign(new Error('考试成绩已发生变更，请重新发起重判'), { status: 409 });
  }
  const changes = [];
  const describe = answer => ({
    passed: answer.passed, total: answer.total, all: answer.all,
    verdict: answer.verdict || (answer.all ? 'AC' : 'UNKNOWN'),
    score: answer.all ? batch.score : Math.max(0,Math.min(batch.score,Number(answer.professionalScore)||0)),
  });
  for (const { userId, outcome } of batch.results) {
    const answer = exam.answers[userId][questionId];
    const before = describe(answer);
    const original = history.find(event => event.questionId === questionId
      && event.changes.some(change => change.userId === userId))
      ?.changes.find(change => change.userId === userId)?.original || before;
    Object.assign(answer, {
      passed: outcome.passed, total: outcome.total, all: outcome.all, verdict: summarizeVerdict(outcome),
    });
    if(Number.isFinite(outcome.professionalScore))answer.professionalScore=outcome.professionalScore;else delete answer.professionalScore;
    changes.push({ userId, original, before, after: describe(answer) });
  }
  const event = {
    id: batch.id, questionId, reason: batch.reason, actor: batch.actor,
    at: Date.now(), testVersion: batch.testVersion, changes, skipped: batch.skipped,
  };
  history.push(event);
  await writeAll(list);
  return event;
}

/**
 * 记一次违规（切屏、退出全屏等）。按 userId 分开计。
 * 由服务端合并事件，在同一写入中计次和交卷。
 */
const eventKinds = new Set(['copy','cut','paste','drop','drag','contextmenu','switch-away',
  'exit-fullscreen','window-blur','devtools-shortcut','blocked-shortcut','multi-tab','multi-device','geo-anomaly','idle','burst']);
const defaults={limit:3,action:'submit',seconds:5,kinds:['paste','drop']};
export function setPolicy(id,policy,actor) {
  return examWrites.run(async()=>{
    const list=structuredClone(await readAll());
    const exam=list.find(e=>e.id===id);
    if(!exam || exam.unlimited || statusOf(exam)==='ended')
      throw Object.assign(new Error('场次不可修改'),{status:409});
    const {limit,action,seconds,kinds,weights={},points=5,duration=60}=policy || {};
    const valid=(v,max)=>Number.isInteger(v)&&v>=1&&v<=max;
    if(!Number.isInteger(limit)||limit<1||limit>30||!Number.isInteger(seconds)||seconds<2||seconds>120||
      !valid(points,100)||!valid(duration,1800)||!weights||typeof weights!=='object'||Array.isArray(weights)||
      !Object.values(weights).every(v=>valid(v,10))||!['submit','warn','freeze','deduct'].includes(action)||!Array.isArray(kinds)||kinds.length>eventKinds.size||
      !kinds.every(k=>eventKinds.has(k)&&!['idle','burst'].includes(k)))
      throw Object.assign(new Error('规则参数无效'),{status:400});
    const stages=policy.stages??[];
    if(!Array.isArray(stages)||stages.length>8||stages.some((stage,i)=>!stage||
       !valid(stage.limit,30)||!['warn','freeze','deduct','submit'].includes(stage.action)||
       stage.action==='submit'&&i!==stages.length-1||
       stage.action==='freeze'&&!valid(stage.duration,1800)||
       stage.action==='deduct'&&!valid(stage.points,100)))
      throw Object.assign(new Error('阶段参数无效，交卷只能放在最后一阶段'),{status:400});
    exam.policy={stages:stages.map(({limit,action,points,duration})=>({limit,action,points,duration})),limit,action,seconds,points,duration,weights:Object.fromEntries(kinds.map(k=>[k,weights[k]??1])),kinds:[...new Set(kinds)],at:Date.now(),actor};
    await writeAll(list);
    return exam.policy;
  });
}
function incident(kind) {
  if (['paste','drop'].includes(kind)) return 'external';
  if (['switch-away','window-blur','exit-fullscreen'].includes(kind)) return 'focus';
  if (kind === 'multi-device') return 'device';
  if (kind === 'geo-anomaly') return 'geo';
  return kind;
}
export function examConduct(exam, uid) {
  const entry = exam.conduct?.[uid] || {};
  const stages=exam.policy?.stages||[];
  const stage=Math.min(entry.stage||0,Math.max(0,stages.length-1));
  return { stage,strikes:entry.strikes || 0, limit:stages[stage]?.limit??(exam.policy||defaults).limit, policy:exam.policy||defaults, forced:!!entry.forced,
    deduction:entry.deduction||0,frozenUntil:entry.frozenUntil||0,warningAt:entry.warningAt || 0,
    geoWarnAt:entry.geoWarnAt || 0, geoSubmitAt:entry.geoSubmitAt || 0, autoReason:entry.autoReason || '',
    geoAlert:entry.geoAlert || null };
}
async function addViolationUnlocked(questionId, kind, userId, examId) {
  if (!userId || !eventKinds.has(kind)) throw Object.assign(new Error('无效的监考事件'), {status:400});
  const now = Date.now();
  const list = structuredClone(await readAll());
  const exam = list.find(e => !e.unlimited && (!examId || examId === e.id) &&
    includesStudent(e,userId) && !e.submitted?.[userId] && statusOf(e,now) === 'active');
  if (!exam) return {count:0,examId:null};
  const qid = typeof questionId === 'string' && exam.questionIds.includes(questionId) ? questionId : '';
  exam.violations ||= {};
  const mine = exam.violations[userId] ||= [];
  exam.conduct ||= {};
  const record = exam.conduct[userId] ||= {};
  const group = incident(kind);
  const policy=exam.policy||defaults;
  const counted=policy.kinds.includes(kind) && !(record.frozenUntil>now);
  const cooldown=counted ? policy.seconds*1000 : group==='idle'?300000:group==='device'?15000:2500;
  const prior = mine.slice().reverse().find(e => incident(e.kind) === group && (!counted || e.counted && !e.cleared));
  if (prior && now-prior.at < cooldown) {
    return {count:mine.length,examId:exam.id,merged:true,...examConduct(exam,userId)};
  }

  const weight=counted ? policy.weights?.[kind] || 1 : 0;
  record.strikes=(record.strikes||0)+weight;
  const event={at:now,kind,questionId:qid,counted,weight};
  const stages=policy.stages||[];
  const index=Math.min(record.stage||0,Math.max(0,stages.length-1));
  const rule=stages[index]||policy;
  if(counted && record.strikes>=rule.limit) {
    if(stages.length) {
      event.stage=index+1;
      record.stage=Math.min(index+1,stages.length-1);
      record.strikes=0;
    }
    event.penalty=rule.action;
    if(rule.action==='deduct') {
      event.points=rule.points;
      record.deduction=(record.deduction||0)+rule.points;
      record.strikes=0;
    }
    if(rule.action==='freeze') {
      record.frozenUntil=Math.min(exam.endsAt,now+rule.duration*1000);
      event.until=record.frozenUntil;
      record.strikes=0;
    }
  }
  mine.push(event);
  if (mine.length > 200) mine.shift();
  if(event.penalty) {
    record.ledger ||= [];
    event.pid=String(now)+'-'+record.ledger.length;
    record.ledger.push({...event});
  }
  if(event.penalty==='warn') record.warningAt=now;
  if (event.penalty==='submit') {
    exam.submitted ||= {};
    exam.submitted[userId] = now;
    record.forced = true;
    record.autoAt = now;
  }
  await writeAll(list);
  return {count:mine.length,examId:exam.id,counted,penalty:event.penalty,points:event.points,...examConduct(exam,userId)};

}

/**
 * 执行超距处置（校区范围反作弊）：
 *   - warn：在冷却时间内记一次警告（warningAt + geoAlert），心跳会把提醒下发给考生；
 *   - submit：立即标记强制交卷并记入处罚台账，监考面板可复核撤销或恢复作答。
 * 与违规计次共用写锁与落盘，避免与交卷/心跳并发覆盖。
 */
async function applyGeoEnforcementUnlocked({ examId = '', uid = '', enforcement = null, now = Date.now() } = {}) {
  if (!uid || !enforcement || !['warn', 'submit'].includes(enforcement.action)) {
    return { action: 'none', changed: false };
  }
  const list = structuredClone(await readAll());
  const exam = list.find(e => !e.unlimited && (!examId || e.id === examId) && includesStudent(e, uid)
    && !e.submitted?.[uid] && statusOf(e, now) === 'active');
  if (!exam) return { action: enforcement.action, changed: false, skipped: 'inactive' };
  exam.conduct ||= {};
  const record = exam.conduct[uid] ||= {};
  const message = String(enforcement.message || '').slice(0, 240);
  const alertBase = {
    at: now,
    message,
    distanceM: Number.isFinite(Number(enforcement.distanceM)) ? Number(enforcement.distanceM) : null,
    radiusM: Number.isFinite(Number(enforcement.radiusM)) ? Number(enforcement.radiusM) : null,
    warnM: Number.isFinite(Number(enforcement.warnM)) ? Number(enforcement.warnM) : null,
    submitM: Number.isFinite(Number(enforcement.submitM)) ? Number(enforcement.submitM) : null,
    campusId: String(enforcement.campusId || ''),
    campusName: String(enforcement.campusName || ''),
    source: enforcement.source === 'device' ? 'device' : 'ip',
    accuracyM: Number.isFinite(Number(enforcement.accuracyM)) ? Number(enforcement.accuracyM) : null,
    outsideDistanceM: Number.isFinite(Number(enforcement.outsideDistanceM)) ? Number(enforcement.outsideDistanceM) : null,
    effectiveOutsideM: Number.isFinite(Number(enforcement.effectiveOutsideM)) ? Number(enforcement.effectiveOutsideM) : null,
    boundaryType: String(enforcement.boundaryType || 'circle'),
  };
  if (enforcement.action === 'warn') {
    if (now - (Number(record.geoWarnAt) || 0) < EXAM_GEO.warnCooldownMs) {
      return { action: 'warn', changed: false, cooldown: true, examId: exam.id, ...examConduct(exam, uid) };
    }
    record.geoWarnAt = now;
    record.warningAt = now;
    record.geoAlert = { ...alertBase, level: 'warn', action: 'warn' };
    await writeAll(list);
    return { action: 'warn', changed: true, examId: exam.id, ...examConduct(exam, uid) };
  }
  if (exam.submitted?.[uid]) return { action: 'submit', changed: false, skipped: 'submitted', examId: exam.id };
  exam.submitted ||= {};
  exam.submitted[uid] = now;
  exam.violations ||= {};
  const mine = exam.violations[uid] ||= [];
  const event = {
    at: now, kind: 'geo-anomaly', questionId: '', counted: false, weight: 0,
    penalty: 'submit', geo: true, auto: true, reason: 'outside-campus', detail: message,
  };
  mine.push(event);
  if (mine.length > 200) mine.shift();
  record.forced = true;
  record.autoAt = now;
  record.autoReason = 'geo';
  record.geoSubmitAt = now;
  record.geoAlert = { ...alertBase, level: 'critical', action: 'submit' };
  record.ledger ||= [];
  event.pid = String(now) + '-' + record.ledger.length;
  record.ledger.push({ ...event });
  await writeAll(list);
  return { action: 'submit', changed: true, examId: exam.id, forced: true, ...examConduct(exam, uid) };
}

/** 题目是否在「当前进行中的考试」范围内。 */
export async function isInExam(questionId) {
  const { mode, exam } = await getMode();
  if (mode !== 'exam' || !exam) return false;
  if (!exam.questionIds.length) return true;
  return exam.questionIds.includes(questionId);
}

/**
 * 考生当前所在的有效考试（用于在线心跳、多端检测）。
 * @param {string} userId
 * @param {string} [examId] 不传则匹配任意一场进行中的考试
 */
export async function activeExamFor(userId, examId = '') {
  if (!userId) return null;
  const now = Date.now();
  const exam = (await readAll()).find(e => !e.unlimited && (!examId || examId === e.id) &&
    includesStudent(e, userId) && statusOf(e, now) === 'active');
  return exam || null;
}

/** 当前考试的完整信息（含答案与违规），交卷时用。 */
export async function getActiveExam() {
  const now = Date.now();
  const list = await readAll();
  const exam = list.find(e => statusOf(e, now) === 'active');
  return exam ? decorate(exam, now) : null;
}

export const startExam = (...args) => examWrites.run(() => startExamUnlocked(...args));
export const updateExam = (...args) => examWrites.run(() => updateExamUnlocked(...args));
export const removeExam = (...args) => examWrites.run(() => removeExamUnlocked(...args));
export const endExam = (...args) => examWrites.run(() => endExamUnlocked(...args));
export const finishForUser = (...args) => examWrites.run(() => finishForUserUnlocked(...args));
export const recordAnswer = (...args) => examWrites.run(() => recordAnswerUnlocked(...args));
export const applyExamRejudge = (...args) => examWrites.run(() => applyExamRejudgeUnlocked(...args));
export function reviewConduct(examId, uid, decision, note, actor, pid) {
  return examWrites.run(async () => {
    const list = structuredClone(await readAll());
    const exam = list.find(e => e.id === examId);
    const student = typeof uid === 'string' && await findUserById(uid);
    if (!exam || exam.unlimited || !student || student.role !== 'student' || !includesStudent(exam,uid))
      throw Object.assign(new Error('考试或考生不存在'),{status:404});
    const reason = String(note || '').trim();
    if (!['warn','dismiss','submit','reopen','confirm','clear','restore','undo'].includes(decision) || !reason || reason.length > 200)
      throw Object.assign(new Error('需要有效的复核操作和 1～200 字理由'),{status:400});
    const at = Date.now();
    exam.conduct ||= {};
    const record = exam.conduct[uid] ||= {};
    exam.submitted ||= {};
    const live = statusOf(exam,at) === 'active';
    if (['warn','submit','clear'].includes(decision) && (!live || exam.submitted[uid]) ||
        decision === 'reopen' && (!live || !record.forced || !exam.submitted[uid]))
      throw Object.assign(new Error('考试或交卷状态已改变，请刷新'),{status:409});
    const ledger=record.ledger||[];
    if (decision==='undo') {
      const item=ledger.find(e=>e.pid===pid);
      if(!item||item.revoked) throw Object.assign(new Error('处罚不存在或已撤销'),{status:409});
      if(item.penalty==='submit'){
        if(!live||exam.submitted[uid]!==item.at||!record.forced) throw Object.assign(new Error('场次已结束或已恢复'),{status:409});
        delete exam.submitted[uid];
        record.forced=false;
        record.geoSubmitAt=0;
        record.autoReason='';
      }
      if(item.penalty==='deduct') record.deduction=Math.max(0,(record.deduction||0)-item.points);
      if(item.penalty==='freeze'&&record.frozenUntil===item.until) record.frozenUntil=0;
      if(item.penalty==='warn'&&record.warningAt===item.at) record.warningAt=0;
      item.revoked=at;
    } else if (decision === 'submit') {
      exam.submitted[uid] = at;
      record.forced = true;
    } else if (decision === 'reopen' || decision === 'clear') {
      if (decision === 'reopen') {
        for(const e of ledger) if(e.penalty==='submit'&&!e.revoked) e.revoked=at;
        delete exam.submitted[uid];
        record.forced = false;
        record.geoSubmitAt = 0;
        record.autoReason = '';
      }
      record.strikes = 0;
      record.stage=0;
      for (const event of exam.violations?.[uid] || []) if (event.counted) event.cleared = true;
    } else if (decision==='restore') {
      for(const e of ledger) if(['deduct','freeze'].includes(e.penalty)&&!e.revoked) e.revoked=at;
      record.deduction=0;
      record.frozenUntil=0;
    } else if (decision === 'warn') record.warningAt = at;
    record.decisions ||= [];
    record.decisions.push({decision,reason,actor,at,pid});
    await writeAll(list);
    return {ok:true,decision,at};
  });
}

export const addViolation = (...args) => examWrites.run(() => addViolationUnlocked(...args));
export const applyGeoEnforcement = (...args) => examWrites.run(() => applyGeoEnforcementUnlocked(...args));
