/**
 * 反作弊复核工作台。
 *
 * 把各场考试（不含不限时自测卷）的监考异常线索 exam.violations[uid]
 * 聚合成统一队列；监考/教师对每条线索给出结论：
 *   pending（未复核）/ confirmed（确认违规）/ dismissed（排除误报）
 * 并写下复核依据。结论落在 data/proctor-reviews.json，
 * 与 exam.conduct 的即时处置（警告/冻结/强制交卷）互补，不修改成绩与处罚。
 *
 * 线索标识：examId|uid|kind|at（同一场同考生同类同毫秒由 addViolation 冷却保证唯一）。
 */
import path from 'node:path';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { DATA_DIR } from './config.js';
import { createGate } from './gate.js';

const REVIEW_FILE = path.join(DATA_DIR, 'proctor-reviews.json');
const gate = createGate(1);
const MAX_NOTE = 200;
const DEFAULT_LIMIT = 300;
const MAX_LIMIT = 500;

export const REVIEW_STATUSES = Object.freeze(['pending', 'confirmed', 'dismissed']);

export function clueId(examId, uid, kind, at) {
  return [examId, uid, kind, at].map(part => String(part ?? '')).join('|');
}

function cleanNote(note) {
  return String(note ?? '').trim().slice(0, MAX_NOTE);
}

async function loadStore() {
  try {
    const parsed = JSON.parse(await readFile(REVIEW_FILE, 'utf8'));
    const items = parsed && typeof parsed.items === 'object' && parsed.items ? parsed.items : {};
    return { items };
  } catch (error) {
    if (error.code === 'ENOENT') return { items: {} };
    /* 损坏的存储按空处理：不能因为复核记录坏了就连累工作台打不开 */
    return { items: {} };
  }
}

async function saveStore(store) {
  await mkdir(DATA_DIR, { recursive: true });
  const body = JSON.stringify({ version: 1, updatedAt: Date.now(), items: store.items }, null, 2);
  const tmp = REVIEW_FILE + '.tmp-' + process.pid;
  await writeFile(tmp, body, 'utf8');
  await rename(tmp, REVIEW_FILE);
}

/**
 * 聚合复核队列。
 *
 * @param {object} input
 * @param {Array} input.exams 考试列表（listExams() 的返回，含 violations/conduct/submitted）
 * @param {Array} input.users 用户列表（listUsers() 的返回）
 * @param {string} [input.status]  pending / confirmed / dismissed / 空=全部
 * @param {string} [input.kind]    线索类型
 * @param {string} [input.examId]  考试 id
 * @param {string} [input.q]       关键词（考生昵称、用户名、考试名）
 * @param {number} [input.limit]
 */
