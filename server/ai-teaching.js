/**
 * 教师侧 AI 闭环：考试学情文字版报告、按班级学情批量生成作业 / 评分细则。
 * 仅管理员接口调用；生成内容需人工复核。
 * 支持在后台选择模型、回答强度、温度与最大 Token（留空用默认值）。
 */
import { listUsers } from './auth.js';
import { loadQuestions, readSubmissions } from './store.js';
import { resultsForExam, setKnownStudents } from './exam.js';
import { getClass } from './class.js';
import { buildClassAnalytics } from './class-analytics.js';
import { infer, modelAllowed, willUsePersonal, isPersonalModelId } from './ai-engine.js';
import { strengthOf } from './ai-context.js';
import { promptFor } from './tutor.js';
import { recordUsage } from './ai-usage.js';

/** 解析生成参数；旧调用不传参数时保持原有默认强度与最大 Token。 */
function requestParams(user, body, fallbackMaxTokens) {
  const raw = body && typeof body === 'object' ? body : {};
  const strengthName = ['light', 'standard', 'deep'].includes(raw.strength) ? raw.strength : 'standard';
  const strength = strengthOf(strengthName);
  const model = typeof raw.model === 'string' && raw.model && raw.model !== 'auto' ? raw.model : null;
  if (model && !modelAllowed(user?.role || 'admin', model, user)) return { error: '当前账号不可使用该模型', status: 403 };
  let temperature;
  if (raw.temperature !== undefined && raw.temperature !== null && raw.temperature !== '') {
    const value = Number(raw.temperature);
    if (!Number.isFinite(value) || value < 0 || value > 1) return { error: '温度需在 0～1 之间', status: 400 };
    temperature = value;
  }
  let maxTokens = raw.strength ? strength.maxTokens : fallbackMaxTokens;
  if (raw.maxTokens !== undefined && raw.maxTokens !== null && raw.maxTokens !== '') {
    const value = Number(raw.maxTokens);
    if (!Number.isFinite(value) || !Number.isInteger(value) || value < 128 || value > 8192) {
      return { error: '最大 Token 需在 128～8192 之间', status: 400 };
    }
    maxTokens = value;
  }
  return { strengthName, temperature, maxTokens, model };
}

function inferOptions(params, user) {
  return {
    maxTokens: params.maxTokens,
    ...(params.temperature !== undefined ? { temperature: params.temperature } : {}),
    ...(params.model ? { model: params.model } : {}),
    ...(user ? { user } : {}),
  };
}

/** 考试结束后依据统计生成文字版学情报告。 */
export async function examSummary(user, examId, body = {}) {
  const id = String(examId || '');
  if (!id) return [400, { error: '缺少考试编号' }];
  const params = requestParams(user, body, 1000);
  if (params.error) return [params.status, { error: params.error }];
  const users = await listUsers();
  setKnownStudents(users.filter(u => u.role === 'student').map(u => u.id));
  const questions = await loadQuestions();
  const names = new Map(users.map(u => [u.id, u.nickname || u.username]));
  const data = await resultsForExam(id, questions, names);
  if (!data) return [404, { error: '考试不存在' }];
  const report = data.report;
  if (!report) return [409, { error: '整场考试结束后才能生成学情分析' }];
  const lines = [];
  lines.push(`考试：${data.exam?.title || id}；作答人数：${report.people}；平均分：${data.average ?? data.avg ?? '-'}`);
  for (const item of report.questions || []) {
    lines.push(`题 ${item.questionId}「${item.title}」：作答 ${item.attempted}，通过 ${item.passed}，未答 ${item.unanswered}，失败类型 ${JSON.stringify(item.failures || {})}`);
  }
  for (const topic of report.topics || []) lines.push(`专题「${topic.title}」通过率 ${topic.percent ?? '-'}%`);
  const material = ('以下是本场考试的统计（请严格依据数据，不得编造）：\n' + lines.join('\n')).slice(0, 4000);
  const prompt = promptFor('report', material, true, { strength: params.strengthName });
  if (!prompt) return [400, { error: '无法生成提示词' }];
  const [status, result] = await infer('coder', { task:'exam-summary',prompt, ...inferOptions(params, user) });
  if (status !== 200) return [status, result];
  const text = String(result.answer || '');
  await recordUsage(user, { task: 'exam-summary', model: result.model || '', inputText: material, outputText: text, billable: !willUsePersonal(user, params.model) && !isPersonalModelId(result.model) }).catch(() => {});
  return [200, {
    text, model: result.model || '', title: data.exam?.title || '',
    strength: params.strengthName, maxTokens: params.maxTokens,
    ...(params.temperature !== undefined ? { temperature: params.temperature } : {}),
  }];
}

/** 按班级学情生成分层作业或评分细则草稿。 */
export async function classDraft(user, body = {}) {
  const kind = body.kind === 'rubric' ? 'rubric' : 'assignment';
  const params = requestParams(user, body, 1200);
  if (params.error) return [params.status, { error: params.error }];
  const classId = String(body.classId || '');
  const classInfo = await getClass(classId);
  if (!classInfo) return [404, { error: '班级不存在' }];
  const users = await listUsers();
  const questions = await loadQuestions();
  const submissions = await readSubmissions({ limit: 100000 });
  const analytics = buildClassAnalytics({ classInfo, users, questions, submissions });
  const weak = analytics.summary.weakest.map(t => `${t.title}（通过率 ${t.percent}%）`).join('、') || '暂无薄弱专题数据';
  const lines = [
    `班级：${analytics.class.name}；人数：${analytics.summary.members}；30 天活跃：${analytics.summary.active30}；人均通过 ${analytics.summary.averagePassed} / ${analytics.summary.total} 题`,
    `薄弱专题：${weak}`,
    ...analytics.topics.slice(0, 8).map(t => `${t.title}：通过率 ${t.percent}%（${t.passedPairs}/${t.expected}）`),
  ];
  const material = ('班级学情统计（请据此设计内容）：\n' + lines.join('\n')).slice(0, 4000);
  const prompt = promptFor(kind, material, true, { strength: params.strengthName });
  if (!prompt) return [400, { error: '无法生成提示词' }];
  const [status, result] = await infer('coder', { task:'class-draft',prompt, ...inferOptions(params, user) });
  if (status !== 200) return [status, result];
  const text = String(result.answer || '');
  await recordUsage(user, { task: 'class-draft:' + kind, model: result.model || '', inputText: material, outputText: text, billable: !willUsePersonal(user, params.model) && !isPersonalModelId(result.model) }).catch(() => {});
  return [200, {
    text, model: result.model || '', className: analytics.class.name, kind,
    strength: params.strengthName, maxTokens: params.maxTokens,
    ...(params.temperature !== undefined ? { temperature: params.temperature } : {}),
  }];
}
