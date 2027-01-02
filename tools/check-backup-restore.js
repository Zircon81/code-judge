/**
 * 备份与整站恢复。
 *
 * 验收路径：
 *   ① 造出账号、提交（源码加密）、考试、作业、班级
 *   ② 生成整站快照，校验通过
 *   ③ 篡改文件内容 → 校验失败；移除密钥 → 报密钥缺失
 *   ④ 停服，恢复到**空目录**（只补密钥）
 *   ⑤ 起服务，原账号可登录，加密源码可读取，考试成绩与作业进度一致
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SRC = path.join(ROOT, 'data-test-src');
const DST = path.join(ROOT, 'data-test-dst');
const PORT_A = 9800 + Math.floor(Math.random() * 20);
const PORT_B = PORT_A + 40;
const ADMIN_PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const out = {};

function prepare(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const f of ['questions.json', 'topics.json']) {
    const src = path.join(ROOT, 'public', 'data', f);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dir, f));
  }
  /* 参考解也属基准数据，整站快照必须覆盖到它 */
  const sol = path.join(ROOT, 'data', 'solutions.json');
  if (fs.existsSync(sol)) fs.copyFileSync(sol, path.join(dir, 'solutions.json'));

  for (const f of ['users.json', 'submissions.json', 'exams.json', 'drafts.json', 'classes.json',
    'assignments.json', 'papers.json', 'notes.json', 'favorites.json']) {
    fs.writeFileSync(path.join(dir, f), '[]', 'utf8');
  }
}

function startServer(port, dir) {
  return spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: {
      ...process.env, PORT: String(port), HTTPS: '0', HOST: '127.0.0.1',
      ADMIN_PASSWORD: ADMIN_PASS, PYEXAM_DATA_DIR: dir, PYEXAM_DISABLE_DOCKER: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
}

async function waitReady(port) {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(`http://127.0.0.1:${port}/api/health`)).ok) return true; } catch { /* 等 */ }
  }
  return false;
}

const api = (port, token, p, body, method) => fetch(`http://127.0.0.1:${port}${p}`, {
  method: method || (body ? 'POST' : 'GET'),
  headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
  ...(body ? { body: JSON.stringify(body) } : {}),
}).then(async r => {
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  return { status: r.status, data };
});

let serverA = null;
let serverB = null;

