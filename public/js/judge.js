/**
 * 判题编排：优先服务端（真 Python、结果可信），不可用时回退浏览器内 Pyodide。
 *
 * 回退不是摆设：静态题库自带全部测试点，所以断网时仍能完整判题，
 * 只是执行速度与内存受浏览器限制。
 */
import * as api from './api.js';
import { state } from './state.js';
import { createClangRunner } from './runner.js';

/**
 * C / C++ 的浏览器内执行器（单例）。
 *
 * 惰性创建：只有真的跑 C 题时才去拉 100 MB 工具链，
 * 纯 Python 的学生一辈子都不会触发这次下载。
 */
let clangRunner = null;

/**
 * 工具链状态回调，由 main.js 注册后接上 UI。
 *
 * 收到的事件：
 *   { phase: 'start' }                          开始下载
 *   { phase: 'progress', pct, done, total }     下载中
 *   { phase: 'ready' }                          就绪
 *   { phase: 'error', message }                 失败
 */
let clangStateHandler = null;

export function setClangStateHandler(fn) {
  clangStateHandler = fn;
}

const emitClang = info => { if (clangStateHandler) clangStateHandler(info); };

function getClangRunner() {
  if (!clangRunner) {
    clangRunner = createClangRunner({
      onStatus: (text, kind) => {
        console.info(`[clang] ${text}${kind ? ' (' + kind + ')' : ''}`);

        /*
         * busy → 开始加载；ok → 就绪。
         *
         * 之前只处理了 busy，没处理 ok —— 结果进度条一旦出现就再也不消失。
         * 缓存命中时不会有任何 fetchProgress 事件，全靠这两个状态
         * 把「加载中」和「已就绪」标出来。
         */
        if (kind === 'busy') emitClang({ phase: 'start' });
        else if (kind === 'ok') emitClang({ phase: 'ready' });
      },
      onProgress: info => emitClang({ phase: 'progress', ...info }),
    });
  }
  return clangRunner;
}

/** 当前是否正在加载工具链 —— 用来在加载期间置灰判题按钮。 */
export function isClangLoading() {
  return !!(clangRunner && !clangRunner.ready);
}

/**
 * 判题状态的中文名。
 *
 * 面向学生，一律用中文。AC 译作「通过」而不是「正确」——
 * 判题比的是输出是否匹配，不判断解法对不对。
 */
export const STATUS_TEXT = {
  AC: '通过',
  WA: '答案错误',
  TLE: '运行超时',
  MLE: '内存超限',
  CE: '编译错误',
  RE: '运行错误',
};

/** 结果状态对应的说明，鼠标悬停时用。 */
export const STATUS_HINT = {
  AC: '输出与期望完全一致',
  WA: '输出和期望不一样',
  TLE: '运行时间超过限制',
  MLE: '运行内存超过限制',
  CE: '编译没通过，看下方的编译器报错',
  RE: '程序运行时报错，看 stderr',
};

/** 与后端 judge.js 的 normalize 保持一致：统一换行、去行尾空白、忽略末尾空行。 */
export function normalize(text) {
  return String(text ?? '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map(line => line.replace(/[ \t]+$/, ''))
    .join('\n')
    .replace(/\n+$/, '');
}

/**
 * 从报错信息里取出出错行号，用于在编辑器里标红。
 *
 * Python：traceback 里的 `/tmp/pyexam-xxxx/main.py` 或 `main.py`，
 * 中间部分必须允许任意前缀，只锚定结尾的 main.py。
 * C/C++：gcc / clang 的 `main.cpp:12:5: error: ...`（可有目录前缀，Windows 盘符也带冒号）。
 * 只匹配 `error:`，`warning:` 不标红。取不到返回 0。
 */
export function extractErrorLine(stderr) {
  const text = String(stderr || '');
  const py = /File "[^"]*main\.py", line (\d+)/.exec(text);
  if (py) return Number(py[1]);
  const cc = /(?:^|[\r\n])[^\r\n]*\bmain\.(?:c|cc|cpp|cxx):(\d+)(?::\d+)?:\s*(?:fatal\s+)?error:/.exec(text);
  return cc ? Number(cc[1]) : 0;
}

/**
 * 试运行一次：先服务端，失败退回浏览器内。
 * @param {string} [language] 当前编辑器选的语言，必须一路带到服务端
 */
