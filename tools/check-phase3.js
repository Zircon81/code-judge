/**
 * Phase 3：排行榜 / 批量导入 / 查重。
 *   ① 排行榜按通过题数排序，管理员能看
 *   ② 批量导入：正常导入成功、重复 id 被拒、缺测试点被拒
 *   ③ 查重：只改变量名的相同代码相似度 > 85%
 *   ④ 学生访问这三个接口全部 403
 * 用法：node tools/check-phase3.js
 */
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5421);
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));

function client() {
  let token = '';
  return async (pathname, { method = 'GET', body } = {}) => {
    const headers = {};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(BASE + pathname, {
      method, headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    if (data && data.token) token = data.token;
    return { status: res.status, data };
  };
}

await rm(DATA_TEST, { recursive: true, force: true });
const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1', ADMIN_PASSWORD: PASS, PYEXAM_DATA_DIR: DATA_TEST },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

const out = {};
try {
  for (let i = 0; i < 100; i++) { await sleep(300); if (/机考训练/.test(log)) break; }
  await sleep(700);

  const admin = client();
  const alice = client();
  const bob = client();

  await admin('/api/auth/login', { method: 'POST', body: { username: 'administrator', password: PASS } });
  await alice('/api/auth/register', { method: 'POST', body: { username: 'alice3', password: 'pass1234' } });
  out.teacherOnly=(await alice('/api/tutor',{method:'POST',body:{task:'report',material:'测试'}})).status===400;
  out.aiGuard=(await alice('/api/tutor-validate',{method:'POST',body:{}})).status===403 &&
    (await alice('/api/tutor',{method:'POST',body:{task:'mark'}})).status===403 &&
    (await admin('/api/tutor-validate',{method:'POST',body:{tests:[]}})).status===400;
  if(process.env.TEST_AI_DOCKER==='1'){
    const result=await admin('/api/tutor-validate',{method:'POST',body:{
      reference:'print(sum(map(int,input().split())))',wrong:'print(0)',
      tests:[{input:'1 2',expected:'3'},{input:'0 0',expected:'0'}]
    }});
    out.aiTrial=result;
    if(!result.data?.ok||result.data.wrong.join()!=='WA,AC')throw Error('AI 验收试跑失败');
  }
  await bob('/api/auth/register', { method: 'POST', body: { username: 'bob3', password: 'pass1234' } });

  // ---- ② 批量导入 ----
  out.beforeImport = (await admin("/api/questions")).data.length;
  const good = [{
    id: 'imp01',
    topic: 'basics',
    chapter: '基础语法与输入输出',
    title: '导入测试题',
    score: 15,
    tests: [{ input: '1 2', expected: '3' }],
  }];

  out.importOk = await admin('/api/admin/questions/import', { method: 'POST', body: good });
  out.importOk = {
    status: out.importOk.status,
    added: out.importOk.data?.added,
  };

  const dup = await admin('/api/admin/questions/import', { method: 'POST', body: good });
  out.importDuplicate = { status: dup.status, error: (dup.data?.error || '').slice(0, 50) };

  const bad = await admin('/api/admin/questions/import', {
    method: 'POST',
    body: [{ id: 'imp02', topic: 'basics', title: '没有测试点' }],
  });
  out.importBad = { status: bad.status, error: (bad.data?.error || '').slice(0, 60) };

  // 导入的题应当立即出现在题库里
  const list = await admin('/api/questions');
  out.afterImport = { count: list.data?.length, hasImp01: (list.data || []).some(q => q.id === 'imp01') };

  // ---- ① 排行榜 ----
  await alice('/api/judge', {
    method: 'POST',
    body: { questionId: 'b01', code: 'a, b = map(int, input().split())\nprint(a + b)' },
  });
  await bob('/api/judge', { method: 'POST', body: { questionId: 'b01', code: 'print(0)' } });

  const rank = await admin('/api/admin/leaderboard');
  out.leaderboard = {
    status: rank.status,
    rows: (rank.data?.rows || []).map(r => `${r.rank}.${r.username}:${r.solved}`),
    total: rank.data?.questionTotal,
  };

  // ---- ③ 查重 ----
  const exam = await admin('/api/exam/start', {
    method: 'POST',
    body: { title: '查重测试', durationMs: 20 * 60 * 1000, questionIds: ['b01'] },
  });
  const examId = exam.data?.exam?.id;

  // 两份只改变量名的代码
  const codeA = 'x, y = map(int, input().split())\nprint(x + y)';
  const codeB = 'p, q = map(int, input().split())\nprint(p + q)';

  /* 同用户同题的判题冷却为 5 秒；上面刚判过一次，这里必须等过去 */
  await sleep(5200);
  await alice('/api/judge', { method: 'POST', body: { questionId: 'b01', code: codeA } });
  await bob('/api/judge', { method: 'POST', body: { questionId: 'b01', code: codeB } });

  const sim = await admin('/api/admin/exams/' + examId + '/similarity');
  out.aiLocked=(await alice('/api/question-ai',{method:'POST',body:{queries:['搜索']}})).status===403;
  out.tutorLocked=(await alice('/api/tutor',{method:'POST',body:{task:'hint',material:'测试'}})).status===403;
  out.p1Locked=(await alice('/api/p1',{method:'POST',body:{task:'mastery'}})).status===403;
  out.ragLocked=(await alice('/api/knowledge',{method:'POST',body:{task:'list'}})).status===403;
  const anomaly=await admin('/api/p1',{method:'POST',body:{task:'anomaly',examId}});
  out.anomalySmallSample=anomaly.status===200&&anomaly.data.rows.length===0&&anomaly.data.reason.includes('8');
  const model = await admin('/api/admin/exams/'+examId+'/similarity?semantic=1');
  out.modelScore=model.data.pairs[0]?.semantic;
  const pair = sim.data.pairs[0];
  const base = '/api/admin/exams/'+examId;
  const compare = base+'/comparison?'+new URLSearchParams({qid:pair.questionId,a:pair.a,b:pair.b});
  const rows = (await admin(compare)).data;
  out.review = pair.short && [codeA,codeB].every(code=>rows.some(r=>r.code===code));
  const target = pair.aName==='alice3' ? pair.a : pair.b;
  const warn = {method:'POST',body:{uid:target,decision:'warn',reason:'核实考试状态'}};
  out.warn = (await admin(base+'/conduct',warn)).status;
  const mode = (await alice('/api/mode')).data.exam;
  out.private = !!mode.myConduct.warningAt && !mode.conduct && !mode.violations && !mode.answers;
  out.similarity = {
    status: sim.status,
    pairs: (sim.data?.pairs || []).map(p => `${p.aName}↔${p.bName} ${p.similarity}%`),
  };

  // 差异很大的代码不该被误判
  await sleep(5200);
  await bob('/api/judge', {
    method: 'POST',
    body: { questionId: 'b01', code: 'import sys\ndata = sys.stdin.read().split()\nprint(sum(map(int, data)))' },
  });
  const sim2 = await admin('/api/admin/exams/' + examId + '/similarity');
  out.afterDifferent = {
    pairs: (sim2.data?.pairs || []).length,
  };

  // ---- ④ 权限 ----
  out.forbidden = {
    compare:(await alice(compare)).status,
    conduct:(await alice(base+'/conduct',warn)).status,
    leaderboard: (await alice('/api/admin/leaderboard')).status,
    import: (await alice('/api/admin/questions/import', { method: 'POST', body: good })).status,
    similarity: (await alice('/api/admin/exams/' + examId + '/similarity')).status,
  };
} catch (e) {
  out.fatal = e.message;
} finally {
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

const highSimilarity = (out.similarity?.pairs || []).some(text => {
  const m = /(\d+)%/.exec(text);
  return m && Number(m[1]) >= 90;
});

out.verdict = {
  importAccepted: out.importOk?.status === 200 && (out.importOk?.added || []).includes('imp01'),
  duplicateRejected: out.importDuplicate?.status === 400
    && /已存在/.test(out.importDuplicate?.error || ''),
  malformedRejected: out.importBad?.status === 400
    && /tests/.test(out.importBad?.error || ''),
  conductPrivate:out.private && out.warn===200 && out.forbidden?.compare===403 && out.forbidden?.conduct===403,
  aiLocked:out.aiLocked===true,
  teacherOnly:out.teacherOnly===true,
  aiGuard:out.aiGuard===true,
  tutorLocked:out.tutorLocked===true,
  p1Locked:out.p1Locked===true,
  ragLocked:out.ragLocked===true,
  anomalySmallSample:out.anomalySmallSample===true,
  semanticScore:Number.isFinite(out.modelScore),
  reviewCode:out.review===true,
  visibleAfterImport: out.afterImport?.hasImp01 === true && out.afterImport?.count === out.beforeImport + 1,
  leaderboardRanked: out.leaderboard?.status === 200
    && (out.leaderboard?.rows || [])[0]?.startsWith('1.alice3:1'),
  similarityFound: out.similarity?.status === 200 && highSimilarity,
  /*
   * 后来提交一份差异很大的代码，不应把已发现的相似对洗掉：
   * 查重看的是考期内出现过的提交，否则交一份新代码就能规避。
   */
  noAdditionalFalsePair: out.afterDifferent?.pairs === (out.similarity?.pairs || []).length,
  permissionsEnforced: out.forbidden?.leaderboard === 403
    && out.forbidden?.import === 403
    && out.forbidden?.similarity === 403,
  noFatal: !out.fatal,
};
out.verdict.allPass = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allPass) process.exitCode = 1;
