/**
 * 题库扩容构建脚本（2027-01-01）：把 tools/bank-expansion 下的 2027 专题
 * （指针、结构体、链表、分治、异常与生成器、字典树、正则文本、编码与校验，各 30 题）编译进正式题库。
 *
 * 流程：
 *   1. 逐题用 python 标程实跑测试点，生成期望输出（与 build-bank 同一套机制）；
 *   2. 三语言标程（python / c / cpp）在本地判题（PYEXAM_DISABLE_DOCKER=1）下
 *      对全部测试点实跑，必须全部 AC；
 *   3. 组装题目记录（含 group/weight、难度、分值、limits 文本）与参考答案记录；
 *   4. 原子写回 data/questions.json、data/solutions.json，并把专题元数据
 *      合并进 public/data/topics.json。
 *
 * 用法：node tools/expand-bank-2026.mjs [--dry]
 * （写盘后请依次执行 gen-hints、stamp-question-versions --write 与相关回归）
 */
import { readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runPython, normalize, judge } from '../server/judge.js';
import { levelOf } from '../server/difficulty.js';
import { questionVersion } from '../server/question-version.js';
import { TOPIC as POINTERS_TOPIC, QUESTIONS as POINTERS_QUESTIONS } from './bank-expansion/pointers.mjs';
import { TOPIC as STRUCTS_TOPIC, QUESTIONS as STRUCTS_QUESTIONS } from './bank-expansion/structs.mjs';
import { TOPIC as LINKED_TOPIC, QUESTIONS as LINKED_QUESTIONS } from './bank-expansion/linked-list.mjs';
import { TOPIC as DIVIDE_TOPIC, QUESTIONS as DIVIDE_QUESTIONS } from './bank-expansion/divide-conquer.mjs';
import { TOPIC as PYGEN_TOPIC, QUESTIONS as PYGEN_QUESTIONS } from './bank-expansion/exceptions-generators.mjs';
import { TOPIC as TRIE_TOPIC, QUESTIONS as TRIE_QUESTIONS } from './bank-expansion/trie.mjs';
import { TOPIC as REGEX_TOPIC, QUESTIONS as REGEX_QUESTIONS } from './bank-expansion/regex.mjs';
import { TOPIC as ENCODING_TOPIC, QUESTIONS as ENCODING_QUESTIONS } from './bank-expansion/encoding.mjs';
import { DIFFICULTY_2027 } from './bank-expansion/difficulty-2027.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const QUESTIONS_FILE = path.join(ROOT, 'data', 'questions.json');
const SOLUTIONS_FILE = path.join(ROOT, 'data', 'solutions.json');
const TOPICS_FILE = path.join(ROOT, 'public', 'data', 'topics.json');
const DRY = process.argv.includes('--dry');
const ONLY = (process.argv.find(a => a.startsWith('--topic=')) || '').split('=')[1] || '';
const ONLY_CODES = (process.argv.find(a => a.startsWith('--only=')) || '').split('=')[1] || '';

const TOPICS = [POINTERS_TOPIC, STRUCTS_TOPIC, LINKED_TOPIC, DIVIDE_TOPIC, PYGEN_TOPIC, TRIE_TOPIC, REGEX_TOPIC, ENCODING_TOPIC];
const ALL = [...POINTERS_QUESTIONS, ...STRUCTS_QUESTIONS, ...LINKED_QUESTIONS, ...DIVIDE_QUESTIONS, ...PYGEN_QUESTIONS, ...TRIE_QUESTIONS, ...REGEX_QUESTIONS, ...ENCODING_QUESTIONS];
for (const spec of ALL) {
  if (DIFFICULTY_2027[spec.code]) spec.difficulty = DIFFICULTY_2027[spec.code];
}

const verifyTimeoutMs = 8000;

async function readJson(file) {
  return JSON.parse(await readFile(file, 'utf8'));
}

