/**
 * 服务端定时提醒。
 *
 * 前端也有一套「打开页面时检查」的逻辑（`checkAssignmentReminders`），
 * 但它只在学生主动打开页面时才生效 —— 恰好错过临界点（比如还剩 1 小时那一刻
 * 他没开页面），等他下次打开时早就过了。
 *
 * 这里补上另一半：每分钟扫一遍，发现谁的作业刚进入「剩 1 天 / 剩 1 小时」
 * 窗口，就通过 WebSocket 主动推过去。**只有推送实际送达才落标记**——
 * 不在线的人不落标记，等下次上线由前端那套补发并回写标记
 * （两套共用同一份服务端标记，不会重复）。
 *
 * 标记存在 `data/reminders.json`，不在内存 —— 重启服务不该让全班再收一遍。
 */
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGate } from './gate.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const DATA_DIR = process.env.PYEXAM_DATA_DIR
  ? path.resolve(process.env.PYEXAM_DATA_DIR)
  : path.join(ROOT, 'data');

const FILE = path.join(DATA_DIR, 'reminders.json');

const HOUR = 3600e3;
const DAY = 24 * HOUR;

/**
 * 扫描间隔。
 *
 * 一分钟够了：两档的窗口分别是「1 天」和「1 小时」，
 * 误差 60 秒对学生没有任何影响，而对服务器只是每分钟一次内存遍历。
 */
const TICK_MS = 60_000;

/** 标记保留多久。早于这个时间的记录可以丢，文件不会无限长。 */
const KEEP_MS = 30 * DAY;

let timer = null;

/*
 * 标记文件的读写串行化。
 *
 * 定时扫描与前端「我提醒过了」上报都会读-改-写 reminders.json：
 * 不加锁时两边同时落盘会互相覆盖，丢掉刚写入的标记，下一轮又重复提醒。
 */
const markWrites = createGate(1);

async function readMarks() {
  try {
    const raw = JSON.parse(await readFile(FILE, 'utf8'));
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    /* 不存在或损坏都当空 —— 最多多发一轮提醒，不该因此让服务起不来 */
    return {};
  }
}

async function writeMarks(marks) {
  try {
    await mkdir(DATA_DIR, { recursive: true });
    const tmp = FILE + '.tmp';
    await writeFile(tmp, JSON.stringify(marks, null, 2), 'utf8');
    await rename(tmp, FILE);
  } catch { /* 写不进去就多提醒一次，不影响主流程 */ }
}

/**
 * 扫一轮。
 *
 * @param {object} deps
 * @param {() => Promise<object[]>} deps.listAssignments 全部作业（管理员视角）
 * @param {() => Promise<object[]>} deps.listStudents 全体学生
 * @param {(userId:string, msg:object) => number} deps.push 推送；返回送达连接数
 * @returns {Promise<{checked:number, sent:number}>}
 */
