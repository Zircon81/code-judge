/**
 * 考试定时任务：定时发布与定时收卷。
 *
 * 任务落盘 data/exam-tasks.json；服务端按 SCHEDULER.tickMs 轮询，
 * 到点的任务依次执行并把结果（成功 / 失败原因）记进历史。
 *
 * 为什么不依赖 setTimeout：服务重启会丢掉内存里的定时器，
 * 而落盘后重启依然能把错过的任务补执行（只补执行一次，状态落 running/done）。
 * 同一时刻多个任务按计划时间升序串行执行，避免两场考试同时抢占时间窗。
 */
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DATA_DIR, SCHEDULER } from './config.js';
import { createGate } from './gate.js';

const TASKS_FILE = path.join(DATA_DIR, 'exam-tasks.json');
const gate = createGate(1);

const KINDS = ['publish', 'end'];
const STATUSES = ['pending', 'running', 'done', 'failed', 'cancelled'];
const STALE_RUNNING_MS = 10 * 60 * 1000;

let timer = null;
let ticking = false;
let depsRef = null;

function fail(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

async function readAll() {
  try {
    const raw = await readFile(TASKS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed) ? parsed : parsed?.tasks;
    return Array.isArray(list) ? list.filter(item => item && typeof item === 'object') : [];
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw new Error('无法读取定时任务，请检查数据文件', { cause: err });
  }
}

async function writeAll(list) {
  await mkdir(DATA_DIR, { recursive: true });
  const tmp = TASKS_FILE + '.tmp-' + process.pid;
  await writeFile(tmp, JSON.stringify({ updatedAt: Date.now(), tasks: list }, null, 2), 'utf8');
  await rename(tmp, TASKS_FILE);
}

function trimHistory(list) {
  const keep = SCHEDULER.keepHistory;
  if (list.length <= keep) return list;
  /* 待执行 / 运行中的任务永不裁剪 */
  const active = list.filter(task => task.status === 'pending' || task.status === 'running');
  const history = list
    .filter(task => task.status !== 'pending' && task.status !== 'running')
    .sort((a, b) => (b.executedAt || b.createdAt || 0) - (a.executedAt || a.createdAt || 0))
    .slice(0, Math.max(0, keep - active.length));
  return active.concat(history);
}

function publicTask(task) {
  return { ...task };
}

/** 校验并整理发布负载（模板展开后的完整配置）。 */
function cleanPublishPayload(payload = {}) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw fail('发布任务缺少考试配置');
  }
  const rawIds = payload.questionIds ?? [];
  if (!Array.isArray(rawIds)) throw fail('考试题单必须是数组');
  const questionIds = [...new Set(rawIds.map(id => String(id || '').trim()).filter(Boolean))];
  const title = String(payload.title || '模拟考试').trim().slice(0, 60) || '模拟考试';
  const durationRaw = Number(payload.durationMs || 3600000);
  const durationMs = Math.min(8 * 60 * 60 * 1000, Math.max(60 * 1000, Number.isFinite(durationRaw) ? Math.round(durationRaw) : 3600000));
  const langRaw = String(payload.language || '').toLowerCase();
  const language = ['python', 'c', 'cpp'].includes(langRaw) ? langRaw : '';
  const listOf = value => (Array.isArray(value)
    ? [...new Set(value.map(id => String(id || '').trim()).filter(Boolean))]
    : []);
  const startAt = payload.startAt === undefined || payload.startAt === null || payload.startAt === ''
    ? undefined
    : Number(payload.startAt);
  if (startAt !== undefined && !Number.isFinite(startAt)) throw fail('开始时间不合法');
  return {
    title,
    questionIds,
    durationMs,
    language,
    participants: listOf(payload.participants),
    classIds: listOf(payload.classIds),
    ...(startAt !== undefined ? { startAt } : {}),
  };
}

/**
 * 新建定时任务。
 * @param {{kind:'publish'|'end', at:number, payload?:object, templateId?:string}} input
 */