async function writeJsonAtomic(file, value) {
  const tmp = file + '.tmp';
  await writeFile(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8');
  await rename(tmp, file);
}

async function main() {
  const questions = await readJson(QUESTIONS_FILE);
  const solutions = await readJson(SOLUTIONS_FILE);
  const topics = await readJson(TOPICS_FILE);

  const selectedTopics = ONLY ? TOPICS.filter(t => t.key === ONLY) : TOPICS;
  let selected = ONLY ? ALL.filter(spec => specTopicKeyOf(spec) === ONLY) : ALL;
  if (ONLY_CODES) {
    const allow = new Set(ONLY_CODES.split(','));
    selected = selected.filter(spec => allow.has(spec.code));
  }
  if (ONLY && !selected.length) {
    console.error('未知专题：' + ONLY);
    process.exit(2);
  }
  const existingIds = new Set(questions.map(q => q.id));
  const existingCodes = new Set(questions.map(q => q.questionCode));
  const problems = [];
  for (const spec of selected) {
    if (existingIds.has(spec.code) || existingCodes.has(spec.code)) {
      problems.push(spec.code + '：题号已存在于现有题库');
    }
  }
  if (problems.length) {
    console.error(problems.join('\n'));
    process.exit(1);
  }

  const newQuestions = [];
  const newSolutions = {};
  const slowReport = [];

  for (const spec of selected) {
    const total = spec.tests.length;
    const fullCount = spec.fullCount;
    const basicCount = total - fullCount;
    const fullWeight = 100 - spec.basicWeight;
    if (basicCount < 4 || fullCount < 1) {
      problems.push(spec.code + '：基础档至少 4 个测试点、完整档至少 1 个');
      continue;
    }

    const tests = [];
    let maxPythonMs = 0;
    let failed = null;
    for (let i = 0; i < total; i++) {
      const input = spec.tests[i].input;
      const began = Date.now();
      const result = await runPython(spec.python, input, { timeoutMs: verifyTimeoutMs });
      const ms = Date.now() - began;
      if (i >= basicCount) maxPythonMs = Math.max(maxPythonMs, ms);
      if (result.exit !== 0) {
        failed = `测试点 ${i + 1} python 标程异常退出（exit ${result.exit}）：` + String(result.err).split('\n').filter(Boolean).pop();
        break;
      }
      if (result.truncated) {
        failed = `测试点 ${i + 1} 输出过长`;
        break;
      }
      const expected = normalize(result.out);
      tests.push({
        input,
        expected,
        group: i < basicCount ? 'basic' : 'full',
        weight: i < basicCount ? spec.basicWeight : fullWeight,
      });
    }
    if (failed) {
      problems.push(spec.code + '（' + spec.title + '）：' + failed);
      continue;
    }

    const distinctInputs = new Set(tests.map(t => t.input));
    const distinctOutputs = new Set(tests.map(t => t.expected));
    if (distinctInputs.size !== total) problems.push(spec.code + '：测试点输入重复');
    if (distinctOutputs.size < 2) problems.push(spec.code + '：期望输出不足两种');
    if (tests[0].input !== spec.tests[0].input) problems.push(spec.code + '：样例错位');

    const langs = [['python', spec.python], ['c', spec.c], ['cpp', spec.cpp]];
    for (const [lang, code] of langs) {
      const result = await judge(code, tests.map(({ input, expected }) => ({ input, expected })), {
        language: lang,
        dockerOnly: false,
        timeoutMs: verifyTimeoutMs,
        score: 100,
        showAll: false,
      });
      if (!result.all || result.score !== 100) {
        const bad = (result.cases || []).filter(c => !c.passed).slice(0, 2)
          .map(c => `#${c.index} ${c.status} ${String(c.stderr || '').slice(0, 160)}`).join(' | ');
        problems.push(spec.code + '：' + lang + ' 标程未全部通过（' + bad + '）');
      }
    }

    if (problems.length && problems[problems.length - 1].startsWith(spec.code)) continue;

    const pythonLimit = maxPythonMs > 700 ? 2400 : 1200;
    slowReport.push({ code: spec.code, fullMs: maxPythonMs, pythonLimit });

    newQuestions.push({
      id: spec.code,
      topic: specTopicKeyOf(spec),
      chapter: chapterNameOf(spec),
      title: spec.title,
      level: levelOf(spec.difficulty),
      score: spec.score,
      description: spec.description,
      inputFormat: spec.inputFormat,
      outputFormat: spec.outputFormat,
      limits: `基础档（${spec.basicWeight}%，${basicCount} 个测试点）：${spec.basic}\n完整档（${fullWeight}%，${fullCount} 个测试点）：${spec.full}`,
      sampleInput: tests[0].input,
      sampleOutput: tests[0].expected,
      starter: spec.starter,
      hint: spec.hint,
      tests,
      difficulty: spec.difficulty,
      published: true,
      questionCode: spec.code,
      timeLimitMs: spec.timeLimitMs ?? 1000,
      memoryLimitMb: spec.memoryLimitMb ?? 32,
      pythonTimeLimitMs: spec.pythonTimeLimitMs ?? pythonLimit,
      pythonMemoryLimitMb: spec.pythonMemoryLimitMb ?? 48,
      version: '',
    });
    newSolutions[spec.code] = {
      python: { code: spec.python, idea: spec.idea, complexity: spec.complexity },
      c: { code: spec.c, idea: spec.idea, complexity: spec.complexity },
      cpp: { code: spec.cpp, idea: spec.idea, complexity: spec.complexity },
    };
  }

  if (problems.length) {
    console.error('\n✗ 命题校验未通过：');
    console.error(problems.join('\n'));
    console.error('\n共 ' + problems.length + ' 个问题，未写盘。');
    process.exit(1);
  }

  // version 由 stamp-question-versions.js 统一补齐；这里先按公式写入
  for (const q of newQuestions) q.version = questionVersion(q);

  const topicMetas = selectedTopics.map(t => ({ ...t }));
  for (const topic of topicMetas) {
    if (!topics.some(t => t.key === topic.key)) topics.push(topic);
  }

  if (DRY) {
    console.log('DRY 校验通过：' + newQuestions.length + ' 题全部三语言实跑通过，未写盘。');
    for (const row of slowReport.sort((a, b) => b.fullMs - a.fullMs).slice(0, 8)) {
      console.log('  慢题 ' + row.code + '：完整档 python ' + row.fullMs + 'ms → 限额 ' + row.pythonLimit + 'ms');
    }
    return;
  }

  questions.push(...newQuestions);
  Object.assign(solutions, newSolutions);
  await writeJsonAtomic(QUESTIONS_FILE, questions);
  await writeJsonAtomic(SOLUTIONS_FILE, solutions);
  await writeJsonAtomic(TOPICS_FILE, topics);

  const cases = newQuestions.reduce((n, q) => n + q.tests.length, 0);
  console.log('已写入 ' + newQuestions.length + ' 道新题（' + cases + ' 个测试点）。');
  console.log('题库总量：' + questions.length + ' 题 / ' + topics.length + ' 个专题。');
  for (const row of slowReport.sort((a, b) => b.fullMs - a.fullMs).slice(0, 8)) {
    console.log('  慢题 ' + row.code + '：完整档 python ' + row.fullMs + 'ms → 限额 ' + row.pythonLimit + 'ms');
  }
}

const PREFIX_TOPIC = [
  ['PTR-', 'pointers'], ['STRUCT-', 'structs'], ['LIST-', 'linked-list'], ['DC-', 'divide-conquer'],
  ['PYGEN-', 'exceptions-generators'], ['TRIE-', 'trie'], ['REGEX-', 'regex'], ['ENC-', 'encoding'],
];
function specTopicKeyOf(spec) {
  for (const [prefix, key] of PREFIX_TOPIC) if (spec.code.startsWith(prefix)) return key;
  throw Error('未知专题前缀：' + spec.code);
}

function chapterNameOf(spec) {
  const key = specTopicKeyOf(spec);
  const topic = TOPICS.find(t => t.key === key);
  if (!topic) throw Error('专题缺失：' + key);
  return topic.name;
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
