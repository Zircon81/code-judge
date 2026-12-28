/**
 * 判题资源上限与按题 / 按语言选择。
 *
 * 每道题保存自己的 C/C++ 基准限制（timeLimitMs / memoryLimitMb）与
 * Python 限制（pythonTimeLimitMs / pythonMemoryLimitMb）：
 * Python 需要单独计算解释器启动与运行开销，不能和编译型语言共用一个时限。
 * 旧题或旧考试快照没有新字段时回退到严格默认值，保持兼容。
 */
export const LIMITS = {
  /** 单个测试点的默认执行时长上限（旧题无字段时的 C/C++ 回退值）。 */
  timeoutMs: 800,

  /** stdout / stderr 各自的截断长度（字节级近似，按字符算）。 */
  outputChars: 1024 * 1024,

  /** 运行时引擎默认内存上限（Docker 构建等仍使用该值，题目判题按题目字段）。 */
  memKb: 64 * 1024,

  /** Python 无题目字段时的默认时限与内存。 */
  pythonTimeoutMs: 1200,
  pythonMemKb: 48 * 1024,
};

/** 旧数据没有任何限制字段时的 C/C++ 默认内存（MB）。 */
const DEFAULT_MEM_MB = 32;

function isPython(language) {
  const id = String(language || 'cpp').trim().toLowerCase();
  return id === 'python' || id === 'python3' || id === 'py';
}

/**
 * 取一道题实际使用的判题限制（指定语言）。
 * 题目显式字段优先；Python 使用独立的 python* 字段，缺失时按基准与默认值回退。
 */
export function judgeLimits(question, fallback = {}, language = 'cpp') {
  const py = isPython(language);
  const time = Number(question?.timeLimitMs);
  const mem = Number(question?.memoryLimitMb);
  const pyTime = Number(question?.pythonTimeLimitMs);
  const pyMem = Number(question?.pythonMemoryLimitMb);
  const fallbackTime = Number(fallback.timeoutMs);
  const fallbackMemMb = Number(fallback.memKb) / 1024;

  const baseTime = Number.isFinite(time) && time >= 100
    ? Math.round(time)
    : (Number.isFinite(fallbackTime) && fallbackTime >= 100 ? Math.round(fallbackTime) : LIMITS.timeoutMs);
  const baseMemMb = Number.isFinite(mem) && mem >= 16
    ? Math.round(mem)
    : (Number.isFinite(fallbackMemMb) && fallbackMemMb >= 16 ? Math.round(fallbackMemMb) : DEFAULT_MEM_MB);

  return {
    timeoutMs: py
      ? (Number.isFinite(pyTime) && pyTime >= 100 ? Math.round(pyTime) : Math.max(baseTime, LIMITS.pythonTimeoutMs))
      : baseTime,
    memKb: (py
      ? (Number.isFinite(pyMem) && pyMem >= 16 ? Math.round(pyMem) : Math.max(baseMemMb, LIMITS.pythonMemKb / 1024))
      : baseMemMb) * 1024,
  };
}

/** 给前端用的展示文案，与上面的数值同源。 */
export function limitSummary() {
  return {
    timeoutMs: LIMITS.timeoutMs,
    memMb: DEFAULT_MEM_MB,
    outputMb: Math.round(LIMITS.outputChars / (1024 * 1024)),
    pythonTimeoutMs: LIMITS.pythonTimeoutMs,
    pythonMemMb: Math.round(LIMITS.pythonMemKb / 1024),
  };
}
