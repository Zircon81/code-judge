/**
 * AI 工作台回归（不调用模型）：
 *   ① 上下文包：页面字段清洗、自动读取项预览、预算裁剪与 include 白名单
 *   ② 对话接口：上下文预览 action、任务权限与参数校验
 *   ③ 配额回合：同一调用链内嵌套（任务中心工具调用）可重入，并发请求仍互斥
 * 用法：node tools/check-ai-studio.js
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'judge-studio-'));
process.env.PYEXAM_DATA_DIR = dir;

const vault = await import('../server/vault.js');
await vault.initVault();
// 在加载任何模块前写入旧版学习偏好文件，用于验证首次访问时的自动迁移
const fsAtTop = await import('node:fs');
fsAtTop.writeFileSync(path.join(dir, 'ai-workspace.json'), JSON.stringify({
  jobs: [], schedule: {},
  memory: { 'u-legacy': { enabled: true, items: vault.sealText(JSON.stringify([{ id: 'old-1', text: '旧版学习偏好：喜欢图示讲解' }])) } },
}), 'utf8');
const { sanitizePage, contextPreview, collectContext } = await import('../server/ai-context-pack.js');
const { chat, ask } = await import('../server/chat.js');
const { withQuotaTurn } = await import('../server/ai-usage.js');

const student = { id: 'u-studio', role: 'student', username: 'studio' };
const admin = { id: 'a-studio', role: 'admin', username: 'admin' };

/* ① 页面字段清洗 */
const page = sanitizePage({
  view: 'practice', questionId: 'b01', questionTitle: '两数之和', language: 'python',
  code: 'print(1)', stdin: '1 2', runResult: '3', cursor: 5, selection: [0, 3],
  extraText: '学生提交的额外文本',
}, false);
assert.equal(page.extraText, '', '学生传入的 extraText 应被忽略');
assert.equal(page.language, 'python');
assert.equal(page.code, 'print(1)');
assert.equal(page.cursor, 5);
assert.deepEqual(page.selection, [0, 3]);
assert.equal(sanitizePage({ code: 'x'.repeat(5000) }, false).code.length, 1800, '代码应限制长度');
assert.equal(sanitizePage({ language: 'javascript' }, false).language, '', '非法语言应被丢弃');
const adminPage = sanitizePage({ extraText: '考试：测试；平均分：70', contextLabel: '考试学情' }, true);
assert.equal(adminPage.extraText, '考试：测试；平均分：70');
assert.equal(adminPage.contextLabel, '考试学情');

/* ② 自动读取项预览 */
const preview = await contextPreview(student, { page: { questionTitle: '两数之和', code: 'print(1)' }, task: 'free' });
const byKey = Object.fromEntries(preview.items.map(item => [item.key, item]));
assert.equal(byKey.question.available, true);
assert.equal(byKey.question.label.includes('两数之和'), true);
assert.equal(byKey.submission.available, false, '无提交记录时最近提交不可用');
assert.equal(byKey.mistake.available, false);
assert.equal(byKey.knowledge.available, false);
const previewKnowledge = await contextPreview(student, { page: {}, task: 'knowledge' });
assert.equal(previewKnowledge.items.find(item => item.key === 'knowledge').available, true, '知识库话题应启用知识库项');
const previewAdmin = await contextPreview(admin, { page: { extraText: '考试统计', contextLabel: '考试学情' }, task: 'report' });
assert.ok(previewAdmin.items.some(item => item.key === 'page' && item.available && item.label === '考试学情'));

