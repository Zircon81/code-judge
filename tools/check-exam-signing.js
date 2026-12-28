/**
 * 考试作答也带签名。
 *
 * 学生开考后提交代码，走 exam.js 的 recordAnswer —— 那份作答
 * 之前只存明文代码，没有签名。这里验它现在也带 signedAt + signature，
 * 且验签通过（代码、时间戳、用户都对得上）。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (9720 + Math.floor(Math.random() * 10));
const BASE = 'http://127.0.0.1:' + PORT;
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const ADMIN_PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));

/*
 * 父进程也要指向 data-test —— 验签时动态 import 的 auth.js 靠它
 * 决定读哪个 users.json。不设的话 findUserById 读的是真实 data/，
 * 拿到空用户，验签自然失败。
 */
process.env.PYEXAM_DATA_DIR = DATA_TEST;

fs.rmSync(DATA_TEST, { recursive: true, force: true });
fs.mkdirSync(DATA_TEST, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, 'public', 'data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DATA_TEST, f));
}
for (const f of ['users.json', 'submissions.json', 'exams.json', 'drafts.json', 'classes.json']) {
  fs.writeFileSync(path.join(DATA_TEST, f), '[]', 'utf8');
}

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1', ADMIN_PASSWORD: ADMIN_PASS, PYEXAM_DATA_DIR: DATA_TEST, PYEXAM_DISABLE_DOCKER: '1' },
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
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data };
};

try {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { /* 等 */ }
  }

  const login = await api(null, '/api/auth/login', { username: 'administrator', password: ADMIN_PASS });
  const adminToken = login.data?.token;

  /* 注册学生 */
  const stu = await api(null, '/api/auth/register', { username: 'exam_sign', password: 'pass1234' });
  const stuToken = stu.data?.token;
  const stuId = stu.data?.user?.id;

  /* 开一场考试（只有 b01） */
  const start = await api(adminToken, '/api/exam/start', {
    title: '签名验证考试', questionIds: ['b01'], durationMs: 1800000,
  });
  out.startStatus = start.status;
  const examId = start.data?.exam?.id;

  /* 学生作答 */
  const judge = await api(stuToken, '/api/judge', {
    code: 'a=int(input())\nb=int(input())\nprint(a+b)', questionId: 'b01', language: 'python',
  });
  out.judgeStatus = judge.status;

  /* 查考试详情，看作答是否带签名（answers 挂在 detail.data.exam 下） */
  const detail = await api(adminToken, '/api/admin/exams/' + examId);
  const exam = detail.data?.exam || detail.data || {};
  const answer = exam.answers?.[stuId]?.b01;
  out.detailStatus = detail.status;
  out.answersKeys = exam.answers ? Object.keys(exam.answers) : [];

  out.answerHasSignature = !!(answer?.signature);
  out.answerHasSignedAt = typeof answer?.signedAt === 'number';
  out.answerCodeRaw = answer?.code || '';

  /*
   * 磁盘上的源码是密文（`enc:v1:…`），签名是对明文算的。
   *
   * 直接拿密文验签必然失败 —— 不是签名坏了，而是验的对象变了。
   * 先解密再验，与 buildSummary 下发前的处理一致。
   */
  const vault = await import('../server/vault.js');
  /* 在服务进程之外读密文，必须先装载同一个 vault.key，否则解不出来 */
  await vault.initVault().catch(() => null);
  const plainCode = vault.openText(answer?.code || '');
  out.answerCode = plainCode;
  out.storedEncrypted = /^enc:v1:/.test(out.answerCodeRaw);
  out.plainReadable = plainCode.length > 0 && !plainCode.startsWith('enc:v1:');

  /* 验签：用学生的公钥重算 */
  if (answer?.signature) {
    const signing = await import('../server/signing.js');
    const auth = await import('../server/auth.js');

    const full = await auth.findUserById(stuId);
    const pub = full?.signKey?.public || '';

    const valid = signing.verifyCode(pub, stuId, plainCode, answer.signedAt, answer.signature);
    out.signatureValid = valid;

    /* 篡改代码后验不过 */
    out.tamperedRejected = !signing.verifyCode(pub, stuId, 'print("hacked")', answer.signedAt, answer.signature);
  }

  /* 收卷 */
  await api(adminToken, '/api/exam/end', { examId });
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  startStatus: out.startStatus === 200,
  judgeStatus: out.judgeStatus === 200,
  answerHasSignature: out.answerHasSignature === true,
  answerHasSignedAt: out.answerHasSignedAt === true,

  /* 源码落盘加密：磁盘上应为密文，解密后可读 */
  storedEncrypted: out.storedEncrypted === true,
  plainReadable: out.plainReadable === true,

  signatureValid: out.signatureValid === true,
  tamperedRejected: out.tamperedRejected === true,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
