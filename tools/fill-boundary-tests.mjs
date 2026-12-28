/**
 * 补齐数值题的边界测试点。
 *
 * 期望输出**不手写** —— 用题库自带的标准答案跑出来。
 * 手算 60 道题的输出迟早会错一个，而错一个就会误杀正确答案。
 *
 * 用法：node tools/fill-boundary-tests.mjs
 *      node tools/fill-boundary-tests.mjs --write   （真写入）
 */
import fs from 'node:fs';
import path from 'node:path';

const WRITE = process.argv.includes('--write');

const QPATH = 'data/questions.json';
const SPATH = 'data/solutions.json';

const rawQ = JSON.parse(fs.readFileSync(QPATH, 'utf8'));
const questions = Array.isArray(rawQ) ? rawQ : rawQ.questions;
const solutions = JSON.parse(fs.readFileSync(SPATH, 'utf8'));

/*
 * 需要补哪些输入，按题的 limits 逐个定。
 * 只补「端点」和「特殊值」，不重复已有用例。
 */
const EXTRA = {
  // −100 ≤ C ≤ 100：缺下界
  b02: ['-100'],

  // −10⁹ ≤ a, b ≤ 10⁹：原只有 3 个点，且没碰过端点
  b04: ['1000000000 1000000000', '-1000000000 -1000000000', '1000000000 -1000000000'],

  // −10⁹ ≤ n ≤ 10⁹：端点值的奇偶都要看
  b05: ['1000000000', '-1000000000', '999999999'],

  // 三个数的最大值：全同一个极值，以及跨极值
  b06: ['1000000000 -1000000000 0', '-1000000000 -1000000000 -1000000000'],

  // 分段函数：两端点（分段边界在 ±10 附近，端点能覆盖最外侧分支）
  b07: ['-1000', '1000'],

  // 闰年：年份区间两端
  b09: ['1', '9999'],

  // 简单计算器：两个操作数的上下界，外加 0
  b10: ['10000 + 10000', '-10000 * -10000', '0 * 0', '-10000 - 10000'],
};

const { runPython } = await import(
  'file://' + path.resolve('server/judge.js').replace(/\\/g, '/') + '?t=' + Date.now()
);

const report = [];
let added = 0;

for (const [id, inputs] of Object.entries(EXTRA)) {
  const q = questions.find(x => x.id === id);
  if (!q) {
    report.push({ id, error: '题目不存在' });
    continue;
  }

  const code = solutions[id]?.python?.code;
  if (!code) {
    report.push({ id, error: '没有 Python 参考答案' });
    continue;
  }

  const existing = new Set((q.tests || []).map(t => String(t.input).trim()));
  const rows = [];

  for (const input of inputs) {
    const key = String(input).trim();
    if (existing.has(key)) {
      rows.push({ input, skipped: '已存在' });
      continue;
    }

    const r = await runPython(code, key, { timeoutMs: 8000 });

    if (r.exit !== 0) {
      rows.push({ input, error: '参考答案执行失败: ' + String(r.err).slice(0, 80) });
      continue;
    }

    const expected = String(r.out).replace(/\r\n/g, '\n').replace(/\n+$/, '');
    rows.push({ input, expected });

    if (WRITE) {
      q.tests.push({ input: key, expected });
      added += 1;
    }
  }

  report.push({ id, title: q.title, rows });
}

console.log('=== 边界测试点补充 ' + (WRITE ? '(写入模式)' : '(预览模式)') + ' ===\n');

for (const r of report) {
  if (r.error) {
    console.log('· ' + r.id + '  ✗ ' + r.error);
    continue;
  }
  console.log('· ' + r.id + '  ' + r.title);
  for (const row of r.rows) {
    if (row.skipped) console.log('    - ' + JSON.stringify(row.input) + '  （' + row.skipped + '）');
    else if (row.error) console.log('    ✗ ' + JSON.stringify(row.input) + '  ' + row.error);
    else console.log('    + ' + JSON.stringify(row.input) + '  →  ' + JSON.stringify(row.expected).slice(0, 60));
  }
}

console.log('');
console.log(WRITE ? ('已写入 ' + added + ' 个测试点') : '预览模式，未写入（加 --write 生效）');

if (WRITE && added > 0) {
  fs.writeFileSync(QPATH, JSON.stringify(rawQ, null, 2) + '\n', 'utf8');
  console.log('questions.json 已更新');
}
