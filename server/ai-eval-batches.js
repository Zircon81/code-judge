/**
 * AI 评测批次归档（阶段 9.3）。
 *
 * 数据文件：data/ai-eval-batches.json（版本化 JSON，纳入日常备份与整站快照）。
 * 每个批次保存：评测时间、来源、类型、名称、各模型的用例数 / 均分 / 达标率 / 平均耗时。
 * 任务中心的基准评测在任务完成后异步归档；旧 tools/eval 报告可通过导入或接口归档，
 * 原有只读评测面板仍然保留。
 */
import { mkdir, readFile, writeFile, rename, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { createGate } from './gate.js';
import { onReload } from './recovery.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIRECTORY = process.env.PYEXAM_DATA_DIR ? path.resolve(process.env.PYEXAM_DATA_DIR) : path.join(ROOT, 'data');
const FILE = path.join(DIRECTORY, 'ai-eval-batches.json');
const REPORT_ROOT = path.join(ROOT, 'tools', 'eval');
const gate = createGate(1, { maxPending: 4, waitMs: 30000 });
const MAX_BATCHES = 100;
const MAX_MODELS = 12;
const DATA_VERSION = 1;

export const EVAL_MODEL_LABELS = {
  advanced: 'Qwen3.5-9B',
  'deepseek-coder-v2': 'DeepSeek-Coder-V2-Lite',
  'qwen3-coder-30b': 'Qwen3-Coder-30B-A3B',
  'qwen4-35b-a3b': 'Qwen4-35B-A3B',
  'granite-42': 'Granite 4.2 8B',
  'gemma-4-12b': 'Gemma 4 12B',
  rag: '知识检索（Embedding + 重排）',
  ocr: '文档识题（OCR + 拆分）',
};

export const EVAL_KIND_LABELS = {
  benchmark: '基准评测',
  specialist: '专项编程',
  project: '项目生成',
  generate: '生成校验',
  rag: '知识检索',
  mm: '文档识题',
  mixed: '混合评测',
  manual: '手工归档',
};

export const EVAL_SOURCE_LABELS = {
  'task-center': '任务中心',
  'tools/eval': '旧评测报告',
  api: '接口归档',
  manual: '手工归档',
};

export const BATCH_EXPORT_COLUMNS = [
  { key: 'at', label: '评测时间' },
  { key: 'source', label: '来源' },
  { key: 'kind', label: '类型' },
  { key: 'label', label: '批次名称' },
  { key: 'model', label: '模型' },
  { key: 'cases', label: '用例数' },
  { key: 'meanScore', label: '均分' },
  { key: 'passRate', label: '达标率(%)' },
  { key: 'avgMs', label: '平均耗时(ms)' },
];

let cache = null;
onReload(() => { cache = null; }, 'ai-eval-batches');

const invalid = message => Object.assign(Error(message), { status: 400 });
const round = (value, digits = 0) => {
  const factor = 10 ** digits;
  return Math.round(Number(value || 0) * factor) / factor;
};

function normalizeState(raw) {
  const rows = Array.isArray(raw) ? raw : (Array.isArray(raw?.batches) ? raw.batches : []);
  return { version: DATA_VERSION, batches: rows.filter(item => item && typeof item === 'object' && item.id && Array.isArray(item.models)) };
}

async function readState() {
  if (cache) return cache;
  try {
    const raw = JSON.parse(await readFile(FILE, 'utf8'));
    cache = normalizeState(raw);
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('[AI eval] 评测批次文件读取失败', error.message);
    cache = { version: DATA_VERSION, batches: [] };
  }
  return cache;
}

async function writeState(state) {
  await mkdir(DIRECTORY, { recursive: true });
  const payload = { version: DATA_VERSION, updatedAt: Date.now(), batches: state.batches };
  await writeFile(FILE + '.tmp', JSON.stringify(payload, null, 2), 'utf8');
  await rename(FILE + '.tmp', FILE);
  cache = { version: DATA_VERSION, batches: payload.batches };
}

function normalizeTime(value, fallback = Date.now()) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const ms = value < 1e11 ? value * 1000 : value;
    return new Date(ms).toISOString();
  }
  const parsed = value ? Date.parse(String(value)) : NaN;
  if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  return new Date(Number.isFinite(Number(fallback)) ? Number(fallback) : Date.now()).toISOString();
}

