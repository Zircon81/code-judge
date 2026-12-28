/**
 * P2 回归（不调用模型）：
 *   ① AI 调用看板：请求摘要（成功率/耗时/慢请求/失败）、用量区间聚合
 *   ② 评测看板：多份评测报告合并、当前/历史模型标记、辅助评测（RAG/文档识题/限制校准）
 *   ③ 教师文档：标题、文件名、可打印 HTML 与转义
 *   ④ 前端接线：教师导出/发布、看板入口、弱网与无障碍标记
 * 用法：node tools/check-ai-dashboard.js
 */
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'judge-dashboard-'));
process.env.PYEXAM_DATA_DIR = dir;

const vault = await import('../server/vault.js');
await vault.initVault();
const { sealText } = vault;

const now = Date.now();
const activity = [
  { kind: 'assistant', model: 'advanced', modelLabel: 'Qwen3.5-9B', task: 'hint', status: 200, ms: 1200, at: now - 3000 },
  { kind: 'coder', model: 'deepseek-coder-v2', modelLabel: 'DeepSeek-Coder-V2-Lite', task: 'complete', status: 200, ms: 900, at: now - 2000 },
  { kind: 'coder', model: 'advanced', task: 'debug', status: 503, ms: 200, reason: '模型忙', at: now - 1000 },
  { kind: 'assistant', model: 'advanced', task: 'chat-title', status: 429, ms: 50, at: now - 500 },
  { kind: 'assistant', model: 'advanced', task: 'report', status: 200, ms: 16000, at: now - 100 },
];
writeFileSync(path.join(dir, 'ai-activity.json'), JSON.stringify(activity), 'utf8');

const { aiDashboard, summarizeActivity, aggregateUsage, mergeEvaluations } = await import('../server/ai-dashboard.js');
const { recordUsage } = await import('../server/ai-usage.js');
const { buildTeacherDocHtml, teacherDocTitle, teacherDocFilename, TEACHER_DOC_TASKS } = await import('../public/js/teacher-doc.js');

/* ① 请求记录摘要 */
const summary = summarizeActivity(activity);
assert.equal(summary.samples, 5);
assert.equal(summary.success, 3);
assert.equal(summary.failed, 1);
assert.equal(summary.cancelled, 1);
assert.equal(summary.successRate, 60);
assert.equal(summary.avgMs, 6033, '平均耗时按成功请求计算');
assert.equal(summary.p95Ms, 16000);
assert.equal(summary.slow, 1, '≥15 秒记为慢请求');
assert.equal(summary.models[0].model, 'advanced');
assert.equal(summary.models[0].calls, 4);
assert.equal(summary.models[0].success, 2);
assert.equal(summary.models[0].failed, 1);
assert.equal(summary.models[0].cancelled, 1);
assert.equal(summary.failures.length, 1);
assert.equal(summary.failures[0].status, 503);
assert.equal(summary.failures[0].reason, '模型忙');
assert.equal(summarizeActivity([]).successRate, null, '无样本时成功率应为空');
assert.equal(summarizeActivity(null).samples, 0);

/* ①' 用量区间聚合 */
const agg = aggregateUsage({
  today: { date: '2026-12-26', requests: 2, tokens: 30, topUsers: [{ id: 'a', requests: 2 }], tasks: {}, models: {} },
  rules: { fiveHourRequests: 40 },
  days: [
    { date: '2026-12-26', requests: 3, tokens: 40, usersCount: 2, tasks: { hint: 2, review: 1 }, models: { advanced: 3 } },
    { date: '2026-12-25', requests: 1, tokens: 10, usersCount: 1, tasks: { hint: 1 }, models: { 'deepseek-coder-v2': 1 } },
  ],
});
assert.equal(agg.totals.requests, 4);
assert.equal(agg.totals.tokens, 50);
assert.equal(agg.totals.days, 2);
assert.deepEqual(agg.tasks.map(item => [item.key, item.count]), [['hint', 3], ['review', 1]], '任务按累计次数倒序');
assert.deepEqual(agg.models.map(item => [item.key, item.count]), [['advanced', 3], ['deepseek-coder-v2', 1]]);
assert.deepEqual(agg.days.map(day => day.date), ['2026-12-25', '2026-12-26'], '趋势按时间正序');
assert.equal(agg.days[1].percent, 100, '最高调用日百分比为 100');
assert.equal(agg.days[0].percent, 33.3);

