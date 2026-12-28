/**
 * Pyodide 执行线程（离线兜底）。
 *
 * 从本地内置运行时加载解释器并执行用户代码，把 stdout/stderr/exit 回传给主线程。
 * 独立成文件而不是 Blob：便于在 DevTools 里直接调试，
 * 也能被服务器正常缓存。
 */
/* global importScripts, loadPyodide */

/** 本地内置的 Pyodide 运行时：与当前 worker 同源，兼容反代前缀，无须访问外网 CDN。 */
const PYODIDE_BASE = new URL('../vendor/pyodide/0.28.3/', self.location.href).href;

let pyodide = null;

/** 在 Python 侧包一层：重定向标准流、捕获异常、返回 (out, err, exit)。 */
const RUNNER = [
  'import sys,io,traceback,contextlib',
  'ide_output=io.StringIO()',
  'ide_error=io.StringIO()',
  'ide_old_stdin=sys.stdin',
  'sys.stdin=io.StringIO(IDE_STDIN)',
  'ide_code=0',
  'try:',
  '    with contextlib.redirect_stdout(ide_output), contextlib.redirect_stderr(ide_error):',
  '        exec(compile(IDE_SOURCE,"main.py","exec"),{"__name__":"__main__"})',
  'except SystemExit as e:',
  '    ide_code = e.code if isinstance(e.code,int) else 1',
  'except BaseException:',
  '    ide_code=1',
  '    with contextlib.redirect_stderr(ide_error):',
  '        traceback.print_exc()',
  'finally:',
  '    sys.stdin=ide_old_stdin',
  '(ide_output.getvalue(), ide_error.getvalue(), ide_code)',
].join('\n');

self.onmessage = async event => {
  const data = event.data || {};

  if (data.action === 'init') {
    try {
      importScripts(PYODIDE_BASE + 'pyodide.js');
      pyodide = await self.loadPyodide({ indexURL: PYODIDE_BASE });
      self.postMessage({ action: 'ready' });
    } catch (err) {
      self.postMessage({ action: 'initfail', error: String(err && err.message || err) });
    }
    return;
  }

  if (data.action === 'run') {
    if (!pyodide) {
      self.postMessage({ action: 'result', id: data.id, out: '', err: 'Python 未初始化', exit: 1, ms: 0 });
      return;
    }
    const started = performance.now();
    try {
      pyodide.globals.set('IDE_SOURCE', data.code);
      pyodide.globals.set('IDE_STDIN', data.stdin ?? '');
      const proxy = pyodide.runPython(RUNNER);
      const [out, err, exit] = proxy.toJs();
      proxy.destroy();
      self.postMessage({
        action: 'result',
        id: data.id,
        out: String(out),
        err: String(err),
        exit: Number(exit) || 0,
        ms: Math.round(performance.now() - started),
      });
    } catch (err) {
      self.postMessage({
        action: 'result',
        id: data.id,
        out: '',
        err: String(err && err.message || err),
        exit: 1,
        ms: Math.round(performance.now() - started),
      });
    }
  }
};
