/**
 * 补齐规模边界测试点（字符串长度 / 数组长度）。
 *
 * 关于规模的选择
 * --------------
 * 不追求 limits 里写的理论极限（10⁵ / 10⁶）—— 一条 10⁶ 个数字的输入
 * 单条就有 7 MB，题库会从 56 KB 涨到十几 MB，加载和 diff 都不可接受。
 *
 * 改用「能暴露复杂度差异」的规模：
 *   · 字符串题 1000 字符（正好是 limits 的上界，且只占 1 KB）
 *   · 数组题 5000 元素（约 35 KB/条）
 *     O(n²) 在 n=5000 时要做 2.5×10⁷ 次操作，Python 下约 3–5 秒，
 *     正好撞上 4 秒超时；O(n log n) 则是毫秒级。这个规模足以区分两者。
 *
 * 期望输出同样由标准答案跑出来，不手算。
 *
 * 用法：node tools/fill-scale-tests.mjs [--write]
 */
import fs from 'node:fs';
import path from 'node:path';

const WRITE = process.argv.includes('--write');

const QPATH = 'data/questions.json';
const SPATH = 'data/solutions.json';

const rawQ = JSON.parse(fs.readFileSync(QPATH, 'utf8'));
const questions = Array.isArray(rawQ) ? rawQ : rawQ.questions;
const solutions = JSON.parse(fs.readFileSync(SPATH, 'utf8'));

/* ---------------- 输入生成器 ---------------- */

const repeat = (s, n) => s.repeat(Math.ceil(n / s.length)).slice(0, n);

/** 生成一个长度为 n 的回文串（字母数字）。 */
function palindrome(n) {
  const half = repeat('abcdefghij', Math.ceil(n / 2));
  const mid = n % 2 ? 'x' : '';
  return half + mid + [...half].reverse().join('');
}

/** 长度 n 的普通字符串。 */
const plain = n => repeat('abcdefghij', n);

/** n 个整数，取一个能算出稳定结果的模式。 */
function nums(n, lo = -1000, hi = 1000) {
  const span = hi - lo + 1;
  return Array.from({ length: n }, (_, i) => lo + ((i * 37) % span));
}

/** 第一行 n，第二行 n 个整数。 */
const arrInput = n => `${n}\n${nums(n).join(' ')}`;

/**
 * 每题的规模化输入。
 * 键是题号，值是一个返回 input 字符串的函数。
 */
const BUILD = {
  // ---- 字符串题：补到 limits 上界 1000 ----
  s01: () => palindrome(1000),                          // 回文判断
  // 统计字符出现次数：两行，第一行字符串、第二行要统计的字符
  s02: () => `${plain(1000)}\na`,
  s03: () => repeat('aBcDeF', 1000),                    // 大小写互换
  s04: () => repeat('word ', 1000).trim(),              // 单词计数
  s05: () => plain(1000),                               // 字符串反转
  s06: () => repeat('hello ', 1000).trim(),             // 首字母大写
  s07: () => repeat('abcabcabcd', 1000),                // 去除重复字符
  s08: () => `${plain(1000)}\n${plain(10)}`,            // 子串出现次数
  s09: () => repeat('aaabbbcccd', 1000),                // 字符串压缩
  d01: () => repeat('abcdefghij', 1000),                // 字符频次统计

  // ---- 数组题：补到 5000（能暴露 O(n²)）----
  l01: () => arrInput(5000),                            // 求和与平均值
  l02: () => arrInput(5000),                            // 第二大的数
  l03: () => arrInput(5000),                            // 去重并保持顺序
  l07: () => arrInput(5000),                            // 正偶数统计
  l08: () => arrInput(5000),                            // 最长连续递增段
  d02: () => arrInput(5000),                            // 只出现一次的数之和

  // ---- 特殊结构的数组题 ----
  // 找出缺失的数字：第二行是 1..n 里去掉一个
  l06: () => {
    const n = 5000;
    const all = Array.from({ length: n }, (_, i) => i + 1);
    all.splice(Math.floor(n / 2), 1);                   // 挖掉中间那个
    return `${n}\n${all.join(' ')}`;
  },
  // 循环右移：n 个元素 + k
  l04: () => {
    const n = 5000;
    return `${n} 123456789\n${nums(n).join(' ')}`;
  },
  // 区间和 / 翻转：n、q + 数组 + q 行查询
  l09: () => {
    const n = 5000;
    const q = 100;
    const lines = [`${n} ${q}`, nums(n).join(' ')];
    for (let i = 0; i < q; i++) {
      const l = 1 + (i % n);
      const r = Math.min(n, l + 50);
      lines.push(`${l} ${r}`);
    }
    return lines.join('\n');
  },
  // 翻转指定区间：第一行只有 n（不是 "n q"——这是我上一版写错的地方，
  // 多出来的那个数会让答案读数组时整体错位，C/C++ 直接越界 RE）
  l10: () => {
    const n = 5000;
    return [`${n}`, nums(n).join(' '), `1 ${n}`].join('\n');
  },
};

/* ---------------- 执行 ---------------- */

const { runPython } = await import(
  'file://' + path.resolve('server/judge.js').replace(/\\/g, '/') + '?t=' + Date.now()
);

const report = [];
let added = 0;

for (const [id, build] of Object.entries(BUILD)) {
  const q = questions.find(x => x.id === id);
  if (!q) { report.push({ id, error: '题目不存在' }); continue; }

  const code = solutions[id]?.python?.code;
  if (!code) { report.push({ id, error: '无 Python 参考答案' }); continue; }

  let input;
  try {
    input = build();
  } catch (e) {
    report.push({ id, error: '生成输入失败: ' + e.message });
    continue;
  }

  const existing = new Set((q.tests || []).map(t => String(t.input).trim()));
  if (existing.has(input.trim())) {
    report.push({ id, skipped: '测试点已存在' });
    continue;
  }

  const r = await runPython(code, input, { timeoutMs: 15000 });

  if (r.exit !== 0) {
    report.push({ id, error: '参考答案失败: ' + String(r.err).slice(0, 70) });
    continue;
  }

  if (r.ms > 3000) {
    report.push({ id, warn: '参考答案耗时 ' + r.ms + ' ms，接近超时，这个规模可能不合适' });
  }

  const expected = String(r.out).replace(/\r\n/g, '\n').replace(/\n+$/, '');
  report.push({ id, title: q.title, size: input.length, ms: r.ms, expectedTail: expected.slice(0, 40) });

  if (WRITE) {
    q.tests.push({ input, expected });
    added += 1;
  }
}

console.log('=== 规模测试点 ' + (WRITE ? '(写入模式)' : '(预览模式)') + ' ===\n');
for (const r of report) {
  if (r.error) { console.log('· ' + r.id + '  ✗ ' + r.error); continue; }
  if (r.skipped) { console.log('· ' + r.id + '  （' + r.skipped + '）'); continue; }
  if (r.warn) console.log('· ' + r.id + '  ⚠ ' + r.warn);
  else console.log('· ' + r.id + '  ' + r.title + '  ' + Math.round(r.size / 1024) + ' KB  跑 ' + r.ms + ' ms');
}

console.log('');
console.log(WRITE ? ('已写入 ' + added + ' 个测试点') : '预览模式，加 --write 生效');

if (WRITE && added > 0) {
  fs.writeFileSync(QPATH, JSON.stringify(rawQ, null, 2) + '\n', 'utf8');
  const size = fs.statSync(QPATH).size;
  console.log('questions.json 已更新，现在 ' + Math.round(size / 1024) + ' KB');
}