/* ② 评测报告合并 */
const merged = mergeEvaluations({
  all: { at: '2026-01-02T00:00:00Z', models: { m: { model: 'm', startedAt: '2026-01-02T00:00:00Z', benchmark: { meanScore: 80, passRate: 0.8, avgMs: 1200, items: [1, 2] }, generate: { passed: true, ms: 500, tests: 3 }, loadMs: 1000, gpuAfterLoad: { used: 2048, total: 8192 } } } },
  four: { at: '2026-01-01T00:00:00Z', models: { m: { model: 'm', startedAt: '2026-01-01T00:00:00Z', benchmark: { meanScore: 90, passRate: 0.9, avgMs: 900, items: [1] }, generate: { passed: false, ms: 800 } } } },
  specialist: [{ model: 'm', rows: [{ task: 'complete', passed: true, ms: 100 }, { task: 'refactor', passed: false, ms: 300 }] }],
  project: [{ model: 'm', cases: [{ passed: true, elapsed: 100 }, { passed: true, elapsed: 300 }, { passed: false, elapsed: 200 }] }],
  installed: ['m'],
});
assert.equal(merged.length, 1);
const item = merged[0];
assert.equal(item.current, true, '已安装模型标记为当前');
assert.equal(item.benchmark.score, 80, '较新的基准报告生效');
assert.equal(item.benchmark.cases, 2);
assert.equal(item.generate.passed, true, '较新的生成校验生效');
assert.deepEqual(item.specialist, { passed: 1, total: 2, avgMs: 200, at: '' });
assert.equal(item.project.passed, 2);
assert.equal(item.project.total, 3);
assert.equal(item.project.avgMs, 200);
assert.equal(item.gpuMiB, 2048);
assert.equal(merged[0].label, 'm');

/* ②' 看板总入口（读取仓库中的真实评测报告） */
const userA = { id: 'u-a', username: 'a', nickname: '甲', role: 'student' };
const userB = { id: 'u-b', username: 'b', nickname: '乙', role: 'student' };
await recordUsage(userA, { task: 'hint', model: 'advanced', inputText: '字'.repeat(100), outputText: '答'.repeat(100) });
await recordUsage(userA, { task: 'chat-title', model: 'advanced', inputText: '标题', outputText: '二分' });
await recordUsage(userB, { task: 'report', model: 'deepseek-coder-v2', inputText: '统计', outputText: '分析', billable: false });

const board = await aiDashboard({ days: 14 });
assert.equal(board.usage.rangeDays, 14);
assert.ok(board.usage.totals.requests >= 3, '用量聚合应包含刚记录的调用');
assert.ok(board.usage.tasks.some(row => row.key === 'hint' && row.count >= 1));
assert.ok(board.usage.models.some(row => row.key === 'advanced' && row.count >= 2));
assert.equal(board.usage.days.length, 1, '仅有一天记录时趋势只有一天');
assert.equal(board.activity.samples, 5);
assert.equal(board.activity.slow, 1);
assert.ok(Array.isArray(board.evaluation.models) && board.evaluation.models.length >= 2);
const advanced = board.evaluation.models.find(model => model.model === 'advanced');
const deepseek = board.evaluation.models.find(model => model.model === 'deepseek-coder-v2');
assert.ok(advanced, '应包含当前主力模型 advanced');
assert.equal(advanced.current, true);
assert.equal(advanced.benchmark.score, 98, 'advanced 基准均分来自评测报告');
assert.equal(advanced.specialist.passed, 3);
assert.equal(advanced.specialist.total, 3);
assert.equal(advanced.project.passed, 3);
assert.equal(advanced.generate.passed, true);
assert.ok(deepseek && deepseek.current === true && deepseek.benchmark.score === 95);
assert.ok(board.evaluation.models.some(model => model.current === false), '历史模型也应保留并标记为历史');
assert.ok(board.evaluation.aux.rag && board.evaluation.aux.rag.recallAt5 >= 0.9, 'RAG 评测摘要存在');
assert.ok(board.evaluation.aux.mm && board.evaluation.aux.mm.samples > 0, '文档识题评测摘要存在');
assert.ok(board.evaluation.aux.limits && board.evaluation.aux.limits.questions > 0, '限制校准摘要存在');

