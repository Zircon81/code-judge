/**
 * 本地知识库检索评测（预置资料召回基线）。
 * 对 tools/eval/rag/cases.json 的每个问题调用 /api/knowledge（仅检索、共享资料范围），
 * 检查 top5 来源标题是否命中期望资料，输出 Recall@5 与平均名次。
 *
 * 用法：node tools/eval-rag.js [--limit N]
 * 报告：tools/eval/rag/latest-report.json
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'tools', 'eval', 'rag');
const data = JSON.parse(fs.readFileSync(path.join(OUT, 'cases.json'), 'utf8'));
const args = process.argv.slice(2);
const li = args.indexOf('--limit');
const limit = li >= 0 ? Number(args[li + 1]) || 0 : 0;
const cases = limit ? data.cases.slice(0, limit) : data.cases;
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'judge-rag-eval-'));
fs.copyFileSync(path.join(ROOT, 'data', 'questions.json'), path.join(DATA, 'questions.json'));
fs.copyFileSync(path.join(ROOT, 'public', 'data', 'topics.json'), path.join(DATA, 'topics.json'));
const PORT = Number(process.env.PYEXAM_TEST_PORT) || 5451;
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'rag-eval-admin-1234';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1', ADMIN_PASSWORD: PASS, PYEXAM_DATA_DIR: DATA, PYEXAM_AI_WARMUP: '0', PYEXAM_TEST_MODE: '1', PYEXAM_DISABLE_DOCKER: '1' },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

try {
  let ready = false;
  for (let i = 0; i < 120; i++) { await sleep(300); try { if ((await fetch(BASE + '/api/health')).ok) { ready = true; break; } } catch { /* wait */ } }
  if (!ready) throw Error('服务未就绪\n' + log.slice(-500));
  const login = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'administrator', password: PASS }) }).then(r => r.json());
  const token = login.token;
  if (!token) throw Error('管理员登录失败');
  const items = [];
  for (const [index, item] of cases.entries()) {
    const began = Date.now();
    const res = await fetch(BASE + '/api/knowledge', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ task: 'ask', query: item.query, scope: 'shared', searchOnly: true }), signal: AbortSignal.timeout(300000),
    });
    let body = null; try { body = await res.json(); } catch { /* ignore */ }
    const titles = (body?.sources || []).map(source => String(source.title || ''));
    const expected = new RegExp(item.expect);
    const rank = titles.findIndex(title => expected.test(title)) + 1;
    items.push({ id: item.id, query: item.query, expect: item.expect, rank, hit: rank > 0, ms: Date.now() - began, sources: titles.slice(0, 5) });
    console.log(`${String(index + 1).padStart(2)}/${cases.length} ${rank > 0 ? '命中 @' + rank : '未命中'}  ${item.query}  → ${titles.slice(0, 2).join(' | ')}`);
  }
  const recall = Number((items.filter(item => item.hit).length / items.length).toFixed(3));
  const ranks = items.filter(item => item.hit).map(item => item.rank);
  const meanRank = ranks.length ? Number((ranks.reduce((a, b) => a + b, 0) / ranks.length).toFixed(2)) : null;
  fs.writeFileSync(path.join(OUT, 'latest-report.json'), JSON.stringify({ at: new Date().toISOString(), count: items.length, recallAt5: recall, meanRank, items }, null, 2));
  console.log(`\n=== 汇总 ===\nRecall@5 ${(recall * 100).toFixed(0)}% · 命中平均名次 ${meanRank ?? '-'} · 问题 ${items.length} 条`);
  console.log('报告：tools/eval/rag/latest-report.json');
} catch (error) {
  console.error('评测失败：', error.message);
  process.exitCode = 1;
} finally {
  child.kill();
  await sleep(500);
  fs.rmSync(DATA, { recursive: true, force: true });
}
