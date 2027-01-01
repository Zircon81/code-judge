/**
 * Python 解释器探测：不能依赖服务进程的 PATH。
 *
 * 这次的问题就是这样：命令行里 `python --version` 正常，
 * 但从启动器拉起的服务进程 PATH 是旧的，于是判题报 `spawn python ENOENT`。
 *
 *   ① 正常 PATH 下能探测到，且是绝对路径
 *   ② **把 Python 从 PATH 里删掉**，仍能探测到（走常见安装位置）
 *   ③ 删掉 PATH 后仍能正常执行代码
 *   ④ 完全找不到时的提示是可读的中文，不是 spawn xxx ENOENT
 * 用法：node tools/check-python-detect.js
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const judgeUrl = 'file://' + path.join(ROOT, 'server', 'judge.js').replace(/\\/g, '/');

const out = {};

// ① 正常环境 + 多版本排序
{
  const j = await import(judgeUrl);
  const ordered = j.orderPythonPaths([
    'C:\\Python39\\python.exe',
    'C:\\Python312\\python.exe',
    'C:\\Python310\\python.exe',
    'C:\\Python38\\python.exe',
  ]);
  assert.deepEqual(ordered.map(item => /Python(\d+)/.exec(item)?.[1]), ['312', '310', '39', '38'],
    'Python 解释器候选应按版本号数值降序，而不是字典序');
  out.versionOrder = ordered.map(item => /Python(\d+)/.exec(item)?.[1]);

  // 统一目标版本来自 .python-version / PYEXAM_PYTHON_VERSION；优先于更高版本，缺失时才按版本降序回退
  const [major, minor] = j.PYTHON_TARGET.split('.').map(Number);
  const higher = `${major}.${minor + 1}`;
  const lower = `${major}.${minor - 1}`;
  const candidate = (ver, patch) => ({
    cmd: `C:\\Python${ver.replace('.', '')}\\python.exe`,
    version: `Python ${ver}.${patch}`,
    source: 'common-path',
  });
  const targetCandidate = candidate(j.PYTHON_TARGET, 15);
  const preferred = j.pickPreferredPython([
    candidate(higher, 7),
    targetCandidate,
    candidate(lower, 13),
  ]);
  assert.equal(preferred?.cmd, targetCandidate.cmd, '应优先选择统一目标版本，而不是机器上更高的版本');
  const fallback = j.pickPreferredPython([
    candidate(higher, 7),
    candidate(lower, 13),
  ]);
  assert.equal(fallback?.cmd, candidate(higher, 7).cmd, '没有目标版本时应按版本降序回退');
  assert.equal(j.normalizePythonTarget(`${j.PYTHON_TARGET}.99`), j.PYTHON_TARGET, '补丁版本应归一化为主次版本');
  const fileTarget = fs.readFileSync(path.join(ROOT, '.python-version'), 'utf8')
    .trim().split(/\r?\n/)[0].trim().split('.').slice(0, 2).join('.');
  assert.equal(j.resolvePythonTarget({}), fileTarget, '未设置环境变量时应读取仓库 .python-version');
  assert.equal(j.resolvePythonTarget({ PYEXAM_PYTHON_VERSION: ` ${j.PYTHON_TARGET}.1 ` }), j.PYTHON_TARGET,
    '环境变量应优先于 .python-version 并允许补丁版本');
  assert.throws(() => j.resolvePythonTarget({ PYEXAM_PYTHON_VERSION: 'not-a-version' }), /格式无效/,
    '非法环境变量应明确报错而不是静默回退');
  out.preferred = preferred?.version || null;
  out.fallback = fallback?.version || null;

  const py = await j.detectPython();
  out.normal = {
    found: !!py,
    isAbsolute: py ? path.isAbsolute(py.cmd) : false,
    version: py?.version || null,
    source: py?.source || null,
    pathHasPython: (process.env.PATH || '').split(';').some(p => /python/i.test(p)),
  };
  assert.ok(py && py.version.startsWith(`Python ${j.PYTHON_TARGET}.`),
    `探测结果应优先使用目标版本 Python ${j.PYTHON_TARGET}，当前为：` + (py?.version || '未找到'));
}

// ②③ 把 PATH 里的 Python 目录删掉，重新加载模块（缓存要清）
{
  const original = process.env.PATH;
  process.env.PATH = original.split(';')
    .filter(p => !/python/i.test(p))
    .join(';');

  // 加随机参数绕过 ESM 模块缓存，拿到一份全新的模块实例
  const j = await import(judgeUrl + '?fresh=' + Date.now());
  const py = await j.detectPython();
  out.withoutPath = {
    found: !!py,
    isAbsolute: py ? path.isAbsolute(py.cmd) : false,
    source: py?.source || null,
    pathStillHasPython: process.env.PATH.split(';').some(p => /python/i.test(p)),
  };

  const r = await j.runPython('print(7 * 6)', '');
  out.runWithoutPath = {
    exit: r.exit,
    stdout: String(r.out).trim(),
    err: String(r.err).slice(0, 80),
  };

  // 更关键的一条：/judge 实际走的是 runtime.js 的 prepare/run，不是 runPython。
  // 之前只修了 judge.js，这一步仍然用裸命令名，所以线上照旧报 ENOENT。
  const rt = await import(judgeUrl.replace('judge.js', 'runtime.js') + '?fresh=' + Date.now());
  const prepared = await rt.prepare('python', 'print(7 * 6)', { timeoutMs: 8000 });
  const rr = await prepared.run('');
  await prepared.cleanup();

  out.runtimeWithoutPath = {
    compileError: !!prepared.compileError,
    exit: rr.exit,
    stdout: String(rr.out).trim(),
    err: String(rr.err).slice(0, 100),
  };

  const langs = await rt.availableLanguages();
  out.langListWithoutPath = langs.find(l => l.id === 'python');

  process.env.PATH = original;
}

// ④ 找不到时的提示：直接调 runPython 但把探测结果清掉做不到，
// 这里改成检查代码里是否还有 "spawn xxx ENOENT" 这种裸输出
{
  const fs = await import('node:fs');
  const src = fs.readFileSync(path.join(ROOT, 'server', 'judge.js'), 'utf8');
  out.hints = {
    hasFriendlyMissing: /找不到 Python 解释器/.test(src),
    hasFriendlyEnoent: /重启服务会重新探测/.test(src),
    noRawSpawnError: !/err:\s*'[^']*spawn/i.test(src),
  };
}

out.summary = {
  detectsWithoutPath: out.withoutPath.found,
  usesAbsolutePath: out.withoutPath.isAbsolute,
  runsWithoutPath: out.runWithoutPath.exit === 0 && out.runWithoutPath.stdout === '42',
  // 这两条才是 /judge 的真实路径
  runtimeRunsWithoutPath: !out.runtimeWithoutPath.compileError
    && out.runtimeWithoutPath.exit === 0
    && out.runtimeWithoutPath.stdout === '42',
  langListReadyWithoutPath: !!out.langListWithoutPath?.ready,
  friendlyMessages: out.hints.hasFriendlyMissing && out.hints.hasFriendlyEnoent,
};

console.log(JSON.stringify(out, null, 1));
