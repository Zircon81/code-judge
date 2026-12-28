/**
 * AI 调用与评测看板（管理员）。
 *
 * 汇总三类只读数据，供后台「AI 模型管理 → 用量」一屏查看：
 *   · 用量：ai-usage.js 的 14 天汇总（调用 / Token / 任务与模型分布 / 今日用户排行）；
 *   · 调用质量：ai-activity.js 最近请求记录的成功率、平均与 P95 耗时、慢请求、失败请求；
 *   · 评测：tools/eval 下的模型对比报告（基准 / 专项 / 项目 / 生成校验）、RAG 检索、文档识题与限制校准。
 *
 * 只读不写盘；评测报告缺失或损坏时对应项返回 null，不影响用量部分。
 */
import { readFile } from 'node:fs/promises';
import { usageSummary, quotaAlerts } from './ai-usage.js';
import { recentActivity } from './ai-activity.js';
import { listBatches } from './ai-eval-batches.js';

const REPORT_ROOT = new URL('../tools/eval/', import.meta.url);
const MODEL_LABELS = {
  advanced: 'Qwen3.5-9B',
  'deepseek-coder-v2': 'DeepSeek-Coder-V2-Lite',
  'qwen3-coder-30b': 'Qwen3-Coder-30B-A3B',
  'qwen4-35b-a3b': 'Qwen4-35B-A3B',
  'granite-42': 'Granite 4.2 8B',
  'gemma-4-12b': 'Gemma 4 12B',
  rag: '知识检索（Embedding + 重排）',
  ocr: 'PP-OCRv6',
  speech: 'Whisper 语音转写',
  'speech-turbo': 'Whisper 语音转写',
  voice: 'Piper 语音合成',
  p1: '本地学习模型',
  document: '本地文档解析',
  knowledge: 'DKT 知识追踪',
  anomaly: 'Isolation Forest',
  vision: 'OCR + 文本模型',
};
const SLOW_MS = 15000;

async function readJson(relative) {
  try {
    return JSON.parse(await readFile(new URL(relative, REPORT_ROOT), 'utf8'));
  } catch { return null; }
}

const round = (value, digits = 0) => {
  const factor = 10 ** digits;
  return Math.round(Number(value || 0) * factor) / factor;
};
const pct = (part, total) => (total > 0 ? round((part / total) * 100, 1) : null);

/** 汇总最近请求记录：成功率、耗时、按模型表现、慢请求与失败明细。 */
export function summarizeActivity(rows = []) {
  const list = (Array.isArray(rows) ? rows : [])
    .filter(item => item && Number.isFinite(item.at) && Number.isFinite(item.ms) && Number.isInteger(item.status))
    .slice()
    .sort((a, b) => b.at - a.at);
  const samples = list.length;
  const okRows = list.filter(item => item.status === 200);
  const cancelled = list.filter(item => item.status === 499 || item.status === 429).length;
  const failedRows = list.filter(item => item.status !== 200 && item.status !== 499 && item.status !== 429);
  const durations = okRows.map(item => Math.max(0, Number(item.ms) || 0)).sort((a, b) => a - b);
  const avgMs = durations.length ? Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length) : null;
  const p95Ms = durations.length ? durations[Math.min(durations.length - 1, Math.floor(durations.length * 0.95))] : null;

  const byModel = new Map();
  for (const item of list) {
    const key = String(item.model || 'unknown');
    const bucket = byModel.get(key) || { model: key, label: item.modelLabel || MODEL_LABELS[key] || key, calls: 0, success: 0, failed: 0, cancelled: 0, msSum: 0, msCount: 0, slow: 0 };
    bucket.calls += 1;
    if (item.status === 200) {
      bucket.success += 1;
      bucket.msSum += Math.max(0, Number(item.ms) || 0);
      bucket.msCount += 1;
    } else if (item.status === 499 || item.status === 429) {
      bucket.cancelled += 1;
    } else {
      bucket.failed += 1;
    }
    if (item.ms >= SLOW_MS) bucket.slow += 1;
    byModel.set(key, bucket);
  }
  const models = [...byModel.values()].map(bucket => ({
    model: bucket.model, label: bucket.label, calls: bucket.calls,
    success: bucket.success, failed: bucket.failed, cancelled: bucket.cancelled,
    successRate: pct(bucket.success, bucket.calls),
    avgMs: bucket.msCount ? Math.round(bucket.msSum / bucket.msCount) : null,
    slow: bucket.slow,
  })).sort((a, b) => b.calls - a.calls || a.model.localeCompare(b.model));

  const failures = failedRows.slice(0, 8).map(item => ({
    at: item.at, kind: item.kind || '', task: item.task || '', model: item.model || '',
    modelLabel: item.modelLabel || MODEL_LABELS[item.model] || item.model || '',
    status: item.status, ms: Math.max(0, Number(item.ms) || 0),
    reason: String(item.reason || '').slice(0, 140),
  }));

  return {
    samples, success: okRows.length, failed: failedRows.length, cancelled,
    successRate: pct(okRows.length, samples),
    avgMs, p95Ms, slow: list.filter(item => item.ms >= SLOW_MS).length,
    slowThresholdMs: SLOW_MS,
    models, failures,
    recent: list.slice(0, 12).map(item => ({
      at: item.at, kind: item.kind || '', task: item.task || '', model: item.model || '',
      modelLabel: item.modelLabel || MODEL_LABELS[item.model] || item.model || '',
      status: item.status, ms: Math.max(0, Number(item.ms) || 0), reason: String(item.reason || '').slice(0, 140),
    })),
  };
}

