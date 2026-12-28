/**
 * 阶段 9.3：AI 评测批次归档与看板 2.0 回归（临时数据目录）。
 * 覆盖：批次归一化与校验、归档幂等、任务中心基准评测聚合、列表过滤、
 *       批次对比与差值、旧 tools/eval 报告转换 / 导入幂等、CSV/JSON 导出字段、
 *       失败率 / 慢请求 / 配额预警、看板总入口与备份 / 前端接线。
 */
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const DATA = mkdtempSync(path.join(tmpdir(), 'judge-eval-batches-'));
process.env.PYEXAM_DATA_DIR = DATA;
const now = Date.now();

// 用量 / 请求记录测试夹具需在模块加载前写入，模块读取各自文件（ai-usage 首次读取带缓存）。
writeFileSync(path.join(DATA, 'ai-usage.json'), JSON.stringify({
  days: {
    '2026-12-26': {
      requests: 4, tokens: 400,
      users: { u1: { name: '甲', requests: 4, tokens: 400 } },
      tasks: { hint: 4 }, models: { advanced: 4 },
    },
  },
  overrides: { u1: { fiveHourRequests: 100, fiveHourTokens: 1000 } },
  windows: {
    u1: { fiveHour: { requests: 90, tokens: 500, resetAt: now + 3600000 } },
  },
}), 'utf8');
writeFileSync(path.join(DATA, 'ai-activity.json'), JSON.stringify([
  { kind: 'assistant', model: 'advanced', task: 'hint', status: 503, ms: 100, reason: '模型忙', at: now - 400 },
  { kind: 'assistant', model: 'advanced', task: 'hint', status: 503, ms: 100, reason: '模型忙', at: now - 300 },
  { kind: 'assistant', model: 'advanced', task: 'report', status: 200, ms: 16000, at: now - 200 },
  { kind: 'coder', model: 'deepseek-coder-v2', task: 'complete', status: 200, ms: 800, at: now - 100 },
  { kind: 'assistant', model: 'advanced', task: 'free', status: 200, ms: 900, at: now - 50 },
]), 'utf8');

const {
  normalizeBatchInput, archiveBatch, archiveBenchmarkOutput, benchmarkRowsToModels,
  listBatches, compareBatches, buildComparison, legacyBatchesFromReports,
  importLegacyReports, batchesExport, exportBatchRows, BATCH_EXPORT_COLUMNS,
} = await import('../server/ai-eval-batches.js');
const { aiDashboard, buildWarnings } = await import('../server/ai-dashboard.js');
const { quotaAlerts } = await import('../server/ai-usage.js');

/* ① 输入归一化与校验 */
const normalized = normalizeBatchInput({
  kind: 'benchmark', at: '2026-12-20T00:00:00Z', sourceKey: 'manual:1',
  models: [
    { model: 'advanced', cases: 29, meanScore: 98.04, passRate: 93, avgMs: 10395.4 },
    { model: 'deepseek-coder-v2', label: 'DS', cases: '5', score: '80.5', pass: 0.8, ms: 1200 },
  ],
});
assert.equal(normalized.source, 'manual');
assert.equal(normalized.at, '2026-12-20T00:00:00.000Z');
assert.equal(normalized.label, '基准评测 · 2 个模型');
assert.equal(normalized.models.length, 2);
assert.equal(normalized.models[0].meanScore, 98);
assert.equal(normalized.models[0].passRate, 0.93, '百分数达标率归一化为小数');
assert.equal(normalized.models[0].avgMs, 10395);
assert.equal(normalized.models[1].label, 'DS');
assert.equal(normalized.models[1].cases, 5);
assert.equal(normalized.models[1].meanScore, 80.5);
assert.equal(normalized.models[1].passRate, 0.8);
assert.throws(() => normalizeBatchInput({ models: [] }), error => error.status === 400, '空模型列表应拒绝');
assert.throws(() => normalizeBatchInput({ models: [{ foo: 1 }] }), error => error.status === 400, '缺少模型标识应拒绝');
assert.throws(() => normalizeBatchInput(null), error => error.status === 400);
assert.equal(normalizeBatchInput({ kind: 'unknown', models: [{ model: 'm', cases: 1 }] }).kind, 'manual', '未知类型回退手工归档');

