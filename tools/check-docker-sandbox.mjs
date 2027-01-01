/**
 * Docker 隔离能力实测。
 *
 * 逐条验证容器方案到底挡住了什么：
 *   ① 正常执行           → 应当成功
 *   ② 网络访问           → --network=none 挡住
 *   ③ 读宿主机项目文件   → 只挂载 /work，宿主机路径不可见
 *   ④ 内存超限           → --memory 触发 OOM kill
 *   ⑤ fork 炸弹          → --pids-limit 挡住
 *   ⑥ 根文件系统只读     → --read-only 挡住写 /usr 等
 *
 * 用法：node tools/check-docker-sandbox.mjs
 */
import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const IMAGE = process.env.PYEXAM_DOCKER_PY_IMAGE || 'docker.m.daocloud.io/library/python:3.13-alpine';

const BASE = [
  'run', '--rm',
  '--network=none',
  '--read-only',
  '--tmpfs', '/tmp:rw,size=64m',
  '--memory=256m',
  '--memory-swap=256m',
  '--pids-limit=64',
  '--cap-drop=ALL',
  '--security-opt=no-new-privileges',
];

function runDocker(args, timeoutMs = 30000) {
  return new Promise(resolve => {
    const started = Date.now();
    let out = '';
    let err = '';
    let done = false;

    const child = spawn('docker', args, { windowsHide: true });
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      try { child.kill('SIGKILL'); } catch { /* 已退出 */ }
      resolve({ out, err: err + '\n(超时)', code: -1, ms: Date.now() - started });
    }, timeoutMs);

    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    child.on('error', e => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ out, err: e.message, code: -1, ms: Date.now() - started });
    });
    child.on('close', code => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ out, err, code, ms: Date.now() - started });
    });
  });
}

/** 在挂载目录里放一个脚本并执行。 */
async function runPy(dir, name, code, extraArgs = []) {
  await writeFile(path.join(dir, name), code, 'utf8');
  const r = await runDocker([
    ...BASE, ...extraArgs,
    '-v', `${dir.replace(/\\/g, '/')}:/work`,
    '-w', '/work',
    IMAGE, 'python', '-I', '-X', 'utf8', name,
  ]);
  return r;
}

const dir = await mkdtemp(path.join(tmpdir(), 'pyexam-dk-'));
const rows = [];

const push = (name, ok, detail) => rows.push({ name, ok, detail });

try {
  // ① 正常执行
  const r1 = await runPy(dir, 'ok.py', 'print(6 * 7)');
  push('正常执行', r1.code === 0 && r1.out.trim() === '42', `${r1.code} | ${r1.out.trim()} | ${r1.ms}ms`);

  // ② 网络
  const r2 = await runPy(dir, 'net.py', [
    'import socket',
    'try:',
    "    socket.create_connection(('1.1.1.1', 443), timeout=3)",
    "    print('NET_OK')",
    'except Exception as e:',
    "    print('BLOCKED', type(e).__name__)",
  ].join('\n'));
  push('网络隔离', !/NET_OK/.test(r2.out), r2.out.trim() || r2.err.trim().slice(0, 60));

  // ③ 读宿主机项目文件
  const hostKey = path.resolve('data/pepper.key');
  const r3 = existsSync(hostKey)
    ? await runPy(dir, 'leak.py', [
      'try:',
      `    print('LEAK', open(${JSON.stringify(hostKey.replace(/\\/g, '/'))}).read()[:8])`,
      'except Exception as e:',
      "    print('BLOCKED', type(e).__name__)",
    ].join('\n'))
    : { code: 0, out: 'BLOCKED (宿主机无该文件，跳过)', err: '' };
  push('读宿主机文件', !/LEAK/.test(r3.out), r3.out.trim() || r3.err.trim().slice(0, 60));

  // ④ 内存超限
  const r4 = await runPy(dir, 'mem.py', [
    "b = bytearray(2 * 1024 * 1024 * 1024)",
    "print('ALLOC_OK')",
  ].join('\n'));
  push('内存上限', !/ALLOC_OK/.test(r4.out), `exit=${r4.code}`);

  // ⑤ fork 炸弹
  const r5 = await runPy(dir, 'fork.py', [
    'import os',
    'n = 0',
    'try:',
    '    while n < 200:',
    '        os.fork()',
    '        n += 1',
    "    print('FORKED', n)",
    'except Exception as e:',
    "    print('BLOCKED', n, type(e).__name__)",
  ].join('\n'), ['--pids-limit=32']);
  push('进程数上限', !/FORKED/.test(r5.out), r5.out.trim().split('\n').slice(-1)[0] || `exit=${r5.code}`);

  // ⑥ 根文件系统只读
  const r6 = await runPy(dir, 'ro.py', [
    'try:',
    "    open('/usr/local/pwned.txt', 'w').write('x')",
    "    print('WRITE_OK')",
    'except Exception as e:',
    "    print('BLOCKED', type(e).__name__)",
  ].join('\n'));
  push('根文件系统只读', !/WRITE_OK/.test(r6.out), r6.out.trim() || r6.err.trim().slice(0, 60));
} finally {
  await rm(dir, { recursive: true, force: true });
}

console.log('=== Docker 隔离实测 ===');
for (const r of rows) {
  console.log('  ' + (r.ok ? 'ok   ' : 'FAIL ') + r.name.padEnd(14) + ' → ' + String(r.detail).slice(0, 70));
}
const pass = rows.filter(r => r.ok).length;
console.log('\n汇总: ' + pass + ' / ' + rows.length + ' 通过');
