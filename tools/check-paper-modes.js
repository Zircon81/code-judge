/**
 * 三套卷子：自测（auto）/ 真题（mock）/ 错题（retry）。
 *
 * 重点验的不是「有没有题」，而是两条容易写错的规则：
 *   ① 真题卷必须「由易到难」—— 借题之后也不能乱序
 *   ② 错题卷不能把「曾经错过、后来做对了」的题算进去
 *
 * 第二条最容易被写成「提交记录里出现过 all=false 就算错题」，
 * 那样已经掌握的人会反复练同一道题。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';


const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (6100 + Math.floor(Math.random() * 200));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');

const sleep = ms => new Promise(r => setTimeout(r, ms));

function startServer() {
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(PORT),
      HTTPS: '0',
      HOST: '127.0.0.1',
      ADMIN_PASSWORD: 'test-admin-pass',
      PYEXAM_DATA_DIR: DATA_TEST,
      PYEXAM_DISABLE_DOCKER: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  return child;
}

async function waitUp(timeoutMs = 30000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      const r = await fetch(BASE + '/api/health');
      if (r.ok) return true;
    } catch { /* 还没起来 */ }
    await sleep(400);
  }
  return false;
}

async function api(token, pathname, body) {
  const res = await fetch(BASE + pathname, {
    method: body ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
}

(async () => {
  fs.rmSync(DATA_TEST, { recursive: true, force: true });
  fs.mkdirSync(DATA_TEST, { recursive: true });

  // 参考答案要跟着过去：错题卷要判对错，服务端得能读到
  for (const f of ['solutions.json']) {
    const src = path.join(ROOT, 'data', f);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
  }

  const server = startServer();
  const out = {};

  try {
    if (!await waitUp()) throw new Error('服务没起来');

    const reg = await api(null, '/api/auth/register', {
      username: 'stu_modes_' + Math.random().toString(36).slice(2, 6),
      password: 'pass1234',
    });
    const token = reg.data?.token;
    if (!token) throw new Error('注册失败：' + JSON.stringify(reg.data).slice(0, 120));

    /* ---- 造错题：b01 一直错、b02 错了后改对、b03 直接对 ---- */
    const sol = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'solutions.json'), 'utf8'));
    const wrongCode = 'print(-999)\n';

    const sub = async (qid, code, examMode = false) => {
      const r = await api(token, '/api/judge', {
        questionId: qid, code, language: 'python', examMode,
      });
      return { all: r.data?.all === true, data: r.data };
    };

    /*
     * 卷子期间的判题必须按考试处理：
     *   · 所有用例 visible: false（不给 input / expected / stdout）
     *   · 不回传参考答案
     *
     * 这是「自测卷和真题卷都是考试」的最后一道闸 ——
     * 前端藏起答案面板只是表现，判题响应里还带着 cases 详情的话，
     * 开个开发者工具就全看见了。
     */
    const examJudge =     await sub('b01', 'print(-999)\n', true);
    /* 同题判题冷却 5 秒：等过去，否则下面的练习提交会被 429 挡掉 */
    await sleep(5400);

    await sub('b01', wrongCode);          // 错，且不再提交
    await sub('b02', wrongCode);          // 错
    await sleep(5400);
    await sub('b02', sol.b02.python.code); // 又改对了 → 不该算错题
    await sub('b03', sol.b03.python.code); // 直接对

    /* ---- 三种模式 ---- */
    const auto = await api(token, '/api/practice/paper', { size: 10 });
    const mock = await api(token, '/api/practice/paper', { mode: 'mock', size: 6 });
    const retry = await api(token, '/api/practice/paper', { mode: 'retry', size: 10 });

    const levelOrder = { 简单: 0, 中等: 1, 困难: 2 };
    const mockLevels = (mock.data?.questions || []).map(q => q.level);
    const ranks = mockLevels.map(l => levelOrder[l] ?? 1);
    const monotonic = ranks.every((v, i) => i === 0 || ranks[i - 1] <= v);

    /*
     * 练习和考试的提交要分开存。
     *
     * 上面用 examMode 判过一次 b01（记为考试），
     * 下面用普通模式判过一次 b02（记为练习）。
     * 两个 scope 各查一次，不能串。
     */
    const examSubs = await api(token, '/api/submissions?limit=50&scope=exam');
    const pracSubs = await api(token, '/api/submissions?limit=50&scope=practice');

    out.scope = {
      examCount: Array.isArray(examSubs.data) ? examSubs.data.length : -1,
      pracCount: Array.isArray(pracSubs.data) ? pracSubs.data.length : -1,
      examQids: Array.isArray(examSubs.data) ? [...new Set(examSubs.data.map(x => x.questionId))] : [],
      pracQids: Array.isArray(pracSubs.data) ? [...new Set(pracSubs.data.map(x => x.questionId))] : [],
    };

    out.auto = {
      status: auto.status,
      count: auto.data?.questions?.length ?? 0,
      mode: auto.data?.stats?.mode,
      seen: auto.data?.stats?.seen,
      fresh: auto.data?.stats?.fresh,
    };

    out.mock = {
      status: mock.status,
      count: mock.data?.questions?.length ?? 0,
      mode: mock.data?.stats?.mode,
      levels: mockLevels,
      /* 由易到难：难度序号必须单调不减 */
      monotonic,
      byLevel: mock.data?.stats?.byLevel,
      warnings: mock.data?.warnings,
    };

    out.retry = {
      status: retry.status,
      ids: (retry.data?.questions || []).map(q => q.id),
      mode: retry.data?.stats?.mode,
      wrongTotal: retry.data?.stats?.wrongTotal,
      warnings: retry.data?.warnings,
    };

    /* ---- 断言 ---- */

    out.verdict = {
      autoWorks: out.auto.status === 200 && out.auto.count === 10 && out.auto.mode === 'auto',
      autoHasSeen: out.auto.seen > 0,
      autoHasFresh: out.auto.fresh > 0,

      mockWorks: out.mock.status === 200 && out.mock.count === 6 && out.mock.mode === 'mock',
      /* 核心：由易到难 */
      mockEasyToHard: out.mock.monotonic === true,
      /*
       * 不检查「三种难度都有」——
       * 这个用例里学生只做过 b01/b02/b03（basics 专题），
       * 而 basics 全是简单题。此时卷子全是简单题是**正确**的，
       * 拿它判断「难度覆盖」会得出错误结论。
       * 只要顺序单调、题数对得上就够了。
       */
      mockShapeBalanced: Object.keys(out.mock.byLevel || {}).length === 3,

      /*
       * 错题卷的核心：
       *   b01 一直在错 → 必须在
       *   b02 错过但后来做对 → 必须不在
       *   b03 一直对 → 必须不在
       */
      /*
       * 卷子判题按考试处理：用例全不可见、不带答案。
       * 判据是「每个用例 visible 都是 false」+「响应里 solution 为 null」。
       */
      examJudgeLocked: Array.isArray(examJudge.data?.cases)
        && examJudge.data.cases.length > 0
        && examJudge.data.cases.every(c => c.visible === false)
        && examJudge.data.solution === null,

      /*
       * 两条流水线各自有记录即可。
       * 同一道题可以在考试里判一次、练习里再判一次 —— 那是两条独立记录，
       * 不能要求题号集合互不相交。
       */
      scopeSplit: out.scope.examCount > 0
        && out.scope.pracCount > 0
        && out.scope.examQids.includes('b01')
        && out.scope.pracQids.includes('b02'),

      retryWorks: out.retry.status === 200 && out.retry.mode === 'retry',
      retryHasStillWrong: out.retry.ids.includes('b01'),
      retryExcludesRecovered: !out.retry.ids.includes('b02'),
      retryExcludesPlainCorrect: !out.retry.ids.includes('b03'),
    };

    out.verdict.allOk = Object.values(out.verdict).every(Boolean);
  } catch (e) {
    out.fatal = e.message;
  } finally {
    server.kill('SIGKILL');
    try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用中，忽略 */ }
  }

  console.log(JSON.stringify(out, null, 1));
  if (!out.verdict?.allOk) process.exitCode = 1;
})();
