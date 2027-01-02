/**
 * 2027 第二批专题的公共构建工具：与 encoding.mjs 相同的分组规格构造方式。
 */
import { spec } from './topics-2027-util.mjs';

export const tok = s => `${s}\n`;

export function buildGroup({ prefix, kind, input, output, hint, basic, full, complexity = 'O(L)', variants, tests, code }) {
  return variants.map((v, mode) => spec({
    code: `${prefix}-${v.key}`, title: v.title, difficulty: v.difficulty ?? 30, score: v.score ?? 10,
    kind, body: v.body, explanation: v.explanation, input: v.input || input, output: v.output || output,
    hint: v.hint || hint, basic: v.basic || basic, full: v.full || full, tests: tests(mode),
    ...code(mode), idea: v.idea || hint, complexity: v.complexity || complexity,
  }));
}
