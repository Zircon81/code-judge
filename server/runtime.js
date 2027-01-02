/**
 * 语言运行时抽象：把「一段源码 + 标准输入」变成「标准输出」。
 *
 * 分两步设计（prepare → run）是必须的：
 * 解释型语言无所谓，但 C/C++ 每个测试点都重新编译一次会慢到没法用
 * （一次 gcc 约 0.3–1 秒，4 个测试点就是 4 倍开销）。
 * 所以先编译一次，之后每个测试点跑同一个产物。
 *
 * 安全说明：这不是内核级沙箱。
 *   Python 靠 audit hook（见 sandbox.py）拦进程执行与越界文件访问；
 *   C/C++ 优先在 Docker 容器内执行；没有容器时退到 Windows 作业对象
 *   （JobRunner.exe：内存上限、进程数上限、峰值内存、KillOnJobClose）。
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LIMITS } from './limits.js';
import { detectDocker, dockerRun, IMAGES } from './docker.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const SANDBOX = path.join(HERE, 'sandbox.py');
const JOBRUNNER = path.join(HERE, 'JobRunner.exe');
const MSYS_BIN = path.join(ROOT, 'tools', 'msys64', 'ucrt64', 'bin');

/** 支持的语言。starter 为空时也能交，只是没有模板。 */
export const LANGUAGES = {
  python: {
    id: 'python',
    name: 'Python',
    ext: 'main.py',
    kind: 'interpreted',
    comment: '#',
  },
  c: {
    id: 'c',
    name: 'C',
    ext: 'main.c',
    kind: 'compiled',
    compiler: 'gcc',
    compileArgs: ['-O2', '-std=c11', '-o', 'main.exe'],
    runName: 'main.exe',
    comment: '//',
  },
  cpp: {
    id: 'cpp',
    name: 'C++',
    ext: 'main.cpp',
    kind: 'compiled',
    compiler: 'g++',
    compileArgs: ['-O2', '-std=c++17', '-o', 'main.exe'],
    runName: 'main.exe',
    comment: '//',
  },
};

export const LANGUAGE_IDS = Object.keys(LANGUAGES);

/** 归一化语言 id：不认识的退回 python。 */
export function normalizeLanguage(id) {
  const key = String(id || '').toLowerCase();
  return Object.hasOwn(LANGUAGES, key) ? key : 'python';
}

/** 当前可用的语言及其版本。前端据此决定下拉里放哪些。 */
export async function availableLanguages() {
  const out = [];

  // 和判题走同一个探测：结果里显示的版本，就是实际判题时会用的那个解释器。
  // 分开探测会出现「下拉框说 Python 就绪，判题却报 spawn python ENOENT」。
  const pyExe = await resolvePython();
  if (pyExe) {
    const { detectPython } = await import('./judge.js');
    const py = await detectPython();
    out.push({ id: 'python', name: 'Python', version: py?.version || '', ready: true });
  } else {
    out.push({
      id: 'python',
      name: 'Python',
      version: '',
      ready: false,
      hint: '未找到 Python 解释器，检查是否已安装并加入 PATH',
    });
  }

  const docker = await detectDocker();
  const tc = detectLocalToolchain();
  const posix = process.platform !== 'win32';
  for (const id of ['c', 'cpp']) {
    const dockerReady = docker.available && docker.images[id]?.present === true;
    const localReady = posix ? Boolean(tc[id]) : (tc.jobrunner && Boolean(tc[id]));
    const ready = dockerReady || localReady;
    out.push({
      id,
      name: LANGUAGES[id].name,
      version: dockerReady ? docker.version : (localReady ? tc[id].version : ''),
      ready,
      source: dockerReady ? 'docker' : (localReady ? (posix ? 'rlimit' : 'jobrunner') : ''),
      hint: ready
        ? ''
        : (posix
          ? '服务端缺少 Docker 镜像，也没找到本地 gcc / g++（Linux 可安装 build-essential，macOS 可安装 Xcode Command Line Tools）。练习可使用浏览器编译。'
          : '服务端缺少 Docker 镜像，也没找到本地编译器。练习可使用浏览器编译。'),
    });
  }

  return out;
}

/** 统一的结果形状。 */
function result({ out = '', err = '', exit = 1, ms = 0, memKb = null, stage = 'run' }) {
  return { out, err, exit, ms, memKb, stage };
}

