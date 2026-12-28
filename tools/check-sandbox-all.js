/**
 * 沙箱不能误伤正常代码：60 道题的参考答案必须全部通过。
 * 用法：node tools/check-sandbox-all.js
 */
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { runPython, normalize } = await import(
  'file://' + path.join(ROOT, 'server', 'judge.js').replace(/\\/g, '/')
);

const questions = JSON.parse(await readFile(path.join(ROOT, 'data', 'questions.json'), 'utf8'));
const solutions = JSON.parse(await readFile(path.join(ROOT, 'data', 'solutions.json'), 'utf8'));

const fails = [];
let checked = 0;

for (const q of questions) {
  // 答案结构已改成按语言分层（{ python: { code } }），
  // 仍按旧的扁平结构读会一律得到「无参考答案」，看起来像沙箱把 60 题全拦了。
  const raw = solutions[q.id];
  const sol = raw && (raw.python || (raw.code ? { code: raw.code } : null));
  if (!sol || !sol.code) { fails.push({ id: q.id, reason: '无参考答案' }); continue; }

  // 每题只跑第一个测试点：足以暴露"导入被拦""文件读写被拦"这类问题
  const test = (q.tests || [])[0];
  if (!test) { fails.push({ id: q.id, reason: '无测试点' }); continue; }

  const r = await runPython(sol.code, test.input, { timeoutMs: 6000 });
  checked += 1;

  const ok = r.exit === 0 && normalize(r.out) === normalize(test.expected);
  if (!ok) {
    fails.push({
      id: q.id,
      title: q.title,
      exit: r.exit,
      err: (r.err || '').split('\n').filter(Boolean).slice(-3).join(' | ').slice(0, 200),
      outHead: (r.out || '').slice(0, 60),
    });
  }
}

const verdict = {
  coverageComplete: checked === questions.length,
  noFailures: fails.length === 0,
};
const allPass = Object.values(verdict).every(Boolean);

console.log(JSON.stringify({
  checked,
  expected: questions.length,
  failCount: fails.length,
  fails,
  verdict: { ...verdict, allPass },
}, null, 1));
if (!allPass) process.exitCode = 1;
