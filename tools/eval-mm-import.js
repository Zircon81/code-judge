/**
 * 多模态题目导入评测（离线，本地 OCR）。
 *
 * 流程：tools/eval/mm-import/manifest.json 中的题面截图 → POST /api/tutor（task=ocr）
 *       → 用 public/js/scan-draft.js 的 draft() 拆字段 → 与期望字段比较相似度。
 *
 * 用法：node tools/eval-mm-import.js [--variant clean] [--limit 5]
 * 结果：控制台摘要 + tools/eval/mm-import/latest-report.json
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { draft } from '../public/js/scan-draft.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'tools', 'eval', 'mm-import');
const DATA = path.join(ROOT, 'data-test-mm-eval');
const PORT = Number(process.env.PYEXAM_EVAL_PORT) || 5445;
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'mm-eval-admin-1234';
const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const onlyVariant = opt('--variant');
const limit = Number(opt('--limit')) || 0;
const FIELDS = ['title', 'description', 'inputFormat', 'outputFormat', 'limits', 'sampleInput', 'sampleOutput'];
const sleep = ms => new Promise(r => setTimeout(r, ms));

function normalize(s) {
  return String(s ?? '')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/[\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .replace(/[‐‑‒–—―−]/g, '-')
    .replace(/：/g, ':').replace(/，/g, ',').replace(/。/g, '.').replace(/；/g, ';')
    .replace(/（/g, '(').replace(/）/g, ')').replace(/！/g, '!').replace(/？/g, '?').replace(/、/g, ',')
    .replace(/\s+/g, '')
    .toLowerCase();
}

function similarity(a, b) {
  if (!a && !b) return 1;
  if (!a || !b) return 0;
  const m = a.length, n = b.length;
  let prev = new Uint16Array(n + 1);
  let cur = new Uint16Array(n + 1);
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    }
    [prev, cur] = [cur, prev];
  }
  return (2 * prev[n]) / (m + n);
}

const manifest = JSON.parse(fs.readFileSync(path.join(OUT, 'manifest.json'), 'utf8'));
let samples = manifest.samples;
if (onlyVariant) samples = samples.filter(s => s.variant === onlyVariant);
if (limit) samples = samples.slice(0, limit);
if (!samples.length) { console.error('没有匹配的评测样本'); process.exit(1); }

fs.rmSync(DATA, { recursive: true, force: true });
const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1', ADMIN_PASSWORD: PASS, PYEXAM_DATA_DIR: DATA, PYEXAM_AI_WARMUP: '0', PYEXAM_TEST_MODE: '1' },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

async function api(pathname, method, body, token) {
  const res = await fetch(BASE + pathname, {
    method,
    headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(180000),
  });
  let data = null;
  try { data = await res.json(); } catch { /* 非 JSON */ }
  return { status: res.status, data };
}

try {
  let ready = false;
  for (let i = 0; i < 100; i++) { await sleep(300); if (/机考训练/.test(log)) { ready = true; break; } }
  if (!ready) throw Error('服务未就绪\n' + log.slice(-600));
  await sleep(600);
  const login = await api('/api/auth/login', 'POST', { username: 'administrator', password: PASS });
  const token = login.data?.token;
  if (!token) throw Error('管理员登录失败：' + login.status);

  const report = { at: new Date().toISOString(), engine: 'server-ocr + scan-draft', samples: samples.length, fields: {}, items: [] };
  const totals = Object.fromEntries(FIELDS.map(f => [f, { sum: 0, pass: 0 }]));
  let totalMs = 0;

  for (const [index, sample] of samples.entries()) {
    const image = fs.readFileSync(path.join(OUT, sample.image)).toString('base64');
    const started = Date.now();
    const res = await api('/api/tutor', 'POST', { task: 'ocr', material: '', image }, token);
    const ms = Date.now() - started;
    totalMs += ms;
    const answer = res.status === 200 ? String(res.data?.answer || '') : '';
    const got = draft(answer, index);
    const fields = {};
    let sum = 0, passed = 0;
    for (const field of FIELDS) {
      const score = Number(similarity(normalize(got[field]), normalize(sample.expected[field])).toFixed(3));
      fields[field] = score;
      totals[field].sum += score;
      if (score >= 0.9) { totals[field].pass++; passed++; }
      sum += score;
    }
    const mean = Number((sum / FIELDS.length).toFixed(3));
    const samplePass = passed === FIELDS.length && res.status === 200;
    report.items.push({ id: sample.id, variant: sample.variant, status: res.status, ms, mean, samplePass, fields, ocrText: answer.slice(0, 2000) });
    console.log(`${String(index + 1).padStart(2)}/${samples.length} ${sample.id.padEnd(18)} ${res.status === 200 ? (samplePass ? '通过' : '部分') : '失败'} 均值 ${mean.toFixed(2)} ${ms}ms` +
      (samplePass ? '' : '  弱项 ' + FIELDS.filter(f => fields[f] < 0.9).map(f => `${f}=${fields[f]}`).join(' ')));
  }

  report.mean = Number((report.items.reduce((s, r) => s + r.mean, 0) / report.items.length).toFixed(3));
  report.samplePassRate = Number((report.items.filter(r => r.samplePass).length / report.items.length).toFixed(3));
  report.avgMs = Math.round(totalMs / samples.length);
  for (const field of FIELDS) {
    report.fields[field] = { mean: Number((totals[field].sum / samples.length).toFixed(3)), passRate: Number((totals[field].pass / samples.length).toFixed(3)) };
  }
  report.fieldPassRate = Number((FIELDS.reduce((s, f) => s + totals[f].pass, 0) / (samples.length * FIELDS.length)).toFixed(3));
  const byVariant = {};
  for (const item of report.items) {
    const v = (byVariant[item.variant] ||= { count: 0, pass: 0, mean: 0 });
    v.count++; v.pass += item.samplePass ? 1 : 0; v.mean += item.mean;
  }
  for (const v of Object.values(byVariant)) v.mean = Number((v.mean / v.count).toFixed(3));
  report.byVariant = byVariant;

  fs.writeFileSync(path.join(OUT, 'latest-report.json'), JSON.stringify(report, null, 2));
  console.log('\n=== 汇总 ===');
  console.table(Object.fromEntries(FIELDS.map(f => [f, { 平均相似度: report.fields[f].mean, 达标率: report.fields[f].passRate }])));
  console.log(`字段达标率 ${(report.fieldPassRate * 100).toFixed(1)}%　样本通过率 ${(report.samplePassRate * 100).toFixed(1)}%　平均相似度 ${report.mean}　平均耗时 ${report.avgMs}ms`);
  console.log('按变体：', Object.entries(byVariant).map(([k, v]) => `${k} ${v.pass}/${v.count}`).join('  '));
  console.log('报告已写入 tools/eval/mm-import/latest-report.json');
  if (report.samplePassRate < 0.5) process.exitCode = 2;
} catch (e) {
  console.error('评测失败：', e.message);
  process.exitCode = 1;
} finally {
  child.kill();
  await sleep(500);
  fs.rmSync(DATA, { recursive: true, force: true });
}
