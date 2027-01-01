/**
 * 作业。
 *
 * 和考试的区别，决定了这里不直接复用 exam.js：
 *
 *   考试  整场一个时间窗，所有人同时开始；锁屏、记违规、到点自动交卷
 *   作业  每人一个截止时间，随时可以做；不锁屏、不记违规、截止前可以反复改
 *
 * 所以考试那套「全屏 + 违规 + 自动收卷」在这里一条都不适用，
 * 硬塞进去只会让两边都变复杂。
 *
 * 但也不需要另起一套判题：作业的完成度直接**从 submissions.json 算** ——
 *
 *   某人在某道题上，截止时间之前 AC 过一次 → 这道题算完成
 *
 * 这样学生不需要点「交作业」，做题即统计；老师看到的也是真实数据，
 * 而不是某个「提交」动作的快照。
 *
 * 唯一的例外是「草稿式提交」：学生想主动声明「我交上去了」时，
 * 记一条 `submittedAt`，只用于标记，不影响得分计算。
 */
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sealText } from './vault.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const DATA_DIR = process.env.PYEXAM_DATA_DIR
  ? path.resolve(process.env.PYEXAM_DATA_DIR)
  : path.join(ROOT, 'data');

const FILE = path.join(DATA_DIR, 'assignments.json');

/** 每人每次最多布置多少题。和考试的上限对齐。 */
const MAX_QUESTIONS = 50;

/** 一次最多保留多少份作业。超出丢弃最旧的（已截止的优先） */
const MAX_KEEP = 300;

/* ---------------- 读写 ---------------- */

