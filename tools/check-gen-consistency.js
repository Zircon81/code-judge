/**
 * 生成用例的「多解一致性」检查。
 *
 * 大用例里如果有多个合法答案（比如「找出两个数使其和等于 target」
 * 可能有好几组），不同语言的实现会返回不同的那一组，判题就把正确
 * 代码判成 WA。实测 d04 就踩过：C 返回 "6 41160"、Python 返回
 * "1355 1929"，两者都满足 a+b=target。
 *
 * 这个脚本对每条生成用例跑三种语言的参考答案，要求输出完全一致。
 * 不一致说明题目约束（如「保证唯一解」）没被数据满足。
 *
 * 用法：node tools/check-gen-consistency.js
 */
import fs from 'node:fs';
import path from 'node:path';

const rawQ = JSON.parse(fs.readFileSync('data/questions.json', 'utf8'));
const questions = Array.isArray(rawQ) ? rawQ : rawQ.questions;
const solutions = JSON.parse(fs.readFileSync('data/solutions.json', 'utf8'));

const { expandTest, describeTest } = await import(
  'file://' + path.resolve('server/tests-gen.js').replace(/\\/g, '/')
);
const rt = await import(
  'file://' + path.resolve('server/runtime.js').replace(/\\/g, '/') + '?t=' + Date.now()
);

const rows = [];

for (const q of questions) {
  const genTests = (q.tests || []).filter(t => t.gen);
  if (!genTests.length) continue;

  for (const t of genTests) {
    const input = expandTest(t);
    const outs = {};

    for (const lang of ['python', 'c', 'cpp']) {
      const code = solutions[q.id]?.[lang]?.code;
      if (!code) { outs[lang] = '(无答案)'; continue; }

      const p = await rt.prepare(lang, code, { timeoutMs: 20000 });
      if (p.compileError) {
        outs[lang] = '(编译失败)';
        await p.cleanup();
        continue;
      }
      const r = await p.run(input);
      await p.cleanup();
      outs[lang] = r.exit === 0
        ? String(r.out).replace(/\r\n/g, '\n').replace(/\n+$/, '')
        : '(exit ' + r.exit + ')';
    }

    const uniq = new Set(Object.values(outs));
    const same = uniq.size === 1;
    const matchExpected = outs.python === String(t.expected);

    rows.push({
      id: q.id,
      desc: describeTest(t),
      same,
      matchExpected,
      brief: Object.entries(outs).map(([k, v]) => k + '=' + JSON.stringify(String(v).slice(0, 30))).join('  '),
    });
  }
}

console.log('=== 生成用例三语言一致性 ===\n');

let bad = 0;
for (const r of rows) {
  const mark = r.same && r.matchExpected ? 'ok  ' : 'FAIL';
  if (!(r.same && r.matchExpected)) bad += 1;
  console.log(mark + ' ' + r.id.padEnd(5) + r.desc.padEnd(24) + r.brief);
}

console.log('\n共 ' + rows.length + ' 条生成用例，' + bad + ' 条不一致');
if (bad) {
  console.log('不一致说明题目约束没被数据满足（多解 / 输出顺序不定 / 期望值过期）');
  process.exitCode = 1;
}