try {
  /* ---------- ① 造数据 ---------- */
  prepare(SRC);
  serverA = startServer(PORT_A, SRC);
  if (!await waitReady(PORT_A)) throw new Error('服务 A 未就绪');

  const admin = await api(PORT_A, null, '/api/auth/login', { username: 'administrator', password: ADMIN_PASS });
  out.adminLogin = admin.status;
  const adminToken = admin.data?.token;

  const stu = await api(PORT_A, null, '/api/auth/register', { username: 'bk_stu', password: 'pass1234' });
  const stuToken = stu.data?.token;
  const stuId = stu.data?.user?.id;

  /* 提交一份代码（源码落盘加密） */
  const CODE = 'a=int(input())\nb=int(input())\nprint(a+b)';
  await api(PORT_A, stuToken, '/api/judge', { code: CODE, questionId: 'b01', language: 'python' });

  /* 班级 */
  const cls = await api(PORT_A, adminToken, '/api/admin/classes', { name: '备份1班' });
  await api(PORT_A, adminToken, `/api/admin/classes/${cls.data?.id}/members`, { ids: [stuId], mode: 'add' });

  /* 作业 */
  const asg = await api(PORT_A, adminToken, '/api/admin/assignments', {
    title: '备份作业', questionIds: ['b02', 'b03'], classIds: [cls.data?.id], dueAt: Date.now() + 86400000,
  });
  out.assignmentCreated = asg.status;

  /*
   * 作业作答：必须带 assignmentId 才计入作业完成度。
   * 用 b03 而非 b01 —— 判题冷却按「用户 + 题目」计数，同一题连续判会 429。
   */
  const asgJudge = await api(PORT_A, stuToken, '/api/judge', {
    code: CODE, questionId: 'b03', language: 'python', assignmentId: asg.data?.id,
  });
  out.asgJudgeStatus = asgJudge.status;

  /* 考试（结束后保留成绩） */
  const exam = await api(PORT_A, adminToken, '/api/exam/start', {
    title: '备份考试', questionIds: ['b02'], durationMs: 600000,
  });
  const examId = exam.data?.exam?.id;
  const examJudge = await api(PORT_A, stuToken, '/api/judge', { code: CODE, questionId: 'b02', language: 'python' });
  out.examJudgeStatus = examJudge.status;
  await api(PORT_A, adminToken, '/api/exam/end', { examId });

  /* 记录备份前的关键指标 */
  const beforeSub = await api(PORT_A, adminToken, '/api/admin/submissions?limit=20');
  const beforeExam = await api(PORT_A, adminToken, `/api/admin/exams/${examId}`);
  /* 作业详情用学生端接口：它返回完整记录（含 answers），管理端只给进度摘要 */
  const beforeAsg = await api(PORT_A, stuToken, `/api/assignments/${asg.data?.id}`);

  out.before = {
    submissions: Array.isArray(beforeSub.data) ? beforeSub.data.length : 0,
    examAnswers: Object.keys(beforeExam.data?.exam?.answers?.[stuId] || {}).length,
    asgDone: Object.keys(beforeAsg.data?.answers?.[stuId] || {}).length,
  };

  /* ---------- ② 整站快照 ---------- */
  const bakRes = await fetch(`http://127.0.0.1:${PORT_A}/api/admin/backup?mode=full&encrypted=0`, {
    headers: { Authorization: 'Bearer ' + adminToken },
  });
  const bakText = await bakRes.text();
  const snapshot = JSON.parse(bakText);

  out.snapshotFormat = snapshot?._meta?.format;
  out.snapshotMode = snapshot?._meta?.mode;
  out.snapshotDisposition = bakRes.headers.get('content-disposition') || '';

  /* 日常导出的文件名，用来对比两种产物的命名 */
  const dailyRes = await fetch(`http://127.0.0.1:${PORT_A}/api/admin/backup?encrypted=0`, {
    headers: { Authorization: 'Bearer ' + adminToken },
  });
  await dailyRes.text();
  out.dailyDisposition = dailyRes.headers.get('content-disposition') || '';

  /*
   * 旧前缀（pyexam-）的备份要仍然可校验。
   *
   * 直接拿新快照改掉 _meta.format 喂给 verifySnapshot ——
   * 比另造一份完整旧格式数据更贴近真实场景：用户手里那份
   * 升级前的备份，除格式标识外与新格式完全一致。
   */
  try {
    const { verifySnapshot } = await import('../server/backup.js');
    const legacy = JSON.parse(JSON.stringify(snapshot));
    legacy._meta.format = 'pyexam-snapshot-v2';
    const legacyResult = await verifySnapshot(legacy);
    out.legacyFormatsAccepted = legacyResult?.formatOk === true;
  } catch (e) {
    out.legacyFormatsAccepted = false;
    out.legacyError = e.message;
  }
  out.snapshotFiles = Object.keys(snapshot?.files || {});
  out.hasQuestions = 'questions.json' in (snapshot?.files || {});
  out.hasSolutions = 'solutions.json' in (snapshot?.files || {});
  out.hasSubmissions = 'submissions.json' in (snapshot?.files || {});
  out.hasExams = 'exams.json' in (snapshot?.files || {});
  out.hasAssignments = 'assignments.json' in (snapshot?.files || {});
  out.hasClasses = 'classes.json' in (snapshot?.files || {});
  out.noSecretsInSnapshot = !('vault.key' in (snapshot?.files || {})) && !('pepper.key' in (snapshot?.files || {}));
  out.secretsRecorded = (snapshot?._meta?.secrets || []).length;
  out.vaultFpRecorded = !!(snapshot?._meta?.keyFingerprints || {})['vault.key'];

  /* ---------- ③ 校验 ---------- */
  const v1 = await api(PORT_A, adminToken, '/api/admin/restore/verify', { snapshot });
  out.verifyOk = v1.data?.ok;
  out.verifyFiles = (v1.data?.fileChecks || []).length;
  out.verifyKeyMatch = (v1.data?.keyChecks || []).every(k => k.status === 'match' || k.status === 'not-recorded' || k.status === 'absent');

  /* 篡改一个文件内容 → 校验失败 */
  const tampered = JSON.parse(bakText);
  const victim = Object.keys(tampered.files).find(n => n.endsWith('.json'));
  tampered.files[victim] = tampered.files[victim] + '\n';
  const v2 = await api(PORT_A, adminToken, '/api/admin/restore/verify', { snapshot: tampered });
  out.tamperDetected = v2.data?.ok === false;

  /* 密钥指纹不匹配 → 报告问题 */
  const wrongKey = JSON.parse(bakText);
  const keyChecksBefore = (wrongKey._meta.keyFingerprints || {})['vault.key'];
  wrongKey._meta.keyFingerprints['vault.key'] = 'deadbeefdeadbeef';
  const v3 = await api(PORT_A, adminToken, '/api/admin/restore/verify', { snapshot: wrongKey });
  out.keyMismatchDetected = v3.data?.ok === false;
  out.keyFingerprintDiffers = keyChecksBefore !== 'deadbeefdeadbeef';

  /* 停服后写备份文件 */
  try { serverA.kill('SIGKILL'); } catch { /* 忽略 */ }
  serverA = null;
  await sleep(1200);

  const bakFile = path.join(ROOT, 'tools', '.tmp-snapshot.json');
  fs.writeFileSync(bakFile, bakText, 'utf8');

  /* ---------- ④ 恢复到空目录 ---------- */
  prepare(DST);
  /* 提交历史与密钥不来自快照，需单独补：密钥是「另行保管」的那部分 */
  fs.copyFileSync(path.join(SRC, 'vault.key'), path.join(DST, 'vault.key'));
  fs.copyFileSync(path.join(SRC, 'pepper.key'), path.join(DST, 'pepper.key'));
  fs.copyFileSync(path.join(SRC, 'session.key'), path.join(DST, 'session.key'));

  const restore = spawnSync(process.execPath,
    ['tools/restore-backup.js', bakFile, '--data-dir', DST, '--port', String(PORT_A)],
    { cwd: ROOT, encoding: 'utf8' });

  out.restoreExit = restore.status;
  out.restoreStdout = (restore.stdout || '').split('\n').filter(l => l.trim()).slice(0, 40).join('\n');
  out.restoreStderr = (restore.stderr || '').trim().split('\n').slice(0, 4).join(' | ');

  /* 恢复后的目录内容 */
  const dstFiles = fs.readdirSync(DST);
  out.restoredFiles = ['users.json', 'questions.json', 'solutions.json', 'submissions.json',
    'exams.json', 'assignments.json', 'classes.json'].filter(n => dstFiles.includes(n));
  /* 恢复前应把既有数据归档，而不是直接覆盖 */
  out.archiveCreated = dstFiles.some(n => n.startsWith('.pre-restore-'));

  /* 源码在磁盘上是密文 */
  const restoredSub = fs.readFileSync(path.join(DST, 'submissions.json'), 'utf8');
  out.diskEncrypted = restoredSub.includes('enc:v1:') && !restoredSub.includes('print(a+b)');

  /* ---------- ⑤ 起服务核验 ---------- */
  serverB = startServer(PORT_B, DST);
  if (!await waitReady(PORT_B)) throw new Error('服务 B 未就绪');

  /* 原账号能登录 */
  const relogin = await api(PORT_B, null, '/api/auth/login', { username: 'bk_stu', password: 'pass1234' });
  out.reloginStatus = relogin.status;
  const stuToken2 = relogin.data?.token;

  /* 加密源码能读取 */
  const subs2 = await api(PORT_B, stuToken2, '/api/submissions?limit=20');
  const first = (Array.isArray(subs2.data) ? subs2.data : [])[0];
  const one = first ? await api(PORT_B, stuToken2, '/api/submissions/' + first.id) : { data: null };
  out.decryptedCode = one.data?.code === CODE;

  /* 考试成绩与作业进度一致 */
  const adminB = await api(PORT_B, null, '/api/auth/login', { username: 'administrator', password: ADMIN_PASS });
  const afterExam = await api(PORT_B, adminB.data?.token, `/api/admin/exams/${examId}`);
  const afterAsg = await api(PORT_B, stuToken2, `/api/assignments/${asg.data?.id}`);

  out.after = {
    examAnswers: Object.keys(afterExam.data?.exam?.answers?.[stuId] || {}).length,
    asgDone: Object.keys(afterAsg.data?.answers?.[stuId] || {}).length,
  };
  out.examMatches = out.before.examAnswers === out.after.examAnswers;
  out.asgMatches = out.before.asgDone === out.after.asgDone;

  try { fs.rmSync(bakFile, { force: true }); } catch { /* 忽略 */ }

} catch (e) {
  out.fatal = e.message;
} finally {
  for (const s of [serverA, serverB]) { if (s) { try { s.kill('SIGKILL'); } catch { /* 忽略 */ } } }
  await sleep(400);
  for (const d of [SRC, DST]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 占用 */ } }
}

