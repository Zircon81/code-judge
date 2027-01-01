import {checkOutput,scoreTests,defaultGroups} from './pro-judge.js';
/**
 * 服务端 Python 执行器。
 *
 * 设计取舍：这是本地教学工具，不做容器级沙箱（Windows 上没有轻量可靠方案）。
 * 防护只做三件事：超时强杀、输出截断、临时目录隔离。
 * 公网部署必须换成容器，README 里已写明。
 */
import { spawn } from 'node:child_process';
import { PYTHON_TARGET, normalizePythonTarget, resolvePythonTarget } from './python-target.js';
import { pythonSandboxEnv } from './runtime.js';

export { PYTHON_TARGET, normalizePythonTarget, resolvePythonTarget };
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LIMITS } from './limits.js';
import { JUDGE } from './config.js';
import { expandTest } from './tests-gen.js';

const OUTPUT_LIMIT = LIMITS.outputChars; // 超出即截断并判为超限

/**
 * 内存上限（KB）。超过判 MLE。
 * 256 MB 足够 60 道教学题的任意解法，又能挡住「开个巨大的数组」这种。
 * 取不到内存数据时（memKb 为 null）不做判定，避免误杀。
 */

/** sandbox.py：在学生代码前加一层 audit hook，挡住进程执行与越界文件访问。 */
const SANDBOX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'sandbox.py');

let pythonCmd = null;

/** 跑一个命令并收输出，永不抛错。 */
function tryRun(cmd, args) {
  return new Promise(resolve => {
    let child;
    try {
      child = spawn(cmd, args, { windowsHide: true });
    } catch {
      resolve(null);
      return;
    }
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    child.on('error', () => resolve(null));
    child.on('close', code => resolve(code === 0 ? out.trim() : null));
  });
}

/**
 * 用系统工具把命令名解析成绝对路径。
 *
 * 为什么不直接 spawn('python')：服务进程的 PATH 不一定和用户终端一样。
 * 从快捷方式、任务计划、或者别的启动器拉起来的进程，环境变量常常是旧的，
 * 于是「命令行里 python 好好的，服务里就是 ENOENT」。
 * 解析成绝对路径后就不再依赖 PATH。
 */
async function whichCmd(cmd) {
  const finder = process.platform === 'win32' ? 'where' : 'which';
  const out = await tryRun(finder, [cmd]);
  if (!out) return null;

  // where 可能返回多行（比如 Python 装了正式版又留了 Store 存根，或 .cmd 包装器与 .exe 并存），
  // 优先取真实 .exe，避免 Windows 上直接 spawn .cmd/.bat 触发 EINVAL。
  const found = [];
  for (const line of out.split(/\r?\n/).map(l => l.trim()).filter(Boolean)) {
    try {
      if (existsSync(line)) found.push(line);
    } catch { /* 继续试下一个 */ }
  }
  return found.find(line => /\.exe$/i.test(line)) || found[0] || null;
}

/** 从 `Python 主.次.修订` 这类输出中解析版本号。 */
export function pythonVersionFromText(text) {
  const m = /Python\s+(\d+)\.(\d+)(?:\.(\d+))?/i.exec(String(text || ''));
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3] || 0), key: `${m[1]}.${m[2]}` };
}

/**
 * 在候选解释器中选出判题解释器：优先统一目标版本（PYTHON_TARGET），
 * 没有时再按版本号从高到低回退，避免机器上留有更高版本时静默偏离统一基线。
 */
export function pickPreferredPython(candidates) {
  const valid = (candidates || []).filter(item => item && item.cmd && item.version);
  if (!valid.length) return null;
  return [...valid].sort((a, b) => {
    const va = pythonVersionFromText(a.version);
    const vb = pythonVersionFromText(b.version);
    const ta = va && va.key === PYTHON_TARGET ? 1 : 0;
    const tb = vb && vb.key === PYTHON_TARGET ? 1 : 0;
    if (ta !== tb) return tb - ta;
    const na = va ? va.major * 1e6 + va.minor * 1e3 + va.patch : 0;
    const nb = vb ? vb.major * 1e6 + vb.minor * 1e3 + vb.patch : 0;
    return nb - na || String(b.cmd).localeCompare(String(a.cmd));
  })[0];
}

/** 从解释器路径提取常见安装目录的版本数字（Python312 → 312，Python39 → 39）。 */
function pythonVersionOf(exe) {
  const full = /(?:^|[\\/])Python(\d+)[\\/][^\\/]+$/i.exec(String(exe || ''));
  if (full) return Number(full[1]) || 0;
  const dir = /^Python(\d+)$/i.exec(path.basename(path.dirname(String(exe || ''))));
  return dir ? Number(dir[1]) || 0 : 0;
}

