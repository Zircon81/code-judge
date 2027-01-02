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

/**
 * 题目内容指纹（整题快照哈希）。
 * 乐观锁用：编辑保存时带上载入时的指纹，服务端比对不一致说明
 * 期间有人改过（或改了测试点、标题等任意字段），返回 409 让编辑者重新载入。
 */
export function questionRevision(question) {
  return createHash('sha256').update(JSON.stringify(question ?? null)).digest('hex').slice(0, 16);
}
