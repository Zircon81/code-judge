/**
 * Docker 沙箱执行。
 *
 * 为什么需要它：进程内沙箱（sandbox.py）只能挡住「随手写一句」，
 * C 里一行 system("curl ... | sh") 就能突破全部防线。
 * 容器能一次性解决网络、文件系统、进程数、内存四件事。
 *
 * 设计取舍
 * --------
 * · 每个测试点单独起一个容器，用完即删（--rm）。冷启动 100–300ms，
 *   4 个测试点多花 1 秒左右 —— 比「代码能读到 pepper.key」划算。
 * · 编译产物通过挂载目录传出容器，这样每个测试点只需跑运行阶段，
 *   不必重复编译（gcc 一次 0.3–1 秒）。
 * · daemon 不可用时**不报错**，由调用方回退到进程内方案。
 *   教室里跑不起 Docker 是常态，判题不能因此停摆。
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { PYTHON_TARGET } from './python-target.js';

/* ---------------- 镜像 ---------------- */

/**
 * 用哪个镜像。
 *
 * 默认走 Docker Hub 的国内加速地址：本机网络下
 * registry-1.docker.io 直连超时（和 cdn.jsdelivr.net 一样被挡），
 * 而 daocloud 镜像源可以正常拉取（实测 36 秒）。
 *
 * 换到能直连 Docker Hub 的网络时，用环境变量覆盖即可，不必改代码：
 *   PYEXAM_DOCKER_PY_IMAGE=python:<目标版本>-alpine
 *   PYEXAM_DOCKER_C_IMAGE=gcc:13
 */
const HUB = process.env.PYEXAM_DOCKER_HUB || 'docker.m.daocloud.io/library';

export const IMAGES = {
  python: process.env.PYEXAM_DOCKER_PY_IMAGE || `${HUB}/python:${PYTHON_TARGET}-alpine`,
  c: process.env.PYEXAM_DOCKER_C_IMAGE || `${HUB}/gcc:13`,
  cpp: process.env.PYEXAM_DOCKER_C_IMAGE || `${HUB}/gcc:13`,
};

/* ---------------- 探测 ---------------- */

let probeCache = null;

/**
 * 探测结果的缓存时长，分两种情况。
 *
 * 「不可用」用短 TTL：Docker Desktop 的启动是异步的，用户完全可能
 * 「先开服务 → 发现没开 Docker → 再去点开它」。这时服务应当很快
 * 自己切回容器，不需要用户重启 —— 没人会想到要重启。
 *
 * 「可用」用长 TTL：daemon 起来之后通常是稳定的，没必要每几秒
 * 跑一次 docker info（约 100ms，会让判题启动变慢）。
 * 真挂掉时 dockerRun 会返回 125 并主动清掉缓存，不靠 TTL 兜。
 */
const TTL_UNAVAILABLE_MS = 30 * 1000;
const TTL_AVAILABLE_MS = 60 * 1000;

/** 跑一条命令，收输出，永不抛错。 */
function tryRun(cmd, args, { timeoutMs = 8000 } = {}) {
  return new Promise(resolve => {
    let done = false;
    const child = spawn(cmd, args, { windowsHide: true });

    let out = '';
    let err = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });

    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      try { child.kill('SIGKILL'); } catch { /* 已经退出 */ }
      resolve({ ok: false, out, err: err + '\n(超时)', code: -1 });
    }, timeoutMs);

    child.on('error', e => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ ok: false, out, err: e.message, code: -1 });
    });

    child.on('close', code => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ ok: code === 0, out, err, code });
    });
  });
}

/**
 * 探测 Docker 是否真的能用。
 *
 * 只看 `docker --version` 不够：CLI 装了但 daemon 没起来的情况非常常见
 * （Docker Desktop 没启动、WSL 后端挂了）。必须真的问一次 daemon。
 *
 * 结果缓存，避免每个测试点都探测一次。
 */
