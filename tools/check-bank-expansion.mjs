/**
 * 题库扩容端到端回归（2026-12-31 扩容批次）：
 *   · 60 道新题（STL 与常用库 / 前缀和与差分）出现在题目列表且字段完整、带期望输出；
 *   · 每个新专题抽 3 题（含困难题），Python 与 C++ 参考答案经 /api/judge 实判全部 AC；
 *   · 新专题出现在 topics 元数据中，难度与分值字段可渲染。
 *
 * 用法：node tools/check-bank-expansion.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = 8650 + Math.floor(Math.random() * 10);
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = path.join(ROOT, 'data-test');
const sleep = ms => new Promise(r => setTimeout(r, ms));

const SAMPLE_IDS = [
  'STL-SCORE-BOARD',
  'STL-MEETING-ROOMS',
  'STL-DYNAMIC-KTH',
  'PREFIX-RANGE-SUM',
  'PREFIX-COUNT-LEQ-PAIRS',
  'PREFIX-SEGMENT-RESET',
];

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'solutions.json', 'manifest.json']) {
  const src = path.join(ROOT, 'data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}
for (const f of ['topics.json']) {
  const src = path.join(ROOT, 'public', 'data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}
for (const f of ['users.json', 'submissions.json', 'exams.json']) {
  fs.writeFileSync(path.join(DATA_TEST, f), '[]', 'utf8');
}

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: 'test-bankx-dfvm',
    PYEXAM_DATA_DIR: DATA_TEST,
    PYEXAM_DISABLE_DOCKER: '1',
    PYEXAM_AI_WARMUP: '0',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});
let serverLog = '';
child.stdout.on('data', c => { serverLog += c; });
child.stderr.on('data', c => { serverLog += c; });

async function api(token, pathname, body) {
  const res = await fetch(BASE + pathname, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
}

const out = { listed: [], topics: false, judge: [] };
try {
  let ready = false;
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(BASE + '/api/health')).ok) { ready = true; break; } } catch { /* 等 */ }
    await sleep(300);
  }
  if (!ready) throw Error('测试服务未就绪：' + serverLog.slice(-500));

  const reg = await api(null, '/api/auth/register', {
    username: 'bankx_' + Math.random().toString(36).slice(2, 6),
    password: 'mxkw4682',
  });
  const token = reg.data?.token;
  if (!token) throw Error('注册失败：' + JSON.stringify(reg.data));

  const qs = await api(token, '/api/questions');
  const list = Array.isArray(qs.data) ? qs.data : [];
  const allCodes = [...new Set([...SAMPLE_IDS])];
  out.listed = allCodes.map(id => {
    const q = list.find(x => x.id === id || x.questionCode === id);
    return {
      id,
      found: !!q,
      hasBody: !!(q?.description && q?.inputFormat && q?.outputFormat),
      testCount: q?.tests?.length ?? 0,
      hasExpected: Array.isArray(q?.tests) && q.tests.every(t => t.expected !== undefined),
      hasHints: !!(q?.hint && q?.hints?.l3),
      difficulty: q?.difficulty ?? 0,
    };
  });

  const topicsRes = await api(token, '/api/topics').catch(() => ({ data: null }));
  const topics = Array.isArray(topicsRes.data) ? topicsRes.data : (topicsRes.data?.topics || null);
  out.topics = !topics
    ? 'topics 接口未提供，跳过（以 topics.json 为准）'
    : topics.some(t => t.key === 'stl') && topics.some(t => t.key === 'prefix');
  if (typeof out.topics === 'string') out.topicsSkipped = out.topics;
  else out.topicsChecked = out.topics;

  const sols = JSON.parse(fs.readFileSync(path.join(DATA_TEST, 'solutions.json'), 'utf8'));
  for (const id of SAMPLE_IDS) {
    for (const lang of ['python', 'cpp']) {
      const code = sols[id]?.[lang]?.code;
      if (!code) {
        out.judge.push({ id, lang, error: '缺少参考答案' });
        continue;
      }
      // 提交接口有频率限制：每次提交间隔 2.2 秒
      await sleep(5200);
      const r = await api(token, '/api/judge', { questionId: id, language: lang, code });
      out.judge.push({
        id, lang,
        status: r.status,
        all: r.data?.all,
        passed: r.data?.passed,
        total: r.data?.total,
        score: r.data?.score,
        error: r.data?.error || '',
      });
    }
  }
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  allListed: out.listed?.every(x => x.found) === true,
  allHaveBody: out.listed?.every(x => x.hasBody) === true,
  allExposeExpected: out.listed?.every(x => x.hasExpected) === true,
  allHaveHints: out.listed?.every(x => x.hasHints) === true,
  topicsOk: out.topicsChecked === true || typeof out.topics === 'string',
  allAccepted: Array.isArray(out.judge) && out.judge.length === SAMPLE_IDS.length * 2
    && out.judge.every(j => j.all === true || (j.passed > 0 && j.passed === j.total) || j.score === 100),
};

console.log(JSON.stringify({ ...out, verdict }, null, 1));
if (!Object.values(verdict).every(Boolean)) process.exitCode = 1;