export async function buildReviewQueue({
  exams = [], users = [], status = '', kind = '', examId = '', q = '', limit = DEFAULT_LIMIT,
} = {}) {
  const store = await loadStore();
  const userMap = new Map((Array.isArray(users) ? users : []).filter(Boolean).map(u => [String(u.id), u]));
  const term = String(q || '').trim().toLowerCase();
  const wantStatus = REVIEW_STATUSES.includes(status) ? status : '';
  const wantKind = String(kind || '').trim();
  const wantExam = String(examId || '').trim();

  const all = [];
  const summary = { total: 0, pending: 0, confirmed: 0, dismissed: 0, byKind: {} };
  const examOptions = [];

  for (const exam of Array.isArray(exams) ? exams : []) {
    if (!exam || exam.unlimited || !exam.id) continue;
    const violations = exam.violations && typeof exam.violations === 'object' ? exam.violations : {};
    let examHasClue = false;
    for (const [uid, events] of Object.entries(violations)) {
      if (!Array.isArray(events) || !events.length) continue;
      const user = userMap.get(String(uid));
      for (const event of events) {
        if (!event || typeof event !== 'object' || !event.kind || !event.at) continue;
        const id = clueId(exam.id, uid, event.kind, event.at);
        const saved = store.items[id] || null;
        const state = saved?.status === 'confirmed' || saved?.status === 'dismissed' ? saved.status : 'pending';
        const clue = {
          id,
          examId: exam.id,
          examTitle: exam.title || '未命名考试',
          examStatus: exam.status || '',
          examStartAt: exam.startAt || 0,
          examEndsAt: exam.endsAt || 0,
          uid: String(uid),
          nickname: user?.nickname || user?.username || '(已删除账号)',
          username: user?.username || '',
          userExists: !!user,
          kind: String(event.kind),
          at: Number(event.at) || 0,
          questionId: event.questionId || '',
          counted: !!event.counted,
          weight: Number(event.weight) || 0,
          penalty: event.penalty || '',
          points: Number.isFinite(Number(event.points)) ? Number(event.points) : null,
          cleared: !!event.cleared,
          submitted: !!exam.submitted?.[uid],
          status: state,
          review: saved ? {
            status: saved.status,
            note: saved.note || '',
            actor: saved.actor || '',
            reviewedAt: saved.reviewedAt || 0,
          } : null,
        };

        examHasClue = true;
        summary.total += 1;
        summary[state] += 1;
        summary.byKind[clue.kind] = (summary.byKind[clue.kind] || 0) + 1;

        if (wantStatus && state !== wantStatus) continue;
        if (wantKind && clue.kind !== wantKind) continue;
        if (wantExam && clue.examId !== wantExam) continue;
        if (term) {
          const haystack = `${clue.nickname} ${clue.username} ${clue.examTitle} ${clue.kind}`.toLowerCase();
          if (!haystack.includes(term)) continue;
        }
        all.push(clue);
      }
    }
    if (examHasClue) {
      examOptions.push({
        id: exam.id,
        title: exam.title || '未命名考试',
        startAt: exam.startAt || 0,
        status: exam.status || '',
      });
    }
  }

  examOptions.sort((a, b) => (b.startAt || 0) - (a.startAt || 0));
  all.sort((a, b) => b.at - a.at);

  const cap = Math.max(1, Math.min(MAX_LIMIT, Math.trunc(Number(limit)) || DEFAULT_LIMIT));
  return {
    generatedAt: Date.now(),
    total: all.length,
    items: all.slice(0, cap),
    summary,
    examOptions,
  };
}

/**
 * 保存/清除一条线索的复核结论。
 *
 * @param {{examId:string, uid:string, kind:string, at:number, status:string, note?:string, actor?:string}} input
 * @returns {Promise<{id:string, status:string, review:object|null}>}
 */
export async function saveReview({ examId, uid, kind, at, status, note = '', actor = '' } = {}) {
  const id = clueId(examId, uid, kind, at);
  if (!examId || !uid || !kind || !Number.isFinite(Number(at)) || Number(at) <= 0) {
    throw Object.assign(new Error('缺少线索标识'), { status: 400 });
  }
  if (!REVIEW_STATUSES.includes(status)) {
    throw Object.assign(new Error('复核结论只能是 confirmed / dismissed / pending'), { status: 400 });
  }
  const text = cleanNote(note);
  if (status !== 'pending' && !text) {
    throw Object.assign(new Error('确认或排除线索需要填写 1～200 字的复核依据'), { status: 400 });
  }

  return gate.run(async () => {
    const store = await loadStore();
    if (status === 'pending') {
      delete store.items[id];
      await saveStore(store);
      return { id, status: 'pending', review: null };
    }
    const review = {
      status,
      note: text,
      actor: String(actor || '').slice(0, 60),
      reviewedAt: Date.now(),
      examId: String(examId),
      uid: String(uid),
      kind: String(kind),
      at: Number(at),
    };
    store.items[id] = review;
    await saveStore(store);
    return { id, status, review };
  });
}

/** 删除一场考试的全部复核记录（删除考试时调用）；返回清理条数。 */
export async function removeExamReviews(examId) {
  if (!examId) return 0;
  return gate.run(async () => {
    const store = await loadStore();
    let removed = 0;
    for (const [id, review] of Object.entries(store.items)) {
      if (review?.examId === examId) {
        delete store.items[id];
        removed += 1;
      }
    }
    if (removed) await saveStore(store);
    return removed;
  });
}
