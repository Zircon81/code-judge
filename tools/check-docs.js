/**
 * 文档数字核对。
 *
 * 文档里写「214 个用例」「core 56」这类数字，靠人记住每次同步不现实。
 * 这里从磁盘直接取数，与 README 与开发计划里的声明逐项比对：
 *   · check-*.js 总数
 *   · 四个级别的条目数与合计
 *   · 默认执行的用例数
 *   · 题库的题数、专题数、测试点数
 *
 * 用法：node tools/check-docs.js
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TIERS } from './test-tiers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scripts = fs.readdirSync(path.join(ROOT, 'tools')).filter(name => /^check-.*\.js$/.test(name));
const total = scripts.length;

const tierCounts = {};
let tierSum = 0;
for (const [tier, list] of Object.entries(TIERS)) {
  tierCounts[tier] = list.filter(name => /^check-.*\.js$/.test(name)).length;
  tierSum += tierCounts[tier];
}

const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
const plan = fs.readFileSync(path.join(ROOT, '开发计划.md'), 'utf8');
const questions = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'questions.json'), 'utf8'));
const topics = new Set(questions.map(q => q.topic));
const testPoints = questions.reduce((n, q) => n + (q.tests || []).length, 0);

const declared = {
  total: new RegExp('共 ' + total + ' 个 `check-\\*\\.js`').test(readme),
  sum: new RegExp('合计 ' + total + '(?![0-9])').test(readme),
  core: new RegExp('\\| core \\| ' + tierCounts.core + ' \\|').test(readme),
  ui: new RegExp('\\| ui \\| ' + tierCounts.ui + ' \\|').test(readme),
  env: new RegExp('\\| env \\| ' + tierCounts.env + ' \\|').test(readme),
  diag: new RegExp('\\| diag \\| ' + tierCounts.diag + ' \\|').test(readme),
  defaultRun: new RegExp('共 ' + (total - tierCounts.diag) + ' 个用例').test(readme),
  planBank: plan.includes(questions.length + ' 题')
    && plan.includes(topics.size + ' 专题')
    && plan.includes(testPoints + ' 个测试点'),
};

/* 分级表条数之和必须等于磁盘文件数，否则说明有脚本未登记或重复登记 */
const verdict = {
  diskCountPositive: total > 0,
  tierSumMatchesDisk: tierSum === total,
  readmeTotal: declared.total,
  readmeSum: declared.sum,
  readmeTiers: declared.core && declared.ui && declared.env && declared.diag,
  readmeDefaultRun: declared.defaultRun,
  planBaseline: declared.planBank,
};
const allPass = Object.values(verdict).every(Boolean);

console.log(JSON.stringify({
  disk: { total, tiers: tierCounts, tierSum },
  data: { questions: questions.length, topics: topics.size, testPoints },
  declared,
  verdict: { ...verdict, allPass },
}, null, 1));

if (!allPass) process.exitCode = 1;
