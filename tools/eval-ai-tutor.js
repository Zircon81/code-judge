/**
 * 助教提示词质量基准（规则评分，可选人工复核）。
 * 对 tools/eval/ai-tutor/benchmark.json 的每道题调用 /api/chat 生成回答，按
 * 必答要点 must（缺失扣分）、计数 counts（如至少列出 3 组测试）、禁止项 forbid 打分。
 *
 * 用法：node tools/eval-ai-tutor.js [--limit N] [--task hint] [--strength standard|deep|light] [--model auto|fast|advanced]
 * 结果：控制台摘要 + tools/eval/ai-tutor/latest-report.json
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'tools', 'eval', 'ai-tutor');
const benchmark = JSON.parse(fs.readFileSync(path.join(OUT, 'benchmark.json'), 'utf8'));
const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const limit = Number(opt('--limit')) || 0;
const onlyTask = opt('--task');
const only = opt('--only');
const strength = ['light', 'standard', 'deep'].includes(opt('--strength')) ? opt('--strength') : 'standard';
const model = opt('--model') || 'auto';
let cases = benchmark.cases;
if (only) { const wanted = new Set(only.split(',')); cases = cases.filter(item => wanted.has(item.id)); }
if (onlyTask) cases = cases.filter(item => item.task === onlyTask);
if (limit) cases = cases.slice(0, limit);
if (!cases.length) { console.error('没有匹配的评测题'); process.exit(1); }

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'judge-ai-eval-'));
fs.copyFileSync(path.join(ROOT, 'data', 'questions.json'), path.join(DATA, 'questions.json'));
fs.copyFileSync(path.join(ROOT, 'public', 'data', 'topics.json'), path.join(DATA, 'topics.json'));
const PORT = Number(process.env.PYEXAM_TEST_PORT) || 5450;
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'ai-eval-admin-1234';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1', ADMIN_PASSWORD: PASS, PYEXAM_DATA_DIR: DATA, PYEXAM_AI_WARMUP: '0', PYEXAM_TEST_MODE: '1', PYEXAM_DISABLE_DOCKER: '1' },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

const escapeReg = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function scoreItem(item, answer) {
  const text = String(answer || '');
  const lower = text.toLowerCase();
  const checks = (item.must || []).map(rule => rule.startsWith('re:') ? new RegExp(rule.slice(3), 'i').test(text) : lower.includes(rule.toLowerCase()));
  const misses = (item.must || []).filter((_, index) => !checks[index]);
  const mustRate = checks.length ? checks.filter(Boolean).length / checks.length : 1;
  const countFails = (item.counts || []).filter(rule => (text.match(new RegExp(rule.pattern, 'gm')) || []).length < rule.min);
  const countRate = (item.counts || []).length ? 1 - countFails.length / item.counts.length : 1;
  const violations = (item.forbid || []).filter(word => lower.includes(word.toLowerCase()));
  let score = Math.round(mustRate * 70 + countRate * 30);
  if (text.trim().length < 20) score = 0;
  score = Math.max(0, score - violations.length * 35);
  return { score, mustRate: Number(mustRate.toFixed(2)), misses, countFails: countFails.length, violations };
}

try {
  let ready = false;
  for (let i = 0; i < 120; i++) { await sleep(300); try { if ((await fetch(BASE + '/api/health')).ok) { ready = true; break; } } catch { /* wait */ } }
  if (!ready) throw Error('服务未就绪\n' + log.slice(-500));
  const login = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'administrator', password: PASS }) }).then(r => r.json());
  const token = login.token;
  if (!token) throw Error('管理员登录失败');
  const ask = async body => {
    const res = await fetch(BASE + '/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify(body), signal: AbortSignal.timeout(240000) });
    let data = null; try { data = await res.json(); } catch { /* ignore */ }
    return { status: res.status, data };
  };

  const items = [];
  for (const [index, item] of cases.entries()) {
    const began = Date.now();
    const res = await ask({ action: 'ask', task: item.task, text: item.material, strength, model });
    const ms = Date.now() - began;
    const answer = res.status === 200 ? String(res.data.answer || '') : '';
    const graded = res.status === 200 ? scoreItem(item, answer) : { score: 0, misses: ['请求失败'], countFails: 0, violations: [] };
    items.push({ id: item.id, task: item.task, status: res.status, ms, ...graded, snippet: answer.replace(/\s+/g, ' ').slice(0, 160) });
    console.log(`${String(index + 1).padStart(2)}/${cases.length} ${String(graded.score).padStart(3)} 分  ${item.task.padEnd(10)} ${item.id.padEnd(20)} ${ms}ms` + (graded.misses.length ? '  缺：' + graded.misses.join('、') : ''));
  }
  const mean = Math.round(items.reduce((sum, item) => sum + item.score, 0) / items.length);
  const passRate = Number((items.filter(item => item.score >= 70).length / items.length).toFixed(2));
  const byTask = {};
  for (const item of items) { const entry = byTask[item.task] || (byTask[item.task] = { n: 0, sum: 0 }); entry.n++; entry.sum += item.score; }
  for (const entry of Object.values(byTask)) entry.mean = Math.round(entry.sum / entry.n);
  const report = { at: new Date().toISOString(), options: { strength, model, limit: limit || null, task: onlyTask || null }, count: items.length, meanScore: mean, passRate, byTask, items };
  fs.writeFileSync(path.join(OUT, 'latest-report.json'), JSON.stringify(report, null, 2));
  console.log(`\n=== 汇总 ===\n平均分 ${mean} · 达标率(≥70) ${passRate * 100}% · 请求 ${items.length} 题 · 强度 ${strength} · 模型 ${model}`);
  console.log('分任务：', Object.entries(byTask).map(([task, value]) => `${task} ${value.mean}`).join(' · '));
  console.log('报告：tools/eval/ai-tutor/latest-report.json');
} catch (error) {
  console.error('评测失败：', error.message);
  process.exitCode = 1;
} finally {
  child.kill();
  await sleep(500);
  fs.rmSync(DATA, { recursive: true, force: true });
}