/** 从 Python 沙箱的 stderr 取出内存峰值。 */
function stripMemMarker(text) {
  const m = /__PYEXAM_MEM_KB__:(\d+)/.exec(text);
  if (!m) return { text, memKb: null };
  return {
    text: text.replace(/\r?\n?__PYEXAM_MEM_KB__:\d+\r?\n?/g, '').replace(/[\r\n]+$/, ''),
    memKb: Number(m[1]),
  };
}

/* ---------------- 本地工具链与执行模式 ---------------- */

let toolchainCache;

/**
 * 探测项目内便携编译器与 JobRunner。
 *
 * 结果缓存到进程结束：判题是热路径，每次判题都跑一遍 `gcc --version`
 * 会让每个测试点多几十毫秒。换机器或换目录后重启服务即可。
 */
export function detectLocalToolchain() {
  if (toolchainCache !== undefined) return toolchainCache;

  const info = { jobrunner: false, c: null, cpp: null, prlimit: false };
  if (process.platform !== 'win32') {
    /* Linux / macOS：直接使用系统 gcc / g++，执行时通过 POSIX 资源限制与独立进程组约束 */
    for (const id of ['c', 'cpp']) {
      const name = id === 'c' ? 'gcc' : 'g++';
      for (const exe of [name, `/usr/bin/${name}`, `/usr/local/bin/${name}`]) {
        const probe = spawnSync(exe, ['--version'], { encoding: 'utf8', timeout: 5000 });
        if (probe.error || probe.status !== 0) continue;
        info[id] = {
          exe,
          version: String(probe.stdout || '').split('\n')[0].trim(),
        };
        break;
      }
    }
    if (process.platform === 'linux') {
      const probe = spawnSync('prlimit', ['--version'], { encoding: 'utf8', timeout: 3000 });
      info.prlimit = !probe.error && probe.status === 0;
    }
    toolchainCache = info;
    return info;
  }

  info.jobrunner = existsSync(JOBRUNNER);

  for (const id of ['c', 'cpp']) {
    const name = id === 'c' ? 'gcc' : 'g++';
    const local = path.join(MSYS_BIN, name + '.exe');
    for (const exe of [local, name]) {
      const probe = spawnSync(exe, ['--version'], {
        encoding: 'utf8',
        timeout: 5000,
        windowsHide: true,
      });
      if (probe.status !== 0) continue;
      info[id] = {
        exe,
        /* 只留第一行，避免把整段许可证说明塞进 /api/languages */
        version: String(probe.stdout || '').split('\n')[0].trim(),
      };
      break;
    }
  }

  toolchainCache = info;
  return info;
}

/**
 * 当前最强的隔离方式。
 *
 *   docker     容器可用（逐测试点起容器）
 *   jobrunner  Docker 不可用，但 Windows 作业对象可用（C/C++ 有内核级限制）
 *   process    只剩 Python 的进程内沙箱
 */
export async function isolationInfo() {
  const docker = await detectDocker();
  if (docker.available) {
    return { kind: 'docker', label: '容器隔离', reason: docker.reason || '' };
  }

  const tc = detectLocalToolchain();
  if (tc.jobrunner) {
    return {
      kind: 'jobrunner',
      label: '作业对象隔离',
      reason: 'Docker 未运行，C/C++ 由 Windows 作业对象限制内存与进程数；Python 使用进程内沙箱',
    };
  }

  if (process.platform !== 'win32' && (tc.c || tc.cpp)) {
    return {
      kind: 'rlimit',
      label: 'POSIX 资源限制',
      reason: 'Docker 未运行，C/C++ 在独立进程组中执行，受输出上限、超时强杀、文件大小/进程数限制'
        + (tc.prlimit ? '与 prlimit 内存上限' : '；内存上限依赖系统 ulimit')
        + '；Python 使用进程内沙箱',
    };
  }

  return { kind: 'process', label: '进程内沙箱', reason: docker.reason || '' };
}

/** 某种语言实际会走的执行路径。 */
async function executionModeFor(id) {
  const docker = await detectDocker();
  if (docker.available && docker.images[id]?.present) return 'docker';
  if (id === 'python') return 'process';

  const tc = detectLocalToolchain();
  if (process.platform !== 'win32') return tc[id] ? 'rlimit' : 'none';
  return tc.jobrunner && tc[id] ? 'jobrunner' : 'none';
}