/* ② 归档与幂等 */
const r1 = await archiveBatch({
  kind: 'benchmark', label: '基准 A', at: '2026-12-20T00:00:00Z', sourceKey: 'seed:a',
  models: [
    { model: 'advanced', cases: 29, meanScore: 98, passRate: 0.93, avgMs: 12000 },
    { model: 'deepseek-coder-v2', cases: 29, meanScore: 95, passRate: 0.9, avgMs: 15000 },
  ],
}, { user: { id: 'admin-1' }, source: 'api' });
assert.equal(r1.duplicate, false);
assert.equal(r1.total, 1);
assert.equal(r1.batch.createdBy, 'admin-1');
assert.equal(r1.batch.source, 'api');
const dup = await archiveBatch({ sourceKey: 'seed:a', models: [{ model: 'other', cases: 1 }] });
assert.equal(dup.duplicate, true);
assert.equal(dup.total, 1);
assert.equal(dup.batch.id, r1.batch.id, '同一 sourceKey 返回已存在批次');
const r2 = await archiveBatch({
  kind: 'specialist', label: '专项 B', at: '2026-12-21T00:00:00Z', sourceKey: 'seed:b',
  models: [{ model: 'advanced', cases: 3, meanScore: 100, passRate: 1, avgMs: 8000 }],
});
assert.equal(r2.duplicate, false);
assert.equal(r2.total, 2);

/* ③ 任务中心基准评测聚合与幂等 */
const benchOutput = {
  ok: true,
  rows: [
    { model: 'advanced', status: 200, score: 90, ms: 1000 },
    { model: 'advanced', status: 200, score: 50, ms: 3000 },
    { model: 'deepseek-coder-v2', status: 200, score: 70, ms: 2000 },
  ],
};
const benchModels = benchmarkRowsToModels(benchOutput.rows);
assert.equal(benchModels.length, 2);
assert.deepEqual({ cases: benchModels[0].cases, meanScore: benchModels[0].meanScore, passRate: benchModels[0].passRate, avgMs: benchModels[0].avgMs }, { cases: 2, meanScore: 70, passRate: 0.5, avgMs: 2000 });
assert.equal(benchModels[1].passRate, 1, '70 分达到达标线');
const bench = await archiveBenchmarkOutput(benchOutput, { user: { id: 'admin-1' }, jobId: 'job-1', limit: 2 });
assert.equal(bench.duplicate, false);
assert.equal(bench.batch.kind, 'benchmark');
assert.equal(bench.batch.source, 'task-center');
assert.equal(bench.batch.sourceKey, 'job:job-1');
assert.equal(bench.batch.meta.jobId, 'job-1');
assert.equal(bench.batch.meta.limit, '2');
assert.equal(bench.batch.label, '任务中心基准评测 · 2 个模型');
const benchDup = await archiveBenchmarkOutput(benchOutput, { user: { id: 'admin-1' }, jobId: 'job-1' });
assert.equal(benchDup.duplicate, true);
assert.equal(benchDup.batch.id, bench.batch.id);
assert.equal(benchmarkRowsToModels([]).length, 0);
await assert.rejects(() => archiveBenchmarkOutput({ rows: [] }, { jobId: 'empty' }), error => error.status === 400, '空评测结果不可归档');

