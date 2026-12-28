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
  '题库 720 题、24 个专题，难度为百分制（<40 简单、40～70 中等、>70 困难，60～70 称「中等偏难」）。',
  '判题按标准输入输出逐测试点比较，常见结果为 AC（通过）、WA（答案错误）、TLE（超时）、RE（运行错误）、MLE（内存超限）、CE（编译错误）。',
  '练习模式可自主选题、反复提交。正式考试按发布的题单、语言和时间限制独立作答，结束前主动交卷；到时结束或按监考规则强制交卷。考试期间学生端 AI 助教不可使用。',
  '学生最常见的问题是输入输出格式不符、边界遗漏、整数溢出、时间复杂度过高与数组越界；讲解时优先检查这些方面。',
].join('');

/** 回答强度：影响附加指引与本次生成的最大 Token（实际仍受配置上限约束）。 */
export const STRENGTHS = {
  light: { label: '简洁', maxTokens: 700, guide: '本次回答使用「简洁」强度：只给要点，总字数尽量不超过 250 字。' },
  standard: { label: '标准', maxTokens: 1200, guide: '' },
  deep: { label: '深入', maxTokens: 2000, guide: '本次回答使用「深入」强度：可给出推导过程、反例与边界检查，并保持任务要求的输出结构。' },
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
