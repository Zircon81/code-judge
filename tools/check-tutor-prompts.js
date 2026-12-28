/**
 * 预置提示词回归（server/tutor.js）：
 *   ① 学习类 8 个任务都生成含角色、规则与材料的提示词
 *   ② 教学类 6 个任务仅管理员可用；代码类 3 个任务可用
 *   ③ AI 生成提示词要求 JSON 结构且需管理员
 *   ④ 无效任务、空材料、超长材料返回 null
 *   ⑤ 视觉任务有三套提示词；非视觉返回 null
 * 用法：node tools/check-tutor-prompts.js
 */
import assert from 'node:assert/strict';
import { promptFor, visualPromptFor, refinePromptFor } from '../server/tutor.js';

const material = '题目：两数之和。输入两个整数 a b，输出 a+b。';
const learning = ['hint', 'debug', 'cost', 'test', 'explain', 'review', 'quiz', 'learn'];
for (const task of learning) {
  const prompt = promptFor(task, material, false);
  assert.ok(prompt, task + ' 应生成提示词');
  assert.ok(prompt.includes('你是「程序设计判题平台」的本地 AI 助教'), task + ' 缺少角色');
  assert.ok(prompt.includes('作答规则：'), task + ' 缺少通用规则');
  assert.ok(prompt.includes('材料：') && prompt.includes(material), task + ' 缺少材料');
  assert.ok(prompt.length < 1600, task + ' 提示词过长');
}

const teaching = ['lesson', 'proof', 'draft', 'assignment', 'rubric', 'report'];
for (const task of teaching) {
  assert.equal(promptFor(task, material, false), null, '非管理员不应得到 ' + task);
  const prompt = promptFor(task, material, true);
  assert.ok(prompt && prompt.includes('作答规则：'), task + ' 管理员提示词异常');
}

for (const task of ['complete', 'refactor', 'translate']) {
  const prompt = promptFor(task, material, false);
  assert.ok(prompt && (prompt.includes('材料：') || prompt.includes('SOURCE MATERIAL:')), task + ' 代码任务提示词异常');
}

const generate = promptFor('generate', material, true);
assert.ok(generate && generate.includes('"reference"') && generate.includes('"wrong"') && generate.includes('"tests"'), 'AI 生成需给出 JSON 结构');
assert.equal(promptFor('generate', material, false), null, 'AI 生成仅管理员');
assert.equal(promptFor('unknown-task', material, true), null);
assert.equal(promptFor('hint', '', false), null);
assert.equal(promptFor('hint', '字'.repeat(4001), false), null, '超过 4000 字应拒绝');

assert.ok(promptFor('hint', material).includes('恰好三级'));
assert.ok(promptFor('debug', material).includes('最小修改建议'));
assert.ok(promptFor('quiz', material).includes('参考答案与解析'));
assert.ok(promptFor('translate', material).includes('目标语言'));
assert.ok(promptFor('lesson', material, true).includes('45 分钟'));
const draftPrompt = promptFor('draft', material, true);
assert.ok(draftPrompt.includes('题目名称') && draftPrompt.includes('输入格式') && draftPrompt.includes('输出格式') && draftPrompt.includes('数据范围与子任务') && draftPrompt.includes('样例解释'), '原创命题应包含完整题面结构');
assert.ok(draftPrompt.includes('输出前自检') && draftPrompt.includes('无歧义') && draftPrompt.includes('不要给出参考代码'), '原创命题应要求自检、无歧义且不泄露题解');
const proofPrompt = promptFor('proof', material, true);
assert.ok(proofPrompt.includes('总体结论') && proofPrompt.includes('问题清单') && proofPrompt.includes('修订后的完整题面') && proofPrompt.includes('严重程度'), '题面校对应输出问题清单与可直接替换的修订稿');
const draftRefine = refinePromptFor('draft', '草稿：题目描述模糊，样例可能有误。', '出一道单调栈题');
assert.ok(draftRefine.includes('重新独立验算全部样例') && draftRefine.includes('删除草稿中所有自我纠错') && draftRefine.includes('## 数据范围与子任务') && draftRefine.includes('草稿：题目描述模糊'), '命题终审提示词应要求验算样例、清除自我纠错并保留草稿');
const proofRefine = refinePromptFor('proof', '草稿：问题清单缺失。', '校对题面');
assert.ok(proofRefine.includes('严重程度') && proofRefine.includes('修订后的完整题面') && proofRefine.includes('删除草稿中的自我纠错'), '题面校对终审提示词应要求补全问题清单与修订稿');
assert.equal(refinePromptFor('hint', '草稿'), '', '其他任务不启用终审重写');

for (const task of ['photo', 'handwriting', 'screenshot']) {
  const prompt = visualPromptFor(task);
  assert.ok(prompt && prompt.includes('视觉识别助手'), task + ' 视觉提示词缺失');
}
assert.equal(visualPromptFor('ocr'), null);

/* 平台背景、强度与自由对话 */
const withBackground = promptFor('hint', material);
assert.ok(withBackground.includes('【平台背景】') && withBackground.includes('AC') && withBackground.includes('720'), '应包含平台预置背景');
const customBackground = promptFor('hint', material, false, { background: '本校要求：先给思路再给代码。' });
assert.ok(customBackground.includes('【自定义背景与要求】') && customBackground.includes('本校要求'));
assert.ok(!withBackground.includes('【自定义背景与要求】'));
assert.ok(promptFor('free', material).includes('回答用户在学习编程或使用本站时的问题'), '应有自由对话任务');
assert.ok(promptFor('hint', material, false, { strength: 'deep' }).includes('深入'), '深入强度应附加强指引');
assert.ok(promptFor('hint', material, false, { strength: 'light' }).includes('简洁'), '简洁强度应附加强指引');
assert.ok(!promptFor('hint', material, false, { strength: 'standard' }).includes('本次回答使用'));
assert.ok(withBackground.length < 1800, '预置背景不应挤占过多上下文');

/* 目录、预览与指令覆盖 */
const { promptCatalog, previewPrompt } = await import('../server/tutor.js');
const catalog = promptCatalog();
assert.ok(catalog.some(item => item.task === 'hint' && item.editable && item.default.length > 20));
assert.equal(catalog.find(item => item.task === 'generate').editable, false);
const preview = previewPrompt('hint', material, false, { strength: 'standard' });
assert.ok(preview.tokens > 80 && preview.kind === 'assistant' && preview.prompt.includes(material));
assert.equal(previewPrompt('no-such', material), null);
const overridden = previewPrompt('hint', material, false, { instruction: '覆盖指令：只回复 OK。' });
assert.ok(overridden.prompt.includes('覆盖指令：只回复 OK。'));

console.log('预置提示词回归通过：学习 10 项、教学 6 项、代码 3 项、生成 1 项、视觉 3 项、背景与强度');
