import { randomUUID } from 'node:crypto';
import { judge, normalize } from './judge.js';
import { availableLanguages, LANGUAGE_IDS } from './runtime.js';
import { getSolution } from './store.js';
import { expandTest } from './tests-gen.js';
import { judgeLimits } from './limits.js';

const jobs = new Map();
let activeJob;

export function startJudgeJob(owner, kind, work) {
  if (activeJob) throw Object.assign(new Error('已有验收或重判任务正在运行'), { status: 409 });
  const id = randomUUID();
  const job = { id, owner, kind, status: 'running', progress: null };
  jobs.set(id, job);
  activeJob = id;
  while (jobs.size > 32) jobs.delete(jobs.keys().next().value);
  Promise.resolve().then(() => work(progress => { job.progress = progress; }, id))
    .then(result => {
      job.status = 'done';
      job.result = result;
    }, error => {
      if (!error.status || error.status >= 500) console.error('[judge-job]', error);
      job.status = 'failed';
      job.error = error.status ? error.message : '判题任务失败，成绩或发布状态未更改';
    }).finally(() => { activeJob = undefined; });
  return getJudgeJob(owner, id);
}

export function getJudgeJob(owner, id) {
  const job = jobs.get(id);
  if (!job || job.owner !== owner) return null;
  const { owner: _, ...view } = job;
  return view;
}

export function summarizeVerdict(outcome) {
  return outcome.all ? 'AC' : outcome.cases?.find(test => !test.passed)?.status || 'UNKNOWN';
}

export async function validateQuestions(questions, {
  languages = [], grading, run, progress = () => {},
} = {}) {
  const ready = new Set((await availableLanguages()).filter(item => item.ready).map(item => item.id));
  const checks = [];
  let index = 0;
  for (const question of questions) {
    index += 1;
    progress({ done: index - 1, total: questions.length, label: question.id });
    const tests = question.tests || [];
    const sample = { input: question.sampleInput, expected: question.sampleOutput };
    if (!tests.length || typeof sample.input !== 'string' || typeof sample.expected !== 'string') {
      checks.push({ questionId: question.id, ok: false, error: '缺少公开样例或判题用例' });
      continue;
    }
    const inputs = new Map([[sample.input, normalize(sample.expected)]]);
    let duplicates = 0;
    try {
      for (const test of tests) {
        if (typeof test?.expected !== 'string') throw new Error('缺少预期输出');
        if (!test.gen && typeof test.input !== 'string') throw new Error('缺少输入');
        const input = expandTest(test);
        if (typeof input !== 'string') throw new Error('输入格式不正确');
        const expected = normalize(test.expected);
        if (inputs.has(input)) {
          if (inputs.get(input) !== expected) throw new Error('相同输入存在不同的预期输出');
          duplicates += 1;
        }
        inputs.set(input, expected);
      }
    } catch (error) {
      checks.push({ questionId: question.id, ok: false, error: '测试用例无效：' + error.message });
      continue;
    }

    const refs = await getSolution(question.id);
    const required = languages.length ? languages : LANGUAGE_IDS.filter(
      lang => ready.has(lang) && refs?.[lang]?.code?.trim()
    ).slice(0, 1);
    if (!required.length) {
      checks.push({ questionId: question.id, ok: false, error: '没有可运行的参考解' });
      continue;
    }
    for (const language of required) {
      const base = { questionId: question.id, language };
      const code = refs?.[language]?.code;
      if (!ready.has(language) || !code?.trim()) {
        checks.push({ ...base, ok: false, error: !ready.has(language) ? '该语言运行环境不可用' : '缺少该语言的参考解' });
        continue;
      }
      const outcome = await run(() => judge(code, [sample, ...tests], {
        language, ...judgeLimits(question, { timeoutMs: grading?.timeoutMs, memKb: grading?.memKb }, language), publicSample: null,
      }));
      if (outcome.all) {
        checks.push({ ...base, ok: true, tests: tests.length, distinctInputs: inputs.size, duplicateInputs: duplicates });
        continue;
      }
      const failing = outcome.cases.find(test => !test.passed);
      const where = outcome.compileError ? '编译' : failing?.index === 1 ? '公开样例'
        : `测试点 ${(failing?.index || 2) - 1}`;
      checks.push({ ...base, ok: false, error: where + '未通过（' + summarizeVerdict(outcome) + '）' });
    }
  }
  progress({ done: questions.length, total: questions.length });
  return { ok: checks.length > 0 && checks.every(item => item.ok), checks };
}