const verdict = {
  noFatal: !out.fatal,
  adminLogin: out.adminLogin === 200,

  snapshotIsFull: out.snapshotMode === 'full',
  snapshotFormatV2: out.snapshotFormat === 'code-judge-snapshot-v2',

  /*
   * 文件名区分两种产物，且带时分。
   *
   * 只到日期的话，同一天导出两次会互相覆盖；不写种类的话，
   * 日常导出和整站快照混在一个下载目录里，恢复时得逐个打开看格式。
   */
  snapshotNamedSnapshot: /code-judge-snapshot-\d{8}-\d{4}\.json/.test(out.snapshotDisposition || ''),
  dailyNamedDaily: /code-judge-daily-\d{8}-\d{4}\.json/.test(out.dailyDisposition || ''),

  /*
   * 旧前缀的备份仍可读取。
   *
   * 改前缀只是命名规范化，数据结构和语义都没变 ——
   * 升级前导出的文件不该因此作废。
   */
  legacyFormatAccepted: out.legacyFormatsAccepted === true,

  /*
   * 后台必须有恢复入口。
   *
   * 恢复本身要停服执行（命令行），但「这份备份能不能用」可以在线校验 ——
   * 界面上没有入口时，用户只能靠翻文档才知道该怎么查，实际表现为
   * 「只看见下载按钮，找不到恢复在哪」。
   */
  adminHasRestorePanel: (() => {
    try {
      const html = fs.readFileSync('public/admin.html', 'utf8');
      return /id="restoreCheck"/.test(html)
        && /id="restorePick"/.test(html)
        && /restore-backup\.js/.test(html);
    } catch { return false; }
  })(),
  adminWiresVerify: (() => {
    try {
      const js = fs.readFileSync('public/js/admin.js', 'utf8');
      return /api\.adminVerifyRestore\(/.test(js);
    } catch { return false; }
  })(),
  namesDiffer: (() => {
    const pick = d => (d.match(/code-judge-[a-z]+-\d{8}-\d{4}/) || [''])[0].replace(/-\d{8}-\d{4}$/, '');
    const a = pick(out.snapshotDisposition || '');
    const b = pick(out.dailyDisposition || '');
    /* 两边都没匹配到时也算失败 —— 不能让空串相等蒙混过关 */
    return !!a && !!b && a !== b;
  })(),
  includesQuestions: out.hasQuestions === true,
  includesSolutions: out.hasSolutions === true,
  includesSubmissions: out.hasSubmissions === true,
  includesExams: out.hasExams === true,
  includesAssignments: out.hasAssignments === true,
  includesClasses: out.hasClasses === true,
  excludesSecrets: out.noSecretsInSnapshot === true,
  recordsSecretFingerprints: out.secretsRecorded >= 2 && out.vaultFpRecorded === true,

  verifyPasses: out.verifyOk === true,
  verifyChecksKeys: out.verifyKeyMatch === true,
  tamperDetected: out.tamperDetected === true,
  keyMismatchDetected: out.keyMismatchDetected === true,

  restoreSucceeds: out.restoreExit === 0,
  restoredCoreFiles: (out.restoredFiles || []).length >= 6,
  archiveBeforeOverwrite: out.archiveCreated === true,
  diskRemainsEncrypted: out.diskEncrypted === true,

  examAnswerRecorded: (out.before?.examAnswers || 0) >= 1,
  assignmentAnswerRecorded: (out.before?.asgDone || 0) >= 1,

  reloginWorks: out.reloginStatus === 200,
  encryptedCodeReadable: out.decryptedCode === true,
  examScoreMatches: out.examMatches === true,
  assignmentMatches: out.asgMatches === true,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