async function readAll() {
  try {
    const raw = await readFile(FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    /*
     * 文件不存在是正常的（还没布置过作业）。
     * 但「解析失败」要区分出来 —— 静默当成空数组的话，
     * 下一次写入会把原来的作业全部覆盖掉，而且日志里什么都没有。
     */
    if (err.code === 'ENOENT') return [];
    if (err instanceof SyntaxError) {
      const backup = FILE + '.corrupt-' + Date.now();
      await rename(FILE, backup).catch(() => null);
      throw new Error(`assignments.json 解析失败，已备份到 ${path.basename(backup)}`);
    }
    throw err;
  }
}

async function writeAll(list) {
  await mkdir(DATA_DIR, { recursive: true });
  const tmp = FILE + '.tmp';
  await writeFile(tmp, JSON.stringify(list, null, 2), 'utf8');
  /* 先写临时文件再 rename：写到一半断电时不会留下半截 JSON */
  await rename(tmp, FILE);
}

/* 作业的写操作串行化：两个人同时发布时，读-改-写不加锁会互相覆盖 */
let chain = Promise.resolve();

function serial(fn) {
  const next = chain.then(fn, fn);
  /* 链断了也要能继续：这里吞掉错误，让下一个操作照常排队 */
  chain = next.catch(() => null);
  return next;
}

/* ---------------- 查询 ---------------- */

/** 现在是不是已经过了截止时间。 */
export function isOverdue(a, now = Date.now()) {
  return Number.isFinite(a?.dueAt) && a.dueAt > 0 && now > a.dueAt;
}

/**
 * 这份作业是布置给谁的。
 *
 * 三种情况：
 *   · 指定了班级 → 班级成员（**动态展开**，新入班的人自动能看到）
 *   · 指定了人   → 那些人
 *   · 都没指定   → 全体学生
 *
 * 班级为什么动态展开而不是发布时快照：
 * 学期中间转班、补录学生是常事。快照的话，转进来的学生看不见
 * 已经布置的作业，老师还得手动补发一次 —— 而「补录的学生该做哪些作业」
 * 本来就没有歧义，就是「他所在的班布置了什么」。
 *
 * @param {object} a 作业
 * @param {object[]} students 全体学生
 * @param {Map<string, string[]>} [classMembers] 班级 id → 成员 id 数组
 */
export function assigneesOf(a, students = [], classMembers = null) {
  const ids = Array.isArray(a?.assignees) ? a.assignees.filter(Boolean) : [];
  const classes = Array.isArray(a?.classIds) ? a.classIds.filter(Boolean) : [];

  if (classes.length && classMembers) {
    const alive = new Set(students.map(s => s.id));
    const out = new Set(ids.filter(id => alive.has(id)));

    for (const cid of classes) {
      for (const uid of classMembers.get(cid) || []) {
        if (alive.has(uid)) out.add(uid);
      }
    }

    if (out.size) return [...out];
    /* 班级全空了（成员都被删了）就退回全体，免得作业变成没人看得见 */
    return students.map(s => s.id);
  }

  if (ids.length) return ids;
  return students.map(s => s.id);
}

/**
 * 作业对某个用户可见吗。
 *
 * 管理员一律可见（他要在后台管），学生只看到布置给自己的。
 */
export function visibleTo(a, userId, role, students = [], classMembers = null) {
  if (role === 'admin') return true;
  return assigneesOf(a, students, classMembers).includes(userId);
}

/**
 * 列出作业。
 *
 * 学生只看得到自己的，且按「未截止的在前」排；
 * 管理员看全部，按创建时间倒序。
 */
export async function listAssignments({
  userId = '', role = 'student', students = [], classMembers = null,
} = {}) {
  const all = await readAll();

  const mine = role === 'admin'
    ? all
    : all.filter(a => visibleTo(a, userId, role, students, classMembers));

  const sorted = role === 'admin'
    ? [...mine].sort((x, y) => (y.createdAt || 0) - (x.createdAt || 0))
    : [...mine].sort((x, y) => {
      /* 未截止的排前面，其次按截止时间由近到远 */
      const ox = isOverdue(x);
      const oy = isOverdue(y);
      if (ox !== oy) return ox ? 1 : -1;
      return (x.dueAt || 0) - (y.dueAt || 0);
    });

  return sorted;
}

export async function getAssignment(id) {
  const all = await readAll();
  return all.find(a => a.id === id) || null;
}

/* ---------------- 写 ---------------- */

function uid() {
  return 'asg' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

/**
 * 发布作业。
 *
 * @param {object} input
 * @param {string} input.title
 * @param {string[]} input.questionIds
 * @param {number} input.dueAt 毫秒时间戳；0 表示不限时
 * @param {string[]} [input.assignees] 空数组 = 全体学生
 * @param {string} [input.createdBy]
 * @param {string} [input.note] 给学生的说明
 */
export async function createAssignment(input = {}) {
  return serial(async () => {
    const title = String(input.title || '').trim();
    if (!title) throw Object.assign(new Error('标题不能为空'), { status: 400 });

    const questionIds = [...new Set((input.questionIds || []).map(String).filter(Boolean))];
    if (!questionIds.length) {
      throw Object.assign(new Error('至少要选一道题'), { status: 400 });
    }
    if (questionIds.length > MAX_QUESTIONS) {
      throw Object.assign(new Error(`一次最多 ${MAX_QUESTIONS} 题`), { status: 400 });
    }

    const dueAt = Number(input.dueAt) || 0;
    if (dueAt && dueAt <= Date.now()) {
      throw Object.assign(new Error('截止时间必须晚于现在'), { status: 400 });
    }

    const list = await readAll();

    const item = {
      id: uid(),
      title,
      note: String(input.note || '').trim(),
      questionIds,
      dueAt,
      /*
       * 班级和具体名单可以同时存在。
       *
       * `classIds` 存的是「布置给了哪几个班」，运行时动态展开；
       * `assignees` 是额外点名的人（比如某个班里的旁听生）。
       * 两者的并集才是真正应做的人。
       */
      classIds: Array.isArray(input.classIds) ? input.classIds.map(String).filter(Boolean) : [],
      assignees: Array.isArray(input.assignees) ? input.assignees.map(String).filter(Boolean) : [],
      createdAt: Date.now(),
      createdBy: String(input.createdBy || ''),
      /*
       * 「交作业」的标记。键是 userId，值是时间戳。
       *
       * 它不影响得分 —— 得分始终从 submissions 实时算 ——
       * 只用来区分「做完了但没点交」和「点了交」。
       */
      submitted: {},
    };

    list.push(item);

    /* 超量时丢掉最旧的已截止作业，没截止的不动 */
    if (list.length > MAX_KEEP) {
      const now = Date.now();
      const overdue = list.filter(a => isOverdue(a, now)).sort((x, y) => (x.createdAt || 0) - (y.createdAt || 0));
      const drop = new Set(overdue.slice(0, list.length - MAX_KEEP).map(a => a.id));
      if (drop.size) {
        const kept = list.filter(a => !drop.has(a.id));
        await writeAll(kept);
        return item;
      }
    }

    await writeAll(list);
    return item;
  });
}

export async function updateAssignment(id, patch = {}) {
  return serial(async () => {
    const list = await readAll();
    const item = list.find(a => a.id === id);
    if (!item) throw Object.assign(new Error('作业不存在'), { status: 404 });

    if (patch.title !== undefined) {
      const t = String(patch.title).trim();
      if (!t) throw Object.assign(new Error('标题不能为空'), { status: 400 });
      item.title = t;
    }
    if (patch.note !== undefined) item.note = String(patch.note || '').trim();
    if (patch.questionIds !== undefined) {
      const ids = [...new Set((patch.questionIds || []).map(String).filter(Boolean))];
      if (!ids.length) throw Object.assign(new Error('至少要选一道题'), { status: 400 });
      if (ids.length > MAX_QUESTIONS) {
        throw Object.assign(new Error(`一次最多 ${MAX_QUESTIONS} 题`), { status: 400 });
      }
      item.questionIds = ids;
    }
    if (patch.dueAt !== undefined) item.dueAt = Number(patch.dueAt) || 0;
    if (patch.classIds !== undefined) {
      item.classIds = Array.isArray(patch.classIds)
        ? patch.classIds.map(String).filter(Boolean) : [];
    }
    if (patch.assignees !== undefined) {
      item.assignees = Array.isArray(patch.assignees)
        ? patch.assignees.map(String).filter(Boolean) : [];
    }

    item.updatedAt = Date.now();
    await writeAll(list);
    return item;
  });
}

export async function removeAssignment(id) {
  return serial(async () => {
    const list = await readAll();
    const at = list.findIndex(a => a.id === id);
    if (at < 0) throw Object.assign(new Error('作业不存在'), { status: 404 });
    const [gone] = list.splice(at, 1);
    await writeAll(list);
    return gone;
  });
}

/**
 * 标记「我交了」。
 *
 * 只记时间戳，不算分 —— 分数永远从 submissions 实时算，
 * 否则「交了之后又改对」这种情况会算不进去。
 */
export async function markSubmitted(id, userId) {
  return serial(async () => {
    const list = await readAll();
    const item = list.find(a => a.id === id);
    if (!item) throw Object.assign(new Error('作业不存在'), { status: 404 });

    if (isOverdue(item)) {
      throw Object.assign(new Error('已过截止时间，不能再交'), { status: 409 });
    }

    item.submitted = item.submitted || {};
    item.submitted[userId] = Date.now();
    await writeAll(list);
    return item;
  });
}

/* ---------------- 完成度 ---------------- */

/**
 * 算一个人在这份作业上的完成情况。
 *
 * **只看作业自己的作答记录**（`assignment.answers[userId]`），不读 `submissions.json`。
 *
 * 这是有意隔离的：练习模式下 AC 过一道题，不等于「这份作业做完了」——
 * 那道题可能是上周随手做的，也可能是在别的地方照着答案敲的。
 * 老师布置作业，要的是「在这份作业里做过」。
 *
 * 代价是：学生必须从作业入口进去做题，练习模式下的记录不算数。
 * 前端会在作业上下文里带上 `assignmentId`，判题时写进这里。
 *
 * 判据细节：
 *   · 用 `all === true` 而不是看分数 —— 分数体系可能调，AC 是硬事实
 *   · 同一道题 AC 多次只算一次，保留最早那次时间
 *   · 截止之后不再接受新记录（写入端就挡住了，这里再兜一层）
 *
 * @param {object} assignment
 * @param {string} userId
 */
export function progressOfUser(assignment, userId) {
  const deadline = Number(assignment?.dueAt) || 0;
  const ids = Array.isArray(assignment?.questionIds) ? assignment.questionIds : [];

  const mine = assignment?.answers?.[userId] || {};
  const done = new Map();

  for (const id of ids) {
    const a = mine[id];
    if (!a) continue;
    if (!a.all) continue;
    if (deadline && (a.ts || 0) > deadline) continue;
    done.set(id, a.ts || 0);
  }

  return {
    userId,
    solved: done.size,
    total: ids.length,
    /** 还差哪几道题 */
    missing: ids.filter(id => !done.has(id)),
    /** 每题第一次 AC 的时间，用于在表里显示「什么时候做完的」 */
    solvedAt: Object.fromEntries(done),
    submittedAt: assignment?.submitted?.[userId] || 0,
  };
}

/**
 * 记一次作业作答。
 *
 * 只保留「最好的一次」：AC 过就不再覆盖，没 AC 时留最好的通过数。
 * 这样学生做完之后又去试别的写法，不会把已经完成的题打回去。
 *
 * @returns {Promise<object>} 更新后的 assignment
 */
export async function recordAssignmentAnswer(id, userId, questionId, outcome = {}, code = '', lang = 'python') {
  return serial(async () => {
    const list = await readAll();
    const item = list.find(a => a.id === id);
    if (!item) throw Object.assign(new Error('作业不存在'), { status: 404 });

    if (isOverdue(item)) {
      throw Object.assign(new Error('已过截止时间，作答不再计入'), { status: 409 });
    }

    if (!(item.questionIds || []).includes(questionId)) {
      throw Object.assign(new Error('这道题不在这份作业里'), { status: 400 });
    }

    item.answers = item.answers || {};
    item.answers[userId] = item.answers[userId] || {};
    const prev = item.answers[userId][questionId];

    /* 已经 AC 过就不再动 —— 后来的失败尝试不该把完成状态打回去 */
    if (prev?.all) return item;

    /*
     * 存代码便于老师回看，但只留前 8 KB —— 作业表不该被长代码撑爆。
     * 落盘前加密，与练习提交、考试作答同一口径：
     * assignments.json 被拷走时不应能直接读到学生源码。
     */
    const plain = String(code || '').slice(0, 8192);

    const next = {
      ts: Date.now(),
      passed: Number(outcome.passed) || 0,
      total: Number(outcome.total) || 0,
      score: Number(outcome.score) || 0,
      all: !!outcome.all,
      lang: String(lang || 'python'),
      code: plain ? sealText(plain) : '',
      /* 明文长度另存：加密后长度会变，判断是否被截断要看它 */
      codeLength: plain.length,
    };

    /* 没 AC 时也只在「比上次更好」时覆盖 */
    if (prev && !next.all) {
      if (next.passed <= (prev.passed || 0)) return item;
    }

    item.answers[userId][questionId] = next;
    await writeAll(list);
    return item;
  });
}

/**
 * 整份作业的完成情况（老师视角）。
 *
 * @param {object} assignment
 * @param {object[]} students 全体学生 [{ id, username, nickname }]
 */
/**
 * 结算：把「此刻的应交名单、题单与完成情况」冻结成一份快照。
 *
 * 作业的应交名单是**动态展开**的：截止前转入班级的学生会自动收到这份作业。
 * 这在截止前是对的，但导出历史成绩时就成了问题 —— 结算后再调整班级成员
 * 或题单，重算出来的应交人数与完成率会和当时交上去的对不上。
 *
 * 结算把当时的口径固化下来，之后按这份快照重新导出，数字不再随组织调整而变。
 *
 * @param {string} id
 * @param {string} actor 操作人（写进快照，便于追溯）
 * @param {{ students?: Array, classMembers?: Map }} deps
 *        应交名单的展开依赖用户表与班级成员表，由调用方提供。
 * @returns {Promise<object>} 新生成的快照
 */
export async function settleAssignment(id, actor = '', deps = {}) {
  return serial(async () => {
    const list = await readAll();
    const item = list.find(a => a.id === id);
    if (!item) throw Object.assign(new Error('作业不存在'), { status: 404 });

    const questionIds = [...(item.questionIds || [])];
    const assignees = assigneesOf(item, deps.students || [], deps.classMembers);

    /*
     * 班级归属也一并冻结。
     *
     * 结算后再导出时，学生可能已转班、班级可能已改名 ——
     * 按当前班级表反查会把历史成绩挪到别的班上。
     */
    const classOf = new Map();
    for (const c of deps.classes || []) {
      for (const uid of deps.classMembers?.get(c.id) || []) {
        if (!classOf.has(uid)) classOf.set(uid, []);
        classOf.get(uid).push(c.name);
      }
    }

    const members = assignees.map(uid => {
      const mine = item.answers?.[uid] || {};
      const perQuestion = {};
      let solved = 0;
      for (const qid of questionIds) {
        const done = !!mine[qid]?.all;
        perQuestion[qid] = done;
        if (done) solved += 1;
      }
      return {
        userId: uid,
        solved,
        total: questionIds.length,
        submittedAt: item.submitted?.[uid] || 0,
        perQuestion,
        classNames: classOf.get(uid) || [],
      };
    });

    const snapshot = {
      id: 'set' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      at: Date.now(),
      by: String(actor || ''),
      title: item.title || '',
      questionIds,
      dueAt: item.dueAt || 0,
      /* 应交人数即快照人数；完成率按快照内的逐题结果算 */
      memberCount: members.length,
      solvedTotal: members.reduce((n, m) => n + m.solved, 0),
      members,
    };

    /* 只保留最近 10 份：结算用于留档，不需要无限历史 */
    item.settlements = [...(item.settlements || []), snapshot].slice(-10);
    item.settledAt = snapshot.at;
    item.settledBy = snapshot.by;
    item.settledId = snapshot.id;

    await writeAll(list);
    return snapshot;
  });
}

/** 取某份结算快照；不传 id 时取最近一次。 */
export function settlementOf(assignment, settlementId = '') {
  const list = Array.isArray(assignment?.settlements) ? assignment.settlements : [];
  if (!list.length) return null;
  if (!settlementId) return list[list.length - 1];
  return list.find(s => s.id === settlementId) || null;
}

export function progressOf(assignment, students = [], classMembers = null) {
  const ids = assigneesOf(assignment, students, classMembers);
  const byId = new Map(students.map(s => [s.id, s]));

  const rows = ids.map(id => {
    const u = byId.get(id) || { id, username: '(已删除)', nickname: '' };
    const p = progressOfUser(assignment, id);
    return {
      userId: id,
      username: u.username,
      nickname: u.nickname || u.username,
      ...p,
      /* 全做完才算「完成」，少一道都算未完成 */
      finished: p.total > 0 && p.solved >= p.total,
    };
  });

  const finishedCount = rows.filter(r => r.finished).length;

  return {
    rows,
    total: rows.length,
    finished: finishedCount,
    /* 平均完成率：一题没做的人也算进分母，否则「只有一个人做了一题」会显示 100% */
    rate: rows.length
      ? Math.round((rows.reduce((sum, r) => sum + r.solved, 0)
        / rows.reduce((sum, r) => sum + (r.total || 1), 0)) * 100)
      : 0,
  };
}