/* ③ 上下文裁剪与 include 白名单 */
const collected = await collectContext(student, {
  page: sanitizePage({ questionTitle: '两数之和', code: 'print(1)', language: 'python' }, false),
  include: new Set(['question']), task: 'free', questionText: '你好', budget: 500,
});
assert.ok(collected.text.includes('当前题目：两数之和') && collected.text.includes('print(1)'));
assert.equal(collected.items.find(item => item.key === 'question').included, true);
assert.equal(collected.items.find(item => item.key === 'submission').included, false);
const none = await collectContext(student, {
  page: sanitizePage({ questionTitle: '两数之和', code: 'print(1)' }, false),
  include: new Set(), task: 'free', questionText: '你好', budget: 500,
});
assert.equal(none.text, '', 'include 为空时不应带入任何自动上下文');
const tight = await collectContext(student, {
  page: sanitizePage({ questionTitle: '两数之和', code: 'print(1)'.repeat(120) }, false),
  include: new Set(['question']), task: 'free', questionText: '你好', budget: 200,
});
assert.ok(tight.text.length <= 260, '上下文应按预算裁剪');

/* ④ 对话接口：上下文预览与任务校验 */
const [ctxStatus, ctxData] = await chat(student, { action: 'context', task: 'free', page: { questionTitle: '两数之和', code: 'print(1)' } });
assert.equal(ctxStatus, 200);
assert.ok(Array.isArray(ctxData.items) && ctxData.items.some(item => item.key === 'question' && item.available));
assert.equal((await ask(student, { text: '你好', task: 'no-such-task' }))[0], 400, '未知任务应拒绝');
assert.equal((await ask(student, { text: '你好', task: 'lesson' }))[0], 400, '学生不能使用教师任务');
assert.equal((await ask(student, { text: '你好', task: 'document' }))[0], 403, '文档理解仅管理员');
assert.equal((await ask(student, { text: '你好', task: 'benchmark' }))[0], 403, '基准评测仅管理员');
assert.equal((await ask(student, { text: '识别这张图', task: 'photo' }))[0], 400, '视觉话题首轮缺少图片应拒绝');
assert.equal((await ask(student, { text: '你好', temperature: 2 }))[0], 400);

/* ⑤ 配额回合：同链嵌套可重入、并发仍互斥 */
const nested = await withQuotaTurn(student, async () => withQuotaTurn(student, async () => 'ok'));
assert.equal(nested, 'ok', '同一调用链内的嵌套工具调用应沿用外层回合');
let release;
const gate = new Promise(resolve => { release = resolve; });
const first = withQuotaTurn(student, () => gate);
await assert.rejects(() => withQuotaTurn(student, async () => 'second'), /已有 AI 任务正在处理/);
release('done');
assert.equal(await first, 'done');

/* ⑥ 模型路由：主力 Qwen3.5-9B 承担通用、深度与生成任务；编程专用任务走 DeepSeek-Coder-V2-Lite */
const { existsSync, writeFileSync } = await import('node:fs');
const { sealText } = await import('../server/vault.js');
const { routeDecision, accessRules } = await import('../server/ai-engine.js');
const localAi = path.join(process.cwd(), 'tools', 'local-ai');
const hasAdvanced = existsSync(path.join(localAi, 'advanced.gguf'));
const hasDeepSeek = existsSync(path.join(localAi, 'DeepSeek-Coder-V2-Lite-Instruct-Q4_K_M.gguf'));
const highMem = { resident: '', memoryFreeGiB: 20, gpu: { total: 16000, used: 0 } };
assert.deepEqual(accessRules().studentModels, ['auto', 'advanced'], '学生默认可用模型为自动调度与 Qwen3.5-9B');
if (hasAdvanced) {
  assert.equal(routeDecision('assistant', { task: 'hint' }, highMem).model, 'advanced', '日常任务使用 Qwen3.5-9B');
  assert.equal(routeDecision('assistant', { task: 'free', strength: 'light' }, highMem).model, 'advanced', '轻量自由对话使用 Qwen3.5-9B');
  assert.equal(routeDecision('assistant', { task: 'hint', strength: 'deep' }, highMem).model, 'advanced', '深入推理由主力模型承担');
  assert.equal(routeDecision('assistant', { task: 'lesson' }, highMem).model, 'advanced', '教学长文由主力模型承担');
  assert.equal(routeDecision('coder', { task: 'generate' }, highMem).model, 'advanced', '参考解与测试生成由主力模型承担');
  if (hasDeepSeek) {
    for (const task of ['complete', 'refactor', 'translate']) {
      assert.equal(routeDecision('coder', { task }, highMem).model, 'deepseek-coder-v2', task + ' 使用编程专用模型');
    }
  }
}

