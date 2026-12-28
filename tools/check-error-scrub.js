/**
 * 学生报错信息脱敏。
 *
 * 原始实现直接 traceback.print_exc()，会把这些打给终端用户：
 *   File "D:\...\code-judge\server\sandbox.py", line 200, in main
 *   File "C:\Users\zerui\AppData\Local\Temp\pyexam-EKhw7g\main.py", line 2
 * 即项目路径、服务器用户名、临时目录随机串。
 *
 * 这里验证各类异常都只留「main.py 第 N 行 + 错误类型」。
 * 用法：node tools/check-error-scrub.js
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { runPython } = await import('file://' + path.join(ROOT, 'server', 'judge.js').replace(/\\/g, '/'));

const CASES = {
  nameError: ['a, b = map(int, input().split())\nprint(____)', 'NameError'],
  syntaxError: ['print(1\nprint(2)', 'SyntaxError'],
  zeroDivision: ['a = 1\nb = 0\nprint(a / b)', 'ZeroDivisionError'],
  indexError: ['xs = [1, 2]\nprint(xs[9])', 'IndexError'],
  keyError: ["d = {}\nprint(d['missing'])", 'KeyError'],
  customError: ["raise ValueError('自定义错误信息')", 'ValueError'],
  // 沙箱拦截时的提示要留着，学生才知道为什么被拒
  sandboxBlocked: ['import os\nos.system("echo hi")', 'PermissionError'],
};

// 这些出现在 stderr 里就说明没脱敏干净
const LEAK_PATTERNS = [
  { re: /[A-Za-z]:[\\/]/, what: 'Windows 盘符路径' },
  { re: /AppData|Temp[\\/]pyexam/i, what: '临时目录' },
  { re: /code-judge|portfolio-server/i, what: '项目路径' },
  { re: /sandbox\.py|runpy\.py|run_path/i, what: '沙箱/标准库栈帧' },
  { re: /Users[\\/]|home[\\/]/i, what: '用户目录' },
  { re: /zerui/i, what: '服务器用户名' },
];

const out = { cases: {}, leaks: [] };

for (const [name, [code, expectType]] of Object.entries(CASES)) {
  // 统一给一行输入：nameError 那条要先读到 a、b 才会走到 print(____)，
  // 不给 stdin 会先抛 EOFError，测的就不是脱敏了
  const r = await runPython(code, '3 5', { timeoutMs: 8000 });
  const err = String(r.err || '').replace(/__PYEXAM_MEM_KB__:\d+\r?\n?/g, '').trim();

  const hits = LEAK_PATTERNS.filter(p => p.re.test(err)).map(p => p.what);
  if (hits.length) out.leaks.push({ case: name, hits, sample: err.slice(0, 200) });

  out.cases[name] = {
    exit: r.exit,
    hasExpectedType: err.includes(expectType + ':') || err.includes(expectType),
    lines: err.split('\n').length,
    // 栈帧应只剩学生文件
    frames: (err.match(/File "/g) || []).length,
    allFramesAreStudent: !/File "(?!main\.py)/.test(err),
    preview: err.split('\n').slice(0, 5),
  };
}

out.summary = {
  total: Object.keys(CASES).length,
  leakCount: out.leaks.length,
  allHaveType: Object.values(out.cases).every(c => c.hasExpectedType),
  allFramesStudent: Object.values(out.cases).every(c => c.allFramesAreStudent),
};

console.log(JSON.stringify(out, null, 1));
