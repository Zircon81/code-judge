/**
 * 后端冒烟测试：起服务 → 打四个接口 → 退出。
 * 用法：node tools/smoke.js
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.SMOKE_PORT || 4599);
const BASE = 'http://127.0.0.1:' + PORT;

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PYEXAM_DATA_DIR: path.join(ROOT, 'data-test'), ADMIN_PASSWORD: 'test-admin-pass', PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1' },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function api(pathname, options) {
  const res = await fetch(BASE + pathname, options);
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}

async function main() {
  let health = null;
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    try { health = await api('/api/health'); break; } catch { }
    if (child.exitCode !== null) break;
  }
  if (!health) throw new Error('服务未启动\n' + log);

  const out = { health: health.data };

  const list = await api('/api/questions');
  out.questions = {
    status: list.status,
    count: Array.isArray(list.data) ? list.data.length : 0,
    firstId: list.data?.[0]?.id,
    firstTests: list.data?.[0]?.tests?.length,
  };

  const run = await api('/api/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: 'a,b=map(int,input().split())\nprint(a+b)', stdin: '3 4' }),
  });
  out.run = { status: run.status, out: run.data.out, exit: run.data.exit, ms: run.data.ms };

  const re = await api('/api/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: 'raise ValueError("boom")', stdin: '' }),
  });
  out.runtimeError = { exit: re.data.exit, hasTrace: String(re.data.err).includes('ValueError') };

  const tle = await api('/api/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: 'while True: pass', stdin: '' }),
  });
  out.tle = { exit: tle.data.exit, ms: tle.data.ms, errTail: String(tle.data.err).split('\n').pop() };

  const good = await api('/api/judge', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      questionId: 'f03',
      code: 'import math\na,b=map(int,input().split())\ng=math.gcd(a,b)\nprint(g,a//g*b)',
    }),
  });
  out.judgeGood = { status: good.status, passed: good.data.passed, total: good.data.total, all: good.data.all, score: good.data.score };

  const bad = await api('/api/judge', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ questionId: 'f03', code: 'print(0)' }),
  });
  out.judgeBad = { passed: bad.data.passed, total: bad.data.total, statuses: bad.data.cases.map(c => c.status) };

  const subs = await api('/api/submissions?limit=5');
  out.submissions = {
    status: subs.status,
    count: Array.isArray(subs.data) ? subs.data.length : 0,
    // 列表刻意不带源码，只带 hasCode 标记
    hasCodeField: Array.isArray(subs.data) && subs.data.some(x => 'code' in x),
    allHaveFlag: Array.isArray(subs.data) && subs.data.every(x => 'hasCode' in x),
  };

  // 单条记录应含源码
  const firstId = subs.data?.[0]?.id;
  const detail = firstId ? await api('/api/submissions/' + firstId) : { status: 0, data: {} };
  out.submissionDetail = {
    status: detail.status,
    codeHead: String(detail.data.code || '').slice(0, 24),
    codeLength: detail.data.codeLength,
    codeTruncated: detail.data.codeTruncated,
  };

  // 超长源码应被截断并标记
  const bigCode = 'x=1\n'.repeat(14000); // 56000 字符，仍在限内
  const hugeCode = 'y=2\n'.repeat(18000); // 72000 字符，超 64 KiB
  const normal = await api('/api/judge', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ questionId: 'f03', code: bigCode }),
  });
  const huge = await api('/api/judge', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ questionId: 'f03', code: hugeCode }),
  });
  out.codeStore = {
    normal: { length: normal.data.record.codeLength, truncated: normal.data.record.codeTruncated },
    huge: { length: huge.data.record.codeLength, truncated: huge.data.record.codeTruncated, stored: huge.data.record.code.length },
  };

  // 删除后应 404
  if (firstId) {
    const del = await api('/api/submissions/' + firstId, { method: 'DELETE' });
    const gone = await api('/api/submissions/' + firstId);
    out.deleteFlow = { del: del.status, after: gone.status };
  }

  const st = await api('/api/stats');
  out.stats = { total: st.data.totalSubmissions, solved: st.data.solvedCount };

  const notFound = await api('/api/nope');
  out.notFound = notFound.status;

  const badBody = await api('/api/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{oops',
  });
  out.badBody = badBody.status;

  console.log(JSON.stringify(out, null, 1));
}

main()
  .catch(e => { console.error('SMOKE FAIL:', e.message); process.exitCode = 1; })
  .finally(() => { child.kill(); });
