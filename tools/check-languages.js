/**
 * Phase 4：多语言判题。
 *
 * 当前机器没装 gcc/g++，所以这里验证的是「降级路径」：
 *   · /api/languages 如实报告哪种语言可用
 *   · 提交 C 代码时给出明确的 CE 而不是崩溃或空结果
 *   · Python 判题完全不受影响
 *
 * 装了编译器之后再跑，同一脚本会自动验证编译与运行是否正确。
 *
 * 用法：node tools/check-languages.js
 */
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5431);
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

  const stu = client();
  await stu('/api/auth/register', { method: 'POST', body: { username: 'stu_lang', password: 'pass1234' } });

  // ① 语言清单
  const langs = await stu('/api/languages');
  out.languages = {
    status: langs.status,
    list: (langs.data?.languages || []).map(l => `${l.id}:${l.ready ? 'ready' : 'missing'}${l.hint ? '(' + l.hint + ')' : ''}`),
  };
  out.cReady = (langs.data?.languages || []).find(l => l.id === 'c')?.ready === true;

  // ② Python 仍正常
  const py = await stu('/api/judge', {
    method: 'POST',
    body: {
      questionId: 'b01',
      language: 'python',
      code: 'a, b = map(int, input().split())\nprint(a + b)',
    },
  });
  out.python = {
    status: py.status,
    all: py.data?.all,
    language: py.data?.language,
    passed: py.data?.passed,
  };

  // ③ C 代码：没编译器时应是明确的 CE
  const c = await stu('/api/judge', {
    method: 'POST',
    body: {
      questionId: 'b01',
      language: 'c',
      code: '#include <stdio.h>\nint main(){int a,b;scanf("%d %d",&a,&b);printf("%d",a+b);return 0;}',
    },
  });
  const cFirst = (c.data?.cases || [])[0] || {};
  out.c = {
    status: c.status,
    language: c.data?.language,
    compileError: !!c.data?.compileError,
    caseStatus: cFirst.status,
    stderrHead: String(cFirst.stderr || '').split('\n').filter(Boolean).slice(0, 2).join(' | ').slice(0, 120),
  };

  // ④ 未知语言退回 python
  const weird = await stu('/api/judge', {
    method: 'POST',
    body: {
      questionId: 'b01',
      language: 'brainfuck',
      code: 'a, b = map(int, input().split())\nprint(a + b)',
    },
  });
  out.unknownLanguage = { language: weird.data?.language, all: weird.data?.all };
} catch (e) {
  out.fatal = e.message;
} finally {
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

console.log(JSON.stringify(out, null, 1));