export async function createTask(input = {}, actor = '') {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail('任务格式不正确');
  const kind = String(input.kind || '').trim();
  if (!KINDS.includes(kind)) throw fail('任务类型只能是 publish（定时发布）或 end（定时收卷）');
  const now = Date.now();
  const at = Number(input.at);
  if (!Number.isFinite(at) || at <= now) throw fail('计划时间必须晚于当前时间');
  if (at > now + 366 * 24 * 60 * 60 * 1000) throw fail('计划时间过于遥远，请检查日期');

  let payload;
  let templateName = '';
  const templateId = typeof input.templateId === 'string' ? input.templateId.trim() : '';

  if (kind === 'publish') {
    let source = input.payload || {};
    if (templateId) {
      /* 模板此时展开成快照：之后模板被改被删都不影响已排期的任务 */
      const { getTemplate } = await import('./exam-templates.js');
      const tpl = await getTemplate(templateId);
      if (!tpl) throw fail('模板不存在', 404);
      templateName = tpl.name;
      source = {
        title: source.title || tpl.title || tpl.name,
        questionIds: source.questionIds ?? tpl.questionIds,
        durationMs: source.durationMs ?? tpl.durationMs,
        language: source.language ?? tpl.language,
        participants: source.participants ?? tpl.participants,
        classIds: source.classIds ?? tpl.classIds,
        ...(source.startAt !== undefined ? { startAt: source.startAt } : {}),
      };
    }
    payload = cleanPublishPayload(source);
  } else {
    const examId = String(input.payload?.examId || input.examId || '').trim();
    if (!examId) throw fail('定时收卷需要指定考试');
    payload = { examId };
  }

  return gate.run(async () => {
    const list = await readAll();
    const task = {
      id: 'task-' + randomUUID().slice(0, 8),
      kind,
      at,
      status: 'pending',
      payload,
      ...(templateId ? { templateId, templateName } : {}),
      createdAt: now,
      createdBy: String(actor || ''),
    };
    list.push(task);
    await writeAll(trimHistory(list));
    return publicTask(task);
  });
}

/** 全部任务与统计（待执行的按计划时间升序在前，其余按创建时间倒序）。 */
export async function listTasks({ limit = 100 } = {}) {
  const raw = await readAll();
  const now = Date.now();
  let changed = false;
  const list = raw.map(task => {
    /* 进程崩溃/重启后遗留的 running 任务：超时后放回待执行并标记重试 */
    if (task.status === 'running' && now - (task.startedAt || task.createdAt || 0) > STALE_RUNNING_MS) {
      changed = true;
      return { ...task, status: 'pending', retriedAt: now, attempts: (task.attempts || 0) + 1 };
    }
    return task;
  });
  if (changed) await gate.run(() => writeAll(trimHistory(list)));

  const pending = list.filter(t => t.status === 'pending')
    .sort((a, b) => (a.at || 0) - (b.at || 0));
  const history = list.filter(t => t.status !== 'pending')
    .sort((a, b) => (b.executedAt || b.createdAt || 0) - (a.executedAt || a.createdAt || 0));
  const ordered = pending.concat(history);
  const summary = {
    total: list.length,
    pending: pending.length,
    done: list.filter(t => t.status === 'done').length,
    failed: list.filter(t => t.status === 'failed').length,
    cancelled: list.filter(t => t.status === 'cancelled').length,
  };
  const max = Math.max(1, Math.min(500, Number(limit) || 100));
  return { items: ordered.slice(0, max).map(publicTask), summary };
}

/** 取消尚未执行的任务。 */
export async function cancelTask(id, actor = '') {
  const target = String(id || '').trim();
  if (!target) throw fail('缺少任务 id');
  return gate.run(async () => {
    const list = structuredClone(await readAll());
    const idx = list.findIndex(task => task.id === target);
    if (idx < 0) throw fail('任务不存在', 404);
    if (list[idx].status !== 'pending') {
      throw fail('只有待执行的任务可以取消', 409);
    }
    list[idx] = {
      ...list[idx],
      status: 'cancelled',
      cancelledAt: Date.now(),
      cancelledBy: String(actor || ''),
      executedAt: Date.now(),
    };
    await writeAll(trimHistory(list));
    return publicTask(list[idx]);
  });
}

/**
 * 执行到点的任务。
 * 可在测试里直接调用；正式运行由 startScheduler 定时触发。
 * @param {object} deps 依赖注入：startExam / endExam / expandExamAudience / recordEvent
 */
