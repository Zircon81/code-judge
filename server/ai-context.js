/**
 * 预置提示词背景与「回答强度」档位。
 *
 * 平台背景会拼进所有文本类任务的提示词，让模型知道本站是什么、
 * 题目与判题的口径、学生常见的问题，避免把讲解写成通用聊天。
 * 管理员可在 AI 模型管理中追加自定义背景（config.systemPrompt），
 * 该内容会以「自定义背景与要求」一节附加在平台背景之后。
 */

export const PLATFORM_BACKGROUND = [
  '【平台背景】本站是面向高校程序设计课程的本地判题与 AI 学习平台（Python / C / C++），',
  '题库 1050 题、35 个专题，难度为百分制（<40 简单、40～70 中等、>70 困难，60～70 称「中等偏难」）。',
  '判题按标准输入输出逐测试点比较，常见结果为 AC（通过）、WA（答案错误）、TLE（超时）、RE（运行错误）、MLE（内存超限）、CE（编译错误）。',
  '练习模式可自主选题与反复提交；正式考试按题单、语言和时间限制独立作答，结束前主动交卷，结束时或违规按监考规则处理；考试期间学生端 AI 助教不可用。',
  'AI 的讲解与建议不替代实际判题，成绩以评测结果与教师评定为准。',
  '学生最常见的问题是输入输出格式不符、边界遗漏、整数溢出、时间复杂度过高与数组越界；讲解时优先检查这些方面。',
  'AI 助教支持概念讲解、分级提示、报错诊断、复杂度分析、边界用例、错题复习、知识库问答与多模态联网检索。',
].join('');

/** 回答强度：影响附加指引与本次生成的最大 Token（实际仍受配置上限约束）。 */
export const STRENGTHS = {
  light: { label: '简洁', maxTokens: 700, guide: '本次回答使用「简洁」强度：只给结论与关键要点，省略推导与铺垫，总字数尽量不超过 250 字；相关拓展最多一句话带过。任务规定的结构、字数与禁止项优先。' },
  standard: { label: '标准', maxTokens: 1200, guide: '' },
  deep: { label: '深入', maxTokens: 3000, guide: '本次回答使用「深入」强度：结论先行，再给推导/依据、反例与边界检查；必要时对照不同来源、方案或误区并说明适用条件；保持任务要求的输出结构，把紧密相关的拓展单列为「相关拓展」（1～3 点）。任务规定的结构、字数与禁止项优先。' },
};

export const STRENGTH_NAMES = Object.keys(STRENGTHS);

export function strengthOf(name) {
  return STRENGTHS[name] || STRENGTHS.standard;
}

/** 估算文本 token 数（Qwen 分词近似：CJK 字符约 1 token，其余约 4 字符 1 token）。 */
export function estimateTokens(text) {
  const s = String(text ?? '');
  if (!s) return 0;
  const cjk = (s.match(/[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF\u3000-\u303F]/g) || []).length;
  return Math.ceil(cjk + (s.length - cjk) / 4);
}
