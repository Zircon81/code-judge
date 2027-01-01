/**
 * 2027 题库扩容公共工具：生成题目规格（期望输出由 Python 标程实跑得到）。
 */

export function lcg(seed) {
  let s = (Number(seed) >>> 0) || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function ints(seed, n, lo, hi) {
  const r = lcg(seed);
  return Array.from({ length: n }, () => lo + Math.floor(r() * (hi - lo + 1)));
}

export function pick(seed, list) {
  return list[Math.abs(Math.trunc(Number(seed))) % list.length];
}

export function words(seed, n, minLen = 2, maxLen = 6, alphabet = 'abcdefghijklmnopqrstuvwxyz') {
  const r = lcg(seed);
  const out = [];
  const seen = new Set();
  let guard = 0;
  while (out.length < n && guard < n * 50) {
    guard += 1;
    const len = minLen + Math.floor(r() * (maxLen - minLen + 1));
    let s = '';
    for (let i = 0; i < len; i += 1) s += alphabet[Math.floor(r() * alphabet.length)];
    if (seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

export function lines(...parts) {
  return parts.join('\n') + '\n';
}

export function arrayInput(seed, n, lo, hi) {
  return `${n}\n${ints(seed, n, lo, hi).join(' ')}\n`;
}

/** 组装一道题的规格，统一补齐题型/样例说明与字段默认值。 */
export function spec(o) {
  const tests = (o.tests || []).map(input => (typeof input === 'string' ? { input } : input));
  const explanation = o.explanation || '样例展示了一组基础输入及其对应输出，可据此核对输入输出格式与边界细节。';
  const description = `**题型**：${o.kind}\n\n${o.body}\n\n**样例说明**：${explanation}`;
  return {
    code: o.code,
    title: o.title,
    difficulty: o.difficulty ?? 30,
    score: o.score ?? 10,
    description,
    inputFormat: o.input,
    outputFormat: o.output,
    hint: o.hint,
    starter: o.starter || '# 在这里写你的代码\n',
    basic: o.basic || `1 ≤ n ≤ 10`,
    full: o.full || `1 ≤ n ≤ 1000`,
    tests,
    python: o.py,
    c: o.c,
    cpp: o.cpp,
    idea: o.idea || o.hint,
    complexity: o.complexity || 'O(n)',
    basicWeight: o.basicWeight ?? 30,
    fullCount: o.fullCount ?? 2,
    timeLimitMs: o.timeLimitMs ?? 1000,
    memoryLimitMb: o.memoryLimitMb ?? 32,
  };
}

/** 三个输入都来自同一组数组测试（4 基础 + 2 完整）。 */
export function sixArrays(seed, baseN = 4, fullN = 60, lo = -20, hi = 30) {
  const specs = [
    [baseN, lo, hi],
    [Math.max(1, baseN - 2), -5, 5],
    [baseN + 2, 0, 9],
    [baseN + 3, -10, -1],
  ];
  const out = specs.map(([n, a, b], i) => {
    const count = i === 3 ? n + 1 : n;
    return `${count}\n${ints(seed + i * 17, count, a, b).join(' ')}\n`;
  });
  out.push(`${fullN}\n${ints(seed + 101, fullN, lo, hi).join(' ')}\n`);
  out.push(`${fullN + 13}\n${ints(seed + 211, fullN + 13, lo * 3, hi * 3).join(' ')}\n`);
  return out;
}