function normalizeModelRow(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const model = String(raw.model || raw.id || '').trim().slice(0, 80);
  if (!model) return null;
  const casesRaw = Number(raw.cases ?? raw.count ?? raw.total);
  const cases = Number.isFinite(casesRaw) && casesRaw >= 0 ? Math.min(100000, Math.round(casesRaw)) : 0;
  let meanScore = null;
  const meanRaw = raw.meanScore ?? raw.score ?? raw.mean;
  if (meanRaw !== undefined && meanRaw !== null && meanRaw !== '') {
    const value = Number(meanRaw);
    if (Number.isFinite(value) && value >= 0 && value <= 100) meanScore = round(value, 1);
  }
  let passRate = null;
  const passRaw = raw.passRate ?? raw.pass;
  if (passRaw !== undefined && passRaw !== null && passRaw !== '') {
    let value = Number(passRaw);
    if (Number.isFinite(value) && value >= 0) {
      if (value > 1 && value <= 100) value = value / 100;
      if (value <= 1) passRate = Math.round(value * 10000) / 10000;
    }
  }
  let avgMs = null;
  const msRaw = raw.avgMs ?? raw.ms ?? raw.elapsed;
  if (msRaw !== undefined && msRaw !== null && msRaw !== '') {
    const value = Number(msRaw);
    if (Number.isFinite(value) && value >= 0) avgMs = Math.round(value);
  }
  return {
    model,
    label: String(raw.label || EVAL_MODEL_LABELS[model] || model).slice(0, 80),
    cases,
    meanScore,
    passRate,
    avgMs,
  };
}

/** 归一化一条评测批次输入；校验失败抛出 status=400 的错误。 */
export function normalizeBatchInput(input, { user = null, source = 'manual' } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid('评测批次内容无效');
  const rawKind = String(input.kind || 'benchmark');
  const kind = Object.hasOwn(EVAL_KIND_LABELS, rawKind) ? rawKind : 'manual';
  const models = [];
  const seen = new Set();
  for (const raw of Array.isArray(input.models) ? input.models : []) {
    const row = normalizeModelRow(raw);
    if (!row || seen.has(row.model)) continue;
    seen.add(row.model);
    models.push(row);
    if (models.length >= MAX_MODELS) break;
  }
  if (!models.length) throw invalid('评测批次至少需要 1 个模型结果');
  const at = normalizeTime(input.at ?? input.evaluatedAt ?? input.createdAt, Date.now());
  const label = String(input.label || '').trim().slice(0, 80)
    || `${EVAL_KIND_LABELS[kind]} · ${models.length} 个模型`;
  const sourceKey = String(input.sourceKey || '').trim().slice(0, 160);
  const meta = {};
  if (input.meta && typeof input.meta === 'object' && !Array.isArray(input.meta)) {
    for (const key of ['limit', 'jobId', 'note', 'report']) {
      const value = input.meta[key];
      if (value !== undefined && value !== null && value !== '') meta[key] = String(value).slice(0, 160);
    }
  }
  return {
    id: 'ev-' + Date.now().toString(36) + '-' + randomUUID().slice(0, 6),
    at,
    createdAt: Date.now(),
    source: String(input.source || source || 'manual').slice(0, 40),
    kind,
    label,
    sourceKey,
    createdBy: user?.id || String(input.createdBy || '').slice(0, 80),
    models,
    ...(Object.keys(meta).length ? { meta } : {}),
  };
}

