/**
 * C / C++ 离线执行线程。
 *
 * 用 YoWASP 的 Clang/LLD（WebAssembly 版）在浏览器里编译，再用一个最小
 * WASI 实现跑产物 —— 全程不联网（首次加载工具链除外）。
 *
 * 为什么不用 `@yowasp/runtime` 的 Application：
 * 那套 API 是为「跑固定工具」设计的（resources + instantiate 两个工厂），
 * 我们只要跑一个已经拿到的 wasm 字节，绕一大圈不如自己实现 WASI。
 *
 * 实现的 syscall 只覆盖判题需要的那几个：
 *   fd_write / fd_read / proc_exit / fd_fdstat_get / clock_time_get / random_get
 * 其余返回 ENOSYS —— 学生代码若用到文件或网络，会得到一个明确的错误，
 * 而不是诡异的崩溃。
 */
/* global self */

let toolchain = null;

const ENOSYS = 52;

/** 编译参数：-fno-exceptions 是必须的，wasm 目标下没有 libc++ 的异常运行时。 */
const COMPILE_ARGS = {
  c: ['clang', '-O1', '-std=c11', '-o', 'a.out.wasm', 'main.c'],
  cpp: ['clang++', '-O1', '-std=c++17', '-fno-exceptions', '-fno-rtti', '-o', 'a.out.wasm', 'main.cpp'],
};

/**
 * 最小 WASI（preview1）。
 *
 * 只实现「读 stdin、写 stdout/stderr、正常退出」。
 * @param {string} stdinText
 * @param {(text:string)=>void} onStdout
 * @param {(text:string)=>void} onStderr
 */
function makeWasi(stdinText, onStdout, onStderr) {
  const dec = new TextDecoder();
  const enc = new TextEncoder();

  let stdinBytes = enc.encode(stdinText || '');
  let stdinPos = 0;
  let exitCode = 0;

  /**
   * 从 wasm 内存里读一组 iovec（每个 iov 是 {buf, len} 两个 u32）。
   * @returns {Uint8Array[]}
   */
  const readIovs = (memory, iovsPtr, iovsLen) => {
    const view = new DataView(memory.buffer);
    const parts = [];
    for (let i = 0; i < iovsLen; i++) {
      const base = iovsPtr + i * 8;
      const buf = view.getUint32(base, true);
      const len = view.getUint32(base + 4, true);
      if (len > 0) parts.push(new Uint8Array(memory.buffer, buf, len));
    }
    return parts;
  };

  const imports = {
    fd_write(fd, iovsPtr, iovsLen, nwrittenPtr) {
      const memory = imports.__memory;
      const parts = readIovs(memory, iovsPtr, iovsLen);
      const total = parts.reduce((n, p) => n + p.length, 0);
      const merged = new Uint8Array(total);
      let off = 0;
      for (const p of parts) {
        merged.set(p, off);
        off += p.length;
      }
      const text = dec.decode(merged);
      if (fd === 1) onStdout(text);
      else if (fd === 2) onStderr(text);

      new DataView(memory.buffer).setUint32(nwrittenPtr, total, true);
      return 0;
    },

    fd_read(fd, iovsPtr, iovsLen, nreadPtr) {
      if (fd !== 0) return ENOSYS;
      const memory = imports.__memory;
      const view = new DataView(memory.buffer);
      let read = 0;

      for (let i = 0; i < iovsLen; i++) {
        const base = iovsPtr + i * 8;
        const buf = view.getUint32(base, true);
        const len = view.getUint32(base + 4, true);
        if (len === 0) continue;

        const avail = Math.max(0, stdinBytes.length - stdinPos);
        const n = Math.min(len, avail);
        if (n > 0) {
          new Uint8Array(memory.buffer, buf, n).set(stdinBytes.subarray(stdinPos, stdinPos + n));
          stdinPos += n;
          read += n;
        }
      }

      view.setUint32(nreadPtr, read, true);
      // read = 0 就是 EOF，scanf 会据此停下
      return 0;
    },

    proc_exit(code) {
      exitCode = code;
      throw { __wasiExit: true, code };
    },

    /* 返回一个「字符设备」的 fdstat，让 libc 认为它是终端而不是普通文件 */
    fd_fdstat_get(fd, statPtr) {
      const memory = imports.__memory;
      const view = new DataView(memory.buffer);
      view.setUint8(statPtr, 2);          // filetype = character_device
      view.setUint16(statPtr + 2, 0, true);
      view.setBigUint64(statPtr + 8, 0n, true);
      view.setBigUint64(statPtr + 16, 0n, true);
      return 0;
    },

    fd_close() { return 0; },
    fd_seek() { return ENOSYS; },
    fd_fdstat_set_flags() { return 0; },

    /*
     * libc++ 启动时会问「有没有预打开的目录」。
     * 返回 ENOENT（8）= 没有，这是合法答复；返回 0 却不写数据会让它读垃圾。
     */
    fd_prestat_get() { return 8; },
    fd_prestat_dir_name() { return 8; },

    /* 学生代码不该读写真实文件，但 stub 要存在，否则实例化直接失败 */
    path_open() { return ENOSYS; },
    fd_filestat_get() { return ENOSYS; },
    fd_readdir() { return ENOSYS; },
    path_filestat_get() { return ENOSYS; },
    sched_yield() { return 0; },

    /* 没有事件源；返回 0 表示「立刻就绪」，避免阻塞等待 */
    poll_oneoff(_inPtr, _outPtr, nsubs, neventsPtr) {
      const memory = imports.__memory;
      new DataView(memory.buffer).setUint32(neventsPtr, nsubs, true);
      return 0;
    },

    clock_time_get(_id, _precision, timePtr) {
      const memory = imports.__memory;
      // 纳秒，用 performance.now 的毫秒换算
      const ns = BigInt(Math.round(performance.now() * 1e6));
      new DataView(memory.buffer).setBigUint64(timePtr, ns, true);
      return 0;
    },

    random_get(bufPtr, bufLen) {
      const memory = imports.__memory;
      const view = new Uint8Array(memory.buffer, bufPtr, bufLen);
      crypto.getRandomValues(view);
      return 0;
    },

    environ_sizes_get(countPtr, sizePtr) {
      const memory = imports.__memory;
      const view = new DataView(memory.buffer);
      view.setUint32(countPtr, 0, true);
      view.setUint32(sizePtr, 0, true);
      return 0;
    },

    environ_get() { return 0; },

    args_sizes_get(countPtr, sizePtr) {
      const memory = imports.__memory;
      const view = new DataView(memory.buffer);
      view.setUint32(countPtr, 1, true);
      // argv[0] = "a\0"，两个字节
      view.setUint32(sizePtr, 2, true);
      return 0;
    },

    /* argv[0] = "a"，只需要把字符串写进去 */
    args_get(argvPtr, argvBufPtr) {
      const memory = imports.__memory;
      const view = new DataView(memory.buffer);
      view.setUint32(argvPtr, argvBufPtr, true);
      new Uint8Array(memory.buffer, argvBufPtr, 2).set(enc.encode('a\0'));
      return 0;
    },

    __memory: null,
  };

  return { imports, getExitCode: () => exitCode };
}

