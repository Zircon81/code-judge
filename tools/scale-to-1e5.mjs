/**
 * 把生成规则的规模提升到 10⁵。
 *
 * 探测结论（tools 里跑过一次，数据如下）：
 *
 *   题号  输入     生成   运行    输出     结论
 *   l01   526KB   15ms   364ms    0KB     ok
 *   l02   526KB   15ms   361ms    0KB     ok
 *   l03   429KB    7ms   411ms    9KB     ok
 *   l04   429KB    7ms   391ms  429KB     输出过大
 *   l06   575KB    9ms   179ms    0KB     ok
 *   l07  1015KB    7ms   148ms    0KB     ok
 *   l08   527KB    5ms   170ms    0KB     ok
 *   l09   429KB    5ms   238ms    0KB     ok
 *   l10   429KB    5ms   223ms  429KB     输出过大
 *   d02   526KB    9ms   273ms    0KB     ok
 *
 * 运行时间都在 500ms 以内，远低于 4 秒超时 —— 学生写 O(n²) 才会撞线，
 * 这正是这条用例要筛掉的东西。
 *
 * 但 l04 / l10 的输出就是整个数组，10⁵ 规模下有 429 KB。
 * expected 是要存进题库的，两题加起来近 900 KB —— 比迁移前还大。
 * 所以这两题保持 5000（输出 22 KB），其余补到 10⁵。
 *
 * 用法：node tools/scale-to-1e5.mjs [--write]
 */
import fs from 'node:fs';
import path from 'node:path';

const WRITE = process.argv.includes('--write');
const BIG = 100000;

const QPATH = 'data/questions.json';
const rawQ = JSON.parse(fs.readFileSync(QPATH, 'utf8'));
const questions = Array.isArray(rawQ) ? rawQ : rawQ.questions;
const solutions = JSON.parse(fs.readFileSync('data/solutions.json', 'utf8'));

const { expandTest } = await import(
  'file://' + path.resolve('server/tests-gen.js').replace(/\\/g, '/')
);
const { runPython } = await import(
  'file://' + path.resolve('server/judge.js').replace(/\\/g, '/') + '?t=' + Date.now()
);

/**
 * 新的规格。
 *
 * 输出大的两题（l04 循环右移、l10 翻转区间）刻意留在 5000：
 * 它们要输出整个数组，10⁵ 下的期望值有 429 KB，存进题库得不偿失。
 * 5000 已经足以让 O(n²) 的解法超时。
 */
const SPECS = {
  // ---- 数组题：原本 5000 → 100000 ----
  l01: { k: 'arr', n: BIG, lo: -10000, hi: 10000, seed: 37 },
  l02: { k: 'arr', n: BIG, lo: -10000, hi: 10000, seed: 41 },
  l03: { k: 'arr', n: BIG, lo: -1000, hi: 1000, seed: 43 },
  l06: { k: 'missing', n: BIG },
  l07: { k: 'arr', n: BIG, lo: -1000000000, hi: 1000000000, seed: 53 },
  l08: { k: 'arr', n: BIG, lo: -10000, hi: 10000, seed: 59 },
  l09: { k: 'query', n: BIG, q: 100, width: 50, seed: 61 },
  d02: { k: 'arr', n: BIG, lo: -10000, hi: 10000, seed: 71 },

  // ---- 输出是整个数组：留在 5000 ----
  l04: { k: 'rot', n: 5000, shift: 123456789, seed: 47 },
  l10: { k: 'slice', n: 5000, l: 1, r: 5000, seed: 67 },

  // ---- 字符串题：只有 s10 的 limits 到 10⁵，其余题目上界就是 1000 ----
  s10: { k: 'str', n: BIG, p: 'aaab' },
};

/** 输出超过这个字节数就拒绝写入（题库会膨胀）。 */
const OUTPUT_LIMIT = 30000;

const report = [];
let updated = 0;

for (const [id, spec] of Object.entries(SPECS)) {
  const q = questions.find(x => x.id === id);
  if (!q) { report.push({ id, err: '题目不存在' }); continue; }

  const code = solutions[id]?.python?.code;
  if (!code) { report.push({ id, err: '无 Python 参考答案' }); continue; }

  // 找到现有的那条生成规则用例
  const idx = (q.tests || []).findIndex(t => t.gen);
  if (idx < 0) { report.push({ id, err: '没有生成规则用例，先跑 migrate-to-gen-tests' }); continue; }

  const input = expandTest({ gen: spec });
  const r = await runPython(code, input, { timeoutMs: 20000 });

  if (r.exit !== 0) {
    report.push({ id, err: '参考答案失败: ' + String(r.err).slice(0, 60) });
    continue;
  }

  const expected = String(r.out).replace(/\r\n/g, '\n').replace(/\n+$/, '');

  if (expected.length > OUTPUT_LIMIT) {
    report.push({ id, skip: `输出 ${Math.round(expected.length / 1024)} KB，超过 ${OUTPUT_LIMIT / 1000} KB 上限，保持原规模` });
    continue;
  }

  report.push({
    id,
    title: q.title,
    from: q.tests[idx].gen.n,
    to: spec.n,
    genMs: 0,
    runMs: r.ms,
    outKB: Math.round(expected.length / 1024),
    inputKB: Math.round(input.length / 1024),
  });

  if (WRITE) {
    q.tests[idx] = { gen: spec, expected };
    updated += 1;
  }
}

console.log('=== 规模提升到 10⁵ ' + (WRITE ? '(写入)' : '(预览)') + ' ===\n');
console.log('题号  规模       输入     运行   输出');
for (const r of report) {
  if (r.err) { console.log(r.id.padEnd(5) + ' ✗ ' + r.err); continue; }
  if (r.skip) { console.log(r.id.padEnd(5) + ' — ' + r.skip); continue; }
  console.log(
    r.id.padEnd(5)
    + String(r.from + '→' + r.to).padStart(12)
    + String(r.inputKB + 'KB').padStart(8)
    + String(r.runMs + 'ms').padStart(7)
    + String(r.outKB + 'KB').padStart(7)
  );
}

if (WRITE && updated > 0) {
  fs.writeFileSync(QPATH, JSON.stringify(rawQ, null, 2) + '\n', 'utf8');
  const kb = Math.round(fs.statSync(QPATH).size / 1024);
  console.log('\n' + updated + ' 条已更新，questions.json 现在 ' + kb + ' KB');
}

console.log('\n预览模式' === '(预览)' ? '' : '');