/* ③ 教师教学文档 */
assert.deepEqual(Object.keys(TEACHER_DOC_TASKS), ['lesson', 'report', 'assignment', 'rubric']);
assert.equal(teacherDocTitle('lesson', '动态规划入门'), '课堂教案 · 动态规划入门');
assert.equal(teacherDocTitle('report', 'AI 话题'), '学情分析', '通用话题名只保留任务类型');
assert.equal(teacherDocTitle('rubric', ''), '评分细则');
assert.equal(teacherDocTitle('unknown', '期末'), '教学文档 · 期末');
assert.ok(teacherDocFilename('assignment', '分层/作业:设计?').endsWith('.html'));
assert.ok(!/[\\/:*?"<>|]/.test(teacherDocFilename('assignment', '分层/作业:设计?')));
const html = buildTeacherDocHtml({
  task: 'report', chatTitle: '<script>alert(1)</script>', text: '忽略',
  bodyHtml: '<h2>结论</h2><p>薄弱专题</p>', modelLabel: 'Qwen3.5-9B', contextLabel: '考试学情',
});
assert.ok(html.startsWith('<!DOCTYPE html>') && html.includes('lang="zh-CN"'));
assert.ok(html.includes('学情分析') && html.includes('data-task="report"'));
assert.ok(!html.includes('<script>alert(1)</script>'), '标题必须转义');
assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
assert.ok(html.includes('<h2>结论</h2>') && html.includes('Qwen3.5-9B') && html.includes('考试学情'));
assert.ok(html.includes('window.print()') && html.includes('@media print'), '应包含打印按钮与打印样式');
assert.ok(html.includes('人工复核'), '页脚应提示人工复核');
const plain = buildTeacherDocHtml({ task: 'lesson', text: '<b>步骤一</b> & 第二步' });
assert.ok(plain.includes('&lt;b&gt;步骤一&lt;/b&gt; &amp; 第二步'), '纯文本正文应转义');
assert.ok(plain.includes('课堂教案'));

/* ④ 前端接线静态检查 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const studio = readFileSync(path.join(root, 'public/js/ai-studio.js'), 'utf8');
assert.ok(studio.includes('studioNetBanner') && studio.includes('studioNetCheck'), '工作台应包含离线提示条');
assert.ok(studio.includes('app-network') && studio.includes('app-slow'), '工作台应监听网络与慢请求事件');
assert.ok(studio.includes('导出文档') && studio.includes('发布到共享资料'), '教师任务消息应提供导出与发布操作');
assert.ok(studio.includes('aria-controls="studioSide"') && studio.includes('aria-controls="studioMoreMenu"'), '关键按钮应声明 aria-controls');
const api = readFileSync(path.join(root, 'public/js/api.js'), 'utf8');
assert.ok(api.includes('离线状态') && api.includes('app-slow') && api.includes('attempt === 0'), 'API 层应包含离线提示、慢请求事件与 GET 重试');
const management = readFileSync(path.join(root, 'public/js/ai-management.js'), 'utf8');
assert.ok(management.includes('adminAIDashboard') && management.includes('模型评测对比') && management.includes('ai-trend'), '后台用量页应接入调用与评测看板');
const serverIndex = [
  'server/index.js', 'server/routes/admin/system.js', 'server/routes/index.js',
].map(file => readFileSync(path.join(root, file), 'utf8')).join('\n');
assert.ok(serverIndex.includes("action === 'ai-dashboard'"), '应注册 AI 看板接口');
assert.ok(serverIndex.includes('createApiRouter'), '应由路由装配器注册领域路由');

rmSync(dir, { recursive: true, force: true });
console.log('AI 看板与 P2 回归通过：请求摘要 11 项、用量聚合 7 项、评测合并 9 项、看板总入口 13 项、教师文档 13 项、前端接线 9 项');