/**
 * 按版本号数值从新到旧排序 Python 解释器路径。
 * 不能直接按字符串排序：字典序下 Python39 会排在 Python312 前面，机器上装了多个版本时会挑到旧解释器。
 */
export function orderPythonPaths(found) {
  return [...(found || [])].sort((a, b) =>
    pythonVersionOf(b) - pythonVersionOf(a) || String(b).localeCompare(String(a)));
}

/** 常见安装位置兜底：PATH 被裁掉时还能找到。 */
function commonPythonPaths() {
  if (process.platform !== 'win32') return [];

  const roots = [
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'Python'),
    process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Python'),
    process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'], 'Python'),
    'C:\\Python',
  ].filter(Boolean);

  const found = [];
  for (const root of roots) {
    try {
      if (!existsSync(root)) continue;
      for (const dir of readdirSync(root)) {
        // Python314 / Python313 / Python312 / Python39 …
        if (!/^Python3\d+$/i.test(dir)) continue;
        const exe = path.join(root, dir, 'python.exe');
        if (existsSync(exe)) found.push(exe);
      }
    } catch { /* 目录不可读就跳过 */ }
  }

  return orderPythonPaths(found);
}

/**
 * 探测可用的 Python 解释器，结果缓存。
 *
 * 返回的 cmd 优先是**绝对路径**，只有在解析失败时才退回命令名。
 */
export async function detectPython() {
  if (pythonCmd) return pythonCmd;

  const candidates = [];
  const seen = new Set();
  const add = async (cmd, source) => {
    if (!cmd) return;
    const key = process.platform === 'win32' ? String(cmd).toLowerCase() : String(cmd);
    if (seen.has(key)) return;
    seen.add(key);
    const version = await tryRun(cmd, ['--version']);
    if (version) candidates.push({ cmd, version, source });
  };

  // ⓪ 显式指定优先（部署方可用 PYEXAM_PYTHON 固定解释器）
  const override = String(process.env.PYEXAM_PYTHON || '').trim();
  if (override) {
    const resolved = path.isAbsolute(override) || /[\\/]/.test(override)
      ? override
      : await whichCmd(override);
    await add(resolved || override, 'env');
    if (candidates.length) {
      pythonCmd = candidates[0];
      return pythonCmd;
    }
  }

  // ① 常见安装位置 + PATH；统一按目标版本 PYTHON_TARGET 优先，再按版本降序
  for (const exe of commonPythonPaths()) await add(exe, 'common-path');
  for (const name of ['python', 'python3', 'py']) await add(await whichCmd(name), 'which');
  const best = pickPreferredPython(candidates);
  if (best) {
    pythonCmd = best;
    return pythonCmd;
  }

  // ② 最后才用裸命令名试试（POSIX 上通常没问题）
  for (const name of ['python3', 'python', 'py']) {
    const version = await tryRun(name, ['--version']);
    if (version) {
      pythonCmd = { cmd: name, version, source: 'path' };
      return pythonCmd;
    }
  }

  return null;
}

/**
 * 运行一段 Python 代码。
 * @returns {Promise<{out:string,err:string,exit:number,ms:number,truncated?:boolean}>}
 */
