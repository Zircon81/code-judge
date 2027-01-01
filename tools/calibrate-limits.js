/**
 * 逐题校准判题限制、子任务分档与分值权重。
 *
 * 设计目标：不同题目不能共用几档粗放的时限 / 内存 / 40%+60% 权重。
 * 每题用参考解（Python）在该题全部测试点上实际运行，记录每个测试点的
 * 计算耗时与整题峰值内存，再据此生成：
 *
 * - timeLimitMs / memoryLimitMb（C / C++ 基准）
 * - pythonTimeLimitMs / pythonMemoryLimitMb（Python 解释器启动开销另计）
 * - basic / medium / full 分档（按本题测试规模的自然间隔聚类）
 * - 每档权重（按档间规模跨度与测试点数量计算，全部整数且合计 100）
 * - 数据范围中的分档说明（基础档、进阶档、完整档各自的约束与分值占比）
 *
 * 用法：
 *   node tools/calibrate-limits.js               # 实测并预览，不写盘
 *   node tools/calibrate-limits.js --write       # 实测并写入题库、更新清单
 *   node tools/calibrate-limits.js --use-profile --write  # 复用上次测量
 *
 * 需要可用的 Python 解释器（与判题相同的 python 命令）。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { expandTest } from '../server/tests-gen.js';
import { questionVersion } from '../server/question-version.js';

const WRITE = process.argv.includes('--write');
const USE_PROFILE = process.argv.includes('--use-profile');
const QUESTION_FILE = path.resolve('data/questions.json');
const PROFILE_FILE = path.resolve('tools/eval/limits/profile.json');
const root = JSON.parse(fs.readFileSync(QUESTION_FILE, 'utf8'));
const questions = Array.isArray(root) ? root : root.questions;
const solutions = JSON.parse(fs.readFileSync('data/solutions.json', 'utf8'));
const PROFILE = USE_PROFILE && fs.existsSync(PROFILE_FILE)
  ? JSON.parse(fs.readFileSync(PROFILE_FILE, 'utf8'))
  : null;
if (USE_PROFILE && !PROFILE) throw new Error('没有可用的测量记录，请去掉 --use-profile 先实测');

/* ---------------- 1. 用参考解实测每题耗时与峰值内存 ---------------- */

const WORKER = String.raw`
import sys, io, json, time

def peak_kb():
    if sys.platform != 'win32':
        import resource
        usage = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        return int(usage / 1024) if sys.platform == 'darwin' else int(usage)
    import ctypes
    from ctypes import wintypes
    class PMC(ctypes.Structure):
        _fields_ = [
            ('cb', wintypes.DWORD), ('PageFaultCount', wintypes.DWORD),
            ('PeakWorkingSetSize', ctypes.c_size_t), ('WorkingSetSize', ctypes.c_size_t),
            ('QuotaPeakPagedPoolUsage', ctypes.c_size_t), ('QuotaPagedPoolUsage', ctypes.c_size_t),
            ('QuotaPeakNonPagedPoolUsage', ctypes.c_size_t), ('QuotaNonPagedPoolUsage', ctypes.c_size_t),
            ('PagefileUsage', ctypes.c_size_t), ('PeakPagefileUsage', ctypes.c_size_t),
        ]
    k32 = ctypes.WinDLL('kernel32', use_last_error=True)
    fn = k32.K32GetProcessMemoryInfo
    fn.argtypes = [wintypes.HANDLE, ctypes.POINTER(PMC), wintypes.DWORD]
    fn.restype = wintypes.BOOL
    c = PMC(); c.cb = ctypes.sizeof(c)
    fn(k32.GetCurrentProcess(), ctypes.byref(c), c.cb)
    return int(c.PeakWorkingSetSize // 1024)

class FakeStdin(io.StringIO):
    def __init__(self, text):
        super().__init__(text)
        self.buffer = io.BytesIO(text.encode('utf-8'))

def run(job):
    cases = []
    base_peak = peak_kb()
    for stdin_text, expected in job['tests']:
        old_in, old_out = sys.stdin, sys.stdout
        sys.stdin, sys.stdout = FakeStdin(stdin_text), io.StringIO()
        started = time.perf_counter()
        ok, detail = True, ''
        try:
            exec(compile(job['code'], 'main.py', 'exec'), {'__name__': '__main__'})
        except BaseException as exc:
            ok, detail = False, type(exc).__name__ + ': ' + str(exc)[:120]
        duration = (time.perf_counter() - started) * 1000
        got = sys.stdout.getvalue()
        sys.stdin, sys.stdout = old_in, old_out
        same = got.rstrip('\n') == expected.rstrip('\n')
        cases.append([round(duration, 3), ok, same, detail])
    return {'id': job['id'], 'cases': cases, 'peakKb': max(base_peak, peak_kb())}

job = json.load(sys.stdin)
print(json.dumps(run(job)))
`;

