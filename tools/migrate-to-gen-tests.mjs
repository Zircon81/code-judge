/**
 * 把「规模测试点」从写死的数据改成生成规则。
 *
 * 之前题库 341 KB，其中 280 KB 是 20 条大用例的输入。
 * 改成 { gen: {...} } 之后，这些输入判题时现算，题库能回到 ~60 KB。
 *
 * 注意：生成算法和当初造数据时不完全一致（旧脚本用 (i*37)%span，
 * 新生成器用确定性 LCG），所以 expected 必须**重算**，不能沿用。
 * 期望值一律由标准答案跑出来。
 *
 * 用法：node tools/migrate-to-gen-tests.mjs [--write]
 */
import fs from 'node:fs';
import path from 'node:path';

const WRITE = process.argv.includes('--write');
const QPATH = 'data/questions.json';
const SPATH = 'data/solutions.json';

const rawQ = JSON.parse(fs.readFileSync(QPATH, 'utf8'));
const questions = Array.isArray(rawQ) ? rawQ : rawQ.questions;
const solutions = JSON.parse(fs.readFileSync(SPATH, 'utf8'));

const { expandTest, describeTest } = await import(
  'file://' + path.resolve('server/tests-gen.js').replace(/\\/g, '/') + '?t=' + Date.now()
);
const { runPython } = await import(
  'file://' + path.resolve('server/judge.js').replace(/\\/g, '/') + '?t=' + Date.now()
);

/*
 * 每道题用哪个生成器。
 *
 * 只替换「原来的大规模测试点」—— 小用例保持写死，
 * 因为它们本身就是边界值（0、-1、极值），生成规则表达不了。
 * 用 `match` 判断哪一条是要替换的：输入长度超过这个值就算大用例。
 */
const SPECS = {
  s01: { k: 'pal', n: 1000 },
  s02: { k: 'sc', n: 1000, c: 'a' },
  s03: { k: 'str', n: 1000, p: 'aBcDeF' },
  s04: { k: 'str', n: 999, p: 'word ' },
  s05: { k: 'str', n: 1000 },
  s06: { k: 'str', n: 999, p: 'hello ' },
  s07: { k: 'str', n: 1000, p: 'abcabcabcd' },
  s08: { k: 'two', n: 1000, q: 'abcdefghij', m: 10 },
  s09: { k: 'str', n: 1000, p: 'aaabbbcccd' },
  s10: { k: 'str', n: 1000, p: 'aaab' },
  d01: { k: 'str', n: 1000 },

  l01: { k: 'arr', n: 5000, lo: -1000, hi: 1000, seed: 37 },
  l02: { k: 'arr', n: 5000, lo: -1000, hi: 1000, seed: 41 },
  l03: { k: 'arr', n: 5000, lo: -1000, hi: 1000, seed: 43 },
  l04: { k: 'rot', n: 5000, shift: 123456789, seed: 47 },
  l06: { k: 'missing', n: 5000 },
  l07: { k: 'arr', n: 5000, lo: -1000, hi: 1000, seed: 53 },
  l08: { k: 'arr', n: 5000, lo: -1000, hi: 1000, seed: 59 },
  l09: { k: 'query', n: 5000, q: 100, width: 50, seed: 61 },
  l10: { k: 'slice', n: 5000, l: 1, r: 5000, seed: 67 },
  d02: { k: 'arr', n: 5000, lo: -1000, hi: 1000, seed: 71 },
};

/** 输入超过这个字节数就算「大用例」，替换成生成规则。 */
const BIG = 400;

const report = [];
let replaced = 0;

for (const [id, spec] of Object.entries(SPECS)) {
  const q = questions.find(x => x.id === id);
  if (!q) { report.push({ id, err: '题目不存在' }); continue; }

  const code = solutions[id]?.python?.code;
  if (!code) { report.push({ id, err: '无 Python 参考答案' }); continue; }

  // 找出所有大用例的位置
  const bigIndexes = [];
  (q.tests || []).forEach((t, i) => {
    if (!t.gen && String(t.input ?? '').length > BIG) bigIndexes.push(i);
  });

  if (!bigIndexes.length) { report.push({ id, note: '没有大用例，跳过' }); continue; }

  const input = expandTest({ gen: spec });
  const r = await runPython(code, input, { timeoutMs: 15000 });

  if (r.exit !== 0) {
    report.push({ id, err: '参考答案失败: ' + String(r.err).slice(0, 60) });
    continue;
  }

  const expected = String(r.out).replace(/\r\n/g, '\n').replace(/\n+$/, '');

  report.push({
    id,
    title: q.title,
    before: `${Math.round(bigIndexes.reduce((s, i) => s + String(q.tests[i].input).length, 0) / 1024)} KB → 0`,
    desc: describeTest({ gen: spec }),
    ms: r.ms,
    expectedLen: expected.length,
  });

  if (WRITE) {
    // 替换第一条大用例，其余大用例删掉（同题不需要两条同规模的点）
    const keep = bigIndexes[0];
    q.tests[keep] = { gen: spec, expected };
    q.tests = q.tests.filter((t, i) => i === keep || !bigIndexes.includes(i));
    replaced += 1;
  }
}

console.log('=== 迁移到生成规则 ' + (WRITE ? '(写入)' : '(预览)') + ' ===\n');
for (const r of report) {
  if (r.err) { console.log('· ' + r.id + '  ✗ ' + r.err); continue; }
  if (r.note) { console.log('· ' + r.id + '  ' + r.note); continue; }
  console.log('· ' + r.id + '  ' + r.title);
  console.log('    输入 ' + r.before + '   规则「' + r.desc + '」  跑 ' + r.ms + ' ms  期望 ' + r.expectedLen + ' 字符');
}

if (WRITE && replaced > 0) {
  fs.writeFileSync(QPATH, JSON.stringify(rawQ, null, 2) + '\n', 'utf8');
  const kb = Math.round(fs.statSync(QPATH).size / 1024);
  console.log('\n' + replaced + ' 条已改为生成规则，questions.json 现在 ' + kb + ' KB');
}