export async function scanOnce({ listAssignments, listStudents, push, classMembers }) {
  const now = Date.now();

  const [assignments, students, cm] = await Promise.all([
    listAssignments().catch(() => []),
    listStudents().catch(() => []),
    classMembers ? classMembers().catch(() => null) : Promise.resolve(null),
  ]);

  /* 按班级布置的作业要靠它展开成员 */
  const classMembers_ = cm;

  return markWrites.run(async () => {
    const marks = await readMarks();
    let dirty = false;
    let sent = 0;

    /* 顺手清理过期标记 */
    for (const [k, ts] of Object.entries(marks)) {
      if (typeof ts === 'number' && now - ts > KEEP_MS) {
        delete marks[k];
        dirty = true;
      }
    }

    const studentById = new Map(students.map(s => [s.id, s]));

    for (const a of assignments) {
      if (!a?.dueAt) continue;
      if (now > a.dueAt) continue;   // 已截止，不再提醒

      const left = a.dueAt - now;

      /*
       * 两档，和前端那套完全一致的边界：
       *
       *   1 天档：<= 1 天 且 > 1 小时（下界避免「剩 30 分钟」时两档同时触发）
       *   1 小时档：<= 1 小时
       */
      const stages = [];
      if (left <= DAY && left > HOUR) stages.push({ key: '1d', text: '还剩不到 1 天' });
      if (left <= HOUR) stages.push({ key: '1h', text: '还剩不到 1 小时' });
      if (!stages.length) continue;

      /*
       * 应做的人。
       *
       * 三种情况要分开处理，不能只判 `assignees`：
       *   按班级布置 → 班级成员的并集（动态展开，新入班的人也要收到）
       *   指定了人   → 那些人
       *   都没指定   → 全体学生
       *
       * 只判 `assignees` 的话，按班级布置的作业 `assignees` 是空的，
       * 会被当成「全体」，给全班之外的人也发提醒。
       */
      const classIds = Array.isArray(a.classIds) ? a.classIds.filter(Boolean) : [];
      let assignees;

      if (classIds.length && classMembers_) {
        const set = new Set();
        for (const cid of classIds) {
          for (const uid of classMembers_.get(cid) || []) {
            if (studentById.has(uid)) set.add(uid);
          }
        }
        /* 额外的点名（比如班外的旁听生）也要算上 */
        for (const uid of (a.assignees || [])) {
          if (studentById.has(uid)) set.add(uid);
        }
        assignees = [...set];
      } else if (Array.isArray(a.assignees) && a.assignees.length) {
        assignees = a.assignees.filter(id => studentById.has(id));
      } else {
        assignees = students.map(s => s.id);
      }

      for (const userId of assignees) {
        const mine = a.answers?.[userId] || {};

        /* 已经全部做完的不发 —— 「还剩 1 小时」对做完的人是纯噪音 */
        const doneCount = (a.questionIds || []).filter(id => mine[id]?.all).length;
        if (doneCount >= (a.questionIds || []).length) continue;

        for (const s of stages) {
          const mark = `${a.id}:${userId}:${s.key}`;
          if (marks[mark]) continue;

          const left_ = (a.questionIds || []).length - doneCount;

          /*
           * 只有真正送达（至少一个在线连接）才落标记。
           *
           * 不在线时写标记的话，这条提醒就被永久记为「发过了」——
           * 之后再上线既收不到推送，前端看到服务端标记也会跳过补发，
           * 提醒直接丢失。不落标记时，下一分钟再扫，或者等学生打开页面
           * 由前端补发并回写标记（两种路径共用这一份 marks）。
           */
          const delivered = Number(push(userId, {
            type: 'assignment.due',
            at: now,
            assignmentId: a.id,
            title: a.title,
            stage: s.key,
            body: `还有 ${left_} 道题没做`,
            dueAt: a.dueAt,
          })) || 0;
          if (!delivered) continue;

          marks[mark] = now;
          dirty = true;
          sent += 1;
        }
      }
    }

    if (dirty) await writeMarks(marks);
    return { checked: assignments.length, sent };
  });
}

/** 提醒档位白名单。 */
const STAGES = new Set(['1d', '1h']);

/**
 * 某个学生已经收到过哪些作业提醒（键形如 `作业id:用户id:档位`）。
 *
 * 前端补发前先看这里：服务端已经推送过的档位不再重复提醒。
 * 返回 `{ [assignmentId]: { '1d'?: number, '1h'?: number } }`。
 */
export async function marksForUser(userId) {
  const uid = String(userId || '');
  if (!uid) return {};
  const marks = await readMarks();
  const out = {};
  for (const [key, at] of Object.entries(marks)) {
    const parts = key.split(':');
    if (parts.length !== 3) continue;
    const [assignmentId, markUid, stage] = parts;
    if (markUid !== uid || !STAGES.has(stage)) continue;
    if (!out[assignmentId]) out[assignmentId] = {};
    out[assignmentId][stage] = Number(at) || 1;
  }
  return out;
}

/**
 * 前端补发提醒后回写标记，避免服务端随后再推一次。
 *
 * @returns {Promise<boolean>} 是否新写入（已存在则为 false）
 */
export function markReminded(assignmentId, userId, stage) {
  const aid = String(assignmentId || '');
  const uid = String(userId || '');
  if (!aid || !uid || !STAGES.has(String(stage || ''))) return Promise.resolve(false);
  return markWrites.run(async () => {
    const marks = await readMarks();
    const key = `${aid}:${uid}:${stage}`;
    if (marks[key]) return false;
    marks[key] = Date.now();
    await writeMarks(marks);
    return true;
  });
}

/**
 * 启动定时扫描。
 *
 * @param {object} deps 同 scanOnce
 * @returns {() => void} 停止函数
 */
export function startReminderLoop(deps) {
  if (timer) return () => {};

  const tick = () => {
    scanOnce(deps).catch(() => null);
  };

  /* 启动时先跑一次：服务刚起来就把积压的提醒补上 */
  tick();

  timer = setInterval(tick, TICK_MS);
  /* 不阻止进程退出 —— 否则测试里起停服务会被拖住 */
  timer.unref?.();

  return () => {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}

export function stopReminderLoop() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
