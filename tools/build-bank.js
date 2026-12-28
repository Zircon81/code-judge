/**
 * 题库构建：把 data/bank/*.js 里的题目编译成运行时可用的两个文件。
 *
 *   data/questions.json  服务端题库（含测试用例）
 *   data/solutions.json         参考答案（只在服务端）
 *
 * 每道题只写「题干 + 测试输入 + 标程」，期望输出由标程实际跑出来。
 * 这样测试数据与参考答案天然一致，不会出现「标程过不了自己的数据」。
 *
 * 用法：node tools/build-bank.js
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeFile, mkdir, readFile } from 'node:fs/promises';
import { runPython, detectPython, normalize } from '../server/judge.js';
import { TOPICS } from '../data/bank/topics.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BANK_DIR = path.join(ROOT, 'data-test', 'bank');
const OUT_QUESTIONS = path.join(ROOT, 'data', 'questions.json');
const OUT_SOLUTIONS = path.join(ROOT, 'data-test', 'solutions.json');

const BANK_FILES = [
  '01-basics.js',
  '02-strings.js',
  '03-lists.js',
  '04-dicts.js',
  '05-functions.js',
  '06-algorithms.js',
];

const REQUIRED = ['id', 'topic', 'title', 'level', 'score', 'description', 'inputFormat', 'outputFormat', 'solve', 'tests'];

async function main() {
  const py = await detectPython();
  if (!py) {
    console.error('需要本机 Python 才能构建题库（用标程生成期望输出）。');
    process.exit(1);
  }

  const all = [];
  for (const file of BANK_FILES) {
    const p = path.join(BANK_DIR, file);
    let mod;
    try {
      mod = await import('file://' + p.replace(/\\/g, '/'));
    } catch (err) {
      console.error('✗ 无法加载 ' + file + '：' + err.message);
      process.exit(1);
    }
    const list = mod.default || [];
    for (const q of list) all.push(q);
    console.log('  读取 ' + file + '：' + list.length + ' 题');
  }

  console.log('\n共 ' + all.length + ' 题，开始用标程生成期望输出…\n');

  const questions = [];
  const solutions = {};
  const problems = [];
  const seen = new Set();

  for (const q of all) {
    const missing = REQUIRED.filter(k => q[k] === undefined);
    if (missing.length) {
      problems.push(q.id + '：缺少字段 ' + missing.join(', '));
      continue;
    }
    if (seen.has(q.id)) {
      problems.push(q.id + '：题号重复');
      continue;
    }
    seen.add(q.id);

    if (!Array.isArray(q.tests) || !q.tests.length) {
      problems.push(q.id + '：没有测试点');
      continue;
    }

    const tests = [];
    let failed = null;

    for (let i = 0; i < q.tests.length; i++) {
      const t = q.tests[i];
      const res = await runPython(q.solve, t.input);

      if (res.exit !== 0) {
        failed = `测试点 ${i + 1} 标程异常退出（exit ${res.exit}）：` + String(res.err).split('\n').filter(Boolean).pop();
        break;
      }
      if (res.truncated) {
        failed = `测试点 ${i + 1} 输出过长`;
        break;
      }

      let expected = t.expected;
      if (expected === undefined) {
        // 没手写期望值时，用标程输出
        expected = normalize(res.out);
      } else if (normalize(expected) !== normalize(res.out)) {
        failed = `测试点 ${i + 1} 手写期望值与标程输出不一致`;
        break;
      }

      tests.push({ input: t.input, expected });
    }

    if (failed) {
      problems.push(q.id + '（' + q.title + '）：' + failed);
      continue;
    }

    const sample = tests[0];
    const topicMeta = TOPICS.find(t => t.key === q.topic);
    questions.push({
      id: q.id,
      topic: q.topic,
      // 题面眉标显示的专题名；前端不必再查一次 topics.json
      chapter: topicMeta ? topicMeta.name : q.topic,
      title: q.title,
      level: q.level,
      score: q.score,
      description: q.description,
      inputFormat: q.inputFormat,
      outputFormat: q.outputFormat,
      limits: q.limits || '',
      sampleInput: sample.input,
      sampleOutput: sample.expected,
      starter: q.starter || '# 在这里写你的代码\n',
      hint: q.hint || '',
    /*
     * 三级提示。
     *
     * 由 `tools/gen-hints.js` 生成 —— 它读 questions.json + solutions.json，
     * 从题干、标程的 idea 推导出 l1/l2/l3。
     *
     * 这里要透传：题库源文件（data/bank/*.js）里通常没有这个字段，
     * 而重建题库是「先读源文件、再覆盖 questions.json」，
     * 不透传的话每次 build 都会把三级提示洗掉。
     */
    hints: q.hints || undefined,
      tests,
    });

    solutions[q.id] = {
      code: q.solve,
      complexity: q.complexity || '',
      idea: q.idea || '',
    };
  }

  // 专题覆盖检查
  const byTopic = {};
  for (const q of questions) byTopic[q.topic] = (byTopic[q.topic] || 0) + 1;
  const topicKeys = new Set(TOPICS.map(t => t.key));
  for (const q of questions) {
    if (!topicKeys.has(q.topic)) problems.push(q.id + '：未知专题 ' + q.topic);
  }
  for (const t of TOPICS) {
    const n = byTopic[t.key] || 0;
    if (n < 10) problems.push(`专题「${t.name}」只有 ${n} 题，要求至少 10 题`);
  }

  console.log('\n=== 统计 ===');
  for (const t of TOPICS) {
    const list = questions.filter(q => q.topic === t.key);
    const easy = list.filter(q => q.level === '简单').length;
    const mid = list.filter(q => q.level === '中等').length;
    const hard = list.filter(q => q.level === '困难').length;
    console.log(`  ${t.icon} ${t.name}：${list.length} 题（简单 ${easy} / 中等 ${mid} / 困难 ${hard}）`);
  }

  if (problems.length) {
    console.error('\n=== 发现 ' + problems.length + ' 个问题 ===');
    problems.forEach(p => console.error('  ✗ ' + p));
    console.error('\n未写入任何文件。');
    process.exit(1);
  }

  await mkdir(path.dirname(OUT_QUESTIONS), { recursive: true });
  await writeFile(OUT_QUESTIONS, JSON.stringify(questions, null, 2), 'utf8');
  await writeFile(OUT_SOLUTIONS, JSON.stringify(solutions, null, 2), 'utf8');
  // 专题元信息单独一份：前端据此渲染题库选择器
  await writeFile(
    path.join(ROOT, 'public', 'data', 'topics.json'),
    JSON.stringify(TOPICS, null, 2),
    'utf8'
  );

  const totalTests = questions.reduce((n, q) => n + q.tests.length, 0);
  console.log('\n=== 写入 ===');
  console.log('  ' + path.relative(ROOT, OUT_QUESTIONS) + '：' + questions.length + ' 题 / ' + totalTests + ' 个测试点');
  console.log('  ' + path.relative(ROOT, OUT_SOLUTIONS) + '：' + Object.keys(solutions).length + ' 份参考解');
}

main().catch(err => {
  console.error('构建失败：', err);
  process.exit(1);
});