/** 把当日/多日用量明细汇总为看板用的区间分布与趋势。 */
export function aggregateUsage(usage = {}) {
  const days = (Array.isArray(usage.days) ? usage.days : []).map(day => ({
    date: String(day.date || ''),
    requests: Number(day.requests) || 0,
    tokens: Number(day.tokens) || 0,
    usersCount: Number(day.usersCount) || 0,
    users: Array.isArray(day.users) ? day.users : [],
    tasks: day.tasks && typeof day.tasks === 'object' ? day.tasks : {},
    models: day.models && typeof day.models === 'object' ? day.models : {},
  }));
  const totals = days.reduce((sum, day) => ({
    requests: sum.requests + day.requests,
    tokens: sum.tokens + day.tokens,
  }), { requests: 0, tokens: 0 });
  const tasks = new Map();
  const models = new Map();
  for (const day of days) {
    for (const [key, value] of Object.entries(day.tasks)) tasks.set(key, (tasks.get(key) || 0) + (Number(value) || 0));
    for (const [key, value] of Object.entries(day.models)) models.set(key, (models.get(key) || 0) + (Number(value) || 0));
  }
  const rank = map => [...map.entries()]
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
  // days 原顺序为倒序（最新在前）；趋势图按时间正序返回。
  const trend = days.slice().reverse();
  const maxRequests = Math.max(1, ...trend.map(day => day.requests));
  return {
    today: usage.today || { date: '', requests: 0, tokens: 0, topUsers: [], tasks: {}, models: {} },
    rules: usage.rules || {},
    days: trend.map(day => ({ date: day.date, requests: day.requests, tokens: day.tokens, usersCount: day.usersCount, percent: round((day.requests / maxRequests) * 100, 1) })),
    totals: { ...totals, days: days.length, activeToday: Array.isArray(usage.today?.topUsers) ? usage.today.topUsers.length : 0 },
    tasks: rank(tasks).slice(0, 10),
    models: rank(models).slice(0, 10),
  };
}

const maxTime = (left, right) => {
  const a = Date.parse(left || '') || 0;
  const b = Date.parse(right || '') || 0;
  return a >= b ? (left || '') : (right || '');
};

/**
 * 合并多份评测报告为按模型索引的评测结果。
 * 基准成绩可能来自 compare-all-models.json 与 compare-four-models.json，按评测时间取较新者。
 */
