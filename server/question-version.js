/**
 * 题目版本：测试点与 starter 的短哈希。
 *
 * 只覆盖「会改变判题结果」的内容：改标题、改描述不算新版本，
 * 改测试点或模板才算。8 位十六进制，足够区分，也便于在界面上显示。
 */
import { createHash } from 'node:crypto';

export function questionVersion(question) {
  const basis = JSON.stringify({
    tests: question?.tests || [],
    starter: question?.starter ?? '',
    timeLimitMs: question?.timeLimitMs ?? null,
    pythonTimeLimitMs: question?.pythonTimeLimitMs ?? null,
    memoryLimitMb: question?.memoryLimitMb ?? null,
    pythonMemoryLimitMb: question?.pythonMemoryLimitMb ?? null,
  });
  return createHash('sha256').update(basis).digest('hex').slice(0, 8);
}
