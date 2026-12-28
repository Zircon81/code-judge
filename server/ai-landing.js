/**
 * AI 命题落地：把工作台中「原创命题 / 题面校对」的最终文本变成可执行结果。
 *
 * 流程（仅管理员）：
 *   1. 解析：Markdown → 结构化题目或校对报告（question-draft.js 纯函数）；
 *   2. 生成并校验测试点：调用本地 generate 任务生成参考解 / 错误解 / 测试点，
 *      再交给判题器在隔离环境逐个运行验证（参考解全部通过、错误解仅出现 WA）；
 *   3. 保存：通过校验后以「未发布草稿」写入题库（复用 importQuestions，自动重算
 *      version、重签 manifest 并保留审计）；
 *   4. 应用校对：把修订后的题面字段以逐字段差异预览后写回原题（复用 saveQuestion，
 *      不修改测试点 / 样例 / 代码模板）。
 *
 * 预览结果（token）只保存在本进程内存中，30 分钟过期，提交时由服务端重新取用，
 * 不信任前端回传的题面或测试点。
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { parseDraft, parseProof, statementMaterial, diffStatement } from './question-draft.js';
import { loadQuestions, importQuestions, saveQuestion } from './store.js';
import { judge } from './judge.js';
import { tutor } from './tutor.js';
import { internalId } from '../public/js/question-codes.js';

export const LANDING_LIMITS = {
  text: 24000,
  material: 4000,
  tests: 10,
  generatedTests: 8,
  testInput: 4096,
  code: 16000,
};

const TOKEN_TTL = 30 * 60 * 1000;
const TOKEN_MAX = 24;
const tokens = new Map();

function pruneTokens(now = Date.now()) {
  for (const [key, entry] of tokens) {
    if (!entry || now - entry.at > TOKEN_TTL) tokens.delete(key);
  }
  while (tokens.size >= TOKEN_MAX) {
    const oldest = tokens.keys().next().value;
    if (oldest === undefined) break;
    tokens.delete(oldest);
  }
}

function issueToken(data) {
  pruneTokens();
  const token = randomUUID();
  tokens.set(token, { ...data, at: Date.now() });
  return token;
}

function readToken(token, kind, user) {
  const entry = tokens.get(String(token || ''));
  if (!entry) return null;
  if (Date.now() - entry.at > TOKEN_TTL) { tokens.delete(String(token)); return null; }
  if (entry.kind !== kind || entry.userId !== user?.id) return null;
  return entry;
}

async function topicChoices() {
  const list = await loadQuestions();
  const map = new Map();
  for (const question of list) {
    if (question?.topic && !map.has(question.topic)) map.set(question.topic, question.chapter || question.topic);
  }
  return [...map].map(([id, label]) => ({ id, label }));
}

function defaultTopicOf(topics) {
  return topics.find(item => item.id === 'algorithms')?.id || topics[0]?.id || 'algorithms';
}

/** 从模型回答中提取 JSON 对象（容忍代码围栏与前后说明）。 */
export function extractJsonObject(raw) {
  const text = String(raw ?? '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
  try { return JSON.parse(text); } catch { /* 继续尝试截取 */ }
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return JSON.parse(text.slice(start, end + 1)); } catch { /* 继续 */ }
  }
  return null;
}

/** 校验并规范化模型生成的参考解包：{ reference, wrong, tests:[{input, expected}] }。 */
export function normalizeAnswerPack(parsed) {
  if (!parsed || typeof parsed !== 'object') throw new Error('不是 JSON 对象');
  const reference = typeof parsed.reference === 'string' ? parsed.reference.trim() : '';
  const wrong = typeof parsed.wrong === 'string' ? parsed.wrong.trim() : '';
  if (!reference || !wrong) throw new Error('缺少 reference 或 wrong 程序');
  if (reference.length > LANDING_LIMITS.code || wrong.length > LANDING_LIMITS.code) throw new Error('程序长度超出上限');
  if (reference === wrong) throw new Error('参考解与错误解相同');
  if (!Array.isArray(parsed.tests) || !parsed.tests.length) throw new Error('缺少 tests 测试点');
  const tests = [];
  const seen = new Set();
  for (const item of parsed.tests.slice(0, LANDING_LIMITS.generatedTests)) {
    const input = typeof item?.input === 'string' ? item.input.replace(/\r\n?/g, '\n') : '';
    const expected = typeof item?.expected === 'string' ? item.expected.replace(/\r\n?/g, '\n').replace(/\s+$/, '') : '';
    if (!input.trim() && !expected) continue;
    if (input.length > LANDING_LIMITS.testInput || expected.length > LANDING_LIMITS.testInput) throw new Error('单个测试点超出长度上限');
    const key = input.trim() + '\u0000' + expected.trim();
    if (seen.has(key)) continue;
    seen.add(key);
    tests.push({ input, expected });
  }
  if (!tests.length) throw new Error('没有有效测试点');
  return { reference, wrong, tests };
}