/* ⑦ 记忆与偏好：默认值、偏好校验、记忆块注入、条目增删改与旧版学习偏好迁移 */
const { getMemory, saveMemory, memoryBlock } = await import('../server/ai-memory.js');
const memUser = { id: 'u-mem', role: 'student' };
const initial = await getMemory(memUser);
assert.equal(initial.enabled, true);
assert.deepEqual(initial.preferences, { style: 'standard', language: 'zh', codeLanguage: '', custom: '' });
assert.equal((await memoryBlock(memUser)).text, '', '未设置内容时不应注入记忆块');
const savedPrefs = await saveMemory(memUser, { preferences: { style: 'guided', language: 'en', codeLanguage: 'python', custom: '先给思路再给代码' } });
assert.equal(savedPrefs.preferences.style, 'guided');
assert.equal(savedPrefs.preferences.codeLanguage, 'python');
await assert.rejects(() => saveMemory(memUser, { preferences: { style: 'nope' } }), /回答风格无效/);
await assert.rejects(() => saveMemory(memUser, { preferences: { custom: '字'.repeat(501) } }), /补充偏好最多 500 字/);
const added = await saveMemory(memUser, { add: '我在准备蓝桥杯，常用 C++' });
assert.equal(added.items.length, 1);
assert.equal(added.items[0].source, 'manual');
const deduped = await saveMemory(memUser, { add: '我在准备蓝桥杯，常用 C++' });
assert.equal(deduped.items.length, 1, '重复记忆应去重');
await assert.rejects(() => saveMemory(memUser, { add: '字'.repeat(301) }), /记忆内容需为 1～300 字/);
const block = await memoryBlock(memUser);
assert.ok(block.text.includes('引导式') && block.text.includes('English') && block.text.includes('Python') && block.text.includes('先给思路再给代码') && block.text.includes('蓝桥杯'), '记忆块应包含偏好与条目');
assert.ok(block.count >= 5);
const updated = await saveMemory(memUser, { update: { id: added.items[0].id, text: '我在准备蓝桥杯，常用 C++ 与 Python' } });
assert.equal(updated.items[0].text, '我在准备蓝桥杯，常用 C++ 与 Python');
assert.equal(updated.items[0].source, 'manual');
await saveMemory(memUser, { autoRead: false });
assert.equal((await memoryBlock(memUser)).text, '', '关闭自动读取后不注入');
await saveMemory(memUser, { autoRead: true });
const imported = await saveMemory(memUser, { import: ['每周至少完成 3 道题', '希望讲解配合图示'], source: 'extract' });
assert.equal(imported.items.length, 3);
assert.equal(imported.items[1].source, 'extract');
const removed = await saveMemory(memUser, { remove: added.items[0].id });
assert.equal(removed.items.length, 2);
const cleared = await saveMemory(memUser, { clear: true });
assert.equal(cleared.items.length, 0);
assert.equal(cleared.preferences.style, 'guided', '清空记忆不影响回答偏好');
await saveMemory(memUser, { enabled: false });
assert.equal((await memoryBlock(memUser)).text, '', '停用后不注入');
await saveMemory(memUser, { enabled: true });

const migrated = await getMemory({ id: 'u-legacy', role: 'student' });
assert.equal(migrated.items.length, 1);
assert.equal(migrated.items[0].text, '旧版学习偏好：喜欢图示讲解');
assert.equal(migrated.items[0].source, 'legacy');
assert.ok((await memoryBlock({ id: 'u-legacy', role: 'student' })).text.includes('图示讲解'));

rmSync(dir, { recursive: true, force: true });
console.log('AI 工作台回归通过：页面清洗 7 项、上下文预览 7 项、裁剪与白名单 4 项、任务校验 7 项、配额回合 2 项、模型路由与默认配置、记忆与偏好 18 项');