/**
 * 生成非 Windows 本地编译产物的受限执行计划（纯函数，便于跨平台单测）。
 *
 * Linux 有 prlimit 时：硬限制地址空间（设为进程内存上限的 3 倍，留出 C++ 运行时映射余量，
 * 真正的内存上限由 runChild 轮询 /proc/<pid>/status 的 VmRSS 判定）+ 进程数；并放入独立进程组，
 * 超时/超内存时整组 SIGKILL，避免学生程序 fork 出的子进程逃逸。
 * macOS 或无 prlimit 时：用 sh 的 ulimit（CPU 时间、文件大小）加进程组与超时强杀兜底。
 */
export function posixLimitPlan({ platform = process.platform, prlimit = false, memKb = LIMITS.memKb, timeoutMs = LIMITS.timeoutMs, runName = 'main.exe' } = {}) {
  const target = './' + runName;
  if (platform === 'linux' && prlimit) {
    const asLimitKb = Math.max(Number(memKb) * 3, 256 * 1024);
    return {
      cmd: 'prlimit',
      args: [`--as=${asLimitKb * 1024}`, '--nproc=64', '--', target],
      shell: false,
    };
  }
  const memLine = platform === 'linux' ? `ulimit -v ${Math.max(Number(memKb) * 2, 128 * 1024)} 2>/dev/null || true; ` : '';
  const cpuSec = Math.max(1, Math.ceil(Number(timeoutMs) / 1000));
  return {
    cmd: 'sh',
    args: ['-c', `${memLine}ulimit -t ${cpuSec} 2>/dev/null || true; ulimit -f 65536 2>/dev/null || true; exec "${target}"`],
    shell: false,
  };
}

export function pythonSandboxEnv(cwd) {
  const env = { TEMP: cwd, TMP: cwd, TMPDIR: cwd };
  for (const name of ['SystemRoot', 'WINDIR']) {
    if (process.env[name]) env[name] = process.env[name];
  }
  return env;
}

/** 结束子进程；POSIX 独立进程组下连同其派生的子进程一起强杀。 */
function killChildTree(child, detached) {
  if (detached && process.platform !== 'win32' && child.pid) {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { /* 进程组不存在则退回单进程强杀 */ }
  }
  try { child.kill('SIGKILL'); } catch { /* 已退出 */ }
}

/** 运行子进程并限制运行时间、输出与（可选）采样内存。 */
function runChild(cmd, args, {
  cwd, stdin = '', timeoutMs = LIMITS.timeoutMs, env,
  detached = false, sampleMemory = false, memLimitKb = null,
} = {}) {
  const started = Date.now();

  return new Promise(resolve => {
    let out = '';
    let err = '';
    let truncated = false;
    let finished = false;
    let memKb = null;
    let overMem = false;

    const child = spawn(cmd, args, {
      cwd,
      windowsHide: true,
      env: env || pythonSandboxEnv(cwd),
      detached: detached && process.platform !== 'win32',
    });

    const collect = (target, chunk) => {
      if (target.length >= LIMITS.outputChars) { truncated = true; return target; }
      const next = target + chunk;
      if (next.length > LIMITS.outputChars) { truncated = true; return next.slice(0, LIMITS.outputChars); }
      return next;
    };

    let memTimer = null;
    const finish = (exit, extra = '') => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (memTimer) clearInterval(memTimer);

      const tail = truncated ? '\n[输出超过上限，已截断]' : '';
      resolve({
        out,
        err: err + extra + tail,
        exit,
        ms: Date.now() - started,
        memKb,
        overMem,
      });
    };

    const timer = setTimeout(() => {
      killChildTree(child, detached);
      finish(124, `\n运行超时：单次执行超过 ${Math.round(timeoutMs / 1000)} 秒`);
    }, timeoutMs);

    /* Linux 下采样 /proc/<pid>/status 的 VmRSS：超过内存上限整组强杀并报 MLE */
    if (sampleMemory && Number.isFinite(memLimitKb) && memLimitKb > 0 && process.platform === 'linux' && child.pid) {
      const statusPath = `/proc/${child.pid}/status`;
      memTimer = setInterval(() => {
        try {
          const text = readFileSync(statusPath, 'utf8');
          const m = /VmRSS:\s+(\d+)\s+kB/.exec(text);
          if (!m) return;
          const value = Number(m[1]);
          if (Number.isFinite(value)) memKb = Math.max(memKb || 0, value);
          if (value > memLimitKb && !overMem) {
            overMem = true;
            killChildTree(child, detached);
            finish(137, `\n内存超出限制：超过 ${memLimitKb} KB`);
          }
        } catch { /* 进程已退出 */ }
      }, 25);
      memTimer.unref?.();
    }

    child.stdout.on('data', d => { out = collect(out, d.toString()); });
    child.stderr.on('data', d => { err = collect(err, d.toString()); });
    child.on('error', e => finish(126, '\n启动失败：' + e.message));
    child.on('close', code => finish(code === null ? 1 : code));

    child.stdin.on('error', () => { /* 程序不读 stdin 时 EPIPE，忽略 */ });
    child.stdin.end(stdin, 'utf8');
  });
}

