/**
 * 多语言答案 + 考试技术栈。
 *   ① 三种语言的答案互不覆盖，各存各的
 *   ② 学生按 language 取到对应版本
 *   ③ 没有某语言时返回 solution: null + available 列表（前端据此提示）
 *   ④ 旧格式（扁平 code）仍然能读，视为 python
 *   ⑤ 考试能带 language，学生进考试时能拿到
 * 用法：node tools/check-multilang-solution.js
 */
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5461);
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
  for (let i = 0; i < 120; i++) { await sleep(300); if (/机考训练/.test(log)) break; }
  await sleep(700);

  const admin = client();
  const stu = client();
  await admin('/api/auth/login', { method: 'POST', body: { username: 'administrator', password: PASS } });
  await stu('/api/auth/register', { method: 'POST', body: { username: 'stu_ml', password: 'pass1234' } });

  // ① 分别写三种语言的答案
  await admin('/api/admin/solutions/b01', { method: 'PUT', body: { language: 'python', code: 'print("py")', complexity: 'O(1)', idea: 'py 版' } });
  await admin('/api/admin/solutions/b01', { method: 'PUT', body: { language: 'c', code: '#include <stdio.h>\nint main(){return 0;}', complexity: 'O(1)', idea: 'c 版' } });
  await admin('/api/admin/solutions/b01', { method: 'PUT', body: { language: 'cpp', code: '#include <iostream>\nint main(){}', complexity: 'O(1)', idea: 'cpp 版' } });

  // ② 三种语言各取一次
  const get = async lang => {
    const r = await stu('/api/solution/b01' + (lang ? '?language=' + lang : ''));
    return { status: r.status, lang: r.data?.language, code: r.data?.solution?.code?.slice(0, 20), available: r.data?.available };
  };

  out.python = await get('python');
  out.c = await get('c');
  out.cpp = await get('cpp');
  out.noLang = await get('');

  // ③ 没有 java 版
  const java = await stu('/api/solution/b01?language=java');
  out.missing = {
    status: java.status,
    solution: java.data?.solution,
    available: java.data?.available,
    hint: java.data?.hint,
  };

  // ⑤ 考试带技术栈
  const exam = await admin('/api/exam/start', {
    method: 'POST',
    body: { title: 'C 语言考试', durationMs: 20 * 60 * 1000, questionIds: ['b01'], language: 'c' },
  });
  out.examCreate = { status: exam.status, language: exam.data?.exam?.language };

  const mode = await stu('/api/exam/current');
  out.examForStudent = {
    status: mode.status,
    language: mode.data?.exam?.language,
    title: mode.data?.exam?.title,
  };

  // 改语言
  const examId = exam.data?.exam?.id;
  const patch = await admin('/api/admin/exams/' + examId, { method: 'PATCH', body: { language: 'cpp' } });
  out.examPatch = { status: patch.status, language: patch.data?.language };
} catch (e) {
  out.fatal = e.message;
} finally {
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

const allThree = ['python', 'c', 'cpp'];
const each = (value, lang) => value?.status === 200
  && value?.lang === lang
  && String(value?.code || '').length > 0
  && allThree.every(item => (value?.available || []).includes(item));

out.verdict = {
  pythonSolution: each(out.python, 'python'),
  cSolution: each(out.c, 'c'),
  cppSolution: each(out.cpp, 'cpp'),
  defaultIsPython: out.noLang?.lang === 'python' && /py/.test(out.noLang?.code || ''),
  missingLanguageExplained: out.missing?.status === 200
    && out.missing?.solution === null
    && allThree.every(item => (out.missing?.available || []).includes(item))
    && /JAVA/i.test(out.missing?.hint || ''),
  examLanguageSet: out.examCreate?.status === 200 && out.examCreate?.language === 'c',
  studentSeesExamLanguage: out.examForStudent?.status === 200
    && out.examForStudent?.language === 'c',
  /* 考试已开始，改技术栈会被守卫拒绝（只能改名称） */
  examLanguageLocked: out.examPatch?.status === 409,
  noFatal: !out.fatal,
};
out.verdict.allPass = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allPass) process.exitCode = 1;
