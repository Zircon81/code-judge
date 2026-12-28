/**
 * 题库测试点边界覆盖审计。
 *
 * 对每道题：
 *   ① 从 limits 文本里解析出数值区间（如 −10⁹ ≤ a, b ≤ 10⁹）
 *   ② 把每个测试点的输入里出现的数值全抓出来
 *   ③ 检查区间端点和 0 是否被测到
 *   ④ 检查是否有负数（范围含负时）
 *
 * 用法：node tools/audit-test-coverage.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const raw = JSON.parse(fs.readFileSync('data/questions.json', 'utf8'));
const list = Array.isArray(raw) ? raw : (raw.questions || []);

/*
 * 测试点现在有两种形态：写死的 { input } 和按规则生成的 { gen }。
 *
 * 只读 input 的话，gen 用例会被当成「不存在」—— 明明加了 5000 元素的
 * 用例，审计仍然报「缺上界」。所以先展开再统计。
 */
const { expandTest, describeTest } = await import(
  'file://' + path.resolve('server/tests-gen.js').replace(/\\/g, '/')
);

/** 取一条测试点的实际输入文本。 */
const inputOf = t => (t && t.gen ? expandTest(t) : String(t?.input ?? ''));

/** 把 limits 里的上标数字与负号归一化，便于取数。 */
function parseLimits(text) {
  if (!text) return { ranges: [], note: '(无 limits)' };

  /*
   * 把 −10⁹ / 10^5 这类写法展开成普通数字。
   *
   * 注意这里**不能**写成 "10e9"：那等于 1e10，比 10⁹ 大十倍。
   * 必须真的算幂，再转成十进制字符串。
   * 上一版就是这么错的，导致 40 多道题被误报「缺上下界」。
   */
  const SUP = { '⁰': 0, '¹': 1, '²': 2, '³': 3, '⁴': 4, '⁵': 5, '⁶': 6, '⁷': 7, '⁸': 8, '⁹': 9 };

  const expandPow = (base, exp) => {
    const v = Math.pow(base, exp);
    return Number.isFinite(v) ? String(v) : String(base);
  };

  const norm = String(text)
    .replace(/[−–—]/g, '-')
    // 完整数字 + 上标，如 10⁹
    .replace(/(\d+)([⁰¹²³⁴⁵⁶⁷⁸⁹]+)/g, (m, b, sup) => {
      const exp = [...sup].map(c => SUP[c] ?? 0).reduce((a, c) => a * 10 + c, 0);
      return expandPow(Number(b), exp);
    })
    // 10^5 形式
    .replace(/(\d+)\^(\d+)/g, (m, b, e) => expandPow(Number(b), Number(e)));

  const ranges = [];
  // 匹配 "a ≤ [-数字] ≤ b" 或 "0 ≤ x ≤ 1000" 或 "-100 ≤ C ≤ 100"
  const re = /(-?\d+(?:e\d+)?)\s*[≤<]\s*[^≤<]{0,24}?\s*[≤<]\s*(-?\d+(?:e\d+)?)/g;
  let m;
  while ((m = re.exec(norm)) !== null) {
    const lo = Number(m[1]);
    const hi = Number(m[2]);
    if (Number.isFinite(lo) && Number.isFinite(hi)) ranges.push([lo, hi]);
  }

  // 单独的 "n ≤ 1000"（只有上界）
  if (!ranges.length) {
    const upper = /[≤<]\s*(-?\d+(?:e\d+)?)/g;
    while ((m = upper.exec(norm)) !== null) {
      const hi = Number(m[1]);
      if (Number.isFinite(hi)) ranges.push([null, hi]);
    }
  }

  return { ranges, note: text };
}

/** 从一段输入文本里抓所有数字（含小数、负号）。 */
function numbersIn(text) {
  const out = [];
  const re = /-?\d+(?:\.\d+)?/g;
  let m;
  while ((m = re.exec(String(text))) !== null) {
    const n = Number(m[0]);
    if (Number.isFinite(n)) out.push(n);
  }
  return out;
}