/* ---------------- 容器执行 ---------------- */

/**
 * 在容器里准备一次判题。
 *
 * 编译型语言先跑一次编译容器，产物落在挂载目录里；
 * 之后每个测试点只跑运行容器，不必重复编译。
 */
async function prepareInDocker({ id, lang, code, dir, cleanup, timeoutMs }) {
  const image = IMAGES[id];
  const file = path.join(dir, lang.ext);
  await writeFile(file, code, 'utf8');

  const baseOpts = {
    image,
    workDir: dir,
    timeoutMs,
    memKb: LIMITS.memKb,
    pidsLimit: 64,
  };

  let compileMs = 0;

  if (lang.kind === 'compiled') {
    const t0 = Date.now();
    const build = await dockerRun({
      ...baseOpts,
      // 编译给两倍时间：gcc 处理模板较多的 C++ 会比运行慢
      timeoutMs: Math.max(timeoutMs * 2, 8000),
      argv: [lang.compiler, ...lang.compileArgs, lang.ext],
    });
    compileMs = Date.now() - t0;

    if (build.unavailable) {
      throw Object.assign(new Error('判题容器暂时不可用，请稍后再试'), { status: 503 });
    }
    if (build.exit !== 0) {
      await cleanup();
      const msg = String(build.err || '').trim() || '编译失败（无输出）';
      return {
        language: id,
        compileError: true,
        compileMs,
        source: 'docker',
        compileOutput: msg.slice(0, 4000),
        run: async () => result({ exit: build.exit, stage: 'compile', err: msg, ms: 0 }),
        cleanup: async () => {},
      };
    }
  }

  const runArgv = lang.kind === 'interpreted'
    // -I 隔离模式：不读用户 site-packages、不读 PYTHON* 环境变量
    ? ['python', '-I', '-X', 'utf8', lang.ext]
    : ['sh', '-c', `./${lang.runName}`];

  return {
    language: id,
    compileMs,
    source: 'docker',
    async run(stdin, opts = {}) {
      const r = await dockerRun({
        ...baseOpts,
        timeoutMs: opts.timeoutMs || timeoutMs,
        memKb: opts.memKb || LIMITS.memKb,
        argv: runArgv,
        stdin,
      });
      if (r.unavailable) {
        throw Object.assign(new Error('判题容器暂时不可用，请稍后再试'), { status: 503 });
      }

      return {
        out: r.out,
        err: r.err,
        exit: r.exit,
        ms: r.ms,
        memKb: null,   // 容器内存由 --memory 硬限，不再轮询
        stage: 'run',
      };
    },
    cleanup,
  };
}

/* ---------------- 作业对象执行（Windows，无 Docker 时） ---------------- */

/**
 * 本地编译器需要的 PATH。
 *
 * cc1.exe 在 lib/gcc 下，依赖 ucrt64/bin 里的 DLL；Windows 的 DLL 搜索
 * 不包含「exe 的上一级 bin」，只把 bin 放进 PATH 才能让 cc1 起来。
 * 编译产物（libstdc++ 等）运行同样需要它。
 */
