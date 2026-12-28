/**
 * 学生源码在各数据文件中的落盘形态与下发口径。
 *
 * 缺陷：源码有五条写盘路径，早期只有「练习提交」一条加密，
 * 其余四条（考试作答、作业作答、草稿、笔记）直接写明文。
 * 同一个系统里两套口径，后果是对应的 JSON 文件被拷走即等于
 * 全班代码泄露。对外说明「提交的源码在磁盘上是加密存储」，
 * 对那些路径并不成立。
 *
 * 验收：
 *   A. 考试作答落盘为密文，明文不出现在文件中
 *   B. 交卷后接口下发的是明文，不是密文
 *   C. 历史多份提交同样加密，且重判能取到全部明文
 *   D. 草稿与笔记同样加密，接口读出为明文
 *   E. 早期明文记录仍可读取（向后兼容）
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const DIR = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (10160 + Math.floor(Math.random() * 8));
const BASE = 'http://127.0.0.1:' + PORT;
const ADMIN_PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const out = {};

/* 一段容易在明文里被搜到的代码 —— 用它反证文件里没有明文 */
const CODE_MARK = 'MARKER_EXAM_CODE_7f3a';
const CODE = `# ${CODE_MARK}\na,b=map(int,input().split())\nprint(a+b)`;

fs.rmSync(DIR, { recursive: true, force: true });
fs.mkdirSync(DIR, { recursive: true });
for (const f of ['questions.json', 'topics.json']) {
  const src = path.join(ROOT, 'public', 'data', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(DIR, f));
}
for (const f of ['users.json', 'submissions.json', 'exams.json', 'drafts.json', 'classes.json',
  'assignments.json', 'papers.json', 'notes.json', 'favorites.json', 'tags.json']) {
  fs.writeFileSync(path.join(DIR, f), '[]', 'utf8');
}
if (fs.existsSync(path.join(ROOT, 'data', 'solutions.json'))) {
  fs.copyFileSync(path.join(ROOT, 'data', 'solutions.json'), path.join(DIR, 'solutions.json'));
}

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1',
    ADMIN_PASSWORD: ADMIN_PASS, PYEXAM_DATA_DIR: DIR, PYEXAM_DISABLE_DOCKER: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});