export async function runPython(code, stdin, { timeoutMs = LIMITS.timeoutMs } = {}) {
  const py = await detectPython();
  if (!py) {
    return {
      out: '',
      err: '服务端找不到 Python 解释器。\n'
        + '常见原因：Python 没安装，或安装时没勾选「Add Python to PATH」。\n'
        + '处理：确认命令行里 `python --version` 能输出版本号，然后重启本服务。\n'
        + '（本服务会按常见安装位置自动查找，所以装好之后通常不需要改配置。）',
      exit: 127,
      ms: 0,
    };
  }

  const dir = await mkdtemp(path.join(tmpdir(), 'pyexam-'));
  const file = path.join(dir, 'main.py');
  await writeFile(file, code, 'utf8');

  const started = Date.now();
  return new Promise(resolve => {
    let out = '';
    let err = '';
    let truncated = false;
    let finished = false;

    // -I 隔离：忽略 PYTHONPATH 与用户 site-packages，减少环境干扰。
    // -X utf8 让 stdout/stderr 强制走 UTF-8：Windows 上默认是 GBK，
    // 沙箱抛出的中文错误信息传回来会变成乱码。
    // 注意 -I 隐含 -E（忽略所有 PYTHON* 环境变量），所以不能用 PYTHONIOENCODING 达成同样效果。
    const child = spawn(py.cmd, ['-I', '-X', 'utf8', SANDBOX, file], {
      cwd: dir,
      windowsHide: true,
      env: pythonSandboxEnv(dir),
    });

    const finish = (exit, extraErr = '') => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      rm(dir, { recursive: true, force: true }).catch(() => {});

      // 沙箱在 stderr 末尾追加一行内存峰值，这里摘出来并把它从错误信息里去掉，
      // 否则学生会在报错末尾看到一串莫名其妙的标记。
      let memKb = null;
      const memMatch = /__PYEXAM_MEM_KB__:(\d+)/.exec(err);
      let cleanErr = err;
      if (memMatch) {
        memKb = Number(memMatch[1]);
        // Windows 的换行是 \r\n，只剥 \n 会留下一串孤零零的 \r
        cleanErr = err
          .replace(/\r?\n?__PYEXAM_MEM_KB__:\d+\r?\n?/g, '')
          .replace(/[\r\n]+$/, '');
      }

      resolve({
        out,
        err: truncated ? cleanErr + '\n[输出超过 1 MiB，已截断]' : cleanErr + extraErr,
        exit,
        ms: Date.now() - started,
        memKb,
        truncated,
      });
    };

    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      finish(124, '\n运行超时：单次执行超过 ' + Math.round(timeoutMs / 1000) + ' 秒');
    }, timeoutMs);

    const collect = (target, chunk) => {
      if (target.length >= OUTPUT_LIMIT) { truncated = true; return target; }
      const next = target + chunk;
      if (next.length > OUTPUT_LIMIT) { truncated = true; return next.slice(0, OUTPUT_LIMIT); }
      return next;
    };

    child.stdout.on('data', d => { out = collect(out, d.toString()); });
    child.stderr.on('data', d => { err = collect(err, d.toString()); });

    // 探测阶段都可能成功，真到启动时仍失败（磁盘被动过、被安全软件隔离）。
    // 报原始 message 的话学生只会看到 "spawn python ENOENT"，不知道该怎么办。
    child.on('error', e => {
      const hint = e.code === 'ENOENT'
        ? `找不到解释器 ${py.cmd}。它可能在服务启动之后被移动或卸载了，重启服务会重新探测。`
        : `启动解释器失败：${e.message}`;
      finish(126, '\n' + hint);
    });
    child.on('close', code => finish(code === null ? 1 : code));

    child.stdin.on('error', () => {});
    child.stdin.end(stdin ?? '', 'utf8');
  });
}

/**
 * 预热 Python 解释器：启动时跑一次空脚本。
 *
 * 首次拉起解释器、加载 sandbox.py 与标准库在慢机器或带实时扫描的 Windows 上
 * 可能超过单个测试点的时限，表现为「第一条提交莫名超时，之后正常」。
 * 把这次冷启动成本移到服务启动阶段。
 */
export async function warmPython() {
  if (!(await detectPython())) return false;
  const r = await runPython('pass\n', '', { timeoutMs: JUDGE.warmTimeoutMs });
  return r.exit === 0;
}