export function mergeEvaluations({ all = null, four = null, specialist = null, project = null, installed = [] } = {}) {
  const current = new Set((Array.isArray(installed) ? installed : []).map(String));
  const entries = new Map();
  const ensure = model => {
    const key = String(model || '').trim();
    if (!key) return null;
    if (!entries.has(key)) {
      entries.set(key, {
        model: key, label: MODEL_LABELS[key] || key, current: current.has(key), evaluatedAt: '',
        benchmark: null, generate: null, specialist: null, project: null, loadMs: null, gpuMiB: null,
      });
    }
    return entries.get(key);
  };
  const applyReport = report => {
    if (!report || typeof report !== 'object') return;
    const reportAt = String(report.at || '');
    for (const [id, raw] of Object.entries(report.models || {})) {
      const item = ensure(id);
      if (!item || !raw || typeof raw !== 'object') continue;
      const stamp = String(raw.startedAt || reportAt || '');
      const bench = raw.benchmark;
      if (bench && typeof bench === 'object' && Number.isFinite(Number(bench.meanScore))) {
        const next = {
          score: round(bench.meanScore, 1), passRate: round(Number(bench.passRate) || 0, 2),
          avgMs: Number.isFinite(Number(bench.avgMs)) ? Math.round(Number(bench.avgMs)) : null,
          cases: Array.isArray(bench.items) ? bench.items.length : (Number(bench.cases) || null),
          at: stamp,
        };
        if (!item.benchmark || maxTime(next.at, item.benchmark.at) === next.at) {
          // 同一时间戳时优先保留字段更完整的一份
          const newer = !item.benchmark || (Date.parse(next.at || '') || 0) > (Date.parse(item.benchmark.at || '') || 0);
          if (newer || next.cases >= (item.benchmark.cases || 0)) item.benchmark = next;
        }
        item.evaluatedAt = maxTime(item.evaluatedAt, stamp);
      }
      const generate = raw.generate;
      if (generate && typeof generate === 'object' && 'passed' in generate) {
        const next = {
          passed: generate.passed === true, ms: Number.isFinite(Number(generate.ms)) ? Math.round(Number(generate.ms)) : null,
          tests: Number(generate.tests) || (Array.isArray(generate.items) ? generate.items.length : null),
          at: stamp,
        };
        if (!item.generate || (Date.parse(next.at || '') || 0) >= (Date.parse(item.generate.at || '') || 0)) item.generate = next;
        item.evaluatedAt = maxTime(item.evaluatedAt, stamp);
      }
      if (Number.isFinite(Number(raw.loadMs))) {
        item.loadMs = Math.round(Number(raw.loadMs));
        item.evaluatedAt = maxTime(item.evaluatedAt, stamp);
      }
      const gpu = raw.gpuAfterLoad || raw.gpu;
      if (gpu && Number.isFinite(Number(gpu.used))) {
        item.gpuMiB = Math.round(Number(gpu.used));
        item.evaluatedAt = maxTime(item.evaluatedAt, stamp);
      }
      if (raw.specialist && Array.isArray(raw.specialist.rows)) {
        item.specialist = {
          passed: raw.specialist.rows.filter(row => row?.passed === true).length,
          total: raw.specialist.rows.length,
          avgMs: raw.specialist.rows.length ? Math.round(raw.specialist.rows.reduce((sum, row) => sum + (Number(row.ms) || 0), 0) / raw.specialist.rows.length) : null,
          at: stamp,
        };
      }
      if (raw.project && Array.isArray(raw.project.cases)) {
        item.project = {
          passed: raw.project.cases.filter(item => item?.passed === true).length,
          total: raw.project.cases.length,
          avgMs: raw.project.cases.length ? Math.round(raw.project.cases.reduce((sum, row) => sum + (Number(row.elapsed) || 0), 0) / raw.project.cases.length) : null,
          at: stamp,
        };
      }
    }
  };
  applyReport(four);
  applyReport(all);
  for (const row of Array.isArray(specialist) ? specialist : []) {
    const item = ensure(row?.model);
    const rows = Array.isArray(row?.rows) ? row.rows : [];
    if (!item || !rows.length) continue;
    item.specialist = {
      passed: rows.filter(entry => entry?.passed === true).length,
      total: rows.length,
      avgMs: Math.round(rows.reduce((sum, entry) => sum + (Number(entry.ms) || 0), 0) / rows.length),
      at: item.specialist?.at || '',
    };
  }
  for (const row of Array.isArray(project) ? project : []) {
    const item = ensure(row?.model);
    const cases = Array.isArray(row?.cases) ? row.cases : [];
    if (!item || !cases.length) continue;
    item.project = {
      passed: cases.filter(entry => entry?.passed === true).length,
      total: cases.length,
      avgMs: Math.round(cases.reduce((sum, entry) => sum + (Number(entry.elapsed) || 0), 0) / cases.length),
      at: item.project?.at || '',
    };
  }
  return [...entries.values()].sort((a, b) => (Number(b.current) - Number(a.current))
    || ((b.benchmark?.score ?? -1) - (a.benchmark?.score ?? -1))
    || a.model.localeCompare(b.model));
}