/**
 * 跑一个 wasm 字节，返回 { out, err, exit }。
 *
 * @param {Uint8Array} bytes
 * @param {string} stdinText
 * @param {number} timeoutMs
 */
async function executeWasm(bytes, stdinText, timeoutMs) {
  let out = '';
  let err = '';

  const wasi = makeWasi(stdinText, t => { out += t; }, t => { err += t; });
  const imports = wasi.imports;

  const module = await WebAssembly.compile(bytes);
  const instance = await WebAssembly.instantiate(module, {
    wasi_snapshot_preview1: imports,
  });
  imports.__memory = instance.exports.memory;

  let exit = 0;
  const started = performance.now();

  try {
    if (typeof instance.exports._start === 'function') {
      instance.exports._start();
    } else if (typeof instance.exports.main === 'function') {
      instance.exports.main();
    }
  } catch (e) {
    if (e && e.__wasiExit) exit = e.code;
    else {
      exit = 1;
      err += String(e && e.message ? e.message : e) + '\n';
    }
  }

  const ms = Math.round(performance.now() - started);

  // 超时判断放在事后：wasm 是同步执行的，主线程里没法中途打断，
  // 由 worker 统一终止才靠谱（见 onmessage 的 watchdog）
  if (ms > timeoutMs) {
    return { out: '', err: '运行超时', exit: 124, ms };
  }

  return { out, err, exit, ms };
}

self.onmessage = async event => {
  const data = event.data || {};

  if (data.action === 'init') {
    try {
      // 工具链 100 MB，首次加载慢，之后由浏览器缓存
      toolchain = await import('/vendor/yowasp-clang/bundle.js');
      self.postMessage({ type: 'ready' });
    } catch (e) {
      self.postMessage({ type: 'error', message: '工具链加载失败：' + (e && e.message ? e.message : e) });
    }
    return;
  }

  if (data.action !== 'run') return;

  const { id, code, stdin = '', language = 'c', timeoutMs = 10000 } = data;

  try {
    if (!toolchain) throw new Error('工具链尚未就绪');

    const isCpp = language === 'cpp';
    const fileName = isCpp ? 'main.cpp' : 'main.c';
    const args = COMPILE_ARGS[isCpp ? 'cpp' : 'c'];

    let compileErr = '';
    let files;

    /* 上一次上报的百分比，避免每 200 KB 就刷一次主线程 */
    let lastPct = -1;

    try {
      files = await toolchain.runClang(args, { [fileName]: code }, {
        stderr: bytes => {
          // stderr 回调给的是字节数组，要自己解
          try {
            compileErr += new TextDecoder().decode(new Uint8Array(bytes));
          } catch { /* 忽略 */ }
        },

        /*
         * 工具链下载进度。
         *
         * 只在**首次**触发 —— 之后浏览器缓存命中，一上来就是 100%。
         * 100 MB 不显示进度的话，学生只会看到一个卡住不动的界面，
         * 十几秒后可能就直接刷新掉了。
         */
        fetchProgress: ev => {
          const total = Number(ev && ev.totalLength) || 0;
          const done = Number(ev && ev.doneLength) || 0;
          if (!total) return;

          const pct = Math.min(100, Math.round((done / total) * 100));
          if (pct === lastPct) return;
          lastPct = pct;

          self.postMessage({ type: 'progress', done, total, pct });
        },
      });
    } catch (e) {
      // 编译失败会抛 Exit，退出码 1
      const msg = compileErr.trim() || String(e && e.message ? e.message : e);
      self.postMessage({
        type: 'result',
        id,
        result: { out: '', err: msg, exit: 1, compileError: true, ms: 0 },
      });
      return;
    }

    const artifact = files['a.out.wasm'];
    if (!artifact) {
      throw new Error('编译没有产出可执行文件');
    }

    const result = await executeWasm(artifact, stdin, timeoutMs);
    self.postMessage({ type: 'result', id, result });
  } catch (e) {
    self.postMessage({
      type: 'result',
      id,
      result: { out: '', err: String(e && e.message ? e.message : e), exit: 1, ms: 0 },
    });
  }
};