/* ④ 列表过滤与排序 */
const all = await listBatches();
assert.equal(all.total, 3);
assert.equal(all.items[0].id, bench.batch.id, '最新批次排最前');
assert.deepEqual(all.items.map(item => item.id), [bench.batch.id, r2.batch.id, r1.batch.id]);
assert.ok(all.models.includes('advanced') && all.models.includes('deepseek-coder-v2'));
assert.ok(all.kinds.some(kind => kind.id === 'benchmark' && kind.label === '基准评测'));
const byModel = await listBatches({ model: 'deepseek-coder-v2' });
assert.ok(byModel.items.every(batch => batch.models.some(item => item.model === 'deepseek-coder-v2')));
assert.ok(byModel.items.some(batch => batch.id === r1.batch.id) && byModel.items.some(batch => batch.id === bench.batch.id));
const byKind = await listBatches({ kind: 'specialist' });
assert.deepEqual(byKind.items.map(batch => batch.id), [r2.batch.id]);
const byRange = await listBatches({ from: '2026-12-21T00:00:00Z', to: '2026-12-21T23:59:59Z' });
assert.deepEqual(byRange.items.map(batch => batch.id), [r2.batch.id]);
assert.equal((await listBatches({ limit: 1 })).items.length, 1);

/* ⑤ 批次对比 */
const cmp = await compareBatches([r1.batch.id, r2.batch.id]);
assert.equal(cmp.ids.length, 2);
assert.equal(cmp.batches.length, 2);
assert.equal(cmp.rows.length, 3);
const advancedDelta = cmp.deltas.find(item => item.model === 'advanced');
assert.ok(advancedDelta, '应包含 advanced 相对基准的变化');
assert.equal(advancedDelta.meanScoreDelta, 2, '均分差 +2');
assert.equal(advancedDelta.passRateDelta, 7, '达标率差 +7 个百分点');
assert.equal(advancedDelta.avgMsDelta, -4000, '耗时减少 4000ms');
assert.equal(advancedDelta.casesDelta, -26);
assert.equal(cmp.deltas.some(item => item.model === 'deepseek-coder-v2'), false, '基准有而对比缺失的模型不出现在差值中');
await assert.rejects(() => compareBatches([r1.batch.id]), error => error.status === 400, '少于 2 个批次不可对比');
await assert.rejects(() => compareBatches(['missing-1', 'missing-2']), error => error.status === 400);
const customCmp = buildComparison([r1.batch, r2.batch]);
assert.equal(customCmp.deltas.length, 1);

/* ⑥ 旧报告转换（纯函数） */
const legacy = legacyBatchesFromReports({
  all: { at: '2026-01-02T00:00:00Z', models: { m: { benchmark: { meanScore: 80, passRate: 0.8, avgMs: 1200, items: [1, 2] } } } },
  four: { at: '2026-01-01T00:00:00Z', models: { m: { benchmark: { meanScore: 90, passRate: 0.9, avgMs: 900, items: [1] } } } },
  specialist: [{ model: 'm', rows: [{ passed: true, ms: 100 }, { passed: false, ms: 300 }] }],
  project: [{ model: 'm', cases: [{ passed: true, elapsed: 100 }, { passed: true, elapsed: 300 }, { passed: false, elapsed: 200 }] }],
  rag: { at: '2026-01-03T00:00:00Z', count: 12, recallAt5: 1, meanRank: 1.17 },
  mm: { at: '2026-01-04T00:00:00Z', samples: 20, mean: 0.984, samplePassRate: 0.8, avgMs: 2146 },
  mtimes: { specialist: '2026-01-05T00:00:00.000Z', project: '2026-01-06T00:00:00.000Z' },
});
assert.equal(legacy.length, 6);
assert.ok(legacy.every(batch => batch.source === 'tools/eval' && batch.sourceKey.startsWith('tools/eval/')));
const legacyBench = legacy.filter(batch => batch.kind === 'benchmark');
assert.equal(legacyBench.length, 2);
const newestBench = legacyBench.find(batch => batch.at === '2026-01-02T00:00:00.000Z');
assert.equal(newestBench.models[0].cases, 2);
assert.equal(newestBench.models[0].meanScore, 80);
assert.equal(newestBench.models[0].passRate, 0.8);
const legacySpec = legacy.find(batch => batch.kind === 'specialist');
assert.deepEqual(
  { cases: legacySpec.models[0].cases, meanScore: legacySpec.models[0].meanScore, passRate: legacySpec.models[0].passRate, avgMs: legacySpec.models[0].avgMs },
  { cases: 2, meanScore: 50, passRate: 0.5, avgMs: 200 },
);
const legacyProj = legacy.find(batch => batch.kind === 'project');
assert.equal(legacyProj.models[0].cases, 3);
assert.equal(legacyProj.models[0].passRate, 0.6667);
assert.equal(legacyProj.models[0].avgMs, 200);
const legacyRag = legacy.find(batch => batch.kind === 'rag');
assert.equal(legacyRag.models[0].model, 'rag');
assert.equal(legacyRag.models[0].cases, 12);
assert.equal(legacyRag.models[0].meanScore, 100);
assert.equal(legacyRag.models[0].passRate, 1);
const legacyMm = legacy.find(batch => batch.kind === 'mm');
assert.equal(legacyMm.models[0].model, 'ocr');
assert.equal(legacyMm.models[0].cases, 20);
assert.equal(legacyMm.models[0].meanScore, 98.4);
assert.equal(legacyMm.models[0].avgMs, 2146);