/** 归档一个评测批次；同一 sourceKey 不重复写入。 */
export async function archiveBatch(input, { user = null, source = 'manual' } = {}) {
  const batch = normalizeBatchInput(input, { user, source });
  return gate.run(async () => {
    const state = structuredClone(await readState());
    if (batch.sourceKey) {
      const existing = state.batches.find(item => item.sourceKey === batch.sourceKey);
      if (existing) return { batch: existing, duplicate: true, total: state.batches.length };
    }
    state.batches.unshift(batch);
    state.batches.sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0) || (b.createdAt || 0) - (a.createdAt || 0));
    state.batches.splice(MAX_BATCHES);
    await writeState(state);
    return { batch, duplicate: false, total: state.batches.length };
  });
}

/** 任务中心基准评测输出 → 归一化模型行（达标线 70 分，与旧评测脚本一致）。 */
export function benchmarkRowsToModels(rows = []) {
  const map = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const model = String(row?.model || '').trim().slice(0, 80);
    if (!model) continue;
    const bucket = map.get(model) || {
      model, label: EVAL_MODEL_LABELS[model] || model, cases: 0, scoreSum: 0, passed: 0, msSum: 0, msCount: 0,
    };
    bucket.cases += 1;
    const score = Number(row.score);
    if (Number.isFinite(score)) bucket.scoreSum += score;
    if (row.status === 200 && Number.isFinite(score) && score >= 70) bucket.passed += 1;
    const ms = Number(row.ms);
    if (Number.isFinite(ms) && ms >= 0) { bucket.msSum += ms; bucket.msCount += 1; }
    map.set(model, bucket);
  }
  return [...map.values()].map(bucket => ({
    model: bucket.model,
    label: bucket.label,
    cases: bucket.cases,
    meanScore: Math.round(bucket.scoreSum / Math.max(1, bucket.cases) * 10) / 10,
    passRate: Math.round(bucket.passed / Math.max(1, bucket.cases) * 10000) / 10000,
    avgMs: bucket.msCount ? Math.round(bucket.msSum / bucket.msCount) : null,
  }));
}

/** 将任务中心基准评测结果归档为批次（sourceKey 基于任务编号，重试产生新批次）。 */
export async function archiveBenchmarkOutput(output, { user = null, jobId = '', limit = 0, label = '' } = {}) {
  const models = benchmarkRowsToModels(output?.rows || []);
  if (!models.length) throw invalid('评测结果为空，无法归档');
  return archiveBatch({
    kind: 'benchmark',
    label: label || `任务中心基准评测 · ${models.length} 个模型`,
    at: new Date().toISOString(),
    source: 'task-center',
    sourceKey: jobId ? `job:${jobId}` : '',
    models,
    meta: { jobId: jobId || '', ...(limit ? { limit: String(limit) } : {}) },
  }, { user, source: 'task-center' });
}

/** 查询批次：按时间倒序，可按模型 / 类型 / 时间范围过滤。 */
export async function listBatches({ limit = 50, model = '', kind = '', from = '', to = '' } = {}) {
  const state = await readState();
  let rows = state.batches.slice();
  if (model) rows = rows.filter(batch => batch.models.some(item => item.model === model));
  if (kind) rows = rows.filter(batch => batch.kind === kind);
  const fromMs = from ? Date.parse(from) : NaN;
  const toMs = to ? Date.parse(to) : NaN;
  if (Number.isFinite(fromMs)) rows = rows.filter(batch => (Date.parse(batch.at) || 0) >= fromMs);
  if (Number.isFinite(toMs)) rows = rows.filter(batch => (Date.parse(batch.at) || 0) <= toMs);
  rows.sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0) || (b.createdAt || 0) - (a.createdAt || 0));
  const total = rows.length;
  const size = Math.max(1, Math.min(MAX_BATCHES, Math.round(Number(limit) || 50)));
  const models = [...new Set(state.batches.flatMap(batch => batch.models.map(item => item.model)))].sort();
  return {
    total,
    items: rows.slice(0, size),
    allCount: state.batches.length,
    models,
    kinds: Object.entries(EVAL_KIND_LABELS).map(([id, label]) => ({ id, label })),
  };
}