async function measure() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'code-judge-limits-'));
  const worker = path.join(tmp, 'worker.py');
  fs.writeFileSync(worker, WORKER, 'utf8');
  const jobs = questions.map(q => ({
    id: q.id,
    code: solutions[q.id]?.python?.code || '',
    tests: (q.tests || []).map(test => [
      test.gen ? expandTest(test) : String(test.input ?? ''),
      String(test.expected ?? ''),
    ]),
  }));
  const missing = jobs.filter(job => !job.code);
  if (missing.length) throw new Error('缺少参考解：' + missing.map(x => x.id).join(', '));

  const results = new Array(jobs.length);
  let next = 0;
  let done = 0;
  const startedAt = Date.now();
  const concurrency = Math.min(8, Math.max(1, os.cpus().length - 1));
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (true) {
      const index = next++;
      if (index >= jobs.length) break;
      const job = jobs[index];
      /* 每题独立临时目录：文件操作题会在当前目录创建/删除文件，不能污染仓库根目录，
         也避免并发测量共用目录导致文件互相覆盖。 */
      const workDir = fs.mkdtempSync(path.join(tmp, 'job-'));
      let result;
      try {
        result = await new Promise((resolve, reject) => {
          const child = spawn('python', [worker], { windowsHide: true, cwd: workDir, stdio: ['pipe', 'pipe', 'pipe'] });
          let out = '';
          let err = '';
          child.stdout.on('data', chunk => { out += chunk; });
          child.stderr.on('data', chunk => { err += chunk; });
          child.on('error', reject);
          child.on('close', code => {
            if (code !== 0) return reject(new Error(`${job.id} 测量进程失败（${code}）：${err.slice(0, 200)}`));
            try { resolve(JSON.parse(out)); } catch (error) { reject(new Error(`${job.id} 测量输出无效：${error.message}；stderr=${err.slice(0, 500)}；stdout=${out.slice(0, 200)}`)); }
          });
          child.stdin.end(JSON.stringify(job));
        });
      } finally {
        fs.rmSync(workDir, { recursive: true, force: true });
      }
      const bad = result.cases.find(testCase => !testCase[1] || !testCase[2]);
      if (bad) throw new Error(`${job.id} 参考解与预期输出不一致：${bad[3] || '输出不同'}`);
      if (result.cases.length !== job.tests.length) throw new Error(`${job.id} 测试点数量不一致`);
      results[index] = result;
      done += 1;
      if (done % 120 === 0) console.log(`  已测量 ${done}/${jobs.length} 题（${Math.round((Date.now() - startedAt) / 1000)} 秒）`);
    }
  }));
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(PROFILE_FILE), { recursive: true });
  fs.writeFileSync(PROFILE_FILE, JSON.stringify({ at: new Date().toISOString(), questions: results }, null, 1) + '\n', 'utf8');
  console.log(`  测量完成：${results.length} 题，用时 ${Math.round((Date.now() - startedAt) / 1000)} 秒，记录写入 ${path.relative(process.cwd(), PROFILE_FILE)}`);
  return new Map(results.map(item => [item.id, item]));
}

const profile = PROFILE ? new Map(PROFILE.questions.map(item => [item.id, item])) : await measure();
if (PROFILE) console.log(`  复用已有测量记录：${path.relative(process.cwd(), PROFILE_FILE)}`);

/* ---------------- 2. 数据范围文本工具 ---------------- */

