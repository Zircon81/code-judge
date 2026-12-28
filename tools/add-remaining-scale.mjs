/**
 * 给还没加规模测试点的题补上 10⁵ 用例。
 *
 * 之前的 fill-scale-tests 只覆盖了 20 道，剩下的数组/字符串题漏了。
 * 这里按每题的输入格式逐条指定生成规则。
 *
 * 输出大的（整个数组/整个字符串）不补，理由见 scale-to-1e5.mjs。
 *
 * 用法：node tools/add-remaining-scale.mjs [--write]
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

const SPECS = {
  // 合并两个有序数组：输出是合并后的整个数组 → 输出大，用 5000
  l05: { k: 'pair', m: 2500, n: 2500, lo: 1, hi: 5000, seed: 11 },

  // 缺失数字：limits 到 10⁶，但 10⁶ 光生成就要几百毫秒，取 10⁵
  l06: { k: 'missing', n: BIG },

  // 两个数组的公共元素：输出是交集，规模可控
  d03: { k: 'pair', m: BIG / 2, n: BIG / 2, lo: 1, hi: 1000, seed: 13 },

  // 两数之和：输出是两个下标，很小
  d04: { k: 'nt', n: BIG, lo: 1, hi: 1000000, target: 500000, seed: 17 },

  // 按值分组计数：输出是若干行「值 次数」，规模可控
  d05: { k: 'arr', n: BIG, lo: -1000, hi: 1000, seed: 19 },

  // 集合的交并差：输出是三行元素，用窄值域让交集不为空
  d06: { k: 'pair', m: BIG / 2, n: BIG / 2, lo: 1, hi: 500, seed: 23 },

  // 众数：输出一个数
  d07: { k: 'arr', n: BIG, lo: -1000, hi: 1000, seed: 29 },

  // 第一个不重复的字符：输出一个字符
  d08: { k: 'str', n: BIG, p: 'aabbccddeeffgghhiijj' },

  // 同构字符串：limits 到 10⁴
  d09: { k: 'twostr', n: 10000, seed: 31 },

  // 数组交集（去重）：输出是交集元素
  d10: { k: 'pair', m: BIG / 2, n: BIG / 2, lo: 1, hi: 800, seed: 37 },
};

const OUTPUT_LIMIT = 30000;
const rows = [];
let added = 0;

for (const [id, spec] of Object.entries(SPECS)) {
  const q = questions.find(x => x.id === id);
  if (!q) { rows.push({ id, err: '题目不存在' }); continue; }

  const code = solutions[id]?.python?.code;
  if (!code) { rows.push({ id, err: '无 Python 参考答案' }); continue; }

  if ((q.tests || []).some(t => t.gen)) {
    rows.push({ id, note: '已有生成规则，跳过' });
    continue;
  }

  const input = expandTest({ gen: spec });
  const r = await runPython(code, input, { timeoutMs: 20000 });

  if (r.exit !== 0) {
    rows.push({ id, err: '参考答案失败: ' + String(r.err).slice(0, 60) });
    continue;
  }

  const expected = String(r.out).replace(/\r\n/g, '\n').replace(/\n+$/, '');

  if (expected.length > OUTPUT_LIMIT) {
    rows.push({ id, skip: `输出 ${Math.round(expected.length / 1024)} KB 过大` });
    continue;
  }

  rows.push({
    id,
    title: q.title,
    inputKB: Math.round(input.length / 1024),
    runMs: r.ms,
    outKB: Math.round(expected.length / 1024),
  });

  if (WRITE) {
    q.tests.push({ gen: spec, expected });
    added += 1;
  }
}

console.log('=== 补齐规模测试点 ' + (WRITE ? '(写入)' : '(预览)') + ' ===\n');
console.log('题号  输入     运行   输出');
for (const r of rows) {
  if (r.err) { console.log(r.id.padEnd(5) + ' ✗ ' + r.err); continue; }
  if (r.note) { console.log(r.id.padEnd(5) + ' — ' + r.note); continue; }
  if (r.skip) { console.log(r.id.padEnd(5) + ' — ' + r.skip); continue; }
  console.log(
    r.id.padEnd(5)
    + String(r.inputKB + 'KB').padStart(8)
    + String(r.runMs + 'ms').padStart(7)
    + String(r.outKB + 'KB').padStart(7)
    + '   ' + r.title
  );
}

if (WRITE && added > 0) {
  fs.writeFileSync(QPATH, JSON.stringify(rawQ, null, 2) + '\n', 'utf8');
  console.log('\n' + added + ' 条已追加，questions.json 现在 ' + Math.round(fs.statSync(QPATH).size / 1024) + ' KB');
}
