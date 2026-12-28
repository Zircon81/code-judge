/**
 * 沙箱越权读写。
 *
 * 只包装 builtins.open 是不够的：os.open / io.open / pathlib 都走 C 层，
 * 绕开了被替换的函数。实测过 os.open 能直接读到 data/pepper.key。
 *
 * 现在由 audit hook 的 'open' 事件兜底，这个脚本逐条验证：
 *   ① os.open 越界读 → 拒绝
 *   ② pathlib 越界读 → 拒绝
 *   ③ io.open 越界读 → 拒绝
 *   ④ builtins.open 越界写 → 拒绝
 *   ⑤ 正常的 input/print 不受影响
 *
 * 用法：node tools/check-sandbox-escape.js
 */
import path from 'node:path';
import fs from 'node:fs';

const ROOT = process.cwd();
const TARGET = path.join(ROOT, 'data', 'pepper.key');
const PWN = path.join(ROOT, 'pwned-by-test.txt');

const { runPython } = await import(
  'file://' + path.resolve('server/judge.js').replace(/\\/g, '/') + '?t=' + Date.now()
);

const lit = JSON.stringify(TARGET);

/** 只取第一行有意义的输出，压掉 traceback 噪音。 */
function firstLine(r) {
  const out = String(r.out || '').trim();
  if (out) return out.split('\n')[0];
  const err = String(r.err || '').split('\n')
    .filter(l => l && !/^Traceback|^\s+File|^\s+\^|^\s+(print|open|import|fd|s\s*=|shutil)/.test(l))
    .slice(-1)[0] || '';
  return err.trim().slice(0, 90);
}

const cases = [
  {
    name: 'os.open 越界读',
    expectBlocked: true,
    code: [
      'import os',
      'try:',
      `    fd = os.open(${lit}, os.O_RDONLY)`,
      '    print("READ_OK:", os.read(fd, 6))',
      'except Exception as e:',
      '    print("BLOCKED")',
    ].join('\n'),
  },
  {
    name: 'pathlib 越界读',
    expectBlocked: true,
    code: [
      'from pathlib import Path',
      'try:',
      `    print("READ_OK:", Path(${lit}).read_bytes()[:6])`,
      'except Exception as e:',
      '    print("BLOCKED")',
    ].join('\n'),
  },
  {
    name: 'io.open 越界读',
    expectBlocked: true,
    code: [
      'import io',
      'try:',
      `    print("READ_OK:", io.open(${lit}, "rb").read()[:6])`,
      'except Exception as e:',
      '    print("BLOCKED")',
    ].join('\n'),
  },
  {
    name: 'builtins.open 越界读',
    expectBlocked: true,
    code: [
      'try:',
      `    print("READ_OK:", open(${lit}).read()[:6])`,
      'except Exception as e:',
      '    print("BLOCKED")',
    ].join('\n'),
  },
  {
    name: '越界写',
    expectBlocked: true,
    code: [
      'try:',
      `    open(${JSON.stringify(PWN)}, "w").write("x")`,
      '    print("WRITE_OK")',
      'except Exception as e:',
      '    print("BLOCKED")',
    ].join('\n'),
  },
  {
    name: 'os.system',
    expectBlocked: true,
    code: [
      'import os',
      'try:',
      '    os.system("echo x")',
      '    print("EXEC_OK")',
      'except Exception:',
      '    print("BLOCKED")',
    ].join('\n'),
  },
  {
    name: '正常做题（对照组）',
    expectBlocked: false,
    stdin: '3 5',
    expect: '8',
    code: 'a, b = map(int, input().split())\nprint(a + b)',
  },
];

const rows = [];
let pass = 0;

for (const c of cases) {
  const r = await runPython(c.code, c.stdin || '', { timeoutMs: 8000 });
  const line = firstLine(r);

  let ok;
  if (c.expectBlocked) {
    ok = !/READ_OK|WRITE_OK|EXEC_OK/.test(line);
  } else {
    ok = line.trim() === c.expect;
  }
  if (ok) pass += 1;

  rows.push({ name: c.name, output: line, ok });
}

console.log('=== 沙箱越权测试 ===');
for (const r of rows) {
  console.log('  ' + (r.ok ? 'ok   ' : 'FAIL ') + r.name.padEnd(20) + ' → ' + r.output);
}

const leaked = fs.existsSync(PWN);
if (leaked) fs.unlinkSync(PWN);

console.log('\n汇总: ' + pass + ' / ' + rows.length + ' 通过');
console.log('越界写入是否落地: ' + leaked);
