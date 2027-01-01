import os from 'node:os';
import { JUDGE } from './config.js';

/** 排队任务每等待这么久获得 1 点老化优先级，避免被持续到来的交互任务饿死。 */
const AGE_BONUS_MS = 3000;

/**
 * 并发闸门。
 *
 * 判题以前是「来一个请求就起一组 Python 进程」，没有上限：
 * 10 个人同时提交，每人 4 个测试点串行，峰值能到 40 个解释器进程，
 * 机器直接卡死，所有人的判题都变慢。
 *
 * 这里给一个极简的信号量：超过上限就排队，先来先服务。
 * 同一个东西也用来给「写 JSON 文件」加串行锁 ——
 * 读-改-写这种模式在没有锁的时候会丢更新（两个提交同时写，后者覆盖前者）。
 */

/**
 * @param {number} max 同时进行的任务数
 */
export function createGate(max, { maxPending = Infinity, waitMs = 0, perKey = Infinity } = {}) {
  const limit = Math.max(1, Math.floor(max) || 1);
  let running = 0;
  const waiting = [];
  const activeByKey = new Map();
  const metrics = { completed: 0, rejected: 0, cancelled: 0, timedOut: 0, waitMs: 0, maxWaitMs: 0 };

  return {
    get metrics() {
      return { ...metrics, meanWaitMs: metrics.completed ? Math.round(metrics.waitMs / metrics.completed) : 0 };
    },
    /** 当前排队等待的任务数。 */
    get pending() {
      return waiting.length;
    },

    /** 正在执行的任务数。 */
    get active() {
      return running;
    },

    /**
     * 在闸门内执行一个任务。
     * @template T
     * @param {() => Promise<T>} task
     * @param {{onQueue?: (ahead:number)=>void}} [opts] onQueue 在真正排队前回调，告知前面有几个人
     * @returns {Promise<T>}
     */
    async run(task, opts = {}) {
      const { key, signal, onQueue, priority = 0 } = opts;
      const entered = Date.now();
      const count = activeByKey.get(key) || 0;
      if (signal?.aborted) throw signal.reason;
      if (count >= perKey || (running >= limit && waiting.length >= maxPending)) {
        metrics.rejected += 1;
        throw Object.assign(new Error('判题请求过多，请稍后再试'), { status: 429 });
      }
      if (key !== undefined) activeByKey.set(key, count + 1);
      try {
        if (running >= limit) {
          try { onQueue?.(waiting.length + 1); } catch { /* 回调错误不影响主流程 */ }
          await new Promise((resolve, reject) => {
            const cleanup = () => {
              clearTimeout(timer);
              signal?.removeEventListener('abort', abort);
            };
            const cancel = error => {
              const index = waiting.indexOf(admit);
              if (index === -1) return;
              waiting.splice(index, 1);
              if (error?.code === 'JUDGE_QUEUE_TIMEOUT') metrics.timedOut += 1;
              else metrics.cancelled += 1;
              cleanup();
              reject(error);
            };
            const abort = () => cancel(signal.reason);
            const admit = () => {
              cleanup();
              resolve();
            };
            const timer = waitMs ? setTimeout(() => cancel(
              Object.assign(new Error('判题排队超时，请稍后再试'), { status: 503, code: 'JUDGE_QUEUE_TIMEOUT' })
            ), waitMs) : undefined;
            admit.priority = Number.isFinite(priority) ? priority : 0;
            admit.entered = entered;
            waiting.push(admit);
            signal?.addEventListener('abort', abort, { once: true });
            if (signal?.aborted) abort();
          });
        } else {
          running += 1;
        }
        try {
          if (signal?.aborted) throw signal.reason;
          const waited = Date.now() - entered;
          metrics.completed += 1;
          metrics.waitMs += waited;
          metrics.maxWaitMs = Math.max(metrics.maxWaitMs, waited);
          return await task(signal);
        } finally {
          // Age waiting jobs to avoid starvation when interactive work arrives continuously.
          const now = Date.now();
          const rank = item => item.priority + Math.floor((now - item.entered) / AGE_BONUS_MS);
          let best = 0;
          for (let i = 1; i < waiting.length; i++) {
            if (rank(waiting[i]) > rank(waiting[best])) best = i;
          }
          const [next] = waiting.splice(best, 1);
          if (next) next();
          else running -= 1;
        }
      } finally {
        const remaining = (activeByKey.get(key) || 0) - 1;
        if (remaining > 0) activeByKey.set(key, remaining);
        else activeByKey.delete(key);
      }
    },
  };
}

/** 判题用：同时跑多少个测试点集合。取 CPU 核数，限制在 2–8 之间。 */
export function judgeConcurrency() {
  if (JUDGE.slots > 0) return JUDGE.slots;
  let n = 2;
  try {
    n = os.cpus().length;
  } catch {
    n = 2;
  }
  return Math.max(2, Math.min(8, n));
}
