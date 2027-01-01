/**
 * 题库体检。
 *
 * 查那些「结构上合法、但内容对不上」的问题 ——
 * JSON 能解析、字段都在，用起来才发现是错的。
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const bank = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'questions.json'), 'utf8'));
const list = Array.isArray(bank) ? bank : bank.questions;
const sols = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'solutions.json'), 'utf8'));

const issues = [];
const warn = (msg) => issues.push(msg);

/* ---------- 1. 字段完整性 ---------- */

const REQUIRED = ['id', 'topic', 'title', 'level', 'score', 'description',
  'inputFormat', 'outputFormat', 'sampleInput', 'sampleOutput', 'starter', 'hint', 'tests'];

for (const q of list) {
  for (const k of REQUIRED) {
    const v = q[k];
    if (v === undefined || v === null || (typeof v === 'string' && !v.trim())) {
      warn(`${q.id}: 字段 ${k} 为空`);
    }
  }
  if (!Array.isArray(q.tests) || !q.tests.length) {
    warn(`${q.id}: 没有测试点`);
    continue;
  }

  /* ---------- 2. 测试点自身 ---------- */

  /*
   * 注意：`input` 为空是**合法**的。
   *
   * 题库里有大量「不需要输入」的题（打印固定文本、常量计算），
   * 它们的测试点就是空字符串。把它当错误会让真正的问题淹没在
   * 几十条误报里 —— 第一版体检就是这么翻车的。
   *
   * `expected` 为空同样可能合法：比如「最长公共前缀」在两个串
   * 完全无公共前缀时，正确答案就是空字符串。
   */
  const seen = new Map();
  q.tests.forEach((t, i) => {
    if (typeof t.input !== 'string') {
      warn(`${q.id} 测试点 #${i + 1}: input 不是字符串`);
    }
    if (typeof t.expected !== 'string') {
      warn(`${q.id} 测试点 #${i + 1}: expected 不是字符串`);
    }

    /*
     * 同一输入必须对应唯一输出。
     *
     * 这基本不会出现在人工写题里，但生成脚本按模板批量产出时
     * 很容易出现「换了输入忘了换输出」——重复的 input 就意味着
     * 至少有一条的 expected 是错的。
     */
    const key = (t.input || '').trim();
    if (seen.has(key)) {
      const prev = seen.get(key);
      if ((prev.expected || '').trim() !== (t.expected || '').trim()) {
        warn(`${q.id}: 测试点 #${prev.i + 1} 与 #${i + 1} 输入相同但输出不同`);
      } else {
        warn(`${q.id}: 测试点 #${prev.i + 1} 与 #${i + 1} 完全重复`);
      }
    } else {
      seen.set(key, { i, expected: t.expected });
    }
  });

  /* 样例是否也在测试点里：不在的话学生跑样例过了、交上去挂，体验很差 */
  const sampleIn = (q.sampleInput || '').trim();
  if (sampleIn) {
    const hit = q.tests.some(t => (t.input || '').trim() === sampleIn);
    if (!hit) warn(`${q.id}: 样例输入不在测试点中（样例过了仍可能不得分）`);
  }

  /* ---------- 3. 难度与分值 ---------- */

  const lv = q.level;
  const diff = Number(q.difficulty);
  if (!['简单', '中等', '困难'].includes(lv)) {
    warn(`${q.id}: level 不是三档之一（${lv}）`);
  }
  if (Number.isFinite(diff) && (diff < 1 || diff > 100)) {
    warn(`${q.id}: difficulty 超出 1-100（${diff}）`);
  }

  /* ---------- 4. 答案覆盖 ---------- */

  const s = sols[q.id];
  if (!s) {
    warn(`${q.id}: 没有任何参考答案`);
  } else {
    for (const lang of ['python', 'c', 'cpp']) {
      if (!s[lang]?.code?.trim()) warn(`${q.id}: 缺 ${lang} 参考答案`);
    }
  }

  /* ---------- 5. 题面里的可疑痕迹 ---------- */

  const body = [q.description, q.inputFormat, q.outputFormat].join('\n');

  /*
   * `**加粗**` 是**正确写法**，不是残留。
   *
   * ui.js 的 setRich 会把 **文字** 渲染成 <strong>、
   * `代码` 渲染成 <code>（INLINE_MD 正则）。
   * 这里只查真正会原样露出来的东西：落单的单个星号、
   * 或者没闭合的 **。
   */
  const stars = (body.match(/\*\*/g) || []).length;
  if (stars % 2 !== 0) {
    warn(`${q.id}: 题面里的 ** 没有成对闭合（会原样显示星号）`);
  }

  /* 占位符没替换 */
  if (/TODO|FIXME|待补|xxx|XXX/.test(body + (q.hint || ''))) {
    warn(`${q.id}: 题面或提示里有占位符痕迹`);
  }

  /*
   * 题面里写的样例输出，必须和 sampleOutput 字段一致。
   *
   * 两处分开存，改一处忘另一处就会自相矛盾 ——
   * 学生按题面里的输出去对，永远对不上。
   */
  const descSample = body.match(/样例输出[：:]\s*([\s\S]{0,80})/);
  if (descSample) {
    const inDesc = descSample[1].replace(/[`\s]+/g, '');
    const inField = (q.sampleOutput || '').replace(/[`\s]+/g, '');
    if (inField && !inDesc.startsWith(inField.slice(0, Math.min(8, inField.length)))) {
      warn(`${q.id}: 题面里的样例输出与 sampleOutput 字段不一致`);
    }
  }
}

/* ---------- 6. 全局 ---------- */

const ids = new Set();
for (const q of list) {
  if (ids.has(q.id)) warn(`重复的题号：${q.id}`);
  ids.add(q.id);
}

/* 答案里有没有题库里不存在的题号（删题后忘了删答案） */
for (const id of Object.keys(sols)) {
  if (!ids.has(id)) warn(`solutions.json 里有题库中不存在的题号：${id}`);
}

/* ---------- 输出 ---------- */

const byTopic = {};
for (const q of list) {
  byTopic[q.topic] = byTopic[q.topic] || { n: 0, lv: {} };
  byTopic[q.topic].n++;
  byTopic[q.topic].lv[q.level] = (byTopic[q.topic].lv[q.level] || 0) + 1;
}

console.log(`  题库 ${list.length} 题，答案 ${Object.keys(sols).length} 条\n`);
console.log('  专题分布：');
for (const [t, v] of Object.entries(byTopic)) {
  console.log(`    ${t.padEnd(13)} ${String(v.n).padStart(3)} 题  ${JSON.stringify(v.lv)}`);
}

if (issues.length) {
  console.log(`\n  发现 ${issues.length} 个问题：`);
  for (const m of issues) console.log('    · ' + m);
  process.exitCode = 1;
} else {
  console.log('\n  未发现问题');
}