/** 归一化比较：统一换行、去掉行尾空白、忽略末尾空行。 */
export function normalize(text) {
  return String(text ?? '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map(line => line.replace(/[ \t]+$/, ''))
    .join('\n')
    .replace(/\n+$/, '');
}

/**
 * 判题：逐个测试点运行，首个超时立即停止。
 *
 * 编译型语言（C/C++）走「编译一次、跑多遍」：prepare 里完成编译，
 * 之后每个测试点执行同一个产物。若每个用例都重编译，4 个用例光编译就要几秒。
 *
 * @returns {Promise<{passed,total,score,all,cases,firstRun,language,compileError?,compileMs?}>}
 */
export async function judge(code, tests, {
  score = 0, timeoutMs = LIMITS.timeoutMs, memKb = LIMITS.memKb,
  language = 'python', onCase, onProgress, publicSample, dockerOnly=false, signal, showAll=false,
} = {}) {
  const { prepare, normalizeLanguage } = await import('./runtime.js');
  const langId = normalizeLanguage(language);
  /* 未配置子任务的旧题/旧快照按测试点顺序自动套用 40% 基础档 + 60% 完整档 */
  const scoredTests = defaultGroups(tests);

  signal?.throwIfAborted();
  onProgress?.({ phase: langId === 'python' ? 'preparing' : 'compiling' });
  const prepared = await prepare(langId, code, { timeoutMs, dockerOnly });
  const customCheckers=new Map();
  async function evaluateOutput(test,input,actual){
    if(test.checker?.mode!=='custom')return checkOutput(actual,test,normalize);
    const code=test.checker.code;
    if(!customCheckers.has(code))customCheckers.set(code,await prepare('python',code,{timeoutMs:JUDGE.checkerTimeoutMs,dockerOnly:true}));
    const checker=customCheckers.get(code);
    const verdict=await checker.run(JSON.stringify({input,expected:test.expected,actual}),{timeoutMs:JUDGE.checkerTimeoutMs,memKb:JUDGE.checkerMemKb});
    const answer=normalize(verdict.out).trim();
    if(checker.compileError||verdict.exit!==0||verdict.overMem||!['AC','WA'].includes(answer))throw Object.assign(Error('自定义判题器执行异常，请联系管理员'),{status:503});
    return answer==='AC';
  }

  try {
    signal?.throwIfAborted();
    // 编译失败：直接返回 CE，不必跑测试点（跑了也只是同一个错误）
    if (prepared.compileError) {
      const r = await prepared.run();

      const item = {
        index: 1,
        passed: false,
        exit: r.exit,
        ms: prepared.compileMs || 0,
        memKb: null,
        status: 'CE',
        visible: true,
        stderr: String(r.err || '编译失败').slice(0, JUDGE.compileErrorChars),
      };
      if (onCase) onCase(item);

      return {
        passed: 0,
        total: tests.length,
        score: 0,
        ...(scoredTests.some(t=>t.group)?{professionalScore:0}:{}),
        all: false,
        cases: [item],
        firstRun: { out: '', err: item.stderr, exit: r.exit, ms: item.ms },
        language: langId,
        compileError: true,
        compileMs: prepared.compileMs || 0,
      };
    }

    const cases = [];
    let firstRun = null;

    for (let i = 0; i < tests.length; i++) {
      signal?.throwIfAborted();
      onProgress?.({ phase: 'running', index: i + 1, total: tests.length });
      /*
       * 输入可能是「生成规则」而不是实际数据。
       *
       * 大规模用例（5000 个整数、1000 字符）直接存 JSON 会让题库从
       * 56 KB 涨到十几 MB，所以改成存规则、判题时现算。
       * expandTest 对没有 gen 字段的普通用例原样返回 input，两种格式共存。
       */
      const input = expandTest(tests[i]);
      const { expected } = tests[i];
      const result = await prepared.run(input, { timeoutMs, memKb });
      signal?.throwIfAborted();

      // 内存超限优先于 WA：跑崩在 OOM 上再比输出没有意义。
      // 容器模式由 --memory 硬限，OOM 时进程被 SIGKILL、退出码 137 且没有 memKb 采样，也判 MLE。
      const overMem = result.overMem || result.exit === 137 || (result.memKb !== null && result.memKb > memKb);
      const passed = result.exit === 0
        && !overMem
        && await evaluateOutput(tests[i],input,result.out);

      // 成熟判题系统的通行做法：公开样例给完整详情，隐藏测试只给结论。
      // 隐藏用例若连输入都下发，判题就退化成"照着写死输出"，失去意义。
      const visible = showAll || i === 0 && (publicSample === undefined
        || (publicSample?.input === input && publicSample?.expected === expected));
      if (visible) firstRun = result;

      const item = {
        index: i + 1,
        passed,
        exit: result.exit,
        ms: result.ms,
        memKb: result.memKb,
        ...(scoredTests[i]?.group ? { group: scoredTests[i].group, weight: scoredTests[i].weight } : {}),
        status: overMem
          ? 'MLE'
          : passed
            ? 'AC'
            : result.exit === 124
              ? 'TLE'
              : result.exit !== 0
                ? 'RE'
                : 'WA',
        visible,
      };

      if (visible) {
        item.input = input;
        item.expected = expected;
        item.stdout = result.out.slice(0, 800);
        item.stderr = result.err.slice(0, 800);
      }
      /*
       * 隐藏用例只给「结论 + 耗时」，不给任何内容线索。
       *
       * 之前这里会下发 firstDiff（从第几个字符开始不同），本意是帮人定位，
       * 实际反而有害：
       *   · 运行错误时程序是崩的，输出根本不是答案，比字符毫无意义；
       *   · 答案错误时，这个数字会让人把注意力放在「格式差一个字符」上，
       *     而真实的错误往往是算法不对。
       *   · 隐藏用例存在的意义就是「只告诉你对错」，给位置等于开了条侧信道。
       *
       * 真要排查，公开样例里本来就有 stdout / stderr 和「对比」按钮。
       */
      cases.push(item);
      if (onCase) onCase(item);

      if (result.exit === 124) break;
    }

    const passed = cases.filter(c => c.passed).length;
    return {
      passed,
      total: tests.length,
      score: scoreTests(scoredTests,cases,score),
      ...(scoredTests.some(t=>t.group)?{professionalScore:scoreTests(scoredTests,cases,score)}:{}),
      all: tests.length > 0 && passed === tests.length,
      cases,
      firstRun: firstRun ?? { out: '', err: '', exit: 0, ms: 0 },
      language: langId,
      compileMs: prepared.compileMs || 0,
    };
  } finally {
    await Promise.allSettled([...customCheckers.values()].map(checker=>checker.cleanup()));
    await prepared.cleanup();
  }
}