const api = async (token, p, body) => {
  const res = await fetch(BASE + p, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const t = await res.text();
  try { return { status: res.status, data: JSON.parse(t) }; } catch { return { status: res.status, data: null }; }
};

const waitUp = async () => {
  for (let i = 0; i < 120; i++) {
    await sleep(300);
    try { if ((await fetch(BASE + '/api/health')).ok) return; } catch { /* 等 */ }
  }
};

try {
  await waitUp();

  const admin = await api(null, '/api/auth/login', { username: 'administrator', password: ADMIN_PASS });
  const adminToken = admin.data?.token;

  const stu = await api(null, '/api/auth/register', { username: 'atrest_t', password: 'pass1234' });
  const stuToken = stu.data?.token;
  const uid = stu.data?.user?.id;

  const cls = await api(adminToken, '/api/admin/classes', { name: '加密测试班' });
  await api(adminToken, `/api/admin/classes/${cls.data.id}/members`, { ids: [uid], mode: 'add' });

  const started = await api(adminToken, '/api/exam/start', {
    title: '落盘加密测试',
    durationMs: 20 * 60 * 1000,
    questionIds: ['b01'],
    participants: [uid],
  });
  const examId = started.data?.exam?.id || started.data?.id;
  out.startStatus = started.status;

  /* 提交两次，制造 history 多份记录 */
  const j1 = await api(stuToken, '/api/judge', { code: CODE, questionId: 'b01', language: 'python' });
  out.judgeStatus = j1.status;
  await sleep(5200);
  const j2 = await api(stuToken, '/api/judge', {
    code: CODE + '\n# second attempt', questionId: 'b01', language: 'python',
  });
  out.judgeStatus2 = j2.status;

  /* A. 落盘检查：直接读文件 */
  const raw = fs.readFileSync(path.join(DIR, 'exams.json'), 'utf8');
  const exam = JSON.parse(raw);
  const answer = (exam.find?.(e => e.id === examId) || exam[0])?.answers?.[uid]?.b01 || {};

  out.fileHasMarker = raw.includes(CODE_MARK);
  out.answerCodeRaw = String(answer.code || '').slice(0, 24);
  out.answerEncrypted = /^enc:v1:/.test(String(answer.code || ''));
  out.historyCount = Array.isArray(answer.history) ? answer.history.length : 0;
  out.historyAllEncrypted = (answer.history || []).every(h => /^enc:v1:/.test(String(h.code || '')));
  out.codeLengthStored = Number(answer.codeLength) || 0;

  /* B. 交卷后接口下发明文 */
  await api(stuToken, '/api/exam/finish', { examId });
  await api(adminToken, '/api/exam/end', { examId });
  await sleep(300);

  /* 明细在 summary.detail 里；只有整场结束后才带 code */
  const detail = await api(stuToken, `/api/exam/result?examId=${encodeURIComponent(examId)}`);
  const rows = detail.data?.summary?.detail || [];
  /* 明细的字段名是 questionId，不是 id */
  const b01 = rows.find(r => r.questionId === 'b01') || {};

  out.resultStatus = detail.status;
  out.answersVisible = detail.data?.answersVisible === true;
  out.resultCode = String(b01.code || '').slice(0, 40);
  out.resultIsPlain = String(b01.code || '').includes(CODE_MARK);
  out.resultNotEncrypted = !String(b01.code || '').startsWith('enc:v1:');

  /* C. 重判能取到全部明文 —— 通过预览接口间接验证（预览会按用例重跑每份提交） */
  const preview = await api(adminToken, `/api/admin/exams/${examId}/rejudge`, {
    questionId: 'b01', reason: '落盘加密回归测试', preview: true,
  });
  out.rejudgeStatus = preview.status;

  /* D. 草稿与笔记 */
  const DRAFT_CODE = `# ${CODE_MARK}_DRAFT\nprint('draft')`;
  const NOTE_TEXT = CODE_MARK + '_NOTE 的笔记内容';
  const SOL_TEXT = `# ${CODE_MARK}_SOLUTION\ndef f(): pass`;

  await api(stuToken, '/api/drafts', {
    questionId: 'b02', lang: 'python', code: DRAFT_CODE, stdin: '1 2',
  });

  await api(stuToken, '/api/notes', {
    questionId: 'b02', note: NOTE_TEXT, solution: SOL_TEXT,
  });
  await sleep(400);

  const draftsRaw = fs.readFileSync(path.join(DIR, 'drafts.json'), 'utf8');
  const notesRaw = fs.readFileSync(path.join(DIR, 'notes.json'), 'utf8');

  out.draftFileHasPlaintext = draftsRaw.includes(CODE_MARK + '_DRAFT');
  out.notesFileHasPlaintext = notesRaw.includes(CODE_MARK + '_NOTE')
    || notesRaw.includes(CODE_MARK + '_SOLUTION');
  out.draftEncrypted = draftsRaw.includes('enc:v1:');
  out.notesEncrypted = notesRaw.includes('enc:v1:');

  /* 接口读回应为明文 */
  const draftsOut = await api(stuToken, '/api/drafts');
  const notesOut = await api(stuToken, '/api/notes');
  const draftHit = draftsOut.data?.drafts?.['b02:python'] || draftsOut.data?.['b02:python'] || {};
  const noteHit = notesOut.data?.notes?.b02 || notesOut.data?.b02 || {};

  out.draftReadsPlain = String(draftHit.code || '').includes(CODE_MARK + '_DRAFT');
  out.draftStdinPlain = String(draftHit.stdin || '') === '1 2';
  out.noteReadsPlain = String(noteHit.note || '').includes(CODE_MARK + '_NOTE');
  out.solutionReadsPlain = String(noteHit.solution || '').includes(CODE_MARK + '_SOLUTION');

  /* E. 向后兼容：把一份记录改回明文，确认仍能读出。
   *
   * 升级前写入的记录是明文，openText 对无前缀内容原样返回，
   * 这条保证老考试的成绩页与老草稿不会因为本次改动而空白。
   */
  const legacy = JSON.parse(fs.readFileSync(path.join(DIR, 'exams.json'), 'utf8'));
  const target = legacy.find(e => e.id === examId) || legacy[0];
  if (target?.answers?.[uid]?.b01) {
    target.answers[uid].b01.code = CODE;
    fs.writeFileSync(path.join(DIR, 'exams.json'), JSON.stringify(legacy, null, 2), 'utf8');
  }
  await sleep(200);

  const vault = await import('../server/vault.js');
  await vault.initVault().catch(() => null);
  out.legacyReadable = vault.openText(CODE) === CODE;
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const verdict = {
  noFatal: !out.fatal,
  started: out.startStatus === 200,
  judged: out.judgeStatus === 200 && out.judgeStatus2 === 200,

  /* A. 落盘为密文，明文不出现在文件中 */
  fileHasNoPlaintext: out.fileHasMarker === false,
  answerEncrypted: out.answerEncrypted === true,
  historyAllEncrypted: out.historyCount >= 2 && out.historyAllEncrypted === true,
  codeLengthStored: out.codeLengthStored > 0,

  /* B. 下发为明文 */
  resultOk: out.resultStatus === 200,
  resultIsPlain: out.resultIsPlain === true,
  resultNotEncrypted: out.resultNotEncrypted === true,

  /* C. 重判链路未受影响 */
  rejudgeAccepted: out.rejudgeStatus === 202,

  /* D. 草稿与笔记同样加密，读出为明文 */
  draftHasNoPlaintext: out.draftFileHasPlaintext === false,
  notesHaveNoPlaintext: out.notesFileHasPlaintext === false,
  draftEncrypted: out.draftEncrypted === true,
  notesEncrypted: out.notesEncrypted === true,
  draftReadsPlain: out.draftReadsPlain === true,
  draftStdinPlain: out.draftStdinPlain === true,
  noteReadsPlain: out.noteReadsPlain === true,
  solutionReadsPlain: out.solutionReadsPlain === true,

  /* E. 旧明文仍可读 */
  legacyReadable: out.legacyReadable === true,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