/** 展平批次为看板 / 导出共用的行，字段保持一致。 */
export function exportBatchRows(batches = []) {
  return (Array.isArray(batches) ? batches : []).flatMap(batch => (batch.models || []).map(item => ({
    at: batch.at,
    source: EVAL_SOURCE_LABELS[batch.source] || batch.source,
    kind: EVAL_KIND_LABELS[batch.kind] || batch.kind,
    label: batch.label,
    model: item.label || EVAL_MODEL_LABELS[item.model] || item.model,
    modelId: item.model,
    cases: item.cases,
    meanScore: item.meanScore,
    passRate: item.passRate,
    avgMs: item.avgMs,
  })));
}

/** 批次对比：返回展平行与相对基准批次的差值（达标率差为百分点）。 */
export function buildComparison(batches = []) {
  const list = Array.isArray(batches) ? batches : [];
  const rows = exportBatchRows(list);
  const base = list[0] || null;
  const deltas = [];
  if (base) {
    for (const batch of list.slice(1)) {
      for (const item of batch.models || []) {
        const baseline = (base.models || []).find(other => other.model === item.model);
        if (!baseline) continue;
        const diff = (left, right, digits = 1) => (left != null && right != null ? round(left - right, digits) : null);
        deltas.push({
          model: item.model,
          modelLabel: item.label || EVAL_MODEL_LABELS[item.model] || item.model,
          baselineId: base.id,
          baselineLabel: base.label,
          baselineAt: base.at,
          batchId: batch.id,
          batchLabel: batch.label,
          batchAt: batch.at,
          casesDelta: (Number(item.cases) || 0) - (Number(baseline.cases) || 0),
          meanScoreDelta: diff(item.meanScore, baseline.meanScore, 1),
          passRateDelta: item.passRate != null && baseline.passRate != null
            ? round((item.passRate - baseline.passRate) * 100, 1) : null,
          avgMsDelta: item.avgMs != null && baseline.avgMs != null ? Math.round(item.avgMs - baseline.avgMs) : null,
        });
      }
    }
  }
  return {
    ids: list.map(batch => batch.id),
    batches: list.map(batch => ({
      id: batch.id, at: batch.at, label: batch.label, source: batch.source, kind: batch.kind,
      models: (batch.models || []).length,
    })),
    rows,
    deltas,
  };
}

/** 按编号选择 2～6 个批次做对比。 */
export async function compareBatches(ids = []) {
  const wanted = [...new Set((Array.isArray(ids) ? ids : []).map(String).filter(Boolean))].slice(0, 6);
  if (wanted.length < 2) throw invalid('请选择至少 2 个评测批次进行对比');
  const state = await readState();
  const batches = wanted.map(id => state.batches.find(batch => batch.id === id)).filter(Boolean);
  if (batches.length < 2) throw invalid('所选评测批次不存在');
  return buildComparison(batches);
}

function csvCell(value) {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

/** 生成 CSV / JSON 导出内容；字段与看板批次表一致。 */
export async function batchesExport({ ids = [], format = 'json' } = {}) {
  const state = await readState();
  const wanted = [...new Set((Array.isArray(ids) ? ids : []).map(String).filter(Boolean))];
  const batches = wanted.length
    ? wanted.map(id => state.batches.find(batch => batch.id === id)).filter(Boolean)
    : state.batches.slice();
  batches.sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0) || (b.createdAt || 0) - (a.createdAt || 0));
  const rows = exportBatchRows(batches);
  /* 文件名日期按本地时区取：toISOString 是 UTC，凌晨 0–8 点会落成前一天 */
  const today = new Date();
  const stamp = `${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, '0')}${String(today.getDate()).padStart(2, '0')}`;
  if (format === 'csv') {
    const header = BATCH_EXPORT_COLUMNS.map(column => column.label).join(',');
    const lines = rows.map(row => BATCH_EXPORT_COLUMNS.map(column => {
      const value = row[column.key];
      if (column.key === 'passRate') return value == null ? '' : `${round(Number(value) * 100, 1)}%`;
      if (column.key === 'meanScore') return value == null ? '' : String(value);
      if (column.key === 'avgMs') return value == null ? '' : String(value);
      return csvCell(value);
    }).join(','));
    return {
      format: 'csv', count: rows.length, filename: `ai-eval-batches-${stamp}.csv`,
      mime: 'text/csv; charset=utf-8', text: [header, ...lines].join('\r\n'),
    };
  }
  const payload = { exportedAt: new Date().toISOString(), columns: BATCH_EXPORT_COLUMNS, count: rows.length, rows };
  return {
    format: 'json', count: rows.length, filename: `ai-eval-batches-${stamp}.json`,
    mime: 'application/json; charset=utf-8', text: JSON.stringify(payload, null, 2),
  };
}

