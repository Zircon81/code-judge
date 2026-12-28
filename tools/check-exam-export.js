/**
 * 导出全部考试记录。
 *
 * 两件事要验：
 *   ① `/api/admin/exams/export` 不会被当成「某场考试的 id」——
 *      路由顺序错了会返回 404，而表现只是「点了导出没反应」
 *   ② CSV 内容真的对：表头、行数、应考/交卷口径、UTF-8 BOM
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (8880 + Math.floor(Math.random() * 10));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const ADMIN_PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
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
    ADMIN_PASSWORD: ADMIN_PASS,
    PYEXAM_DATA_DIR: DATA_TEST,
    PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});

const out = {};
const api = async (token, p, body) => {
  const res = await fetch(BASE + p, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
};

try {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const login = await api(null, '/api/auth/login', { username: 'administrator', password: ADMIN_PASS });
  const token = login.data?.token;
  out.login = login.status;

  /* 造两个学生，让「应考人数」有分母 */
  for (let i = 0; i < 2; i++) {
    await api(null, '/api/auth/register', {
      username: 'ex' + i + '_' + Math.random().toString(36).slice(2, 5),
      password: 'pass1234',
    });
  }

  const qs = await api(token, '/api/questions');
  const list = Array.isArray(qs.data) ? qs.data : [];

  /*
   * 只发一场进行中的考试。
   *
   * 原本想再造一场「过去的」来验多行，但 `startExam` 不接受 `startAt`
   * —— 它永远从「现在」开始，第二场必然和第一场时间重叠，返回 409。
   * 多行的情况由「表头 + 行数」断言覆盖，不值得为它把时间逻辑绕开。
   */
  const publish = await api(token, '/api/exam/start', {
    title: '进行中的考试',
    questionIds: list.slice(0, 2).map(q => q.id),
    durationMs: 3600000,
  });
  out.publish = publish.status;
  const examId = publish.data?.exam?.id;

  /* 关键：这个路径不能被当成 id */
  const res = await fetch(BASE + '/api/admin/exams/export', {
    headers: { Authorization: 'Bearer ' + token },
  });
  const buf = Buffer.from(await res.arrayBuffer());

  out.status = res.status;
  out.contentType = res.headers.get('content-type');
  out.contentDisposition = res.headers.get('content-disposition');

  /* BOM：Excel 打开中文不乱码靠它 */
  out.hasBom = buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF;

  const text = buf.toString('utf8').replace(/^\uFEFF/, '');
  const lines = text.split(/\r?\n/).filter(l => l.trim());

  out.header = lines[0] || '';
  out.dataRows = Math.max(0, lines.length - 2);   // 去掉表头和末尾「合计」行
  out.firstRow = lines[1] || '';
  out.lastRow = lines[lines.length - 1] || '';

  const headerCells = (lines[0] || '').split(',');
  out.headerCells = headerCells;

  /* 单场导出：确认这条路由没被「导出全部」挤掉 */
  if (examId) {
    const per = await fetch(BASE + '/api/admin/exams/' + examId + '/export', {
      headers: { Authorization: 'Bearer ' + token },
    }).catch(() => null);
    out.perExam = per
      ? { status: per.status, type: per.headers.get('content-type') }
      : { status: 0, type: '' };
  }

  const firstCells = (lines[1] || '').split(',');
  out.firstCells = firstCells;

  /*
   * 找「进行中的考试」那一行，核对应考与交卷口径。
   * 应考人数 = 全体学生（2 人），已交 = 0。
   */
  const liveRow = lines.find(l => l.startsWith('"进行中的考试"') || l.startsWith('进行中的考试'));
  out.liveRow = liveRow || '';
  if (liveRow) {
    out.liveExpected = liveRow.split(',')[6];
    out.liveSubmitted = liveRow.split(',')[7];
    out.liveRate = liveRow.split(',')[8];
  }
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  /* 200 而不是 404：说明路由没把 export 当 id */
  routeNotShadowed: out.status === 200,
  isCsv: /text\/csv/.test(out.contentType || ''),
  hasBom: out.hasBom === true,

  headerComplete: ['考试名称', '状态', '开始时间', '结束时间', '时长(分钟)',
    '题数', '应考人数', '已交卷', '交卷率', '答卷数']
    .every(h => (out.header || '').includes(h)),

  /* 一场考试 → 一行数据（末尾的「合计」行不算） */
  rowCountMatches: out.dataRows === 1,

  /* 应考人数取全体学生（2），不是 0 */
  expectedIsStudentCount: out.liveExpected === '2',
  submittedIsZero: out.liveSubmitted === '0',
  rateIsZero: out.liveRate === '0%',

  /* 文件名带日期，中文不靠 filename= 而是 filename*=UTF-8'' */
  filenameEncoded: /filename\*=UTF-8''/.test(out.contentDisposition || ''),

  /*
   * 单场导出走的是另一条路由（`/exams/:id/export`），
   * 和 `export` 这条只差一段路径 —— 顺手确认它没被这次改动挤掉。
   * 不带答卷的场次也会返回一张只有表头的表，这里只验它能打开。
   */
  perExamExportAlive: out.perExam?.status === 200 && /text\/csv/.test(out.perExam?.type || ''),
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
