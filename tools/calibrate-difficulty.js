/**
 * 按真实提交通过率校准题目难度（小步、可复核）。
 *
 * 证据：练习/自测提交与考试作答（按考生去重，多次提交记一次）。
 * 方法：以现有难度为先验，Beta 收缩后的通过率估算难度；单次最多移动 4 分。
 *       证据不足（<2 名考生且 <5 次作答）不动；基准题固定；
 *       调整须保持专题均衡（相邻难度差 ≤10、四档各 ≥2 题）。
 *
 * 用法：
 *   node tools/calibrate-difficulty.js            只读，打印校准建议
 *   node tools/calibrate-difficulty.js --write    写入题库并刷新完整性清单
 *   node tools/calibrate-difficulty.js --json     输出机读 JSON（不写盘）
 *
 * 写盘后需重启服务端，运行中的服务才会重新加载题库缓存。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadQuestions, readSubmissions, saveQuestion } from '../server/store.js';
import { ANCHOR_IDS, collectEvidence, planCalibration, verifyCalibration } from '../server/difficulty-calibration.js';
import { initVault } from '../server/vault.js';
import { checkIntegrity, updateManifest } from '../server/integrity.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = process.env.PYEXAM_DATA_DIR ? path.resolve(process.env.PYEXAM_DATA_DIR) : path.join(ROOT, 'data');
const args = process.argv.slice(2);
const write = args.includes('--write');
const asJson = args.includes('--json');

const questions = await loadQuestions();
const submissions = await readSubmissions({ limit: 1000000 });
let exams = [];
try {
  const raw = JSON.parse(fs.readFileSync(path.join(DATA, 'exams.json'), 'utf8'));
  exams = Array.isArray(raw) ? raw : (raw.exams || []);
} catch { /* 无考试数据时只用练习提交 */ }

const evidence = collectEvidence(submissions, exams);
const anchorsBefore = Object.fromEntries(
  ANCHOR_IDS.map(id => [id, questions.find(q => q.id === id)?.difficulty]).filter(([, v]) => v !== undefined),
);
const plan = planCalibration(questions, evidence);

if (asJson) {
  console.log(JSON.stringify({ generatedAt: Date.now(), ...plan }, null, 2));
} else {
  console.log('题目难度校准（真实通过率）');
  console.log('证据：' + submissions.length + ' 条提交 + ' + exams.reduce((n, e) => n + Object.values(e.answers || {}).reduce((m, a) => m + Object.keys(a || {}).length, 0), 0) + ' 条考试作答；覆盖 ' + evidence.size + ' 道题');
  if (!plan.rows.length) console.log('暂无可校准的题目（证据不足或与先验一致）。');
  else {
    console.table(plan.rows.map(r => ({
      题号: r.id,
      题目: (r.title || '').slice(0, 18),
      专题: r.topic,
      考生: r.users,
      通过: r.passUsers + '/' + r.users,
      作答: r.attempts,
      原难度: r.from,
      建议: r.to,
      变化: r.delta > 0 ? '+' + r.delta : r.delta,
      说明: r.reason,
    })));
  }
  console.log('建议调整 ' + plan.changes.length + ' 道题；其余 ' + (plan.rows.length - plan.changes.length) + ' 道有证据但保持不变。');
}

if (write) {
  if (!plan.changes.length) {
    console.log('没有需要写入的改动。');
  } else {
    await initVault();
    const snapshot = new Map(questions.map(q => [q.id, JSON.stringify(q)]));
    for (const row of plan.changes) {
      await saveQuestion(row.id, { difficulty: row.to }, snapshot.get(row.id));
    }
    const after = await loadQuestions();
    const problems = verifyCalibration(after, { expectedAnchors: anchorsBefore });
    await updateManifest();
    const integrity = await checkIntegrity();
    const reportFile = path.join(DATA, 'difficulty-calibration.json');
    let history = [];
    try {
      const prev = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
      if (Array.isArray(prev?.runs)) history = prev.runs;
    } catch { /* 首次写入 */ }
    history.unshift({
      at: Date.now(),
      options: plan.options,
      changes: plan.changes,
      skipped: plan.rows.filter(r => r.delta === 0),
    });
    fs.writeFileSync(reportFile, JSON.stringify({ method: 'beta-shrinkage-v1', updatedAt: Date.now(), runs: history.slice(0, 20) }, null, 2));
    console.log('已写入 ' + plan.changes.length + ' 道题的难度；均衡校验' + (problems.length ? '失败：' + problems.join('；') : '通过') + '；完整性 ' + (integrity.ok ? '通过' : '异常'));
    if (problems.length) process.exitCode = 1;
    if (!integrity.ok) process.exitCode = 1;
  }
}
