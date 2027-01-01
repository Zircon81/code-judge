/**
 * 浏览器内 Python 执行器（离线兜底）。
 *
 * 只在后端不可用或不想依赖后端时启用。
 * 直接加载项目内置的 Pyodide 运行时（public/vendor/pyodide/0.28.3/），不依赖外网 CDN。
 */
import { CONFIG } from './config.js';

export function createRunner({ onStatus } = {}) {
  let worker = null;
  let ready = false;
  let loading = null;
  let seq = 0;
  const pending = new Map();

  const notify = (text, kind) => { if (onStatus) onStatus(text, kind); };

  function dispose() {
    if (worker) worker.terminate();
    worker = null;
    ready = false;
    loading = null;
    for (const [, job] of pending) clearTimeout(job.timer);
    pending.clear();
  }

  async function ensure() {
    if (ready && worker) return;
    if (loading) return loading;

    const task = new Promise((resolve, reject) => {
      let settled = false;
      const fail = message => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        dispose();
        notify('环境受限', 'bad');
        reject(new Error(message));
      };
      const timer = setTimeout(
        () => fail('解释器加载超时：请确认服务器上的内置 Python 运行时可用，或稍后重试。'),
        30000
      );

      notify('正在加载 Python…', 'busy');
      try {
        worker = new Worker('worker/pyodide-worker.js');
        worker.onmessage = event => {
          const d = event.data || {};
          if (d.action === 'ready' && !settled) {
            settled = true;
            clearTimeout(timer);
            ready = true;
            notify('Python 已就绪（浏览器内）', 'ok');
            resolve();
          } else if (d.action === 'initfail') {
            fail('Python 加载失败：' + d.error);
          } else if (d.action === 'result') {
            const job = pending.get(d.id);
            if (job) {
              pending.delete(d.id);
              clearTimeout(job.timer);
              job.resolve(d);
            }
          }
        };
        worker.onerror = () => fail('浏览器禁止 Web Worker 或外部脚本加载。');
        worker.postMessage({ action: 'init' });
      } catch (err) {
        fail('创建运行环境失败：' + (err && err.message || err));
      }
    });

    loading = task;
    /*
     * 失败后必须复位 loading，否则会永远停在 rejected Promise 上 ——
     * 后续每次运行都直接复用这次失败，必须刷新页面才能重试。
     * 与 C/C++ 加载器同样在 then 里按引用清理，兼容构造 Worker 时同步抛错的情形。
     */
    const clear = () => { if (loading === task) loading = null; };
    task.then(clear, clear);
    return task;
  }

  async function run(code, stdin) {
    await ensure();
    const id = ++seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        dispose();
        resolve({
          out: '',
          err: '运行超时：执行超过 ' + Math.round(CONFIG.timeoutMs / 1000) + ' 秒',
          exit: 124,
          ms: CONFIG.timeoutMs,
        });
      }, CONFIG.timeoutMs);

      pending.set(id, { resolve, reject, timer });
      try {
        worker.postMessage({ action: 'run', id, code, stdin });
      } catch (err) {
        clearTimeout(timer);
        pending.delete(id);
        reject(err);
      }
    });
  }

  return { ensure, run, dispose, get ready() { return ready; } };
}

/**
 * 浏览器内 C / C++ 执行器（离线兜底）。
 *
 * 和 Python 那套的区别：
 *   · Python 用 Pyodide（解释器），这里用 Clang/LLD 的 wasm 版（编译器）
 *   · 先编译成 wasm，再用最小 WASI 跑产物
 *   · 工具链 100 MB，首次加载明显比 Pyodide 慢，之后走浏览器缓存
 *
 * 接口和 createRunner 保持一致（run(code, stdin)），
 * 多一个 language 参数区分 c / cpp —— 调用方不需要知道内部换了个 worker。
 *
 * C++ 编译时强制 -fno-exceptions：wasm 目标下没有 libc++ 的异常运行时，
 * 不关掉根本链接不起来。代价是 vector::at 越界不再是异常而是直接中止。
 */