const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const toSup = value => String(value).split('').map(ch => SUP[Number(ch)] ?? ch).join('');
const fmtCap = cap => {
  if (cap >= 1000) {
    const exp = Math.round(Math.log10(cap));
    if (10 ** exp === cap) return '10' + toSup(exp);
  }
  return String(cap);
};
const supNumber = text => [...text].map(ch => SUP.indexOf(ch)).join('');
function numericValue(token) {
  let sign = 1;
  let text = token;
  if (text.startsWith('−') || text.startsWith('-')) { sign = -1; text = text.slice(1); }
  const sci = /^(\d+(?:\.\d+)?)×10([⁰¹²³⁴⁵⁶⁷⁸⁹]+)$/.exec(text);
  if (sci) return sign * Number(sci[1]) * 10 ** Number(supNumber(sci[2]));
  const power = /^(\d+(?:\.\d+)?)\^(\d+)$/.exec(text);
  if (power) return sign * Number(power[1]) ** Number(power[2]);
  const supPower = /^(\d+)([⁰¹²³⁴⁵⁶⁷⁸⁹]+)$/.exec(text);
  if (supPower) return sign * Number(supPower[1]) ** Number(supNumber(supPower[2]));
  const value = Number(text);
  return Number.isFinite(value) ? sign * value : null;
}
const NUM = /[−-]?\d+(?:\.\d+)?(?:×10[⁰¹²³⁴⁵⁶⁷⁸⁹]+|\^[0-9]+|[⁰¹²³⁴⁵⁶⁷⁸⁹]+)?/g;
/** 把数值收窄到指定上限（仅在已确认属于规模变量的分句里使用）。 */
function shrinkNumbers(text, cap) {
  return String(text).replace(NUM, token => {
    const value = numericValue(token);
    if (value === null || Math.abs(value) <= cap) return token;
    if (token.includes('×')) return token.replace(/10[⁰¹²³⁴⁵⁶⁷⁸⁹]+$|10\^\d+$/, fmtCap(cap));
    if (token.startsWith('−') || token.startsWith('-')) return '−' + fmtCap(cap);
    return fmtCap(cap);
  });
}

/** 旧版全量收窄：用于原范围只含数值、不含规模变量的题（例如 −100 ≤ a, b ≤ 100）。 */
function shrinkAllLimits(text, cap) {
  return String(text).split(/(?<=[，,；;。])/).map(clause => {
    if (/^\s*(?:19|20)\d{2}\s*≤\s*[A-Za-z]\s*≤\s*(?:19|20)\d{2}/.test(clause)) return clause;
    return shrinkNumbers(clause, cap);
  }).join('');
}

const SIZE_CLAUSE = /(?:^|[^A-Za-z])(?:n|m|q|k|len|N|M|Q)(?![A-Za-z])|长度|规模|字符数|个数|条数|操作数|节点数|\|\s*[A-Za-z]\s*\|/;

/**
 * 只收窄「规模变量」所在分句（n、m、q、k、长度、|s|…）；
 * 元素值范围（元素 1 至 10⁹、|aᵢ| ≤ 10⁹ 等）保持原样。
 * 若一段范围文本完全不含规模变量，则回退到全量收窄。
 */
function shrinkTierLimits(text, cap) {
  const clauses = String(text).split(/(?<=[，,；;。])/);
  let matched = false;
  const out = clauses.map(clause => {
    if (/^\s*(?:19|20)\d{2}\s*≤\s*[A-Za-z]\s*≤\s*(?:19|20)\d{2}/.test(clause)) return clause;
    if (!SIZE_CLAUSE.test(clause)) return clause;
    matched = true;
    return shrinkNumbers(clause, cap);
  }).join('');
  return matched ? out : shrinkAllLimits(text, cap);
}

/** 取整成便于阅读的规模上限（两位有效数字）。 */
function niceCap(value) {
  const raw = Math.max(1, Math.ceil(value));
  if (raw <= 10) return Math.max(10, raw);
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = magnitude / 10;
  return Math.ceil(raw / step) * step;
}