export async function runOnce(code, stdin, runner, language = 'python', examMode = false) {
  if (state.serverOnline || (language !== 'python' && state.serverReachable)) {
    try {
      const result = await api.runCode(code, stdin, language);
      return { ...result, source: 'server' };
    } catch (err) {
      if (examMode || (err.status && err.status !== 503)) throw err;
      console.warn('[judge] 服务端试运行失败，回退浏览器内执行：', err.message);
    }
  }
  if (examMode) throw new Error('考试模式下必须连接判题服务');
  // C/C++ 换 Clang 的 wasm 版；Python 用原来的 Pyodide
  const activeRunner = language === 'python' ? runner : getClangRunner();
  const result = await activeRunner.run(code, stdin, language);
  return { ...result, source: 'browser' };
}

/**
 * 完整判题。
 * @param {string} code
 * @param {object} question
 * @param {object} runner  createRunner() 的返回值，本地判题时才用到
 * @param {(info:{index:number,total:number,status?:string})=>void} onProgress
 * @param {string} [language] 当前编辑器选的语言
 * @param {boolean} [examMode] 卷子/考试模式（不返回用例详情）
 * @param {string} [assignmentId] 作业上下文；带上它，服务端会把结果记进作业而不是练习历史
 */
export async function judgeQuestion(code, question, runner, onProgress, language = 'python', examMode = false, assignmentId = '', signal) {
  if (state.serverOnline || (language !== 'python' && state.serverReachable)) {
    const progressId = onProgress && globalThis.crypto?.getRandomValues
      ? Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
      : undefined;
    let finished = false;
    let timer;
    const poll = async () => {
      try {
        const progress = await api.getJudgeProgress(progressId);
        if (!finished) onProgress(progress);
      } catch { /* 任务尚未入队或已完成时进度接口返回 404 */ }
      if (!finished) timer = setTimeout(poll, 450);
    };
    if (progressId) timer = setTimeout(poll, 200);
    try {
      const count = question.testCount ?? question.tests?.length ?? 0;
      const timeoutMs = Math.max(60000, 30000 + count * 5000);
      const result = await api.judgeCode(code, question.id, language, examMode, {
      progressId, timeoutMs, assignmentId, signal,
    });
      return { ...result, source: 'server' };
    } catch (err) {
      if (signal?.aborted || examMode || err.data?.code === 'JUDGE_QUEUE_TIMEOUT' || (err.status && err.status !== 503)) throw err;
      console.warn('[judge] 服务端判题失败，回退浏览器内样例自测：', err.message);
    } finally {
      finished = true;
      clearTimeout(timer);
    }
  }

  if (examMode) throw new Error('考试模式下必须连接判题服务');
  const activeRunner = language === 'python' ? runner : getClangRunner();

  const tests = typeof question.sampleInput === 'string' && typeof question.sampleOutput === 'string'
    ? [{ input: question.sampleInput, expected: question.sampleOutput }]
    : [];
  if (!tests.length) throw new Error('题库缺少测试数据，且服务端不可用，无法判题');

  const cases = [];
  let firstRun = null;

  for (let i = 0; i < tests.length; i++) {
    signal?.throwIfAborted();
    const { input, expected } = tests[i];
    if (onProgress) onProgress({ index: i + 1, total: tests.length });

    const result = await activeRunner.run(code, input, language);
    signal?.throwIfAborted();
    if (!firstRun) firstRun = result;

    const passed = result.exit === 0 && normalize(result.out) === normalize(expected);
    cases.push({
      index: i + 1,
      passed,
      exit: result.exit,
      ms: result.ms,
      status: passed ? 'AC' : result.exit === 124 ? 'TLE' : result.exit !== 0 ? 'RE' : 'WA',
      stdout: String(result.out).slice(0, 400),
      stderr: String(result.err).slice(0, 400),
    });

    if (onProgress) onProgress({ index: i + 1, total: tests.length, status: cases[cases.length - 1].status });
    if (result.exit === 124) break;
  }

  const passed = cases.filter(c => c.passed).length;
  return {
    passed,
    total: tests.length,
    score: 0,
    sampleOnly: true,
    all: passed === tests.length,
    cases,
    firstRun: firstRun ?? { out: '', err: '', exit: 0, ms: 0 },
    source: 'browser',
  };
}
