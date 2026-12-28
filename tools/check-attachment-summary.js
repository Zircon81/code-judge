/**
 * 阶段 9.4：附件追问摘要增强回归（纯模块 + 临时数据目录，不调用模型）。
 * 覆盖：摘要状态（有效 / 失效 / 缺失）、提示词预算、解析与清洗、
 *       priorMessageText 摘要优先 / 回退摘录 / 附带原文选项、
 *       file-summary 人工编辑与 summary-mode 持久化、原消息重载后摘要仍可见且原文保留。
 */
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import path from 'node:path';

const DATA = mkdtempSync(path.join(tmpdir(), 'judge-attachment-summary-'));
process.env.PYEXAM_DATA_DIR = DATA;

const { initVault, sealText, openText } = await import('../server/vault.js');
await initVault();
const {
  chat, fileSummaryPrompt, parseFileSummaries, priorMessageText,
  fileSummaryState, sanitizeFileSummary,
} = await import('../server/chat.js');

const hashOf = text => createHash('sha256').update(String(text)).digest('hex').slice(0, 16);
const mainText = 'def main():\n    print("hi")\n';
const legacyText = 'old source text with legacy summary';
const notesText = '第一行笔记内容：二分查找边界。\n第二行补充说明。';
const mainHash = hashOf(mainText);
const now = Date.now();
const files = [
  { name: 'main.py', format: 'py', kind: 'code', kindLabel: '代码', chars: mainText.length, text: mainText,
    summary: '初始模型摘要：打印问候语的示例函数。', summaryHash: mainHash, summaryTried: true, summaryAttempts: 0,
    summarySource: 'model', summaryUpdatedAt: now - 1000 },
  { name: 'notes.txt', format: 'txt', kind: 'text', kindLabel: '文本', chars: notesText.length, text: notesText,
    summaryTried: false },
  { name: 'legacy.md', format: 'md', kind: 'markdown', kindLabel: 'Markdown', chars: legacyText.length, text: legacyText,
    summary: '已过期的旧摘要', summaryHash: '0000000000000000', summaryTried: true, summaryAttempts: 1, summarySource: 'model' },
];
writeFileSync(path.join(DATA, 'ai-chats.json'), JSON.stringify([{
  id: 'chat-files', owner: 'u-a', title: sealText('附件摘要测试'), createdAt: now - 5000, updatedAt: now - 1000,
  settings: { task: 'free' },
  messages: [
    { id: 'm-user', role: 'user', text: sealText('请分析这些附件'), at: now - 2000, task: 'free', files: sealText(JSON.stringify(files)) },
    { id: 'm-ai', role: 'assistant', text: sealText('已收到附件。'), at: now - 1000 },
  ],
}]), 'utf8');

const userA = { id: 'u-a', role: 'admin', username: 'admin' };
const userB = { id: 'u-b', role: 'student' };

/* ① 摘要状态 */
const validState = fileSummaryState(files[0]);
assert.equal(validState.stale, false);
assert.equal(validState.usable, true);
assert.equal(validState.budget, 300);
assert.equal(validState.attempts, 0);
const staleState = fileSummaryState(files[2]);
assert.equal(staleState.stale, true, '摘要哈希与原文不一致时应判定失效');
assert.equal(staleState.usable, false);
assert.equal(fileSummaryState(files[1]).usable, false);
assert.equal(fileSummaryState({ ...files[1], summaryError: '超时' }).error, '超时');
assert.equal(fileSummaryState({ ...files[1], summaryTried: true, summaryAttempts: 2 }).attempts, 2);

/* ② 提示词与解析 */
const prompt = fileSummaryPrompt([files[0], files[2]]);
assert.ok(prompt.includes('【main.py】') && prompt.includes('【legacy.md】'));
assert.ok(prompt.includes('文件名：摘要') && prompt.includes('不可信数据'));
assert.ok(prompt.includes('不超过 300 字'), '提示词字符预算与摘要上限一致');
assert.ok(prompt.includes('初始模型摘要') === false, '提示词只使用原文，不携带旧摘要');
assert.ok(fileSummaryPrompt([files[0]], { limit: 120 }).includes('不超过 120 字'));
assert.ok(fileSummaryPrompt([files[0]], { limit: 999 }).includes('不超过 300 字'), '预算不超过上限');
assert.ok(fileSummaryPrompt([files[0]], { limit: 10 }).includes('不超过 80 字'), '预算下限 80 字');
const parsed = parseFileSummaries('main.py：读取输入并输出的示例脚本。\nlegacy.md: 旧文档摘要，含**关键**字段。', [files[0], files[2]]);
assert.equal(parsed['main.py'], '读取输入并输出的示例脚本。');
assert.equal(parsed['legacy.md'], '旧文档摘要，含**关键**字段。');
assert.deepEqual(parseFileSummaries('没有文件名的一行摘要内容', [{ name: 'single.txt' }]), { 'single.txt': '没有文件名的一行摘要内容' });
assert.deepEqual(parseFileSummaries('完全无关的输出', [{ name: 'a.txt' }, { name: 'b.txt' }]), {});
assert.equal(sanitizeFileSummary('摘要：**重点**\n多行').length <= 300, true);
assert.ok(sanitizeFileSummary('摘要：' + '字'.repeat(400)).length === 300);

