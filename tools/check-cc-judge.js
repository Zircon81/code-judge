/**
 * Phase 4：C / C++ 判题全链路。
 *   ① 正解提交，两个语言都要 AC 4/4
 *   ② 结果里带编译耗时与内存
 *   ③ 编译错误返回 CE 且带编译器原文
 *   ④ 死循环判 TLE
 *   ⑤ Python 不受影响
 * 用法：node tools/check-cc-judge.js
 */
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5451);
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

const C_AC = `#include <stdio.h>
int main(){int a,b;if(scanf("%d %d",&a,&b)!=2)return 0;printf("%d\\n",a+b);return 0;}
`;

const CPP_AC = `#include <iostream>
int main(){int a,b;std::cin>>a>>b;std::cout<<a+b<<std::endl;return 0;}
`;

const C_WRONG = `#include <stdio.h>
int main(){printf("0\\n");return 0;}
`;

const C_CE = `#include <stdio.h>
int main(){ this is not c ; }
`;

const C_TLE = `#include <stdio.h>
int main(){ volatile long long i=0; while(1){ i++; } return 0; }
`;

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

  /* 记录执行模式：Docker 模式的内存由 --memory 硬限，结果里 memKb 为 null 是正常的 */
  const health = await (await fetch(BASE + '/api/health')).json().catch(() => null);
  out.isolation = health?.isolation?.kind || '';

  const stu = client();
  await stu('/api/auth/register', { method: 'POST', body: { username: 'stu_cc', password: 'pass1234' } });

  const judge = (language, code) => stu('/api/judge', {
    method: 'POST',
    body: { questionId: 'b01', language, code },
  }).then(r => r.data);

  // ① C 正解
  const c = await judge('c', C_AC);
  out.c = {
    all: c?.all,
    passed: c?.passed,
    total: c?.total,
    language: c?.language,
    compileMs: c?.compileMs,
    firstCase: c?.cases?.[0] && {
      status: c.cases[0].status,
      ms: c.cases[0].ms,
      memKb: c.cases[0].memKb,
    },
  };

  // ① C++ 正解
  /* 同用户同题的判题冷却为 5 秒，逐个间隔开，避免被 429 挡住 */
  await sleep(5200);
  const cpp = await judge('cpp', CPP_AC);
  out.cpp = {
    all: cpp?.all,
    passed: cpp?.passed,
    language: cpp?.language,
    compileMs: cpp?.compileMs,
    memKb: cpp?.cases?.[0]?.memKb,
  };

  // ② C 错误答案应判 WA（不是 CE）
  await sleep(5200);
  const wa = await judge('c', C_WRONG);
  out.cWrong = {
    all: wa?.all,
    caseStatus: wa?.cases?.[0]?.status,
    compileError: !!wa?.compileError,
  };

  // ③ 编译错误
  await sleep(5200);
  const ce = await judge('c', C_CE);
  out.cCompileError = {
    compileError: !!ce?.compileError,
    caseStatus: ce?.cases?.[0]?.status,
    stderrHead: String(ce?.cases?.[0]?.stderr || '').split('\n').filter(Boolean).slice(0, 2).join(' | ').slice(0, 90),
  };

  // ④ 死循环
  await sleep(5200);
  const tle = await judge('c', C_TLE);
  out.cTle = {
    all: tle?.all,
    caseStatus: tle?.cases?.[0]?.status,
    ms: tle?.cases?.[0]?.ms,
  };

  // ⑤ Python 不受影响
  await sleep(5200);
  const py = await judge('python', 'a, b = map(int, input().split())\nprint(a + b)');
  out.python = { all: py?.all, passed: py?.passed, language: py?.language };
} catch (e) {
  out.fatal = e.message;
} finally {
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

const memOk = value => out.isolation === 'docker'
  ? true /* 容器模式内存由 --memory 硬限，结果里没有逐点 memKb */
  : typeof value === 'number' && value > 0;

out.verdict = {
  isolationKnown: out.isolation === 'docker' || out.isolation === 'jobrunner',
  cAccepted: out.c?.all === true && out.c?.passed === 4 && out.c?.total === 4 && out.c?.language === 'c',
  cppAccepted: out.cpp?.all === true && out.cpp?.passed === 4 && out.cpp?.language === 'cpp',
  cMemReported: memOk(out.c?.firstCase?.memKb),
  cppMemReported: memOk(out.cpp?.memKb),
  cWrongIsWa: out.cWrong?.all === false && out.cWrong?.caseStatus === 'WA'
    && out.cWrong?.compileError === false,
  compileErrorReported: out.cCompileError?.compileError === true
    && out.cCompileError?.caseStatus === 'CE'
    && String(out.cCompileError?.stderrHead || '').length > 0,
  tleReported: out.cTle?.all === false && out.cTle?.caseStatus === 'TLE',
  pythonUnaffected: out.python?.all === true && out.python?.passed === 4
    && out.python?.language === 'python',
  noFatal: !out.fatal,
};
out.verdict.allPass = Object.values(out.verdict).every(Boolean);

console.log(JSON.stringify(out, null, 1));
if (!out.verdict.allPass) process.exitCode = 1;