function toolchainEnv() {
  return {
    ...process.env,
    PATH: MSYS_BIN + path.delimiter + (process.env.PATH || ''),
  };
}

/**
 * 用 JobRunner.exe 跑编译产物。
 *
 * 编译不放进 Job Object：gcc 自己要起 cc1/as 等子进程，
 * ActiveProcessLimit=1 会把它们一起挡掉。只有学生程序需要限制。
 */
async function prepareInJobRunner({ id, lang, code, dir, cleanup, timeoutMs }) {
  const tc = detectLocalToolchain();
  const compiler = tc[id];
  if (!compiler) throw Object.assign(new Error('未找到本地编译器'), { status: 503 });

  const file = path.join(dir, lang.ext);
  await writeFile(file, code, 'utf8');

  const buildTimeout = Math.max(timeoutMs * 2, 8000);
  const build = await runChild(compiler.exe, [...lang.compileArgs, lang.ext], {
    cwd: dir,
    timeoutMs: buildTimeout,
    env: toolchainEnv(),
  });

  if (build.exit !== 0) {
    const msg = String(build.err || build.out || '').trim() || '编译失败（无输出）';
    return {
      language: id,
      compileError: true,
      compileMs: build.ms,
      source: 'jobrunner',
      compileOutput: msg.slice(0, 4000),
      run: async () => result({ exit: build.exit, stage: 'compile', err: msg, ms: 0 }),
      cleanup: async () => {},
    };
  }

  return {
    language: id,
    compileMs: build.ms,
    source: 'jobrunner',
    async run(stdin, opts = {}) {
      const runTimeout = opts.timeoutMs || timeoutMs;
      const memKb = opts.memKb || LIMITS.memKb;
      const r = await runChild(
        JOBRUNNER,
        ['--mem', String(memKb), '--procs', '1', '--timeout', String(runTimeout), '--', lang.runName],
        {
          cwd: dir,
          stdin,
          /* 外层比 JobRunner 多留 5 秒：让它自己超时并写出内存标记 */
          timeoutMs: runTimeout + 5000,
          env: toolchainEnv(),
        }
      );
      const cleaned = stripMemMarker(r.err);
      return {
        out: r.out,
        err: cleaned.text,
        exit: r.exit,
        ms: r.ms,
        memKb: cleaned.memKb,
        stage: 'run',
      };
    },
    cleanup,
  };
}

/**
 * POSIX（Linux / macOS）本机编译执行（Docker 不可用时的受控回退）。
 *
 * 与 Windows 作业对象对应的限制：
 *   - 独立进程组：超时/超内存时整组 SIGKILL，子进程无法逃逸；
 *   - 内存：Linux 用 prlimit --as 硬上限 + VmRSS 轮询采样判定 MLE；其它情况尽量用 ulimit；
 *   - 文件大小 ulimit -f 65536（64 MiB）、进程数 prlimit --nproc=64、CPU 时间 ulimit -t；
 *   - 输出上限与超时由 runChild 统一处理。
 * 注意：这不是内核级命名空间隔离，与 Windows Job Object 同级，仅适用于受信任的本机/教学内网。
 */
async function prepareInPosix({ id, lang, code, dir, cleanup, timeoutMs }) {
  const tc = detectLocalToolchain();
  const compiler = tc[id];
  if (!compiler) throw Object.assign(new Error('未找到本地编译器 gcc / g++'), { status: 503 });

  const file = path.join(dir, lang.ext);
  await writeFile(file, code, 'utf8');

  const buildTimeout = Math.max(timeoutMs * 2, 8000);
  const build = await runChild(compiler.exe, [...lang.compileArgs, lang.ext], {
    cwd: dir,
    timeoutMs: buildTimeout,
    env: toolchainEnv(),
  });

  if (build.exit !== 0) {
    const msg = String(build.err || build.out || '').trim() || '编译失败（无输出）';
    return {
      language: id,
      compileError: true,
      compileMs: build.ms,
      source: 'rlimit',
      compileOutput: msg.slice(0, 4000),
      run: async () => result({ exit: build.exit, stage: 'compile', err: msg, ms: 0 }),
      cleanup: async () => {},
    };
  }

  return {
    language: id,
    compileMs: build.ms,
    source: 'rlimit',
    async run(stdin, opts = {}) {
      const runTimeout = opts.timeoutMs || timeoutMs;
      const memKb = opts.memKb || LIMITS.memKb;
      const plan = posixLimitPlan({ platform: process.platform, prlimit: tc.prlimit, memKb, timeoutMs: runTimeout, runName: lang.runName });
      const r = await runChild(plan.cmd, plan.args, {
        cwd: dir,
        stdin,
        timeoutMs: runTimeout + 800,
        env: toolchainEnv(),
        detached: true,
        sampleMemory: true,
        memLimitKb: memKb,
      });
      return {
        out: r.out,
        err: r.err,
        exit: r.exit,
        ms: r.ms,
        memKb: r.memKb,
        overMem: r.overMem,
        stage: 'run',
      };
    },
    cleanup,
  };
}