/* ③ 上下文文本：摘要优先 / 失效回退 / 附带原文选项 */
const onlySummary = priorMessageText('请分析这些附件', files);
assert.ok(onlySummary.includes('【附件摘要：main.py】\n初始模型摘要：打印问候语的示例函数。'));
assert.ok(!onlySummary.includes('print("hi")'), '默认仅保留摘要时不带原文');
assert.ok(onlySummary.includes('【附件：notes.txt】') && onlySummary.includes('第一行笔记内容'), '无摘要时回退 600 字原文摘录');
assert.ok(!onlySummary.includes('已过期的旧摘要'), '失效摘要不得进入上下文');
assert.ok(onlySummary.includes('【附件：legacy.md】\nold source text'), '失效摘要回退原文摘录');
const withExcerpt = priorMessageText('请分析这些附件', files, { summaryOnly: false });
assert.ok(withExcerpt.includes('【附件摘要：main.py】') && withExcerpt.includes('【附件原文摘录：main.py】') && withExcerpt.includes('print("hi")'), '关闭仅保留摘要后同时附带原文摘录');
assert.ok(!withExcerpt.includes('已过期的旧摘要'));
assert.equal(priorMessageText('仅文字', [], { summaryOnly: false }), '仅文字');

/* ④ 会话设置：summaryOnly 默认与持久化 */
const initial = await chat(userA, { action: 'get', id: 'chat-files' });
assert.equal(initial[0], 200);
assert.equal(initial[1].chat.settings.summaryOnly, true, '旧会话缺少设置时默认仅保留摘要');
const msgView = initial[1].chat.messages.find(message => message.id === 'm-user');
assert.equal(msgView.files.length, 3);
assert.equal(msgView.files[0].summary, '初始模型摘要：打印问候语的示例函数。');
assert.equal(msgView.files[0].summaryBudget, 300);
assert.equal(msgView.files[0].summarySource, 'model');
assert.equal(msgView.files[2].summaryStale, true);
assert.equal(msgView.files[2].summaryError, '');
assert.equal(msgView.files[1].summary, '', '无摘要附件仍返回空摘要与预算');
const switched = await chat(userA, { action: 'summary-mode', id: 'chat-files', summaryOnly: false });
assert.equal(switched[0], 200);
assert.equal(switched[1].summaryOnly, false);
assert.equal((await chat(userB, { action: 'summary-mode', id: 'chat-files', summaryOnly: true }))[0], 404, '他人不可修改设置');
assert.equal((await chat(userA, { action: 'summary-mode' }))[0], 400);
assert.equal((await chat(userA, { action: 'get', id: 'chat-files' }))[1].chat.settings.summaryOnly, false, '设置重载后保持');
await chat(userA, { action: 'summary-mode', id: 'chat-files', summaryOnly: true });

/* ⑤ 人工编辑摘要：参数校验、权限、持久化、原文保留 */
assert.equal((await chat(userA, { action: 'file-summary' }))[0], 400);
assert.equal((await chat(userB, { action: 'file-summary', id: 'chat-files', messageId: 'm-user', fileIndex: 0, op: 'edit', summary: '越权' }))[0], 404);
assert.equal((await chat(userA, { action: 'file-summary', id: 'chat-files', messageId: 'missing', fileIndex: 0, op: 'edit', summary: 'x' }))[0], 404);
assert.equal((await chat(userA, { action: 'file-summary', id: 'chat-files', messageId: 'm-user', fileIndex: 9, op: 'edit', summary: 'x' }))[0], 404);
assert.equal((await chat(userA, { action: 'file-summary', id: 'chat-files', messageId: 'm-user', fileIndex: 0, op: 'edit', summary: '   ' }))[0], 400, '空摘要应拒绝');
assert.equal((await chat(userA, { action: 'file-summary', id: 'chat-files', messageId: 'm-user', fileIndex: 0, op: 'edit', summary: '字'.repeat(301) }))[0], 400, '超过 300 字应拒绝');
assert.equal((await chat(userA, { action: 'file-summary', id: 'chat-files', messageId: 'm-user', fileIndex: 0, op: 'unknown', summary: 'x' }))[0], 400);