/** 提取原题「所有测试点」的约束文本，兼容旧两行格式与新分档格式。 */
function fullConstraint(q) {
  const text = String(q.limits || '').trim();
  let match = /对于所有测试点，保证\s*([^\n]+?)。?\s*$/m.exec(text);
  if (match) return match[1].replace(/[。\s]+$/, '').trim();
  match = /完整档（\d+%，\d+ 个测试点）：保证\s*([^\n]+?)。?\s*$/m.exec(text);
  if (match) return match[1].replace(/[。\s]+$/, '').trim();
  return text.replace(/[。\s]+$/, '').trim();
}

/* ---------------- 3. 逐题分档、权重与限制设计 ---------------- */

const roundTo = (value, unit) => Math.ceil(value / unit) * unit;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const TIER_LABELS = { basic: '基础档', medium: '进阶档', full: '完整档' };

function testFeatures(q, prof) {
  return (q.tests || []).map((test, index) => {
    const input = test.gen ? expandTest(test) : String(test.input ?? '');
    const nums = (input.match(/[−-]?\d+/g) || []).map(token => Math.abs(Number(token.replace('−', '-'))));
    const maxNum = nums.reduce((max, value) => Number.isFinite(value) ? Math.max(max, value) : max, 0);
    const genSize = test.gen
      ? Math.max(0, ...Object.entries(test.gen)
        .filter(([key, value]) => typeof value === 'number' && !['seed', 'lo', 'hi', 'shift', 'width', 'target', 'l', 'r'].includes(key))
        .map(([, value]) => value))
      : 0;
    const scale = Math.max(input.length, nums.length, genSize, nums.length <= 3 ? maxNum : 0, 1);
    // 用于收窄「规模变量」的观测值：优先取首行的规模参数（n、m、q、k…），
    // 单值输入看数值本身，字符串看长度，生成用例看生成规模。
    const stringLike = /字符串|长度|位数|\|s\||\|t\||\|p\|/.test(`${q.inputFormat || ''} ${q.limits || ''}`);
    const lines = input.split(/\r?\n/).filter(line => line.trim());
    const firstLineNums = (lines[0]?.match(/[−-]?\d+/g) || []).map(token => Math.abs(Number(token.replace('−', '-'))));
    let observedSize;
    if (lines.length >= 2 && firstLineNums.length >= 1 && firstLineNums.length <= 4) observedSize = Math.max(...firstLineNums);
    else if (nums.length <= 3) observedSize = maxNum;
    else observedSize = nums.length;
    const sizeCap = Math.max(observedSize, genSize, stringLike ? input.length : 0, 1);
    const ms = Math.max(0.02, Number(prof.cases[index]?.[0] ?? 0.02));
    // 规模与参考解实测耗时共同刻画测试强度：只有二者都拉开，才拆出新的分档。
    const load = Math.log10(1 + scale) + 0.5 * Math.log10(1 + ms * 10);
    return { index, test, input, len: input.length, maxNum, sizeCap, ms, load };
  });
}