/**
 * 合并题目自带样例与模型生成的测试点：样例优先，相同输入但输出冲突时保留样例并记录冲突。
 * @returns {{ tests:Array<{input:string,expected:string,source:'sample'|'model'}>, conflicts:Array<{sample:string,expected:string,generated:string}> }}
 */
export function mergeTests(samples, generated) {
  const tests = [];
  const byInput = new Map();
  const conflicts = [];
  for (const sample of Array.isArray(samples) ? samples : []) {
    const input = String(sample?.input ?? '').replace(/\r\n?/g, '\n');
    const expected = String(sample?.output ?? sample?.expected ?? '').replace(/\r\n?/g, '\n').replace(/\s+$/, '');
    if (!input.trim() || !expected.trim()) continue;
    const key = input.trim();
    if (byInput.has(key)) continue;
    const item = { input, expected, source: 'sample' };
    byInput.set(key, item);
    tests.push(item);
  }
  for (const test of Array.isArray(generated) ? generated : []) {
    const input = String(test?.input ?? '').replace(/\r\n?/g, '\n');
    const expected = String(test?.expected ?? '').replace(/\r\n?/g, '\n').replace(/\s+$/, '');
    if (!input.trim() || !expected.trim()) continue;
    const key = input.trim();
    const existing = byInput.get(key);
    if (existing) {
      if (existing.expected.trim().replace(/\s+/g, ' ') !== expected.trim().replace(/\s+/g, ' ') && existing.source === 'sample') {
        conflicts.push({ sample: key.slice(0, 60), expected: existing.expected.slice(0, 60), generated: expected.slice(0, 60) });
      }
      continue;
    }
    if (tests.length >= LANDING_LIMITS.tests) break;
    const item = { input, expected, source: 'model' };
    byInput.set(key, item);
    tests.push(item);
  }
  return { tests, conflicts };
}

/**
 * 在判题器中验证参考解与错误解：参考解需通过全部测试点，错误解需仅出现答案错误（AC/WA）。
 * run 参数可注入，便于单元测试。
 */
export async function validateAnswerPack(pack, tests, run = judge, options = {}) {
  const reasons = [];
  const judgeTests = (tests || []).map(({ input, expected }) => ({ input, expected }));
  const distinctInputs = new Set(judgeTests.map(test => test.input.trim()));
  if (judgeTests.length < 2 || distinctInputs.size < 2) {
    return { ok: false, reference: [], wrong: [], passed: 0, total: judgeTests.length, reasons: ['至少需要 2 组不同输入的有效测试点'], mode: '' };
  }
  if (!pack?.reference || !pack?.wrong || pack.reference.trim() === pack.wrong.trim()) {
    return { ok: false, reference: [], wrong: [], passed: 0, total: judgeTests.length, reasons: ['缺少参考解或参考解与错误解相同'], mode: '' };
  }
  const runOptions = { language: 'python', timeoutMs: 2000, ...options };
  let good, bad;
  try {
    good = await run(pack.reference, judgeTests, runOptions);
    bad = await run(pack.wrong, judgeTests, runOptions);
  } catch (error) {
    return { ok: false, reference: [], wrong: [], passed: 0, total: judgeTests.length, reasons: ['判题沙箱执行失败：' + (error?.message || '未知错误')], mode: '' };
  }
  const reference = (good.cases || []).map(item => item.status);
  const wrong = (bad.cases || []).map(item => item.status);
  if (!good.all) {
    const failed = reference.filter(status => status !== 'AC');
    reasons.push(`参考解未通过全部测试点（${good.passed || 0}/${judgeTests.length}，${failed.slice(0, 3).join('/') || '未执行'}）`);
  }
  if (!wrong.some(status => status === 'WA')) reasons.push('错误解没有出现答案错误（WA），无法证明测试点能区分错误实现');
  if (!wrong.every(status => status === 'AC' || status === 'WA')) reasons.push('错误解存在编译 / 运行错误或超时，不能作为逻辑错误解');
  return {
    ok: reasons.length === 0,
    reference,
    wrong,
    passed: good.passed || 0,
    total: judgeTests.length,
    reasons,
    mode: good.language || 'python',
  };
}