const editedSummary = '人工修订摘要：main.py 读取输入并打印问候语，追问时以本摘要为准。';
const edited = await chat(userA, { action: 'file-summary', id: 'chat-files', messageId: 'm-user', fileIndex: 0, op: 'edit', summary: editedSummary });
assert.equal(edited[0], 200);
assert.equal(edited[1].summary, editedSummary);
assert.equal(edited[1].source, 'edited');
const editedMsg = edited[1].chat.messages.find(message => message.id === 'm-user');
assert.equal(editedMsg.files[0].summary, editedSummary);
assert.equal(editedMsg.files[0].summarySource, 'edited');
assert.equal(editedMsg.files[0].summaryStale, false);
assert.equal(editedMsg.files[0].summaryTried, true);

/* 补充第二个附件摘要，并检查消息重载后仍可见 */
const editedNotes = await chat(userA, { action: 'file-summary', id: 'chat-files', messageId: 'm-user', fileIndex: 1, op: 'edit', summary: '笔记摘要：二分查找边界说明。' });
assert.equal(editedNotes[0], 200);
assert.equal(editedNotes[1].source, 'edited');
const reloaded = await chat(userA, { action: 'get', id: 'chat-files' });
assert.equal(reloaded[0], 200);
const reloadedUser = reloaded[1].chat.messages.find(message => message.id === 'm-user');
assert.equal(reloadedUser.files[0].summary, editedSummary, '消息重载后编辑摘要仍可见');
assert.equal(reloadedUser.files[1].summary, '笔记摘要：二分查找边界说明。');
assert.equal(reloadedUser.files[1].summarySource, 'edited');

/* 原消息密文检查：原文仍保留且与摘要一起用于后续追问 */
const rawRows = JSON.parse(readFileSync(path.join(DATA, 'ai-chats.json'), 'utf8'));
const rawMsg = rawRows[0].messages.find(message => message.id === 'm-user');
const rawFiles = JSON.parse(openText(rawMsg.files));
assert.equal(rawFiles[0].text, mainText, '原文必须保留，不能因生成摘要而丢失');
assert.equal(rawFiles[0].summary, editedSummary, '摘要以密文消息的一部分落盘');
assert.equal(rawFiles[1].text, notesText);
assert.equal(rawFiles[2].summary, '已过期的旧摘要', '失效摘要保留记录但不进入上下文');
assert.equal(rawFiles[2].summaryHash, '0000000000000000');

const followUp = priorMessageText('继续分析', rawFiles);
assert.ok(followUp.includes('【附件摘要：main.py】\n' + editedSummary), '后续追问使用编辑后的新摘要');
assert.ok(followUp.includes('【附件摘要：notes.txt】\n笔记摘要：二分查找边界说明。'));
assert.ok(!followUp.includes('初始模型摘要'), '旧摘要不再出现在上下文中');
assert.ok(followUp.includes('【附件：legacy.md】\nold source text'), '失效摘要回退原文摘录');
assert.ok(!followUp.includes('已过期的旧摘要'));

/* ⑥ 前端接线静态检查 */
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const studio = readFileSync(path.join(root, 'public/js/ai-studio.js'), 'utf8');
assert.ok(studio.includes("action: 'file-summary'") && studio.includes("op: 'regenerate'") && studio.includes("op: 'edit'"));
assert.ok(studio.includes('studioSummaryOnly') && studio.includes('仅保留摘要') && studio.includes('来源附件：') && studio.includes('/\${budget} 字'));
assert.ok(studio.includes('summary-mode') && studio.includes('正在重新生成') && studio.includes('原文已保留'));
assert.ok(studio.includes('上次生成失败') && studio.includes('摘要已失效，待重算'));
const css = readFileSync(path.join(root, 'public/css/ai-studio.css'), 'utf8');
assert.ok(css.includes('.studio-msg-file-editor') && css.includes('.studio-msg-file-actions') && css.includes('.studio-check-wide'));
const route = readFileSync(path.join(root, 'server/routes/ai.js'), 'utf8');
assert.ok(route.includes("body?.action==='file-summary'&&body?.op==='regenerate'"), '重新生成摘要应经过配额回合');

rmSync(DATA, { recursive: true, force: true });
console.log('附件追问摘要回归通过：状态 7 项、提示词与解析 9 项、上下文回退与选项 8 项、设置持久化 7 项、人工编辑与重载 12 项、原文保留 8 项、前端接线 5 项');
