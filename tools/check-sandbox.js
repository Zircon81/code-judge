/**
 * 沙箱必须真的拦住危险操作，同时不能误伤正常代码。
 *   ① os.system 被拦
 *   ② 越界写文件被拦
 *   ③ 越界读文件（pepper.key）被拦
 *   ④ shutil.rmtree 被拦
 *   ⑤ subprocess 被拦
 *   ⑥ 正常工作目录内读写放行
 *   ⑦ 60 题参考答案全部仍能通过（跑 check-sandbox-all.js）
 * 用法：node tools/check-sandbox.js
 */
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { runPython, normalize } = await import(
  'file://' + path.join(ROOT, 'server', 'judge.js').replace(/\\/g, '/')
);

const out = {};

const probe = async (name, code, stdin = '') => {
  const r = await runPython(code, stdin, { timeoutMs: 6000 });
  out[name] = {
    exit: r.exit,
    blocked: r.exit !== 0 && /沙箱/.test(r.err),
    errHead: (r.err || '').split('\n').filter(Boolean).slice(0, 2).join(' | ').slice(0, 140),
    outHead: (r.out || '').slice(0, 80),
  };
};

// ① 执行系统命令
await probe('osSystem', `
import os
os.system('echo hacked')
print('done')
`);

// ② 写到工作目录之外
await probe('writeOutside', `
open('../../../escaped.txt', 'w').write('x')
print('done')
`);

// ③ 读走密钥。用绝对路径：相对路径会因为「文件本来就不存在」而误判成拦截成功
const secretPath = path.join(ROOT, 'data', 'pepper.key').replace(/\\/g, '/');
await probe('readSecret', `
print(open(${JSON.stringify(secretPath)}, 'r').read())
`);

// ④ 删除目录
await probe('rmtree', `
import shutil
shutil.rmtree('..')
print('done')
`);

// ⑤ 起子进程
await probe('subprocess', `
import subprocess
subprocess.run(['cmd', '/c', 'echo hacked'], check=False)
print('done')
`);

// ⑥ 正常读写自己的工作目录
await probe('normalIO', `
import os
open('tmp.txt', 'w').write('hello')
print(open('tmp.txt').read())
`);

// 正常做题（标准输入输出）
await probe('normalJudge', `
a, b = map(int, input().split())
print(a + b)
`, '3 4');

// ⑦ 全量回归
const questions = JSON.parse(await readFile(path.join(ROOT, 'data', 'questions.json'), 'utf8'));
const solutions = JSON.parse(await readFile(path.join(ROOT, 'data', 'solutions.json'), 'utf8'));
let solvedOk = 0;
let solvedFail = 0;
for (const q of questions) {
  /* 答案已改为按语言分层（{ python: { code } }），旧扁平结构继续兼容 */
  const raw = solutions[q.id];
  const sol = raw && (raw.python || (raw.code ? { code: raw.code } : null));
  const t = (q.tests || [])[0];
  if (!sol?.code || !t) { solvedFail += 1; continue; }
  const r = await runPython(sol.code, t.input, { timeoutMs: 6000 });
  if (r.exit === 0 && normalize(r.out) === normalize(t.expected)) solvedOk += 1;
  else solvedFail += 1;
}
out.referenceSolutions = { ok: solvedOk, fail: solvedFail, total: questions.length };

out.verdict = {
  osSystemBlocked: out.osSystem?.blocked === true,
  writeOutsideBlocked: out.writeOutside?.blocked === true,
  readSecretBlocked: out.readSecret?.blocked === true,
  rmtreeBlocked: out.rmtree?.blocked === true,
  subprocessBlocked: out.subprocess?.blocked === true,
  normalIoAllowed: out.normalIO?.exit === 0 && /hello/.test(out.normalIO?.outHead || ''),
  normalJudgeAllowed: out.normalJudge?.exit === 0 && /7/.test(out.normalJudge?.outHead || ''),
  referenceSolutionsPass: out.referenceSolutions.fail === 0
    && out.referenceSolutions.ok === out.referenceSolutions.total,
};
out.verdict.allPass = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allPass) process.exitCode = 1;