/** 读取 tools/eval 评测报告并生成评测面板数据。 */
export async function evaluationPanel() {
  const [all, four, specialist, project, rag, mm, limits, status] = await Promise.all([
    readJson('ai-tutor/compare-all-models.json'),
    readJson('ai-tutor/compare-four-models.json'),
    readJson('ai-tutor/compare-specialist.json'),
    readJson('ai-tutor/compare-project.json'),
    readJson('rag/latest-report.json'),
    readJson('mm-import/latest-report.json'),
    readJson('limits/profile.json'),
    import('./ai-engine.js').then(mod => mod.aiStatus('admin')).catch(() => null),
  ]);
  const installed = (status?.catalog || []).filter(item => item && item.installed !== false && !item.external && item.id !== 'auto').map(item => item.id);
  const models = mergeEvaluations({ all, four, specialist, project, installed });
  return {
    at: maxTime(all?.at, four?.at),
    currentCount: models.filter(item => item.current).length,
    models,
    aux: {
      rag: rag && Number.isFinite(Number(rag.recallAt5)) ? {
        at: rag.at || '', count: Number(rag.count) || 0,
        recallAt5: round(rag.recallAt5, 2), meanRank: round(rag.meanRank, 2),
      } : null,
      mm: mm && Number.isFinite(Number(mm.mean)) ? {
        at: mm.at || '', samples: Number(mm.samples) || 0, mean: round(mm.mean, 1),
        samplePassRate: round(Number(mm.samplePassRate) || 0, 2), avgMs: Math.round(Number(mm.avgMs) || 0),
      } : null,
      limits: limits && Array.isArray(limits.questions) ? {
        at: limits.at || '', questions: limits.questions.length,
      } : null,
    },
  };
}

/** 生成运营预警：调用失败率、慢请求、用户配额使用率。返回空数组表示运行正常。 */
export function buildWarnings({ activity = null, quota = null } = {}) {
  const warnings = [];
  const samples = Number(activity?.samples) || 0;
  const failed = Number(activity?.failed) || 0;
  if (samples > 0 && failed > 0) {
    const rate = failed / samples;
    if (rate >= 0.1) {
      warnings.push({
        code: 'failure-rate',
        level: rate >= 0.25 ? 'bad' : 'warn',
        title: '调用失败率偏高',
        detail: `最近 ${samples} 次请求失败 ${failed} 次（${round(rate * 100, 1)}%，预警阈值 10%）`,
      });
    }
  }
  const slow = Number(activity?.slow) || 0;
  const success = Number(activity?.success) || 0;
  if (slow > 0) {
    const slowRate = success > 0 ? slow / success : 0;
    if (slow >= 3 || slowRate >= 0.05) {
      const threshold = Math.round((Number(activity?.slowThresholdMs) || SLOW_MS) / 1000);
      warnings.push({
        code: 'slow-requests',
        level: slowRate >= 0.15 || slow >= 10 ? 'bad' : 'warn',
        title: '慢请求偏多',
        detail: `慢请求 ${slow} 次（≥${threshold} 秒，占成功请求 ${round(slowRate * 100, 1)}%）`,
      });
    }
  }
  const alerts = Array.isArray(quota?.alerts) ? quota.alerts : [];
  if (alerts.length) {
    const threshold = Math.round((Number(quota?.threshold) || 0.8) * 100);
    const top = alerts.slice(0, 3).map(item => {
      const field = item.field === 'tokens' ? 'Token' : '次数';
      return `${item.name} ${item.windowLabel || item.window}${field}已用 ${item.percent}%`;
    }).join('；');
    warnings.push({
      code: 'quota-usage',
      level: alerts.some(item => item.exhausted) ? 'bad' : 'warn',
      title: '用户配额使用预警',
      detail: `${quota.total || alerts.length} 名用户达到 ${threshold}% 阈值：${top}${(quota.total || alerts.length) > 3 ? ` 等 ${quota.total || alerts.length} 人` : ''}`,
    });
  }
  return warnings;
}

/** 看板总入口：用量 + 调用质量 + 评测 + 评测批次 + 配额预警。 */
export async function aiDashboard({ days = 14 } = {}) {
  const span = Math.min(31, Math.max(1, Math.round(Number(days)) || 14));
  const [usage, evaluation, batches, quota] = await Promise.all([
    usageSummary(span),
    evaluationPanel(),
    listBatches({ limit: 50 }),
    quotaAlerts({ threshold: 0.8, limit: 5 }),
  ]);
  const activity = summarizeActivity(recentActivity());
  return {
    generatedAt: Date.now(),
    usage: { ...aggregateUsage(usage), rangeDays: span },
    activity,
    evaluation,
    batches,
    quota,
    warnings: buildWarnings({ activity, quota }),
  };
}