/**
 * 旧 tools/eval 报告转换为批次输入（纯函数）。
 * compare-all-models / compare-four-models → benchmark 批次；专项 / 项目报告各成批次；
 * RAG 与文档识题摘要也归档为对应模型行，保证历史成绩可查询与对比。
 */
export function legacyBatchesFromReports({ all = null, four = null, specialist = null, project = null, rag = null, mm = null, mtimes = {} } = {}) {
  const outputs = [];
  const push = input => {
    try { outputs.push(normalizeBatchInput(input, { source: 'tools/eval' })); } catch { /* 跳过无效报告 */ }
  };
  const fromCompare = (report, key, atKey) => {
    if (!report || typeof report !== 'object' || !report.models || typeof report.models !== 'object') return;
    const at = normalizeTime(report.at || mtimes[key], Date.now());
    const models = Object.entries(report.models).map(([id, raw]) => {
      const bench = raw?.benchmark;
      return {
        model: id,
        label: raw?.label || EVAL_MODEL_LABELS[id] || id,
        cases: Array.isArray(bench?.items) ? bench.items.length : (Number(bench?.cases) || 0),
        meanScore: bench?.meanScore,
        passRate: bench?.passRate,
        avgMs: bench?.avgMs,
      };
    }).filter(item => item.cases > 0 || item.meanScore != null);
    if (!models.length) return;
    const keyName = atKey === 'four' ? 'compare-four-models.json' : 'compare-all-models.json';
    push({
      kind: 'benchmark', label: `评测报告 · ${keyName}`, at, source: 'tools/eval',
      sourceKey: `tools/eval/ai-tutor/${keyName}@${at}`, models,
      meta: { report: `ai-tutor/${keyName}` },
    });
  };
  fromCompare(all, 'all', 'all');
  fromCompare(four, 'four', 'four');

  if (Array.isArray(specialist) && specialist.length) {
    const models = specialist.map(row => {
      const rows = Array.isArray(row?.rows) ? row.rows : [];
      if (!row?.model || !rows.length) return null;
      const passed = rows.filter(item => item?.passed === true).length;
      const ms = rows.reduce((sum, item) => sum + (Number(item?.ms) || 0), 0);
      return {
        model: row.model, cases: rows.length,
        meanScore: round(passed / rows.length * 100, 1),
        passRate: Math.round(passed / rows.length * 10000) / 10000,
        avgMs: Math.round(ms / rows.length),
      };
    }).filter(Boolean);
    if (models.length) {
      const at = normalizeTime(mtimes.specialist, Date.now());
      push({
        kind: 'specialist', label: '评测报告 · compare-specialist.json', at, source: 'tools/eval',
        sourceKey: `tools/eval/ai-tutor/compare-specialist.json@${at}`, models,
        meta: { report: 'ai-tutor/compare-specialist.json' },
      });
    }
  }
  if (Array.isArray(project) && project.length) {
    const models = project.map(row => {
      const cases = Array.isArray(row?.cases) ? row.cases : [];
      if (!row?.model || !cases.length) return null;
      const passed = cases.filter(item => item?.passed === true).length;
      const elapsed = cases.reduce((sum, item) => sum + (Number(item?.elapsed) || 0), 0);
      return {
        model: row.model, cases: cases.length,
        meanScore: round(passed / cases.length * 100, 1),
        passRate: Math.round(passed / cases.length * 10000) / 10000,
        avgMs: Math.round(elapsed / cases.length),
      };
    }).filter(Boolean);
    if (models.length) {
      const at = normalizeTime(mtimes.project, Date.now());
      push({
        kind: 'project', label: '评测报告 · compare-project.json', at, source: 'tools/eval',
        sourceKey: `tools/eval/ai-tutor/compare-project.json@${at}`, models,
        meta: { report: 'ai-tutor/compare-project.json' },
      });
    }
  }
  if (rag && typeof rag === 'object' && Number.isFinite(Number(rag.recallAt5))) {
    const at = normalizeTime(rag.at || mtimes.rag, Date.now());
    push({
      kind: 'rag', label: '评测报告 · RAG 检索', at, source: 'tools/eval',
      sourceKey: `tools/eval/rag/latest-report.json@${at}`,
      models: [{
        model: 'rag', label: EVAL_MODEL_LABELS.rag, cases: Number(rag.count) || 0,
        meanScore: round(Number(rag.recallAt5) * 100, 1), passRate: Number(rag.recallAt5), avgMs: null,
      }],
      meta: { report: 'rag/latest-report.json' },
    });
  }
  if (mm && typeof mm === 'object' && Number.isFinite(Number(mm.mean))) {
    const at = normalizeTime(mm.at || mtimes.mm, Date.now());
    push({
      kind: 'mm', label: '评测报告 · 文档识题', at, source: 'tools/eval',
      sourceKey: `tools/eval/mm-import/latest-report.json@${at}`,
      models: [{
        model: 'ocr', label: EVAL_MODEL_LABELS.ocr, cases: Number(mm.samples) || 0,
        meanScore: round(Number(mm.mean) * 100, 1), passRate: Number(mm.samplePassRate), avgMs: Number(mm.avgMs) || null,
      }],
      meta: { report: 'mm-import/latest-report.json' },
    });
  }
  return outputs;
}

