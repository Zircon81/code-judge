/**
 * 自测卷接口的端到端验证。
 *
 *   ① 未登录 401
 *   ② 登录但不做题 → 只从 basics 出题，并给出提示
 *   ③ 做过若干题后 → 题目数量、难度配比、做过/新题比例都对
 *   ④ 返回的题目带题面字段（前端要能直接渲染）
 *
 * 用法：node tools/check-practice-paper.js
 */
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (6041);
const BASE = 'http://127.0.0.1:' + PORT;
const sleep = ms => new Promise(r => setTimeout(r, ms));

await rm(DATA_TEST, { recursive: true, force: true });

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT),
    HTTPS: '0',
    HOST: '127.0.0.1',
    ADMIN_PASSWORD: 'test-admin-pass',
    PYEXAM_DATA_DIR: DATA_TEST,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

const out = {};

try {
  for (let i = 0; i < 140; i++) {
    await sleep(300);
    if (/机考训练 IDE/.test(log)) break;
  }
  await sleep(800);

  const post = (pathname, body, token) => fetch(BASE + pathname, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: JSON.stringify(body || {}),
  });

  /* ① 未登录 */
  const anon = await post('/api/practice/paper', { size: 10 });
  out.anonymous = anon.status;

  /* ② 新用户：没做过题 */
  const reg = await (await post('/api/auth/register', { username: 'stu_paper', password: 'pass1234' })).json();
  const token = reg.token || '';

  const fresh = await (await post('/api/practice/paper', { size: 10 }, token)).json();
  out.fresh = {
    count: fresh.questions?.length || 0,
    topics: fresh.stats?.topics || [],
    warnings: fresh.warnings || [],
  };

  /* ③ 做几道不同专题的题，再组卷 */
  const solves = [
    ['b01', 'a, b = map(int, input().split())\nprint(a + b)'],
    ['s01', 's = input().strip()\nprint("YES" if s == s[::-1] else "NO")'],
    ['l01', 'n = int(input())\na = list(map(int, input().split()))\nprint(sum(a))'],
    ['adv01', 's = input().strip()\np={")":"(","]":"[","}":"{"}\nst=[]\nok=True\nfor c in s:\n    if c in "([{": st.append(c)\n    elif c in p:\n        if not st or st[-1]!=p[c]: ok=False; break\n        st.pop()\n    else: ok=False; break\nprint("YES" if ok and not st else "NO")'],
  ];

  for (const [questionId, code] of solves) {
    await post('/api/judge', { questionId, code }, token);
  }
  await sleep(500);

  const paper = await (await post('/api/practice/paper', { size: 10 }, token)).json();
  out.afterPractice = {
    count: paper.questions?.length || 0,
    topics: paper.stats?.topics || [],
    seen: paper.stats?.seen ?? -1,
    fresh: paper.stats?.fresh ?? -1,
    byLevel: Object.fromEntries(
      Object.entries(paper.stats?.byLevel || {}).map(([k, v]) => [k, v.got]),
    ),
    warnings: paper.warnings || [],
    // 前端渲染需要的字段
    sampleFields: paper.questions?.[0]
      ? ['id', 'title', 'description', 'inputFormat', 'sampleInput', 'starter']
        .filter(k => k in paper.questions[0])
      : [],
    // 不该下发测试点与答案
    leaksTests: paper.questions?.some(q => Array.isArray(q.tests)),
  };

  /* ④ 题数上下界 */
  const small = await (await post('/api/practice/paper', { size: 3 }, token)).json();
  const big = await (await post('/api/practice/paper', { size: 99 }, token)).json();
  out.sizeClamp = {
    min: small.questions?.length || 0,
    max: big.questions?.length || 0,
  };

  /* ---- 断言 ---- */
  out.verdict = {
    anonBlocked: out.anonymous === 401,
    freshHasTen: out.fresh.count === 10,
    sawPractice: out.afterPractice.count === 10,
    bothKinds: (out.afterPractice.seen > 0) && (out.afterPractice.fresh > 0),
    multiLevel: Object.keys(out.afterPractice.byLevel).length >= 2,
    hasFields: out.afterPractice.sampleFields.length >= 5,
    noLeak: out.afterPractice.leaksTests === false,
    clampOk: out.sizeClamp.min === 3 && out.sizeClamp.max <= 30,
  };
  out.verdict.allOk = Object.values(out.verdict).every(Boolean);

  console.log(JSON.stringify(out, null, 1));
} catch (e) {
  out.fatal = e.message;
  console.log(JSON.stringify(out, null, 1));
  process.exitCode = 1;
} finally {
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}