export async function runDueTasks(deps = depsRef || {}, { now = Date.now() } = {}) {
  if (ticking) return [];
  ticking = true;
  const processed = [];
  try {
    /* 进程崩溃/重启遗留的 running 任务：超过阈值放回 pending，交给本轮重新执行 */
    const all = await readAll();
    let recovered = false;
    const normalized = all.map(task => {
      if (task.status === 'running' && now - (task.startedAt || task.createdAt || 0) > STALE_RUNNING_MS) {
        recovered = true;
        return { ...task, status: 'pending', retriedAt: now, attempts: (task.attempts || 0) + 1 };
      }
      return task;
    });
    if (recovered) await gate.run(() => writeAll(normalized));
    const due = normalized
      .filter(task => task.status === 'pending' && Number(task.at) <= now)
      .sort((a, b) => (a.at || 0) - (b.at || 0));
    if (!due.length) return processed;

    for (const task of due) {
      await gate.run(async () => {
        const list = structuredClone(await readAll());
        const idx = list.findIndex(item => item.id === task.id);
        if (idx < 0 || list[idx].status !== 'pending') return;
        list[idx] = { ...list[idx], status: 'running', startedAt: Date.now() };
        await writeAll(list);
      });

      let result = null;
      let error = '';
      try {
        if (task.kind === 'publish') {
          const p = task.payload || {};
          let participants = Array.isArray(p.participants) ? p.participants : [];
          let classIds = Array.isArray(p.classIds) ? p.classIds : [];
          if (classIds.length && typeof deps.expandExamAudience === 'function') {
            const expanded = await deps.expandExamAudience(classIds, participants);
            participants = expanded.participants || [];
            classIds = expanded.classIds || classIds;
          }
          if (typeof deps.startExam !== 'function') throw new Error('调度器缺少 startExam 依赖');
          const exam = await deps.startExam({
            title: p.title,
            questionIds: p.questionIds,
            startAt: p.startAt,
            durationMs: p.durationMs,
            createdBy: task.createdBy,
            language: p.language,
            participants,
            classIds,
          });
          result = { examId: exam?.id || '', title: exam?.title || p.title || '', examStatus: exam?.status || '' };
        } else if (task.kind === 'end') {
          if (typeof deps.endExam !== 'function') throw new Error('调度器缺少 endExam 依赖');
          const exam = await deps.endExam(task.payload?.examId);
          if (!exam) throw new Error('考试不存在或已结束');
          result = { examId: exam.id, title: exam.title || '', examStatus: exam.status || 'ended' };
        } else {
          throw new Error('未知任务类型：' + task.kind);
        }
      } catch (err) {
        error = String(err?.message || err || '执行失败').slice(0, 300);
      }

      const done = await gate.run(async () => {
        const list = structuredClone(await readAll());
        const idx = list.findIndex(item => item.id === task.id);
        if (idx < 0) return null;
        const finishedAt = Date.now();
        list[idx] = {
          ...list[idx],
          status: error ? 'failed' : 'done',
          executedAt: finishedAt,
          ...(error ? { error } : { result }),
        };
        await writeAll(trimHistory(list));
        return publicTask(list[idx]);
      });

      if (done) processed.push(done);
      if (typeof deps.recordEvent === 'function') {
        try {
          deps.recordEvent({
            type: error ? 'task.failed' : 'task.done',
            level: error ? 'warn' : 'info',
            title: error
              ? `定时任务失败：${task.kind === 'publish' ? '发布考试' : '收卷'}`
              : `定时任务已执行：${task.kind === 'publish' ? '发布考试' : '收卷'}`,
            detail: error
              ? `${task.payload?.title || task.payload?.examId || task.id} · ${error}`
              : `${result?.title || task.payload?.title || task.payload?.examId || ''} · ${new Date(done.executedAt).toLocaleString('zh-CN', { hour12: false })}`,
            scope: 'exams',
            view: 'scheduler',
          });
        } catch { /* 事件失败不影响任务状态 */ }
      }
    }
    return processed;
  } finally {
    ticking = false;
  }
}

/** 启动后台轮询（幂等；SCHEDULER.enabled 为假时不启动）。 */
export function startScheduler(deps = {}) {
  depsRef = deps;
  if (!SCHEDULER.enabled || timer) return false;
  const tick = () => {
    runDueTasks(depsRef).catch(err => console.error('[scheduler] 执行失败：', err.message));
  };
  /* 启动后先补一次错过的任务，再按间隔轮询 */
  timer = setInterval(tick, SCHEDULER.tickMs);
  timer.unref?.();
  setTimeout(tick, Math.min(1500, SCHEDULER.tickMs)).unref?.();
  return true;
}

export function stopScheduler() {
  if (timer) clearInterval(timer);
  timer = null;
}

/** 测试用：直接列出全部任务文件内容。 */
export async function allTasks() {
  return readAll();
}

export const TASK_KINDS = Object.freeze(KINDS);
export const TASK_STATUSES = Object.freeze(STATUSES);
