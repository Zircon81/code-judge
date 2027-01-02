/**
 * 学生名单导入导出 + 按班级统计。
 *
 * 名单导入是三件事一起做：建账号、建班、入班。
 * 最容易错的是「同名班自动归并」—— 两行同一个班名，只该建一个班。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9390 + Math.floor(Math.random() * 10));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = fs.mkdtempSync(path.join(ROOT, 'data-test-roster-'));
const ADMIN_PASS = crypto.randomUUID();
const DAY = 864e5;
const sleep = ms => new Promise(r => setTimeout(r, ms));


for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, 'public', 'data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}
for (const f of ['users.json', 'submissions.json', 'exams.json', 'drafts.json', 'classes.json']) {
  fs.writeFileSync(path.join(DATA_TEST, f), '[]', 'utf8');
}

if (!fs.existsSync(path.join(DATA_TEST, 'questions.json'))) {
  fs.writeFileSync(path.join(DATA_TEST, 'questions.json'), JSON.stringify(
    ['b01', 'b02'].map(id => ({ id, title: id, score: 10, published: true, tests: [] }))
  ));
}
const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: ADMIN_PASS, PYEXAM_DATA_DIR: DATA_TEST, PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});

const out = {};
const api = async (token, p, body, method) => {
  const res = await fetch(BASE + p, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let data = null;
  let text = null;
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('json')) { try { data = await res.json(); } catch { /* 忽略 */ } }
  else { text = await res.text(); }
  return { status: res.status, data, text, type: ct };
};

try {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const login = await api(null, '/api/auth/login', { username: 'administrator', password: ADMIN_PASS });
  const token = login.data?.token;

  /* ---------- 模板导出 ---------- */
  const tpl = await api(token, '/api/admin/classes/import-template');
  out.tplIsCsv = /text\/csv/.test(tpl.type || '');
  out.tplHasHeader = /用户名,姓名,初始密码,班级/.test(tpl.text || '');

  /* ---------- 名单导入 ---------- */
  const pass = crypto.randomUUID();
  const csv = [
    '用户名,姓名,初始密码,班级',
    'roster_a,学生甲,' + pass + ',软件1班',
    'roster_b,学生乙,' + crypto.randomUUID() + ',软件1班',
    'roster_e,学生戊,' + crypto.randomUUID() + ',软件2班',
    'roster_c,学生丙,,软件2班',       // 密码留空 → 跳过
    'roster_d,学生丁,short,软件2班',   // 密码太短 → 跳过
    'bad name,坏名字,abc12345,软件1班', // 用户名非法 → 行错误
  ].join('\n');

  const imp = await api(token, '/api/admin/classes/import-roster', { csv });
  out.importStatus = imp.status;
  out.created = imp.data?.created;
  out.newClasses = imp.data?.newClasses;
  out.addedCount = imp.data?.addedCount;
  out.rowErrors = imp.data?.rowErrors;
  out.noDefault = !Object.hasOwn(imp.data, 'defaultPassword') && !JSON.stringify(imp.data).includes(pass);

  /* 同名班只建一个 */
  const clsList = await api(token, '/api/admin/classes');
  const names = (clsList.data || []).map(c => c.name);
  out.classesCount = names.length;
  out.classesDeduped = names.filter(n => n === '软件1班').length === 1
    && names.filter(n => n === '软件2班').length === 1;

  const loginStudent = await api(null, '/api/auth/login', { username: 'roster_a', password: pass });
  out.studentLogin = loginStudent.status === 200;

  /* 非法用户名没建账号 */
  const users = await api(token, '/api/admin/users');
  const hasBad = (users.data || []).some(u => ['bad name', 'roster_c', 'roster_d'].includes(u.username));
  out.badNameRejected = !hasBad;

  /* 重复导入：同名用户名跳过，不该重复建号 */
  const imp2 = await api(token, '/api/admin/classes/import-roster', { csv });
  out.reimportCreated = imp2.data?.created;
  out.reimportSkipped = (imp2.data?.skipped || []).length;

  /* ---------- 名单导出 ---------- */
  const exp = await api(token, '/api/admin/classes/export');
  out.exportIsCsv = /text\/csv/.test(exp.type || '');
  out.exportHasClass = /软件1班/.test(exp.text || '');
  out.exportHasStudent = /roster_a/.test(exp.text || '');

  /* ---------- 概览 classStats ---------- */
  const ov = await api(token, '/api/admin/overview');
  out.classStats = ov.data?.classStats;
  out.classStatsIsArray = Array.isArray(out.classStats);
  out.classStatsHasMembers = (out.classStats || []).some(c => c.name === '软件1班' && c.members === 2);

  /* ---------- 按班级导出作业成绩 ---------- */
  const asg = await api(token, '/api/admin/assignments', {
    title: '名单统计作业',
    questionIds: ['b01', 'b02'],
    dueAt: Date.now() + DAY,
    classIds: (clsList.data || []).filter(c => c.name === '软件1班').map(c => c.id),
  });
  const asgId = asg.data?.id;

  const byClass = await api(token, `/api/admin/assignments/${asgId}/export-classes`);
  out.byClassIsCsv = /text\/csv/.test(byClass.type || '');
  out.byClassHasClassName = /软件1班/.test(byClass.text || '');
  out.byClassHasStudent = /学生甲/.test(byClass.text || '');
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  templateIsCsv: out.tplIsCsv === true,
  templateHasHeader: out.tplHasHeader === true,

  importWorks: out.importStatus === 200 && out.created === 3,
  /* 同名班只建一个 */
  classesDeduped: out.classesDeduped === true,
  addedToClasses: (out.addedCount || 0) >= 3,
  noDefaultPassword: out.noDefault,
  studentLogin: out.studentLogin === true,
  badNameRejected: out.badNameRejected === true,
  rowErrorsReported: Array.isArray(out.rowErrors) && out.rowErrors.length === 3,

  /* 重复导入不重复建号 */
  reimportSkipsExisting: out.reimportCreated === 0 && out.reimportSkipped === 3,

  exportIsCsv: out.exportIsCsv === true,
  exportHasClassAndStudent: out.exportHasClass === true && out.exportHasStudent === true,

  classStatsInOverview: out.classStatsIsArray === true,
  classStatsHasMembers: out.classStatsHasMembers === true,

  byClassExportWorks: out.byClassIsCsv === true
    && out.byClassHasClassName === true && out.byClassHasStudent === true,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