async function readReport(relative) {
  try {
    const full = path.join(REPORT_ROOT, relative);
    const [text, info] = await Promise.all([readFile(full, 'utf8'), stat(full)]);
    return { data: JSON.parse(text), mtime: new Date(info.mtimeMs).toISOString() };
  } catch { return null; }
}

/** 将 tools/eval 当前报告归档为批次（按 sourceKey 幂等，已导入的跳过）。 */
export async function importLegacyReports({ user = null } = {}) {
  const [all, four, specialist, project, rag, mm] = await Promise.all([
    readReport('ai-tutor/compare-all-models.json'),
    readReport('ai-tutor/compare-four-models.json'),
    readReport('ai-tutor/compare-specialist.json'),
    readReport('ai-tutor/compare-project.json'),
    readReport('rag/latest-report.json'),
    readReport('mm-import/latest-report.json'),
  ]);
  const prepared = legacyBatchesFromReports({
    all: all?.data, four: four?.data, specialist: specialist?.data, project: project?.data, rag: rag?.data, mm: mm?.data,
    mtimes: {
      all: all?.mtime, four: four?.mtime, specialist: specialist?.mtime, project: project?.mtime, rag: rag?.mtime, mm: mm?.mtime,
    },
  });
  let imported = 0;
  let skipped = 0;
  const ids = [];
  for (const batch of prepared) {
    const result = await archiveBatch(batch, { user: user || { id: 'system' }, source: 'tools/eval' });
    if (result.duplicate) skipped += 1;
    else { imported += 1; ids.push(result.batch.id); }
  }
  const state = await readState();
  return { found: prepared.length, imported, skipped, ids, total: state.batches.length };
}
