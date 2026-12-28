/**
 * 考试下发权限与时间窗：
 *   ① 学生不能开考（403），也不能查考试列表
 *   ② 管理员可以开考；时间重叠被拒（409）
 *   ③ 学生只能看到当前进行中的考试
 *   ④ 违规上报会累计；交卷返回成绩；交卷后回到练习模式
 * 用 HTTP 跑：本脚本只验权限，不验 TLS。
 * 用法：node tools/check-exam-admin.js
 */
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (4931);
const BASE = 'http://127.0.0.1:' + PORT;
const ADMIN_PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));

function client() {
  let token = '';
  return async function call(pathname, { method = 'GET', body } = {}) {
    const headers = {};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(BASE + pathname, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }).catch(e => ({ status: 0, _err: String(e.message) + ' @ ' + BASE + pathname }));
    if (res.status === 0) {
      console.error('[fetch failed] ' + res._err);
      return { status: 0, error: res._err };
    }
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    if (data?.token) token = data.token;
    return { status: res.status, data };
  };
}

await rm(DATA_DIR, { recursive: true, force: true });

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PYEXAM_DATA_DIR: DATA_DIR, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1', ADMIN_PASSWORD: ADMIN_PASS },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

const out = {};
try {
  for (let i = 0; i < 100; i++) {
    await sleep(300);
    if (/机考训练/.test(log)) break;
    if (child.exitCode !== null) break;
  }
  await sleep(700);

  const admin = client();
  const stu = client();

  out.adminLogin = (await admin('/api/auth/login', {
    method: 'POST', body: { username: 'administrator', password: ADMIN_PASS },
  })).status;

  out.stuRegister = (await stu('/api/auth/register', {
    method: 'POST', body: { username: 'alice', password: 'pass1234' },
  })).status;

  // ① 学生不能开考、不能查列表
  out.studentStart = (await stu('/api/exam/start', {
    method: 'POST', body: { title: '学生尝试', durationMs: 600000, questionIds: ['b01'] },
  })).status;
  out.studentList = (await stu('/api/exam/list')).status;

  // ② 管理员开考
  const started = await admin('/api/exam/start', {
    method: 'POST',
    body: { title: '自动化考试', durationMs: 10 * 60 * 1000, questionIds: ['b01', 'b02'], language: 'python' },
  });
  out.adminStart = {
    status: started.status,
    examStatus: started.data?.exam?.status,
    title: started.data?.exam?.title,
    questions: started.data?.exam?.questionIds?.length,
  };

  out.overlap = (await admin('/api/exam/start', {
    method: 'POST', body: { title: '重叠考试', durationMs: 600000, questionIds: ['b01'] },
  })).status;

  out.adminList = (await admin('/api/exam/list')).status;

  // ③ 学生看到当前考试
  const cur = await stu('/api/exam/current');
  out.studentSees = {
    mode: cur.data?.mode,
    title: cur.data?.exam?.title,
    hasRemaining: typeof cur.data?.exam?.remainingMs === 'number',
  };

  out.outsideScope = (await stu('/api/judge', {
    method: 'POST',
    body: { questionId: 'b03', language: 'python', examMode: true, code: 'pass' },
  })).status;
  out.wrongLanguage = (await stu('/api/judge', {
    method: 'POST',
    body: { questionId: 'b01', language: 'c', examMode: true, code: 'int main() { return 0; }' },
  })).status;

  const answer = await stu('/api/judge', {
    method: 'POST',
    body: {
      questionId: 'b01',
      language: 'python',
      examMode: true,
      code: 'a, b = map(int, input().split())\nprint(a + b)',
    },
  });
  out.formalAnswer = { status: answer.status, all: answer.data?.all };

  // ④ 违规累计、交卷
  const v1 = await stu('/api/exam/violation', { method: 'POST', body: { questionId: 'b01', kind: 'paste' } });
  const v2 = await stu('/api/exam/violation', { method: 'POST', body: { questionId: 'b01', kind: 'switch-away' } });
  out.violations = { first: v1.data?.count, second: v2.data?.count };

  const fin = await stu('/api/exam/finish', { method: 'POST' });
  out.finish = {
    status: fin.status,
    score: fin.data?.summary?.score,
    total: fin.data?.summary?.total,
    questions: fin.data?.summary?.detail?.length,
    violationsCarried: fin.data?.summary?.detail?.[0]?.violations,
  };

  out.afterFinish = (await stu('/api/exam/current')).data?.mode;
} catch (e) {
  out.fatal = e.message;
} finally {
  out.logTail = log.split('\n').filter(l => l.trim()).slice(-12);
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_DIR, { recursive: true, force: true });
}

console.log(JSON.stringify(out, null, 1));
if (out.fatal || out.adminStart?.status !== 200 || out.studentStart !== 403
  || out.outsideScope !== 403 || out.wrongLanguage !== 403
  || out.formalAnswer?.status !== 200 || !out.formalAnswer.all
  || out.finish?.status !== 200 || !(out.finish.score > 0)) process.exitCode = 1;