function designQuestion(q, prof) {
  const feats = testFeatures(q, prof);
  const sample = feats[0];
  const others = feats.slice(1).sort((a, b) => (a.load - b.load) || (a.len - b.len) || (a.index - b.index));
  const n = feats.length;

  /* 规模自然间隔：既要有绝对差 ≥ 0.35，也要占全题规模跨度的 15% 以上，
     避免把小规模内部的细碎抖动误拆成「进阶档」。 */
  const loadSpan = others.length > 1 ? others[others.length - 1].load - others[0].load : 0;
  const minGap = Math.max(0.35, loadSpan * 0.15);
  const gaps = [];
  for (let k = 0; k < others.length - 1; k++) {
    const gap = others[k + 1].load - others[k].load;
    if (gap >= minGap) gaps.push({ k, gap });
  }
  gaps.sort((a, b) => b.gap - a.gap);
  const picks = [];
  for (const gap of gaps) {
    if (picks.length >= 2) break;
    if (!picks.some(item => item.k === gap.k) && gap.k < others.length - 1) picks.push(gap);
  }
  picks.sort((a, b) => a.k - b.k);

  const groups = [];
  let weights;
  if (picks.length === 2 && picks[1].k > picks[0].k) {
    const [c1, c2] = picks.map(item => item.k);
    const basicOthers = others.slice(0, c1 + 1);
    const medium = others.slice(c1 + 1, c2 + 1);
    const full = others.slice(c2 + 1);
    if (medium.length && full.length) {
      const [d1, d2] = picks.map(item => item.gap);
      const raw = [1, 1.2 + Math.min(1, d1), 1.6 + Math.min(1.5, d2)];
      const sum = raw.reduce((total, value) => total + value, 0);
      const wBasic = clamp(Math.round(100 * raw[0] / sum), 12, 25);
      const wMedium = clamp(Math.round(100 * raw[1] / sum), Math.max(18, wBasic), 35);
      const wFull = 100 - wBasic - wMedium;
      weights = { basic: wBasic, medium: wMedium, full: wFull };
      groups.push({ name: 'basic', items: [sample, ...basicOthers] }, { name: 'medium', items: medium }, { name: 'full', items: full });
    }
  }
  if (!groups.length && picks.length >= 1) {
    const pick = picks[picks.length - 1];
    const basicOthers = others.slice(0, pick.k + 1);
    const full = others.slice(pick.k + 1);
    if (full.length) {
      const raw = [1, 1.5 + Math.min(2, pick.gap)];
      const sum = raw[0] + raw[1];
      const wBasic = clamp(Math.round(100 * raw[0] / sum), 15, 35);
      weights = { basic: wBasic, full: 100 - wBasic };
      groups.push({ name: 'basic', items: [sample, ...basicOthers] }, { name: 'full', items: full });
    }
  }
  if (!groups.length) {
    /* 测试规模没有明显梯度：不做虚假分档，样例单独作为基础档，其余为完整档。
       基础档权重按测试点数量取 10%～25%，不再固定 40/60。 */
    const wBasic = clamp(Math.round(100 / Math.max(2, n)), 10, 25);
    weights = { basic: wBasic, full: 100 - wBasic };
    groups.push({ name: 'basic', items: [sample] }, { name: 'full', items: others });
  }

  /* 各档约束文本：按该档累计测试点的实际最大值收窄原范围 */
  const fullText = fullConstraint(q);
  const capOf = items => niceCap(Math.max(1, ...items.map(item => item.sizeCap)));

  const orderedTests = [];
  const cumulative = [];
  const limitsLines = [];
  for (const group of groups) {
    const weight = weights[group.name];
    for (const item of group.items) {
      cumulative.push(item);
      orderedTests.push({ ...item.test, group: group.name, weight });
    }
    const constraint = group.name === 'full' ? fullText : shrinkTierLimits(fullText, capOf(cumulative));
    limitsLines.push(`${TIER_LABELS[group.name]}（${weight}%，${group.items.length} 个测试点）：保证 ${constraint.replace(/[。\s]+$/, '')}。`);
  }

  /* 时间 / 内存：参考解实测（Python）换算为每题独立限制 */
  const pyMax = Math.max(...prof.cases.map(item => Number(item[0]) || 0));
  const peakMb = Math.max(20, Number(prof.peakKb) / 1024);
  const maxLen = Math.max(...feats.map(item => item.len));
  const ioAllowance = maxLen > 100000 ? 100 : maxLen > 20000 ? 50 : 0;
  // 固定开销来自进程 / 解释器启动（本机实测约 0.45～0.70 秒，并发判题时更高）：
  // C/C++ 留 1.0 秒基准、Python 留 1.2 秒基准，再按参考解实测耗时追加计算余量。
  const timeLimitMs = roundTo(Math.max(1000, 800 + Math.min(400, pyMax * 0.5)) + ioAllowance, 50);
  const pythonTimeLimitMs = roundTo(Math.max(1200, 900 + pyMax * 2), 100);
  // Python 解释器基线约 27 MB；超出基线的部分才反映算法数据结构占用。
  const extraMb = Math.max(0, peakMb - 27);
  let memoryLimitMb = Math.max(16, roundTo(extraMb * 1.2 + 12 + (maxLen > 100000 ? 8 : 0), 8));
  if (maxLen > 20000 || extraMb > 2) memoryLimitMb = Math.max(24, memoryLimitMb);
  const pythonMemoryLimitMb = Math.max(48, roundTo(peakMb * 1.15 + 8, 16));

  return {
    tests: orderedTests,
    limits: limitsLines.join('\n'),
    timeLimitMs,
    pythonTimeLimitMs,
    memoryLimitMb,
    pythonMemoryLimitMb,
    meta: {
      tierNames: groups.map(group => group.name),
      weights,
      counts: Object.fromEntries(groups.map(group => [group.name, group.items.length])),
      pyMax: Math.round(pyMax * 100) / 100,
      peakMb: Math.round(peakMb * 10) / 10,
    },
  };
}