async function generatePack(user, material) {
  const [status, result] = await tutor({ task: 'generate', material, strength: 'standard', maxTokens: 2200, temperature: 0.1 }, true, user);
  if (status !== 200) throw Object.assign(new Error(result?.error || '参考解与测试点生成失败'), { status: status === 429 ? 429 : 503 });
  const answer = String(result?.answer || '');
  const model = result?.model || '';
  try {
    const { recordUsage } = await import('./ai-usage.js');
    const { willUsePersonal, isPersonalModelId } = await import('./ai-engine.js');
    await recordUsage(user, {
      task: 'generate:landing', model, inputText: material.slice(0, 4000), outputText: answer,
      billable: !(willUsePersonal(user, null) || isPersonalModelId(model)),
    }).catch(() => {});
  } catch { /* 用量记录失败不影响落地 */ }
  return { answer, model };
}

/** 校验落库时的专题、章节、难度与分值。 */
export function normalizeOverrides(overrides, parsed, topics, defaultTopic) {
  const input = overrides && typeof overrides === 'object' ? overrides : {};
  const topic = topics.some(item => item.id === input.topic) ? input.topic : defaultTopic;
  const label = topics.find(item => item.id === topic)?.label || topic;
  const difficulty = Number.isFinite(Number(input.difficulty)) && Number.isInteger(Number(input.difficulty)) && Number(input.difficulty) >= 1 && Number(input.difficulty) <= 100
    ? Number(input.difficulty) : 50;
  const score = Number.isFinite(Number(input.score)) && Number.isInteger(Number(input.score)) && Number(input.score) >= 1 && Number(input.score) <= 1000
    ? Number(input.score) : 10;
  const title = String(input.title ?? parsed.title ?? '').trim().replace(/\s+/g, ' ').slice(0, 60) || parsed.title;
  const chapter = String(input.chapter ?? '').trim().slice(0, 40) || label;
  if (!title) throw Object.assign(new Error('题目名称不能为空'), { status: 400 });
  return { topic, chapter, difficulty, score, title };
}

/** 生成新题 ID：AI-<时间>-<随机>，确保不与现有题目冲突。 */
export function newQuestionId(existingIds, now = Date.now()) {
  for (let i = 0; i < 20; i++) {
    const id = 'AI-' + now.toString(36).toUpperCase() + '-' + randomBytes(2).toString('hex').toUpperCase();
    if (!existingIds.has(id)) return id;
  }
  return 'AI-' + now.toString(36).toUpperCase() + '-' + randomBytes(4).toString('hex').toUpperCase();
}

/**
 * 执行一次落地操作；路由层负责管理员校验与审计记录。
 * @returns {Promise<[number, object]>}
 */