/* ⑦ 导入仓库现有旧报告并保持幂等 */
const imported = await importLegacyReports({ user: { id: 'admin-1' } });
assert.equal(imported.found, 6, '当前 tools/eval 应转换出 6 个批次');
assert.equal(imported.imported, 6);
assert.equal(imported.skipped, 0);
const importedAgain = await importLegacyReports();
assert.equal(importedAgain.imported, 0);
assert.equal(importedAgain.skipped, 6, '重复导入应全部跳过');
const afterImport = await listBatches({ limit: 100 });
assert.equal(afterImport.total, 9);
assert.ok(existsSync(path.join(DATA, 'ai-eval-batches.json')), '批次写入独立数据文件');
const onDisk = JSON.parse(readFileSync(path.join(DATA, 'ai-eval-batches.json'), 'utf8'));
assert.equal(onDisk.version, 1);
assert.equal(onDisk.batches.length, 9);
assert.ok(onDisk.batches.some(batch => batch.source === 'tools/eval' && batch.meta.report === 'ai-tutor/compare-all-models.json'));

/* ⑧ 导出字段与看板一致 */
const jsonExport = await batchesExport({ format: 'json', ids: [r1.batch.id] });
const exported = JSON.parse(jsonExport.text);
assert.equal(jsonExport.count, 2);
assert.deepEqual(exported.columns.map(column => column.label), BATCH_EXPORT_COLUMNS.map(column => column.label));
assert.deepEqual(exported.columns.map(column => column.label), ['评测时间', '来源', '类型', '批次名称', '模型', '用例数', '均分', '达标率(%)', '平均耗时(ms)']);
assert.equal(exported.rows.length, 2);
assert.equal(exported.rows[0].model, 'Qwen3.5-9B');
assert.equal(exported.rows[0].meanScore, 98);
assert.equal(exported.rows[0].passRate, 0.93);
assert.equal(exported.rows[0].avgMs, 12000);
const csvExport = await batchesExport({ format: 'csv', ids: [r1.batch.id] });
const csvLines = csvExport.text.split(/\r?\n/);
assert.equal(csvLines[0], BATCH_EXPORT_COLUMNS.map(column => column.label).join(','));
assert.equal(csvLines.length, 3);
assert.ok(csvLines[1].includes('基准评测') && csvLines[1].includes('Qwen3.5-9B') && csvLines[1].includes('93%') && csvLines[1].includes('12000'));
const fullExport = await batchesExport({ format: 'json' });
assert.equal(fullExport.count, exportBatchRows(onDisk.batches).length);
assert.ok(fullExport.count >= 10);