export async function detectDocker({ force = false } = {}) {
  /*
   * 强制关闭：某些机器上 Docker 装了但起容器极慢（老机械盘、WSL 冷启动），
   * 或者管理员明确不想用容器。给一个开关比让人去卸载 Docker 合理。
   *
   * 这个判断必须在**读缓存之前** —— 否则 daemon 可用过一次之后，
   * 即使设了环境变量也会继续走容器（环境变量是运行期读的，
   * 而 probeCache 是模块级，两者不同步）。
   */
  if (String(process.env.PYEXAM_DISABLE_DOCKER || '') === '1') {
    probeCache = {
      available: false,
      reason: '已通过 PYEXAM_DISABLE_DOCKER=1 关闭',
      version: '',
      images: [],
      // 这里也要打时间戳：少了它，后面 Date.now() - undefined 得到 NaN，
      // 「NaN < TTL」为 false 会被当成已过期 —— 结果碰巧是对的，
      // 但那是巧合，不是设计。显式写清楚，避免以后改 TTL 时踩坑。
      at: Date.now(),
    };
    return probeCache;
  }

  // 缓存过期就重探：状态可能在服务运行期间变化（Docker 被启动或关掉）。
  // 「不可用」过期得更快 —— 那种状态下用户很可能正在启动 Docker。
  if (probeCache && !force) {
    const ttl = probeCache.available ? TTL_AVAILABLE_MS : TTL_UNAVAILABLE_MS;
    if ((Date.now() - probeCache.at) < ttl) return probeCache;
  }

  const cli = await tryRun('docker', ['--version'], { timeoutMs: 2000 });
  if (!cli.ok) {
    probeCache = { available: false, reason: '未安装 docker CLI', version: '', images: [], at: Date.now() };
    return probeCache;
  }

  /*
   * daemon 没起时 `docker info` 会一直等到超时。10 秒会把 /api/health
   * 拖过前端 15 秒的请求上限，表现为「服务端离线」且隔离徽标不显示。
   * 3 秒足够区分「在跑」与「没在跑」。
   */
  const info = await tryRun('docker', ['info', '--format', '{{.ServerVersion}}'], { timeoutMs: 3000 });
  if (!info.ok) {
    probeCache = {
      available: false,
      reason: 'docker daemon 未运行（Docker Desktop 可能没启动）',
      version: cli.out.trim(),
      images: [],
      at: Date.now(),
    };
    return probeCache;
  }

  // 顺带看镜像是否已拉取，缺了给个明确提示而不是等它失败
  const list = await tryRun('docker', ['images', '--format', '{{.Repository}}:{{.Tag}}'], { timeoutMs: 10000 });
  const have = new Set(String(list.out || '').split('\n').map(s => s.trim()).filter(Boolean));

  const images = {};
  for (const [lang, image] of Object.entries(IMAGES)) {
    images[lang] = { image, present: have.has(image) };
  }

  probeCache = {
    available: true,
    reason: '',
    version: 'docker ' + info.out.trim(),
    images,
    at: Date.now(),
  };
  return probeCache;
}

/** 清掉探测缓存（配置改了或 daemon 状态变了之后用）。 */
export function resetDockerCache() {
  probeCache = null;
}

/* ---------------- 路径映射 ---------------- */

/**
 * 把 Windows 路径转成 Docker 能接受的挂载源。
 *
 * `D:\a\b` → `D:/a/b`。正斜杠在两种平台上都能用，
 * 反斜杠在 Docker 的 -v 解析里会被当转义符。
 */
export function toMountPath(p) {
  return path.resolve(p).replace(/\\/g, '/');
}

/* ---------------- 执行 ---------------- */

/**
 * 在容器里跑一条命令。
 *
 * 固定的隔离参数：
 *   --network=none      无出网能力（连 localhost 也不通）
 *   --read-only         根文件系统只读
 *   --tmpfs /tmp        但 /tmp 给一块可写内存盘（很多程序需要）
 *   --memory / --memory-swap  内存硬上限，超了直接 OOM kill
 *   --pids-limit        挡住 fork 炸弹
 *   --cap-drop ALL      丢掉全部 capability
 *   --security-opt no-new-privileges  禁止 setuid 提权
 *
 * @param {object} opts
 * @param {string} opts.image
 * @param {string} opts.workDir   宿主机上的临时目录（挂到容器的 /work）
 * @param {string[]} opts.argv    容器内要执行的命令
 * @param {string} [opts.stdin]
 * @param {number} [opts.timeoutMs]
 * @param {number} [opts.memKb]
 * @param {number} [opts.pidsLimit]
 * @param {number} [opts.maxOutput]
 */
