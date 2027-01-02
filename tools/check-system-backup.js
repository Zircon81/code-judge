/**
 * 系统状态 + 数据备份。
 *
 * 备份的验收标准不是「能下载」，而是「下载回来的东西能还原」：
 * 文件齐全、内容可解析、**不含密钥**。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (8940 + Math.floor(Math.random() * 10));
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
if (fs.existsSync(path.join(ROOT, 'data', 'solutions.json'))) {
  fs.copyFileSync(path.join(ROOT, 'data', 'solutions.json'), path.join(DATA_TEST, 'solutions.json'));
}
for (const f of ['users.json', 'submissions.json', 'exams.json', 'reviews.json']) {
  fs.writeFileSync(path.join(DATA_TEST, f), '[]', 'utf8');
}
for (const f of ['ai-config.json', 'ai-user-keys.json']) {
  fs.writeFileSync(path.join(DATA_TEST, f), '{}', 'utf8');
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

  /* 造点数据，让备份里有东西 */
  await api(null, '/api/auth/register', { username: 'bk_' + Math.random().toString(36).slice(2, 5), password: 'pass1234' });

  /* ---------------- 系统状态 ---------------- */
  const sys = await api(token, '/api/admin/system');
  out.systemStatus = sys.status;
  out.system = {
    uptimeMs: sys.data?.run?.uptimeMs,
    nodeVersion: sys.data?.run?.nodeVersion,
    memMb: sys.data?.run?.memMb,
    isolation: sys.data?.judge?.isolation,
    isolationLabel: sys.data?.judge?.isolationLabel,
    storage: sys.data?.run?.submissionsFormat,
    languages: sys.data?.judge?.languages,
    timeoutMs: sys.data?.judge?.timeoutMs,
    totalBytes: sys.data?.data?.totalBytes,
    fileCount: (sys.data?.data?.files || []).length,
    topFile: sys.data?.data?.files?.[0]?.name,
  };

  /* ---------------- 数据备份 ---------------- */
  const res = await fetch(BASE + '/api/admin/backup?encrypted=0', {
    headers: { Authorization: 'Bearer ' + token },
  });
  const buf = Buffer.from(await res.arrayBuffer());
  out.backupStatus = res.status;
  out.backupDisposition = res.headers.get('content-disposition');
  out.backupBytes = buf.length;

  let backup = null;
  try { backup = JSON.parse(buf.toString('utf8')); } catch { backup = null; }

  out.backup = backup
    ? {
      format: backup._meta?.format,
      fileKeys: Object.keys(backup.files || {}),
      /* 每个值都应该是能解析的 JSON 字符串 */
      allParse: Object.values(backup.files || {}).every(v => {
        try { JSON.parse(v); return true; } catch { return false; }
      }),
    }
    : null;

  /*
   * 检查「有没有把密钥文件打进去」，不是「正文里有没有这几个词」。
   *
   * 第一版用全文正则，结果被 `_meta.note` 里那句
   * 「pepper.key 与 session.key 不在备份内」判成泄露 ——
   * 提示语本身提到了文件名，而文件并不在里面。
   */
  const keysInBackup = Object.keys(backup?.files || {});
  out.leaksKeys = keysInBackup.some(k => /^(pepper|session)\.key$/.test(k));
  out.containsSolutions = keysInBackup.includes('solutions.json');
  out.containedFiles = keysInBackup;

  /* 整站快照：在用户数据之上还要带平台 AI 配置等，才能在空目录重建等价服务 */
  const fullRes = await fetch(BASE + '/api/admin/backup?mode=full&encrypted=0', {
    headers: { Authorization: 'Bearer ' + token },
  });
  let full = null;
  try { full = JSON.parse(Buffer.from(await fullRes.arrayBuffer()).toString('utf8')); } catch { full = null; }
  out.full = {
    status: fullRes.status,
    format: full?._meta?.format,
    fileKeys: Object.keys(full?.files || {}),
  };
} catch (e) {
  out.fatal = e.message;
} finally {
  try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
  await sleep(300);
  try { fs.rmSync(DATA_TEST, { recursive: true, force: true }); } catch { /* 占用 */ }
}

const keys = out.backup?.fileKeys || [];
const fullKeys = out.full?.fileKeys || [];

const verdict = {
  /* 系统状态 */
  systemOk: out.systemStatus === 200,
  hasUptime: Number.isFinite(out.system?.uptimeMs) && out.system.uptimeMs >= 0,
  hasNodeVersion: /^v\d+/.test(out.system?.nodeVersion || ''),
  hasMem: Number.isFinite(out.system?.memMb) && out.system.memMb > 0,
  hasIsolation: ['docker', 'jobrunner', 'process'].includes(out.system?.isolation)
    && !!out.system?.isolationLabel,
  storageReported: ['SQLite','JSON'].includes(out.system?.storage),
  hasLanguages: Array.isArray(out.system?.languages) && out.system.languages.length > 0,
  hasDataSizes: Number.isFinite(out.system?.totalBytes) && out.system.totalBytes > 0,

  /* 备份 */
  backupOk: out.backupStatus === 200,
  hasFormatTag: out.backup?.format === 'code-judge-daily-v1',
  filenameEncoded: /filename\*=UTF-8''/.test(out.backupDisposition || ''),

  /* 该有的都在 */
  includesUsers: keys.includes('users.json'),
  includesSubmissions: keys.includes('submissions.json'),
  includesExams: keys.includes('exams.json'),
  includesReviews: keys.includes('reviews.json'),
  includesUserKeys: keys.includes('ai-user-keys.json'),

  /* 整站快照：平台 AI 配置与用户数据齐全 */
  fullOk: out.full?.status === 200 && out.full?.format === 'code-judge-snapshot-v2',
  fullIncludesAiConfig: fullKeys.includes('ai-config.json'),
  fullIncludesReviews: fullKeys.includes('reviews.json'),
  fullIncludesSolutions: fullKeys.includes('solutions.json'),

  /* 密钥绝不出现 */
  noSecrets: out.leaksKeys === false,
  noSolutions: out.containsSolutions === false,

  /* 内容能还原：每个值都是合法 JSON */
  contentParsable: out.backup?.allParse === true,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
