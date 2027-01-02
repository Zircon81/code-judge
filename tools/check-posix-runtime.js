/**
 * 跨平台执行层（9.6）：非 Windows 本机编译执行的限制计划与接线检查。
 *
 * 在 Windows 开发机上无法直接跑 Linux/macOS 二进制，因此这里验证纯函数
 * posixLimitPlan 的三种路径（Linux + prlimit / Linux 无 prlimit / macOS）、
 * 运行时接线（rlimit 模式、进程组强杀、内存采样）以及文档化的边界提示。
 */
import fs from 'node:fs';
import path from 'node:path';

process.env.PYEXAM_DISABLE_DOCKER = '1';

const ROOT = process.cwd();
const out = {};

try {
  const runtime = await import('../server/runtime.js');
  const src = fs.readFileSync(path.join(ROOT, 'server', 'runtime.js'), 'utf8');

  out.hasPlanner = typeof runtime.posixLimitPlan === 'function';

  /* Linux + prlimit：硬限制地址空间（留 3 倍余量）+ 进程数，独立进程组由 runChild 负责 */
  const linux = runtime.posixLimitPlan({ platform: 'linux', prlimit: true, memKb: 65536, timeoutMs: 800, runName: 'main.exe' });
  out.linuxUsesPrlimit = linux.cmd === 'prlimit' && linux.shell === false;
  out.linuxAsLimit = linux.args.some(a => a.startsWith('--as=') && Number(a.slice(5)) >= 65536 * 3 * 1024);
  out.linuxNproc = linux.args.includes('--nproc=64');
  out.linuxRunsTarget = linux.args.includes('./main.exe');

  /* Linux 无 prlimit：sh + ulimit（-v 内存、-t CPU 时间、-f 文件大小） */
  const linuxNoPr = runtime.posixLimitPlan({ platform: 'linux', prlimit: false, memKb: 65536, timeoutMs: 2500, runName: 'main.exe' });
  out.linuxFallbackSh = linuxNoPr.cmd === 'sh' && linuxNoPr.args[0] === '-c';
  const script = linuxNoPr.args[1];
  out.linuxFallbackLimits = script.includes('ulimit -v') && script.includes('ulimit -t 3') && script.includes('ulimit -f 65536');
  out.linuxFallbackTarget = script.includes('exec "./main.exe"');

  /* macOS：不强行使用不支持的 ulimit -v，保留 CPU/文件大小与进程组强杀 */
  const mac = runtime.posixLimitPlan({ platform: 'darwin', prlimit: false, memKb: 65536, timeoutMs: 800, runName: 'main.exe' });
  out.macUsesSh = mac.cmd === 'sh';
  out.macNoVlimit = !mac.args[1].includes('ulimit -v');
  out.macLimits = mac.args[1].includes('ulimit -t 1') && mac.args[1].includes('ulimit -f 65536');

  /* 接线：POSIX 模式、进程组强杀、内存采样、错误提示与隔离说明 */
  out.wiringPosixMode = src.includes('prepareInPosix') && src.includes("mode === 'rlimit'");
  out.wiringDetection = src.includes("process.platform !== 'win32'") && src.includes("prlimit");
  out.wiringDetachedKill = src.includes('process.kill(-child.pid') && src.includes('detached: true');
  out.wiringMemorySample = src.includes('/proc/${child.pid}/status') && src.includes('VmRSS');
  out.wiringIsolation = src.includes("kind: 'rlimit'") && src.includes('POSIX 资源限制');
  out.wiringHint = src.includes('build-essential') && src.includes('Xcode Command Line Tools');
  out.wiringPythonFallback = src.includes("if (id === 'python') return 'process'");
} catch (err) {
  out.fatal = err.message + '\n' + (err.stack || '').split('\n').slice(0, 3).join('\n');
}

const verdict = {};
for (const [k, v] of Object.entries(out)) {
  if (k !== 'fatal') verdict[k] = v === true;
}
const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
