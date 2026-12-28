/**
 * 管理员查看与编辑已发布的考试：
 *   ① 详情返回题目清单
 *   ② 未开始的可以改名称/时间/时长/范围
 *   ③ 进行中的只能改名称
 *   ④ 已结束的不能改
 *   ⑤ 改时间后仍不能与别的考试重叠
 * 用法：node tools/check-exam-edit.js
 */
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5041);
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));

function client() {
  let cookie = '';
  return async (pathname, { method = 'GET', body } = {}) => {
    const headers = {};
    if (cookie) headers.Cookie = cookie;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(BASE + pathname, {
      method, headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const c of sc) {
      const kv = c.split(';')[0];
      if (kv.startsWith('pyexam_session=')) cookie = kv;
    }
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    return { status: res.status, data };
  };
}

await rm(DATA_TEST, { recursive: true, force: true });

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: PASS, PYEXAM_DATA_DIR: DATA_TEST,
  },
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
  await admin('/api/auth/login', { method: 'POST', body: { username: 'administrator', password: PASS } });
  await stu('/api/auth/register', { method: 'POST', body: { username: 'alice', password: 'pass1234' } });

  // ① 发布一场「未开始」的（10 分钟后）
  const future = Date.now() + 10 * 60 * 60 * 1000;
  const created = await admin('/api/exam/start', {
    method: 'POST',
    body: { title: '待开始考试', durationMs: 30 * 60 * 1000, questionIds: ['b01', 'b02'], startAt: future },
  });
  const examId = created.data?.exam?.id;
  out.created = { status: created.status, examStatus: created.data?.exam?.status, id: !!examId };

  // ② 详情
  const detail = await admin('/api/admin/exams/' + examId);
  out.detail = {
    status: detail.status,
    title: detail.data?.exam?.title,
    questions: detail.data?.questions?.map(q => q.id),
    totalScore: detail.data?.totalScore,
    participants: detail.data?.participants,
  };

  // ③ 未开始：改名 + 改时长 + 改范围
  const patched = await admin('/api/admin/exams/' + examId, {
    method: 'PATCH',
    body: {
      title: '改过的名称',
      durationMs: 60 * 60 * 1000,
      questionIds: ['b01', 'b02', 'b03'],
      startAt: future + 60 * 1000,
    },
  });
  out.patched = {
    status: patched.status,
    title: patched.data?.title,
    durationMinutes: patched.data?.durationMs / 60000,
    questions: patched.data?.questionIds?.length,
  };

  // ⑤ 与另一场重叠
  await admin('/api/exam/start', {
    method: 'POST',
    body: { title: '占位考试', durationMs: 60 * 60 * 1000, questionIds: ['b01'], startAt: future + 3 * 60 * 60 * 1000 },
  });
  const clash = await admin('/api/admin/exams/' + examId, {
    method: 'PATCH',
    body: { startAt: future + 3 * 60 * 60 * 1000 },
  });
  out.overlap = { status: clash.status, error: clash.data?.error };

  // ③ 进行中：只改名称
  await admin('/api/exam/start', {
    method: 'POST',
    body: { title: '立即开始的', durationMs: 30 * 60 * 1000, questionIds: ['b01'] },
  });
  const active = (await admin('/api/exam/list')).data?.find(e => e.status === 'active');
  const renameOk = await admin('/api/admin/exams/' + active.id, { method: 'PATCH', body: { title: '改名的进行中' } });
  const changeScope = await admin('/api/admin/exams/' + active.id, {
    method: 'PATCH', body: { questionIds: ['b01', 'b02'] },
  });
  out.active = {
    rename: renameOk.status,
    renameTitle: renameOk.data?.title,
    changeScope: changeScope.status,
    changeScopeError: changeScope.data?.error,
  };

  // ④ 已结束：不能改
  await admin('/api/exam/end', { method: 'POST', body: {} });
  const ended = (await admin('/api/exam/list')).data?.find(e => e.id === active.id);
  const editEnded = await admin('/api/admin/exams/' + active.id, { method: 'PATCH', body: { title: 'x' } });
  out.ended = { status: ended.status, editStatus: editEnded.status, editError: editEnded.data?.error };

  // 学生无权
  out.studentDetail = (await stu('/api/admin/exams/' + examId)).status;
  out.studentPatch = (await stu('/api/admin/exams/' + examId, { method: 'PATCH', body: { title: 'hack' } })).status;
} catch (e) {
  out.fatal = e.message;
} finally {
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

console.log(JSON.stringify(out, null, 1));