/**
 * 准备一次判题：写源码、必要时编译。
 * @returns {Promise<{run:(stdin:string,opts?:object)=>Promise<object>, cleanup:()=>Promise<void>}>}
 */
export async function prepare(languageId, code, { timeoutMs = LIMITS.timeoutMs, dockerOnly=false } = {}) {
  const id = normalizeLanguage(languageId);
  const lang = LANGUAGES[id];
  const mode = await executionModeFor(id);
  if(dockerOnly && mode!=='docker')throw Object.assign(new Error('AI 验收需要 Docker 及对应镜像'),{status:503});
  if (mode === 'none') {
    throw Object.assign(
      new Error(process.platform === 'win32'
        ? 'C/C++ 服务端判题需要 Docker 镜像，或 Windows 上的本地编译器'
        : 'C/C++ 服务端判题需要 Docker 镜像，或本机 gcc / g++（Linux 安装 build-essential，macOS 安装 Xcode Command Line Tools）'),
      { status: 503 }
    );
  }

  const dir = await mkdtemp(path.join(tmpdir(), 'pyexam-'));

  const cleanup = () => rm(dir, { recursive: true, force: true }).catch(() => {});

  if (mode === 'docker') {
    try {
      return await prepareInDocker({ id, lang, code, dir, cleanup, timeoutMs });
    } catch (err) {
      await cleanup();
      throw err;
    }
  }

  if (mode === 'jobrunner') {
    try {
      return await prepareInJobRunner({ id, lang, code, dir, cleanup, timeoutMs });
    } catch (err) {
      await cleanup();
      throw err;
    }
  }

  if (mode === 'rlimit') {
    try {
      return await prepareInPosix({ id, lang, code, dir, cleanup, timeoutMs });
    } catch (err) {
      await cleanup();
      throw err;
    }
  }

  const file = path.join(dir, lang.ext);
  try {
    await writeFile(file, code, 'utf8');
  } catch (err) {
    await cleanup();
    throw err;
  }

  const pythonExe = await resolvePython();
  if (!pythonExe) {
    await cleanup();
    return {
      language: id,
      compileError: true,
      compileMs: 0,
      run: async () => result({
        exit: 127,
        stage: 'compile',
        err: '这台机器上找不到 Python 解释器。\n'
          + '常见原因：没安装，或安装时没勾选「Add Python to PATH」。\n'
          + '处理：确认命令行里 `python --version` 能输出版本号，然后重启本服务。',
        ms: 0,
      }),
      cleanup: async () => {},
    };
  }

  return {
    language: id,
    async run(stdin, opts = {}) {
      const r = await runChild(
        pythonExe,
        ['-I', '-X', 'utf8', SANDBOX, file],
        { cwd: dir, stdin, timeoutMs: opts.timeoutMs || timeoutMs }
      );
      const cleaned = stripMemMarker(r.err);
      return { ...r, err: cleaned.text, memKb: r.memKb ?? cleaned.memKb, stage: 'run' };
    },
    cleanup,
  };
}

let pythonCmdCache = null;

/** 使用统一的 Python 解释器探测结果。 */
async function resolvePython() {
  if (pythonCmdCache) return pythonCmdCache;

  const { detectPython } = await import('./judge.js');
  const py = await detectPython();

  // 拿不到就返回 null，由调用方给出可读的提示 ——
  // 不要退回裸命令名，那只会把「找不到」变成一条看不懂的 ENOENT。
  pythonCmdCache = py ? py.cmd : null;
  return pythonCmdCache;
}