const stats = { total: 0, changed: 0, tierShapes: {}, timeLimitMs: {}, pythonTimeLimitMs: {}, memoryLimitMb: {}, pythonMemoryLimitMb: {}, weightSplits: new Set() };
const examples = [];
for (const q of questions) {
  stats.total += 1;
  const prof = profile.get(q.id);
  if (!prof) throw new Error(`缺少 ${q.id} 的测量记录`);
  if (prof.cases.length !== q.tests.length) throw new Error(`${q.id} 的测量记录与当前测试点数量不一致，请重新实测`);
  const design = designQuestion(q, prof);
  const shape = design.meta.tierNames.join('/');
  stats.tierShapes[shape] = (stats.tierShapes[shape] || 0) + 1;
  stats.timeLimitMs[design.timeLimitMs] = (stats.timeLimitMs[design.timeLimitMs] || 0) + 1;
  stats.pythonTimeLimitMs[design.pythonTimeLimitMs] = (stats.pythonTimeLimitMs[design.pythonTimeLimitMs] || 0) + 1;
  stats.memoryLimitMb[design.memoryLimitMb] = (stats.memoryLimitMb[design.memoryLimitMb] || 0) + 1;
  stats.pythonMemoryLimitMb[design.pythonMemoryLimitMb] = (stats.pythonMemoryLimitMb[design.pythonMemoryLimitMb] || 0) + 1;
  stats.weightSplits.add(Object.values(design.meta.weights).join('/'));

  const changed = JSON.stringify(q.tests) !== JSON.stringify(design.tests)
    || q.limits !== design.limits
    || q.timeLimitMs !== design.timeLimitMs
    || q.pythonTimeLimitMs !== design.pythonTimeLimitMs
    || q.memoryLimitMb !== design.memoryLimitMb
    || q.pythonMemoryLimitMb !== design.pythonMemoryLimitMb;
  if (changed) stats.changed += 1;
  if (examples.length < 8 && ['mat11', 'bx17', 'b01', 'dp01', 'adv14'].includes(q.id)) {
    examples.push({ id: q.id, title: q.title, ...design.meta, timeLimitMs: design.timeLimitMs, pythonTimeLimitMs: design.pythonTimeLimitMs, memoryLimitMb: design.memoryLimitMb, pythonMemoryLimitMb: design.pythonMemoryLimitMb, limits: design.limits });
  }
  if (WRITE) {
    q.tests = design.tests;
    q.limits = design.limits;
    q.timeLimitMs = design.timeLimitMs;
    q.pythonTimeLimitMs = design.pythonTimeLimitMs;
    q.memoryLimitMb = design.memoryLimitMb;
    q.pythonMemoryLimitMb = design.pythonMemoryLimitMb;
    q.version = questionVersion(q);
  }
}

console.log(JSON.stringify({
  mode: WRITE ? 'write' : 'preview',
  stats: { ...stats, weightSplits: stats.weightSplits.size, weightExamples: [...stats.weightSplits].slice(0, 24) },
  examples,
}, null, 2));

if (WRITE) {
  fs.writeFileSync(QUESTION_FILE, JSON.stringify(root, null, 2) + '\n', 'utf8');
  const { initVault } = await import('../server/vault.js');
  await initVault().catch(() => null);
  const { updateManifest } = await import('../server/integrity.js');
  const manifest = await updateManifest();
  console.log('已写入 questions.json 并更新 manifest：', manifest.files['questions.json'].sha256.slice(0, 12) + '…');
}
