/**
 * 去重规则的边界：同码累加 runs、异码分开、结论不同分开。
 * 用法：node tools/check-dedupe2.js
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile, rm } from 'node:fs/promises';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (Number(process.env.DEDUPE2_PORT || 4595));
const BASE = 'http://127.0.0.1:' + PORT;
const SUBS = path.join(ROOT, 'data-test', 'submissions.json');

await rm(SUBS, { force: true });

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PYEXAM_DATA_DIR: (process.env.PYEXAM_TEST_DIR ? path.resolve(process.env.PYEXAM_TEST_DIR) : path.join(ROOT, 'data-test')), ADMIN_PASSWORD: 'test-admin-pass', PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1' },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function list() {
  try { return JSON.parse(await readFile(SUBS, 'utf8')); } catch { return []; }
}
async function judge(code, questionId = 'b01') {
  const res = await fetch(BASE + '/api/judge', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, questionId }),
  });
  const data = await res.json();
  return { deduped: data.deduped, passed: data.passed, total: data.total };
}

const CORRECT = 'n=int(input())\na=list(map(int,input().split()))[:n]\n';
const WRONG = 'print(0)';

async function main() {
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    try { if ((await fetch(BASE + '/api/health')).ok) break; } catch { }
  }

  const out = {};

  // 1 同码三连提交
  const r1 = await judge(CORRECT);
  const r2 = await judge(CORRECT);
  const r3 = await judge(CORRECT);
  out.sameCode = { first: r1.deduped, second: r2.deduped, third: r3.deduped, records: (await list()).length };

  // 2 换一份代码 → 必须单独成条
  const r4 = await judge(WRONG);
  out.differentCode = { deduped: r4.deduped, records: (await list()).length };

  // 3 再回到正确代码：结论与第 1 条相同、窗口内、但已被第 2 条隔开 —— 仍然合并
  const r5 = await judge(CORRECT);
  out.backToCorrect = { deduped: r5.deduped, records: (await list()).length };

  const all = await list();
  out.detail = all.map(x => ({
    q: x.questionId,
    passed: x.passed + '/' + x.total,
    runs: x.runs,
    hash: x.codeHash,
    hasCode: !!x.code,
  }));

  console.log(JSON.stringify(out, null, 1));
}

try {
  await main();
} catch (e) {
  console.error('FAIL:', e.message);
  console.error(log.split('\n').slice(-8).join('\n'));
} finally {
  child.kill();
}