const problems = [];
const stats = { questions: list.length, tests: 0, withLimits: 0, noLimits: 0, lengthBased: 0 };

for (const q of list) {
  const tests = q.tests || [];
  stats.tests += tests.length;

  const { ranges, note } = parseLimits(q.limits);
  if (ranges.length) stats.withLimits += 1;
  else stats.noLimits += 1;

  /*
   * limits 说的是「值的范围」还是「长度范围」？
   *
   * |s| ≤ 1000 说的是字符串长度，而输入里根本没有数字 1000 ——
   * 上一版直接去输入里找 1000，于是所有字符串题都被误报成「缺上界」。
   * 这类题要看的是每个测试点输入的**长度**分布。
   */
  const isLength = /\|s\||\|p\||长度|文本长度|个字符/.test(String(q.limits || ''));
  if (isLength) stats.lengthBased += 1;

  const seenNums = new Set();
  const seenLens = new Set();

  for (const t of tests) {
    const input = inputOf(t);

    for (const n of numbersIn(input)) seenNums.add(n);
    for (const n of numbersIn(t.expected ?? t.output ?? '')) seenNums.add(n);

    // 长度的度量：整段输入去掉首尾换行后的长度，
    // 以及每一行的长度（多数字符串题是「一行一个串」）
    const trimmed = input.replace(/\r/g, '').replace(/\n+$/, '');
    seenLens.add(trimmed.length);
    for (const line of trimmed.split('\n')) seenLens.add(line.length);
    // 单词数也一并记下：单词计数类题的限制实际是词数
    seenLens.add(trimmed.split(/\s+/).filter(Boolean).length);
  }

  const missing = [];

  for (const [lo, hi] of ranges) {
    if (isLength) {
      if (lo !== null && !seenLens.has(lo)) missing.push(`长度下界 ${lo}`);
      if (hi !== null && !seenLens.has(hi)) missing.push(`长度上界 ${hi}`);
      continue;
    }

    if (lo !== null && !seenNums.has(lo)) missing.push(`下界 ${lo}`);
    if (hi !== null && !seenNums.has(hi)) missing.push(`上界 ${hi}`);

    // 区间跨越 0 时必须测 0
    if (lo !== null && hi !== null && lo <= 0 && hi >= 0 && !seenNums.has(0)) {
      missing.push('零值 0');
    }

    // 区间含负数时必须测一个负数
    if (lo !== null && lo < 0 && ![...seenNums].some(n => n < 0)) {
      missing.push('负数');
    }
  }

  // 测试点太少本身就是问题
  if (tests.length < 4) missing.push(`测试点仅 ${tests.length} 个`);

  if (missing.length) {
    problems.push({
      id: q.id,
      title: q.title,
      limits: note,
      tests: tests.length,
      lengthBased: isLength,
      missing: [...new Set(missing)],
    });
  }
}

console.log('=== 测试点边界审计 ===');
console.log('  题目 ' + stats.questions + ' 道，测试点合计 ' + stats.tests + ' 个');
console.log('  有 limits 区间 ' + stats.withLimits + ' 道，无区间 ' + stats.noLimits + ' 道');
console.log('');

if (!problems.length) {
  console.log('  全部题目边界覆盖完整。');
} else {
  console.log('  覆盖不全 ' + problems.length + ' 道：');
  for (const p of problems) {
    console.log('  · ' + p.id + '  ' + p.title);
    console.log('      limits: ' + p.limits + '  (' + p.tests + ' 个测试点'
      + (p.genTests?.length ? '，含 ' + p.genTests.length + ' 条生成规则' : '') + ')');
    console.log('      缺: ' + p.missing.join('、'));
  }
}

fs.writeFileSync('tools/.tmp-audit.json', JSON.stringify(problems, null, 2), 'utf8');
console.log('');
console.log('  明细已写 tools/.tmp-audit.json');