/* ⑨ 预警：失败率 / 慢请求 / 配额 */
const quota = await quotaAlerts({ threshold: 0.8 });
assert.equal(quota.threshold, 0.8);
assert.equal(quota.checked, 1);
assert.equal(quota.total, 1);
assert.equal(quota.alerts[0].userId, 'u1');
assert.equal(quota.alerts[0].name, '甲');
assert.equal(quota.alerts[0].window, 'fiveHour');
assert.equal(quota.alerts[0].field, 'requests');
assert.equal(quota.alerts[0].percent, 90);
assert.equal(quota.alerts[0].exhausted, false);
assert.equal((await quotaAlerts({ threshold: 0.95 })).total, 0, '低于阈值不告警');
const warnings = buildWarnings({
  activity: { samples: 5, success: 3, failed: 2, slow: 1, slowThresholdMs: 15000 },
  quota,
});
assert.ok(warnings.some(item => item.code === 'failure-rate' && item.level === 'bad'), '40% 失败率触发高等级预警');
assert.ok(warnings.some(item => item.code === 'slow-requests' && item.detail.includes('1 次')), '慢请求触发预警');
const quotaWarning = warnings.find(item => item.code === 'quota-usage');
assert.ok(quotaWarning && quotaWarning.detail.includes('甲') && quotaWarning.detail.includes('90%'));
assert.deepEqual(buildWarnings({ activity: { samples: 20, success: 20, failed: 0, slow: 0 }, quota: { alerts: [], total: 0 } }), [], '健康状态无预警');
assert.equal(buildWarnings({ activity: { samples: 100, success: 50, failed: 0, slow: 1 }, quota: null }).length, 0, '慢请求 1 次且占比 2% 不告警');
assert.equal(buildWarnings({ activity: { samples: 30, success: 30, failed: 0, slow: 3 }, quota: null }).length, 1, '慢请求达到 3 次告警');

/* ⑩ 看板总入口与接线 */
const board = await aiDashboard({ days: 7 });
assert.ok(board.batches && board.batches.total >= 9, '看板返回评测批次');
assert.equal(board.quota.total, 1);
assert.ok(board.warnings.some(item => item.code === 'failure-rate'));
assert.ok(board.warnings.some(item => item.code === 'slow-requests'));
assert.ok(board.warnings.some(item => item.code === 'quota-usage'));
assert.equal(board.activity.samples, 5);
assert.ok(Array.isArray(board.evaluation.models) && board.evaluation.models.length >= 2, '旧 tools/eval 评测面板仍可读取');
const backup = readFileSync(path.join(ROOT, 'server/backup.js'), 'utf8');
assert.ok((backup.match(/'ai-eval-batches\.json'/g) || []).length >= 2, '日常导出与整站快照都应包含批次文件');
const management = readFileSync(path.join(ROOT, 'public/js/ai-management.js'), 'utf8');
assert.ok(management.includes('评测批次归档') && management.includes('批次对比') && management.includes('导入旧评测报告') && management.includes('导出 CSV') && management.includes('导出 JSON') && management.includes('aiBatchBase'));
assert.ok(management.includes('ai-alert') && management.includes('配额预警'));
const api = readFileSync(path.join(ROOT, 'public/js/api.js'), 'utf8');
assert.ok(api.includes('adminAIEvalBatchAction') && api.includes('adminExportAIEvalBatches') && api.includes('/admin/ai-eval-batches'));
const workspace = readFileSync(path.join(ROOT, 'server/ai-workspace.js'), 'utf8');
assert.ok(workspace.includes('archiveBenchmarkOutput'), '基准评测完成后应异步归档');
const taskCenter = readFileSync(path.join(ROOT, 'server/routes/admin/system.js'), 'utf8');
assert.ok(taskCenter.includes("action === 'ai-eval-batches'") && taskCenter.includes("ai.eval.import") && taskCenter.includes("ai.eval.archive"));
const auditLabels = readFileSync(path.join(ROOT, 'public/js/audit-labels.js'), 'utf8');
assert.ok(['ai.eval.archive', 'ai.eval.import', 'ai.eval.export'].every(key => auditLabels.includes(`'${key}'`)));

rmSync(DATA, { recursive: true, force: true });
console.log('AI 评测批次与看板 2.0 回归通过：归一化 10 项、归档 8 项、任务中心 10 项、列表 5 项、对比 6 项、旧报告转换 12 项、导入 5 项、导出 9 项、预警 10 项、看板与接线 10 项');
