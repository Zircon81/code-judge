/**
 * 逐题逐语言跑全部测试点，报告哪一份答案不对。
 *
 * 只验证「有答案」的语言 —— 缺的会单独列出来，方便看还差多少。
 * 用法：node tools/check-solutions-all.js [专题名，可选]
 */
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { judge } = await import('file://' + path.join(ROOT, 'server', 'judge.js').replace(/\\/g, '/'));
const { judgeLimits } = await import('file://' + path.join(ROOT, 'server', 'limits.js').replace(/\\/g, '/'));

const only = process.argv[2] || '';

const questions = JSON.parse(await readFile(path.join(ROOT, 'data', 'questions.json'), 'utf8'));
const solutions = JSON.parse(await readFile(path.join(ROOT, 'data', 'solutions.json'), 'utf8'));

const LANGS = ['python', 'c', 'cpp'];
const list = only ? questions.filter(q => q.topic === only) : questions;

const fails = [];
const missing = [];
let ran = 0;

for (const q of list) {
  const byLang = solutions[q.id] || {};
  for (const lang of LANGS) {
    const sol = byLang[lang];
    if (!sol || !sol.code || !sol.code.trim()) {
      missing.push(`${q.id}:${lang}`);
      continue;
    }

    const r = await judge(sol.code, q.tests || [], { score: q.score || 0, language: lang, ...judgeLimits(q, {}, lang) });
    ran += 1;

    if (!r.all) {
      const bad = (r.cases || []).filter(c => !c.passed).slice(0, 2);
      fails.push({
        id: q.id,
        title: q.title,
        lang,
        passed: `${r.passed}/${r.total}`,
        detail: bad.map(c => `#${c.index} ${c.status}`).join(' ') + (r.compileError ? ' [CE]' : ''),
        err: String((bad[0] && bad[0].stderr) || '').split('\n').filter(Boolean).slice(0, 2).join(' | ').slice(0, 140),
      });
    }
  }
}

const verdict = {
  coverageNonEmpty: list.length > 0,
  coverageComplete: ran === list.length * LANGS.length,
  noFailures: fails.length === 0,
  noMissing: missing.length === 0,
};
const allPass = Object.values(verdict).every(Boolean);

console.log(JSON.stringify({
  scope: only || '(全部)',
  checked: ran,
  expected: list.length * LANGS.length,
  pass: ran - fails.length,
  failCount: fails.length,
  fails,
  missingCount: missing.length,
  missing: missing.slice(0, 40),
  verdict: { ...verdict, allPass },
}, null, 1));
if (!allPass) process.exitCode = 1;