export async function aiLanding(user, body = {}) {
  const action = String(body?.action || '');
  const text = typeof body?.text === 'string' ? body.text : '';
  if (text.length > LANDING_LIMITS.text) return [400, { error: '题面文本过长，请分段处理' }];

  if (action === 'parse') {
    const task = body.task === 'proof' ? 'proof' : 'draft';
    if (!text.trim()) return [400, { error: '缺少要解析的内容' }];
    if (task === 'proof') {
      const proof = parseProof(text);
      if (!proof.ok) return [400, { error: '没有解析到校对报告内容', proof }];
      return [200, { task, proof: { conclusion: proof.conclusion, issues: proof.issues, hasRevised: proof.hasRevised, revised: proof.revised } }];
    }
    const parsed = parseDraft(text);
    const topics = await topicChoices();
    return [200, { task, parsed, topics, defaultTopic: defaultTopicOf(topics), limits: LANDING_LIMITS }];
  }

  if (action === 'tests') {
    const parsed = parseDraft(text);
    if (!parsed.title || !parsed.description) {
      return [400, { error: '未能从内容中解析出题目名称与描述，请确认消息为完整的原创命题结果', parsed }];
    }
    const material = statementMaterial(parsed, LANDING_LIMITS.material);
    let generated;
    try {
      generated = await generatePack(user, material);
    } catch (error) {
      return [error.status || 503, { error: error.message || '参考解与测试点生成失败', parsed }];
    }
    let pack;
    try {
      pack = normalizeAnswerPack(extractJsonObject(generated.answer));
    } catch (error) {
      return [422, { error: '模型未返回有效的参考解与测试点：' + error.message, parsed }];
    }
    const merged = mergeTests(parsed.samples, pack.tests);
    if (merged.tests.length < 2) {
      return [422, { error: '至少需要 2 组不同输入的有效测试点（样例与生成结果合计不足）', parsed, tests: merged.tests }];
    }
    const tests = merged.tests;
    const validation = await validateAnswerPack(pack, tests);
    validation.conflicts = merged.conflicts;
    const token = validation.ok
      ? issueToken({ kind: 'draft', userId: user.id, parsed, pack: { ...pack, tests: tests.map(({ input, expected }) => ({ input, expected })) }, validation })
      : '';
    return [200, {
      token, parsed, model: generated.model || '',
      tests: tests.map(({ input, expected, source }) => ({ input, expected, source })),
      validation,
    }];
  }

  if (action === 'save') {
    const entry = readToken(body.token, 'draft', user);
    if (!entry) return [400, { error: '预览结果已过期或无效，请重新生成并校验测试点' }];
    if (!entry.validation?.ok) return [409, { error: '测试点尚未通过校验，不能保存到题库' }];
    const topics = await topicChoices();
    const defaultTopic = defaultTopicOf(topics);
    let meta;
    try {
      meta = normalizeOverrides(body.overrides, entry.parsed, topics, defaultTopic);
    } catch (error) {
      return [error.status || 400, { error: error.message }];
    }
    const existing = await loadQuestions();
    const ids = new Set(existing.map(item => item.id).concat(existing.map(item => item.questionCode).filter(Boolean)));
    const id = newQuestionId(ids);
    const tests = entry.pack.tests.map(({ input, expected }) => ({ input, expected }));
    const raw = {
      id,
      title: meta.title,
      topic: meta.topic,
      chapter: meta.chapter,
      difficulty: meta.difficulty,
      score: meta.score,
      description: entry.parsed.description,
      inputFormat: entry.parsed.inputFormat,
      outputFormat: entry.parsed.outputFormat,
      limits: entry.parsed.limits,
      hint: entry.parsed.notes || '',
      starter: '',
      sampleInput: tests[0].input,
      sampleOutput: tests[0].expected,
      tests,
      published: false,
    };
    try {
      await importQuestions([raw]);
    } catch (error) {
      return [error.status || 400, { error: error.message || '写入题库失败' }];
    }
    tokens.delete(String(body.token));
    return [200, {
      id, title: raw.title, topic: meta.topic, chapter: meta.chapter, difficulty: meta.difficulty, score: meta.score,
      tests: tests.length, published: false, validation: entry.validation,
    }];
  }

  if (action === 'proof-preview') {
    const proof = parseProof(text);
    if (!proof.hasRevised || !proof.revised) {
      return [400, { error: '校对结果中没有找到「修订后的完整题面」，无法应用到题目', proof: { conclusion: proof.conclusion, issues: proof.issues } }];
    }
    const rawId = String(body.questionId || '').trim();
    if (!rawId) return [400, { error: '请输入要应用的题号' }];
    const bank = await loadQuestions();
    const wanted = internalId(rawId);
    const question = bank.find(item => item.id === wanted || item.questionCode === rawId.toUpperCase());
    if (!question) return [404, { error: '题目不存在：' + rawId.slice(0, 40) }];
    const diff = diffStatement(question, proof.revised);
    const payload = {
      question: { id: question.id, title: question.title, version: question.version ?? null },
      proof: { conclusion: proof.conclusion, issues: proof.issues, revised: proof.revised },
      diff,
    };
    if (!diff.changedFields.length) return [200, { ...payload, token: '', message: '修订稿与原题题面一致，无需更新' }];
    const token = issueToken({ kind: 'proof', userId: user.id, questionId: question.id, patch: diff.patch, fields: diff.changedFields });
    return [200, { ...payload, token }];
  }

  if (action === 'proof-apply') {
    const entry = readToken(body.token, 'proof', user);
    if (!entry) return [400, { error: '差异预览已过期或无效，请重新解析并预览' }];
    let saved;
    try {
      saved = await saveQuestion(entry.questionId, entry.patch);
    } catch (error) {
      return [error.status || 400, { error: error.message || '应用修订失败' }];
    }
    tokens.delete(String(body.token));
    return [200, {
      id: entry.questionId,
      title: saved?.question?.title || '',
      version: saved?.question?.version ?? null,
      fields: entry.fields,
      applied: saved?.applied || entry.fields,
      message: '修订题面已写回题目；判题版本仅随测试点、模板与限制变化',
    }];
  }

  return [400, { error: '未知的落地操作' }];
}
