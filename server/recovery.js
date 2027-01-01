/**
 * 在线恢复的协调器。
 *
 * 目标：不重启进程、不中断服务，把 data/ 下的数据文件整体替换掉。
 *
 * 难点不在「写文件」，在**别的代码正拿着旧数据**。三层要处理：
 *
 *   1. 内存缓存   题库按 mtime 缓存、用户表、考试/笔记/收藏/卷子各一份。
 *                 替换文件不会让它们失效，必须显式清掉 —— 否则界面还在
 *                 显示恢复前的账号和成绩，直到进程重启。
 *
 *   2. 数据库连接 SQLite 的连接指向的是被替换掉的 inode。必须关掉重开，
 *                 否则后续读写落在已删除的旧文件上，表现为「恢复后新提交
 *                 全部消失」。
 *
 *   3. 进行中的写 恢复的一瞬间如果有判题正在落库，那次写入会丢。所以要
 *                 先停止接受写请求，等手上这批做完再动文件。
 *
 * 阶段推进：
 *
 *   idle ──请求恢复──▶ draining ──写清零──▶ swapping ──文件就位──▶ reloading ──▶ idle
 *
 * draining 期间新到的写请求返回 503，读请求照常放行（rename 是原子的，
 * 读到的要么是旧文件要么是新文件，不会读到写了一半的中间态）。
 *
 * 整个窗口通常在一秒以内，前端提示「正在恢复」即可，不需要停服。
 */

import { RECOVERY } from './config.js';

/** 各阶段的超时上限。写请求等了太久说明有任务卡住，宁可中止也不硬切。 */
const DRAIN_TIMEOUT_MS = RECOVERY.drainTimeoutMs;
const RELOAD_TIMEOUT_MS = RECOVERY.reloadTimeoutMs;

let phase = 'idle';
let startedAt = 0;
let lastResult = null;
let inFlightWrites = 0;
const drainWaiters = [];

/**
 * 替换完成后要被调用的清理函数。
 *
 * 各模块在自己的模块顶层注册（`onReload(() => { cache = null })`），
 * 而不是由这里逐模块 import —— 那会把 recovery.js 变成所有模块的
 * 依赖中心，模块之间本来没有这层关系。
 */
const reloadHooks = [];

export function recoveryPhase() {
  return phase;
}

/** 写请求是否应该被拒绝。 */
export function writeBlocked() {
  return phase !== 'idle';
}

/** 最近一次恢复的结果，供状态查询用。 */
export function lastRecovery() {
  return lastResult;
}

/**
 * 注册一个「数据被替换后要执行的清理」。
 *
 * 同步函数即可；抛错会被吞掉并记录 —— 一个模块清缓存失败不该让
 * 整次恢复失败（那时文件已经换好了，能救回来的是其余模块）。
 *
 * @param {() => void | Promise<void>} fn
 * @param {string} name 日志里用的名字
 */
export function onReload(fn, name = '') {
  if (typeof fn === 'function') reloadHooks.push({ fn, name });
}

/* ---------------- 写请求计数 ---------------- */

/**
 * 标记一个写请求开始。
 *
 * 由 HTTP 层在分发前调用；恢复流程据此判断「手上还有没有活」。
 * 只统计会改数据的请求（POST/PUT/PATCH/DELETE）。
 */
export function writeStarted() {
  inFlightWrites += 1;
}

/** 标记一个写请求结束（成功、失败、中断都要调）。 */
export function writeFinished() {
  inFlightWrites = Math.max(0, inFlightWrites - 1);
  if (inFlightWrites === 0 && drainWaiters.length) {
    const waiters = drainWaiters.splice(0, drainWaiters.length);
    for (const resolve of waiters) resolve();
  }
}

/** 当前有多少个写请求在跑（状态页用）。 */
export function inFlight() {
  return inFlightWrites;
}

/* ---------------- 阶段控制 ---------------- */

/**
 * 进入 draining，等待进行中的写请求清零。
 *
 * @returns {Promise<{ ok: boolean, waitedMs: number, reason?: string }>}
 */
export async function beginDrain() {
  if (phase !== 'idle') {
    return { ok: false, waitedMs: 0, reason: `正在恢复中（当前阶段：${phase}）` };
  }

  phase = 'draining';
  startedAt = Date.now();

  if (inFlightWrites === 0) {
    return { ok: true, waitedMs: 0 };
  }

  /* 等到计数归零，或者超时 */
  await new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };

    drainWaiters.push(finish);

    const timer = setTimeout(() => {
      const i = drainWaiters.indexOf(finish);
      if (i >= 0) drainWaiters.splice(i, 1);
      finish();
    }, DRAIN_TIMEOUT_MS);
  });

  const waitedMs = Date.now() - startedAt;

  if (inFlightWrites > 0) {
    /* 等不到就退回空闲 —— 硬切会把正在写的那次提交写丢 */
    phase = 'idle';
    const reason = `还有 ${inFlightWrites} 个写请求未完成，已中止`;
    lastResult = { ok: false, at: Date.now(), reason };
    return { ok: false, waitedMs, reason };
  }

  return { ok: true, waitedMs };
}

/** draining → swapping。 */
export function beginSwap() {
  if (phase !== 'draining') {
    throw Object.assign(new Error(`当前阶段是 ${phase}，无法开始替换`), { status: 409 });
  }
  phase = 'swapping';
}

/**
 * swapping → reloading → idle，执行全部清理钩子。
 *
 * 钩子失败不阻断：文件已经换好了，能清理多少清多少，
 * 失败项记进结果里，让管理员知道哪个模块可能还拿着旧数据。
 *
 * @param {object} [context] 传给各钩子的上下文（`{ archiveDir, replacedAt }`）
 *        最常用的是 `archiveDir`：SQLite 的连接关掉之后，旧库文件
 *        要挪进这个目录，下次打开才会从新的 submissions.json 重新导入。
 * @returns {Promise<{ ok: boolean, failed: Array<{name:string, error:string}> }>}
 */
export async function finishReload(context = {}) {
  phase = 'reloading';

  const failed = [];
  for (const item of reloadHooks) {
    try {
      await item.fn(context);
    } catch (err) {
      failed.push({ name: item.name || 'anonymous', error: String(err?.message || err) });
    }
  }

  phase = 'idle';
  const totalMs = Date.now() - startedAt;
  lastResult = { ok: failed.length === 0, at: Date.now(), totalMs, failed };

  return { ok: failed.length === 0, failed };
}

/**
 * 中止恢复，回到空闲。
 *
 * 用在「进入 drain 之后、真正动文件之前」出错的分支 ——
 * 文件一旦开始替换就没有回退点了（替换前会整目录备份，见 backup.js）。
 */
export function abort(reason = '') {
  phase = 'idle';
  lastResult = { ok: false, at: Date.now(), reason };
  /* 把可能还在等的人放走，否则写请求会一直挂到超时 */
  const waiters = drainWaiters.splice(0, drainWaiters.length);
  for (const resolve of waiters) resolve();
  return lastResult;
}

/** reload 钩子的注册数量（状态页与测试用）。 */
export function reloadHookCount() {
  return reloadHooks.length;
}

export { RELOAD_TIMEOUT_MS, DRAIN_TIMEOUT_MS };
