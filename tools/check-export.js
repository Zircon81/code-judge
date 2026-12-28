/**
 * 历史分页 / 学生导出 / 管理员全班成绩与导出。
 * 用法：node tools/check-export.js
 */
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5011);
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'test-admin-pass';
const SOLVE = 'a, b = map(int, input().split())\nprint(a + b)';
const sleep = ms => new Promise(r => setTimeout(r, ms));

function client() {
  let cookie = '';
  let token = '';
  return async (pathname, { method = 'GET', body } = {}) => {
    const headers = {};
    if (cookie) headers.Cookie = cookie;
    if (token) headers.Authorization = 'Bearer ' + token;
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
    const ct = res.headers.get('content-type') || '';
    const clone = res.clone();
    let data = null;
    let text = '';
    if (ct.includes('application/json')) {
      try { data = await res.json(); } catch { data = null; }
    } else {
      text = await res.text();
    }
    // res.text() 会把 UTF-8 BOM 当解码标记剥掉；要验 BOM 只能看原始字节
    const bytes = Buffer.from(await clone.arrayBuffer());
    const hasBom = bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF;
    if (data && typeof data.token === 'string' && data.token) token = data.token;
    return { status: res.status, data, text, headers: res.headers, hasBom };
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
  const alice = client();
  const bob = client();
  await admin('/api/auth/login', { method: 'POST', body: { username: 'administrator', password: PASS } });
  await alice('/api/auth/register', { method: 'POST', body: { username: 'alice', password: 'pass1234' } });
  await bob('/api/auth/register', { method: 'POST', body: { username: 'bob', password: 'pass1234' } });

  // 造 3 场考试
  for (let i = 1; i <= 3; i++) {
    await admin('/api/exam/start', {
      method: 'POST',
      body: { title: `第${i}场`, durationMs: 5 * 60 * 1000, questionIds: ['b01'] },
    });
    await alice('/api/judge', { method: 'POST', body: { questionId: 'b01', code: i === 3 ? SOLVE : 'print(0)' } });
    if (i === 3) await bob('/api/judge', { method: 'POST', body: { questionId: 'b01', code: 'print(0)' } });
    await alice('/api/exam/finish', { method: 'POST' });
    if (i === 3) await bob('/api/exam/finish', { method: 'POST' });
    await admin('/api/exam/end', { method: 'POST', body: {} });
    await sleep(120);
  }

  // ① 分页
  const p1 = await alice('/api/exam/history?page=1&size=2');
  const p2 = await alice('/api/exam/history?page=2&size=2');
  out.pagination = {
    total: p1.data?.total,
    totalPages: p1.data?.totalPages,
    page1: p1.data?.exams?.map(e => e.title),
    page2: p2.data?.exams?.map(e => e.title),
    page2Number: p2.data?.page,
    // 超出范围时钳到最后一页
    overflow: (await alice('/api/exam/history?page=99&size=2')).data?.page,
  };

  // ② 学生导出 CSV
  const myExams = p1.data?.exams || [];
  const targetId = myExams[0]?.id;
  const csv = await alice('/api/exam/export?examId=' + targetId);
  const lines = (csv.text || '').split(/\r?\n/).filter(Boolean);
  out.studentExport = {
    status: csv.status,
    contentType: (csv.headers.get('content-type') || '').split(';')[0],
    hasBom: csv.hasBom,
    header: lines[0],
    rowCount: lines.length,
    hasTitle: (csv.text || '').includes('两数之和'),
    disposition: (csv.headers.get('content-disposition') || '').slice(0, 40),
  };

  // ③ 管理员全班成绩
  const examId = targetId;
  const results = await admin('/api/admin/exams/' + examId + '/results');
  out.adminResults = {
    status: results.status,
    title: results.data?.exam?.title,
    students: results.data?.rows?.map(r => `${r.username}:${r.score}/${r.total}`),
    average: results.data?.stats?.average,
    sortedDesc: (results.data?.rows || []).every((r, i, a) => i === 0 || a[i - 1].score >= r.score),
  };

  // ④ 管理员导出
  const adminCsv = await admin('/api/admin/exams/' + examId + '/export');
  const adminLines = (adminCsv.text || '').split(/\r?\n/).filter(Boolean);
  out.adminExport = {
    status: adminCsv.status,
    hasBom: adminCsv.hasBom,
    header: adminLines[0],
    dataRows: adminLines.length - 1,
    hasStudentName: (adminCsv.text || '').includes('alice') || (adminCsv.text || '').includes('bob'),
  };

  // ⑤ 学生无权看全班成绩
  out.studentForbidden = (await alice('/api/admin/exams/' + examId + '/results')).status;
  out.studentExportForbidden = (await alice('/api/admin/exams/' + examId + '/export')).status;
} catch (e) {
  out.fatal = e.message;
} finally {
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

out.verdict = {
  paginationSplit: out.pagination?.total === 3
    && out.pagination?.totalPages === 2
    && out.pagination?.page1?.length === 2
    && out.pagination?.page2?.length === 1
    && out.pagination?.page2Number === 2,
  paginationClamped: out.pagination?.overflow === 2,
  studentCsv: out.studentExport?.status === 200
    && out.studentExport?.contentType === 'text/csv'
    && out.studentExport?.hasBom === true
    && out.studentExport?.rowCount >= 2
    && out.studentExport?.hasTitle === true
    && /attachment/.test(out.studentExport?.disposition || ''),
  adminResults: out.adminResults?.status === 200
    && out.adminResults?.students?.length === 2
    && out.adminResults?.sortedDesc === true
    && Number(out.adminResults?.average) >= 0,
  adminExport: out.adminExport?.status === 200
    && out.adminExport?.dataRows >= 2
    && out.adminExport?.hasStudentName === true,
  studentsForbidden: out.studentForbidden === 403 && out.studentExportForbidden === 403,
  noFatal: !out.fatal,
};
out.verdict.allPass = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allPass) process.exitCode = 1;