export function createClangRunner({ onStatus, onProgress } = {}) {
  let worker = null;
  let ready = false;
  let loading = null;
  let seq = 0;
  const pending = new Map();

  const notify = (text, kind) => { if (onStatus) onStatus(text, kind); };

  /**
   * 工具链下载进度。
   *
   * 只在首次下载时上报；之后浏览器缓存命中，不会有任何进度事件。
   * 调用方要能处理「一次都没收到」的情况，别指望它会走完 0 → 100。
   */
  const notifyProgress = info => { if (onProgress) onProgress(info); };

  function dispose() {
    if (worker) worker.terminate();
    worker = null;
    ready = false;
    loading = null;
    for (const [, job] of pending) clearTimeout(job.timer);
    pending.clear();
  }

  async function ensure() {
    if (ready && worker) return;
    if (loading) return loading;

    const loadTask = new Promise((resolve, reject) => {
      let settled = false;
      let timer = null;

      /*
       * 加载失败（下载中断、超时、worker 起不来）必须复位状态并终止旧 worker。
       * 之前 loading 永远停在 rejected Promise 上：之后每次运行都直接复用同一失败结果，
       * 必须刷新整个页面才能重试。
       */
      const abortLoad = error => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        const dead = worker;
        worker = null;
        ready = false;
        try { dead?.terminate(); } catch { /* 忽略 */ }
        reject(error);
      };

      try {
        // module 类型：worker 里要用 import()，普通 worker 不支持
        worker = new Worker('worker/clang-worker.js', { type: 'module' });
      } catch (err) {
        abortLoad(err);
        return;
      }

      timer = setTimeout(() => {
        abortLoad(new Error('C/C++ 工具链加载超时（首次需要下载约 100 MB）'));
      }, 180000);

      worker.onmessage = event => {
        if (settled) return;
        const data = event.data || {};

        if (data.type === 'ready') {
          settled = true;
          clearTimeout(timer);
          ready = true;
          notify('C/C++ 工具链已就绪', 'ok');
          resolve();
          return;
        }

        if (data.type === 'error') {
          abortLoad(new Error(data.message || '工具链加载失败'));
          return;
        }

        if (data.type === 'progress') {
          notifyProgress({ done: data.done, total: data.total, pct: data.pct });
          return;
        }

        if (data.type === 'result') {
          const job = pending.get(data.id);
          if (!job) return;
          clearTimeout(job.timer);
          pending.delete(data.id);
          job.resolve(data.result);
        }
      };

      worker.onerror = err => {
        abortLoad(new Error('C/C++ 执行线程出错：' + ((err && err.message) || '未知')));
      };

      notify('正在加载 C/C++ 工具链（首次约 100 MB）…', 'busy');
      try { worker.postMessage({ action: 'init' }); } catch (err) { abortLoad(err); }
    });

    loading = loadTask;
    const clear = () => { if (loading === loadTask) loading = null; };
    loadTask.then(clear, clear);
    return loadTask;
  }

  /**
   * 跑一段 C / C++ 代码。
   *
   * @param {string} code
   * @param {string} stdin
   * @param {'c'|'cpp'} [language]
   */
  async function run(code, stdin, language = 'c') {
    await ensure();
    const id = ++seq;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        dispose();
        resolve({
          out: '',
          err: '运行超时：执行超过 ' + Math.round(CONFIG.timeoutMs / 1000) + ' 秒',
          exit: 124,
          ms: CONFIG.timeoutMs,
        });
      }, CONFIG.timeoutMs);

      pending.set(id, { resolve, reject, timer });
      try {
        worker.postMessage({
          action: 'run',
          id,
          code,
          stdin,
          language: language === 'cpp' ? 'cpp' : 'c',
          timeoutMs: CONFIG.timeoutMs,
        });
      } catch (err) {
        clearTimeout(timer);
        pending.delete(id);
        reject(err);
      }
    });
  }

  return { ensure, run, dispose, get ready() { return ready; } };
}