export function dockerRun({
  image,
  workDir,
  argv,
  stdin = '',
  timeoutMs = 8000,
  memKb = 256 * 1024,
  pidsLimit = 64,
  maxOutput = 256 * 1024,
}) {
  const mount = `${toMountPath(workDir)}:/work`;

  /*
   * 容器名要固定下来，超时的时候才能定点 docker kill。
   * --rm 只在进程正常退出时清理，卡死的容器需要显式杀。
   */
  const containerName = 'pyexam-' + Math.random().toString(36).slice(2, 10);

  /*
   * 刻意**不**加 --user：挂载目录属于宿主机当前用户，
   * 换成 nobody 后容器写不进 /work（Python 还要写 __pycache__、gcc 要写 .o），
   * 会以「Permission denied」的形式失败，而报错看着像代码写错了。
   *
   * 不提权靠另外两条：
   *   --cap-drop=ALL 丢掉全部 capability
   *   --security-opt=no-new-privileges 禁止 setuid 提权
   * 容器内是 root 也没有实际能力。
   */
  const args = [
    // -i 必须有：不加的话容器内 stdin 是关闭的，
    // 学生代码里的 input() / scanf() 立刻读到 EOF，
    // 报出来是「ValueError: not enough values to unpack」这类
    // 看着像代码写错了的错，实际是容器没接管道。
    'run', '--rm', '-i',
    '--name', containerName,
    '--network=none',
    '--read-only',
    '--tmpfs', '/tmp:rw,size=64m',
    `--memory=${Math.max(16, Math.round(memKb / 1024))}m`,
    `--memory-swap=${Math.max(16, Math.round(memKb / 1024))}m`,
    `--pids-limit=${pidsLimit}`,
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges',
    '-v', mount,
    '-w', '/work',
    image,
    ...argv,
  ];

  return new Promise(resolve => {
    const started = Date.now();
    let done = false;
    let out = '';
    let err = '';
    let outTruncated = false;
    let errTruncated = false;

    const child = spawn('docker', args, { windowsHide: true });

    const finish = (exit, extra = '', unavailable = false) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({
        out,
        err: err + extra,
        exit,
        ms: Date.now() - started,
        outTruncated,
        errTruncated,
        unavailable,
      });
    };

    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* 已退出 */ }
      // 容器可能还在跑，补一刀（--rm 会在进程退出后清理）
      tryRun('docker', ['kill', containerName], { timeoutMs: 4000 }).catch(() => {});
      finish(124, `\n超过时间限制（${timeoutMs} ms）`);
    }, timeoutMs);

    child.stdout.on('data', d => {
      if (out.length >= maxOutput) { outTruncated = true; return; }
      out += d.toString();
    });
    child.stderr.on('data', d => {
      if (err.length >= maxOutput) { errTruncated = true; return; }
      err += d.toString();
    });

    child.on('error', e => {
      // 连 docker 可执行文件都起不来 —— 探测结果已经不可信
      resetDockerCache();
      finish(126, '\n启动 docker 失败：' + e.message, true);
    });
    child.on('close', code => {
      /*
       * 125 = docker 自己报错（镜像不存在、daemon 掉线、参数非法）。
       * 这类错误说明探测结论可能已经过期：比如 Docker 在服务运行期间被关掉，
       * 缓存里还写着「可用」，于是每次判题都卡在这里。
       * 让缓存失效，下一次判题会重新探测。
       */
      const unavailable = code === 125;
      if (unavailable) {
        resetDockerCache();
      }

      // docker run 的退出码就是容器内进程的退出码；137 = 被 OOM/信号杀死
      const extra = code === 137 ? '\n进程被强制终止（内存超限或超时）' : '';
      finish(code, extra, unavailable);
    });

    child.stdin.on('error', () => { /* 容器提早结束时管道可能已关闭 */ });
    if (stdin) {
      child.stdin.write(stdin);
      child.stdin.end();
    } else {
      child.stdin.end();
    }
  });
}
