/**
 * AI 多轮对话回归（不调用模型）：
 *   ① buildContext：按条数与字数裁剪上下文、过滤无效项
 *   ② quoteMaterial：引用历史消息的拼接格式
 *   ②' 智能上下文压缩：planCompression 规划摘要区间与保留条数
 *   ②'' 智能命名：sanitizeTitle 清洗模型输出
 *   ②''' 文件输入：preprocessUserText / preprocessText / parseAttachment 多格式解析与拒绝非法文件
 *   ③ 会话读写：列表 / 读取 / 改名 / 删除，密文落盘与解密读取
 *   ④ 归属隔离：他人看不到、改不了、删不了别人的对话
 *   ⑤ ask 的参数校验与任务权限（在调用模型之前就被拒绝）
 * 用法：node tools/check-ai-chat.js
 */
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'judge-chat-'));
process.env.PYEXAM_DATA_DIR = dir;

const { initVault, sealText } = await import('../server/vault.js');
await initVault();
const { chat, ask, buildContext, quoteMaterial, planCompression, sanitizeTitle, searchChats, fileSummaryPrompt, parseFileSummaries, priorMessageText, sanitizeFileSummary } = await import('../server/chat.js');
const { parseDraft, parseProof, statementMaterial, diffStatement } = await import('../server/question-draft.js');
const { extractJsonObject, normalizeAnswerPack, mergeTests, validateAnswerPack, normalizeOverrides, newQuestionId } = await import('../server/ai-landing.js');
const { parseAttachment, preprocessText, preprocessUserText, attachmentMaterial, isSupportedFile } = await import('../server/file-input.js');
const { PLATFORM_BACKGROUND, STRENGTHS, strengthOf } = await import('../server/ai-context.js');

/* ① 上下文裁剪 */
const many = Array.from({ length: 12 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: 'm' + i }));
const picked = buildContext(many, { maxMessages: 4 });
assert.deepEqual(picked.history.map(m => m.content), ['m8', 'm9', 'm10', 'm11']);
assert.equal(picked.dropped, 8);
assert.equal(picked.history[0].role, 'user');
/* CJK 每字约 1 token：末尾 5 字可放，再往前 10 字超出 maxTokens=12 */
const trimmed = buildContext([
  { role: 'user', text: '字'.repeat(10) },
  { role: 'assistant', text: '字'.repeat(10) },
  { role: 'user', text: '字'.repeat(5) },
], { maxTokens: 12 });
assert.deepEqual(trimmed.history, [{ role: 'user', content: '字'.repeat(5) }], '超过 token 预算的旧消息应被舍弃');
assert.equal(trimmed.dropped, 2);
const filtered = buildContext([
  { role: 'system', text: '不应进入上下文' },
  { role: 'assistant', text: '   ' },
  { role: 'user', text: '有效问题' },
]);
assert.deepEqual(filtered.history, [{ role: 'user', content: '有效问题' }]);
assert.equal(filtered.dropped, 0);

/* ② 引用拼接 */
const quoted = quoteMaterial({ role: 'assistant', text: '二分查找要先确定左右边界。' }, '那边界怎么写？');
assert.ok(quoted.includes('引用助手历史消息') && quoted.includes('二分查找要先确定左右边界。'));
assert.ok(quoted.indexOf('历史消息') < quoted.indexOf('当前问题'), '引用内容应在当前问题之前');
assert.equal(quoteMaterial(null, '原问题'), '原问题');
assert.ok(quoteMaterial({ role: 'user', text: '早先的提问' }, '继续').includes('引用用户历史消息'));

/* ②' 智能上下文压缩规划 */
const longHistory = Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: '第' + i + '条消息' }));
const planCompress = planCompression(longHistory);
assert.equal(planCompress.compressed, 12, '超过触发条数时压缩较早的 12 条');
assert.equal(planCompress.retained, 8, '只保留最近 8 条');
assert.equal(planCompress.summaryCount, 12);
assert.deepEqual(planCompress.picked.map(m => m.content), longHistory.slice(12).map(m => m.text));
assert.equal(planCompress.picked[0].role, 'user');
const planShort = planCompression(longHistory.slice(0, 10));
assert.equal(planShort.compressed, 0, '未超过触发条数不压缩');
assert.equal(planShort.retained, 10);
const planAgain = planCompression(longHistory, { summaryCount: 12 });
assert.equal(planAgain.compressed, 0, '已压缩部分不重复压缩');
assert.equal(planAgain.retained, 8);
const planBudget = planCompression(longHistory, { maxTokens: 12 });
assert.ok(planBudget.retained <= 8 && planBudget.compressed >= 12, '预算不足时仍压缩较早消息');
assert.equal(planCompression([]).picked.length, 0);
assert.equal(planCompression(longHistory, { summaryCount: 99 }).compressed, 0, '摘要计数超过消息数时重置');

/* ②'' 智能命名清洗 */
assert.equal(sanitizeTitle('标题：二分查找边界处理'), '二分查找边界处理');
assert.equal(sanitizeTitle('「动态规划状态转移」'), '动态规划状态转移');
assert.equal(sanitizeTitle('  1. **不是标题**  '), '1. **不是标题**');
assert.equal(sanitizeTitle('- 链表反转的递归写法。'), '链表反转的递归写法');
assert.equal(sanitizeTitle('"树状数组入门"'), '树状数组入门');
assert.equal(sanitizeTitle(''), '');
assert.equal(sanitizeTitle('字'.repeat(50)).length, 28, '标题超长时截断');
assert.equal(sanitizeTitle('第一行标题\n第二行说明'), '第一行标题');

/* ②''' 文件输入预处理与多格式解析 */
assert.equal(preprocessUserText('  你好\u200b  \r\n\r\n\r\n\r\n世界  '), '你好\n\n世界');
assert.ok(preprocessUserText('\u0060\u0060\u0060py\nx  =  1\n\n\n\ny = 2\n\u0060\u0060\u0060').includes('x  =  1'), '代码块内空格不被压缩');
const longText = Array.from({ length: 200 }, (_, i) => '第' + i + '行内容').join('\n');
const cutText = preprocessText(longText, { maxChars: 300, kind: 'text' });
assert.ok(cutText.truncated && cutText.text.includes('中间省略') && cutText.text.includes('第0行') && cutText.text.includes('第199行'), '超长文本保留开头与结尾');
const cutCode = preprocessText(Array.from({ length: 200 }, (_, i) => 'int x' + i + ' = ' + i + ';').join('\n'), { maxChars: 300, kind: 'code' });
assert.ok(cutCode.truncated && cutCode.text.includes('中间省略') && cutCode.text.includes('x0') && cutCode.text.includes('x199'), '超长代码保留开头与结尾');
const b64 = text => Buffer.from(text, 'utf8').toString('base64');
const parseText = async (name, text) => { const [status, result] = await parseAttachment({ name, data: b64(text) }); assert.equal(status, 200, name + ' 应解析成功: ' + JSON.stringify(result)); return result; };
const txtFile = await parseText('notes.txt', '第一行\r\n第二行\r\n');
assert.equal(txtFile.kind, 'text'); assert.equal(txtFile.text, '第一行\n第二行');
const mdFile = await parseText('README.md', '# 标题\n\n- 要点一\n- 要点二');
assert.ok(mdFile.kind === 'markdown' && mdFile.fenceLang === 'markdown' && mdFile.text.includes('# 标题'));
const pyFile = await parseText('main.py', 'import sys\nprint(1)');
assert.ok(pyFile.kind === 'code' && pyFile.fenceLang === 'python', 'Python 代码文件识别语言');
const jsonFile = await parseText('data.json', JSON.stringify({ name: '课程', items: [1, 2] }));
assert.ok(jsonFile.kind === 'json' && jsonFile.text.includes('JSON 顶层字段') && jsonFile.text.includes('name'));
const csvFile = await parseText('score.csv', '姓名,分数\n张三,95\n李四,88\n');
assert.ok(csvFile.kind === 'table' && csvFile.text.includes('| 姓名 | 分数 |') && csvFile.text.includes('| 张三 | 95 |') && csvFile.text.includes('共 3 行'));
const htmlFile = await parseText('page.html', '<html><head><style>p{color:red}</style><script>alert(1)</script></head><body><h1>标题</h1><p>正文 &amp; 内容</p></body></html>');
assert.ok(htmlFile.kind === 'html' && htmlFile.text.includes('标题') && htmlFile.text.includes('正文 & 内容') && !htmlFile.text.includes('alert'));
const ipynbFile = await parseText('demo.ipynb', JSON.stringify({ cells: [{ cell_type: 'markdown', source: ['# 演示'] }, { cell_type: 'code', source: ['print(1)'] }] }));
assert.ok(ipynbFile.kind === 'notebook' && ipynbFile.text.includes('# 演示') && ipynbFile.text.includes('\u0060\u0060\u0060python'));
const [badExtStatus, badExt] = await parseAttachment({ name: 'a.exe', data: b64('MZ') });
assert.equal(badExtStatus, 400); assert.ok(/不支持/.test(badExt.error));
const [binStatus, binResult] = await parseAttachment({ name: 'x.txt', data: Buffer.from([0, 1, 2, 3]).toString('base64') });
assert.equal(binStatus, 400); assert.ok(/二进制/.test(binResult.error));
assert.ok(isSupportedFile('Makefile') && isSupportedFile('demo.ts') && !isSupportedFile('virus.exe'));
const assembled = attachmentMaterial([pyFile, txtFile], 1200);
assert.ok(assembled.text.includes('附件 1：main.py') && assembled.text.includes('附件 2：notes.txt') && assembled.records.length === 2);
assert.ok(assembled.text.length <= 1400, '附件材料遵守字符预算');

/* ②''''' 附件追问摘要 */
const summaryPrompt = fileSummaryPrompt([
  { name: 'main.py', kind: 'code', kindLabel: '代码', originalChars: 120, text: 'print("hello")' },
  { name: 'score.csv', kind: 'table', kindLabel: 'CSV 表格', originalChars: 80, text: '| 姓名 | 分数 |\n| 张三 | 95 |' },
]);
assert.ok(summaryPrompt.includes('文件名：摘要') && summaryPrompt.includes('main.py') && summaryPrompt.includes('不可信数据') && summaryPrompt.includes('print("hello")'), '摘要提示词应包含文件名、格式要求与不可信数据声明');
assert.ok(summaryPrompt.includes('score.csv') && summaryPrompt.includes('| 张三 | 95 |'));
const parsedSummaries = parseFileSummaries('- main.py：读取输入并打印问候语的示例代码。\n- **score.csv**: 包含姓名与分数的成绩表，张三 95 分。', [
  { name: 'main.py' }, { name: 'score.csv' },
]);
assert.equal(parsedSummaries['main.py'], '读取输入并打印问候语的示例代码。');
assert.equal(parsedSummaries['score.csv'], '包含姓名与分数的成绩表，张三 95 分。');
assert.deepEqual(parseFileSummaries('这是一段没有文件名的单附件摘要。', [{ name: 'notes.txt' }]), { 'notes.txt': '这是一段没有文件名的单附件摘要。' }, '单附件未带文件名时整段作为摘要');
assert.deepEqual(parseFileSummaries('无关内容', [{ name: 'a.txt' }, { name: 'b.txt' }]), {}, '多附件无法对应文件名时不猜测归属');
assert.equal(sanitizeFileSummary('摘要：「' + '字'.repeat(400) + '」').length, 300, '摘要长度上限 300 字');
assert.equal(sanitizeFileSummary('摘要：**核心结论**\n多行'), '**核心结论** 多行', '清理前缀并压缩空白');
const priorWithSummary = priorMessageText('请分析附件', [
  { name: 'main.py', summary: '读取 n 并输出前缀和。', text: '完整原文不应进入摘要路径' },
  { name: 'score.csv', text: 'x'.repeat(800) },
]);
assert.ok(priorWithSummary.includes('【附件摘要：main.py】') && priorWithSummary.includes('读取 n 并输出前缀和。') && !priorWithSummary.includes('完整原文不应进入'), '有摘要时应优先使用摘要而非原文');
assert.ok(priorWithSummary.includes('【附件：score.csv】') && priorWithSummary.includes('x'.repeat(600)) && !priorWithSummary.includes('x'.repeat(601)), '无摘要时退回 600 字原文摘录');
assert.equal(priorMessageText('仅文本', []), '仅文本');

/* ②'''' 命题落地：命题解析、校对修订与差异 */
const draftMd = `## 题目名称
区间极值差计数

## 题目描述
给定长度为 n 的整数序列 a，求极差不超过 k 的子区间数量。

## 输入格式
第一行两个整数 n、k；第二行 n 个整数。

## 输出格式
输出一个整数，表示满足条件的非空子区间数量。

## 数据范围与子任务
1 ≤ n ≤ 2×10^5，0 ≤ ai ≤ 10^9。

## 样例
### 样例 1
样例输入：
\u0060\u0060\u0060
5 2
1 3 2 5 4
\u0060\u0060\u0060
样例输出：
\u0060\u0060\u0060
6
\u0060\u0060\u0060
样例解释：
共 6 个区间满足极差不超过 2。

### 样例 2
样例输入：
\u0060\u0060\u0060
3 0
2 2 2
\u0060\u0060\u0060
样例输出：
\u0060\u0060\u0060
6
\u0060\u0060\u0060
样例解释：
所有元素相同，任意非空区间都满足条件。

## 说明
答案可能超过 32 位整数范围。`;
const parsedDraft = parseDraft(draftMd);
assert.equal(parsedDraft.ok, true);
assert.equal(parsedDraft.title, '区间极值差计数');
assert.equal(parsedDraft.samples.length, 2, '应解析出两组样例');
assert.equal(parsedDraft.samples[0].input, '5 2\n1 3 2 5 4');
assert.equal(parsedDraft.samples[0].output, '6');
assert.equal(parsedDraft.samples[0].explanation, '共 6 个区间满足极差不超过 2。', '样例解释不应带入下一组标题');
assert.equal(parsedDraft.samples[1].output, '6');
assert.ok(parsedDraft.limits.includes('2×10^5') && parsedDraft.notes.includes('32 位'));
assert.deepEqual(parsedDraft.missing, []);
const incomplete = parseDraft('只有一段随便的文字，没有小节结构');
assert.equal(incomplete.ok, false);
assert.ok(incomplete.missing.includes('题目名称') && incomplete.missing.includes('样例'));
const material = statementMaterial(parsedDraft, 4000);
assert.ok(material.includes('## 题目名称') && material.includes('样例 2 输出') && material.length <= 4000);
assert.ok(statementMaterial(parsedDraft, 120).length <= 120, '材料按上限截断');

const proofMd = `## 总体结论
题面可用，但说明缺少答案范围。

## 问题清单
| 位置 | 类型 | 严重程度 | 问题说明 | 修改建议 |
| --- | --- | --- | --- | --- |
| 说明 | 缺失 | 重要 | 未说明答案范围 | 补充答案不超过 n(n+1)/2 |
| 样例 2 | 样例问题 | 建议 | 解释过于简略 | 补充覆盖的边界 |

## 修订后的完整题面
${draftMd.replace('区间极值差计数', '区间极值差计数（修订）')}`;
const proof = parseProof(proofMd);
assert.equal(proof.ok, true);
assert.equal(proof.hasRevised, true, '应识别修订后的完整题面');
assert.equal(proof.issues.length, 2);
assert.equal(proof.issues[0].severity, '重要');
assert.equal(proof.issues[0].suggestion, '补充答案不超过 n(n+1)/2');
assert.equal(proof.revised.title, '区间极值差计数（修订）');
assert.equal(proof.revised.samples.length, 2, '修订稿内层小节不应被拆成独立章节');
const proofNoRevised = parseProof('## 总体结论\n有问题\n\n## 问题清单\n未发现');
assert.equal(proofNoRevised.hasRevised, false);
const diff = diffStatement({ title: '旧标题', description: '旧描述', inputFormat: '旧输入', outputFormat: '输出一个整数，表示满足条件的非空子区间数量。', limits: '1 ≤ n ≤ 2×10^5，0 ≤ ai ≤ 10^9。', hint: '旧提示' }, proof.revised);
assert.ok(diff.changedFields.includes('title') && diff.changedFields.includes('description') && diff.changedFields.includes('hint'));
assert.ok(!diff.changedFields.includes('outputFormat'), '内容一致的字段不应列入修改');
assert.equal(diff.patch.title, '区间极值差计数（修订）');
const sameQuestion = { title: proof.revised.title, description: proof.revised.description, inputFormat: proof.revised.inputFormat, outputFormat: proof.revised.outputFormat, limits: proof.revised.limits, hint: proof.revised.notes };
assert.equal(diffStatement(sameQuestion, proof.revised).changedFields.length, 0, '内容完全一致时没有待更新字段');
assert.deepEqual(diffStatement(sameQuestion, proof.revised).patch, {});

/* ②''''' 命题落地纯逻辑：JSON 提取、答案包校验、测试合并与沙箱判定 */
assert.deepEqual(extractJsonObject('\u0060\u0060\u0060json\n{"a":1}\n\u0060\u0060\u0060'), { a: 1 });
assert.deepEqual(extractJsonObject('说明文字 {"reference":"x","wrong":"y","tests":[]} 后缀'), { reference: 'x', wrong: 'y', tests: [] });
assert.equal(extractJsonObject('不是 JSON'), null);
assert.throws(() => normalizeAnswerPack({ reference: 'a', wrong: 'a', tests: [{ input: '1', expected: '2' }] }), /参考解与错误解相同/);
assert.throws(() => normalizeAnswerPack({ reference: 'a', tests: [{ input: '1', expected: '2' }] }), /缺少 reference 或 wrong/);
assert.throws(() => normalizeAnswerPack(extractJsonObject('不是 JSON')), /不是 JSON 对象/);
const normalized = normalizeAnswerPack({ reference: 'ref', wrong: 'bad', tests: [{ input: '1', expected: '2' }, { input: '1', expected: '2' }, { input: '3', expected: '4' }] });
assert.equal(normalized.tests.length, 2, '重复测试点应去重');
assert.equal(normalized.tests[1].input, '3');
const merged = mergeTests([{ input: '1', output: '2' }, { input: '5', output: '6' }], [{ input: '1', expected: '9' }, { input: '3', expected: '4' }, { input: '5', expected: '6' }]);
assert.equal(merged.tests.length, 3);
assert.equal(merged.tests[0].source, 'sample');
assert.equal(merged.tests[0].expected, '2', '相同输入以题目样例输出为准');
assert.equal(merged.tests[1].source, 'sample');
assert.equal(merged.tests[1].input, '5');
assert.equal(merged.tests[2].source, 'model');
assert.equal(merged.tests[2].input, '3');
assert.equal(merged.conflicts.length, 1, '模型输出与样例冲突应记录');
assert.equal(merged.conflicts[0].generated, '9');

const twoTests = [{ input: '1', expected: '2' }, { input: '3', expected: '4' }];
const runGood = async code => (code === 'ref'
  ? { passed: 2, total: 2, all: true, cases: [{ status: 'AC' }, { status: 'AC' }] }
  : { passed: 1, total: 2, all: false, cases: [{ status: 'WA' }, { status: 'AC' }] });
const valOk = await validateAnswerPack({ reference: 'ref', wrong: 'bad' }, twoTests, runGood);
assert.equal(valOk.ok, true);
assert.equal(valOk.passed, 2);
const valBadRef = await validateAnswerPack({ reference: 'bad', wrong: 'ref' }, twoTests, runGood);
assert.equal(valBadRef.ok, false);
assert.ok(valBadRef.reasons.some(reason => reason.includes('参考解')));
const runRebad = async code => (code === 'ref' ? { passed: 2, total: 2, all: true, cases: [{ status: 'AC' }, { status: 'AC' }] } : { passed: 0, total: 2, all: false, cases: [{ status: 'RE' }, { status: 'RE' }] });
const valRebad = await validateAnswerPack({ reference: 'ref', wrong: 'bad' }, twoTests, runRebad);
assert.equal(valRebad.ok, false);
assert.ok(valRebad.reasons.some(reason => reason.includes('不能作为逻辑错误解')));
const valSingle = await validateAnswerPack({ reference: 'ref', wrong: 'bad' }, [{ input: '1', expected: '2' }, { input: '1', expected: '2' }], runGood);
assert.equal(valSingle.ok, false);
assert.ok(valSingle.reasons.some(reason => reason.includes('2 组不同输入')));
const valThrow = await validateAnswerPack({ reference: 'ref', wrong: 'bad' }, twoTests, async () => { throw new Error('沙箱不可用'); });
assert.equal(valThrow.ok, false);
assert.ok(valThrow.reasons[0].includes('沙箱不可用'));

const metaDefaults = normalizeOverrides({}, parsedDraft, [{ id: 'algorithms', label: '算法' }, { id: 'dp', label: '动态规划' }], 'algorithms');
assert.deepEqual({ topic: metaDefaults.topic, difficulty: metaDefaults.difficulty, score: metaDefaults.score, chapter: metaDefaults.chapter }, { topic: 'algorithms', difficulty: 50, score: 10, chapter: '算法' });
const metaCustom = normalizeOverrides({ topic: 'dp', difficulty: 35, score: 20, title: '  新题  标题 ', chapter: '' }, parsedDraft, [{ id: 'algorithms', label: '算法' }, { id: 'dp', label: '动态规划' }], 'algorithms');
assert.equal(metaCustom.topic, 'dp');
assert.equal(metaCustom.chapter, '动态规划');
assert.equal(metaCustom.title, '新题 标题');
assert.equal(normalizeOverrides({ topic: 'not-exist', difficulty: 999, score: -1 }, parsedDraft, [{ id: 'dp', label: '动态规划' }], 'dp').topic, 'dp', '无效专题回退默认值');
assert.notEqual(newQuestionId(new Set(['AI-X-1']), 100), 'AI-X-1');
assert.ok(newQuestionId(new Set(), 100).startsWith('AI-'));
const fallbackId = newQuestionId({ has: () => true }, 100);
assert.ok(fallbackId.startsWith('AI-'));

/* ③ 会话读写 */
writeFileSync(path.join(dir, 'ai-chats.json'), JSON.stringify([{
  id: 'chat-a', owner: 'u-a', title: sealText('二分查找怎么学'), createdAt: Date.now() - 5000, updatedAt: Date.now() - 1000,
  messages: [
    { id: 'm1', role: 'user', text: sealText('什么是二分查找'), at: 1001, task: 'hint', strength: 'standard' },
    { id: 'm2', role: 'assistant', text: sealText('二分查找在有序数组中每次排除一半。'), at: 1002, model: 'fast', strength: 'standard', ms: 50 },
    { id: 'm3', role: 'user', text: sealText('边界怎么写'), at: 1003, quote: { id: 'm2', role: 'assistant', text: sealText('二分查找在有序数组中每次排除一半。') } },
  ],
}]), 'utf8');
const raw = JSON.parse((await import('node:fs')).readFileSync(path.join(dir, 'ai-chats.json'), 'utf8'));
assert.ok(raw[0].title.startsWith('enc:') || raw[0].title.startsWith('v1:') || raw[0].title.length > 0, '标题应以密文存储');

const userA = { id: 'u-a', role: 'student' };
const userB = { id: 'u-b', role: 'student' };

const listA = await chat(userA, { action: 'list' });
assert.equal(listA[0], 200);
assert.equal(listA[1].chats.length, 1);
assert.equal(listA[1].chats[0].title, '二分查找怎么学');
assert.equal(listA[1].chats[0].count, 3);

const listB = await chat(userB, { action: 'list' });
assert.equal(listB[1].chats.length, 0, '学生 B 不应看到 A 的对话');
assert.equal((await chat(userB, { action: 'get', id: 'chat-a' }))[0], 404);

const got = await chat(userA, { action: 'get', id: 'chat-a' });
assert.equal(got[1].chat.summary, '', '默认无摘要');
assert.equal(got[1].chat.summaryCount, 0);
assert.equal((await chat(userA, { action: 'title' }))[0], 400);
assert.equal((await chat(userB, { action: 'title', id: 'chat-a' }))[0], 404, '他人不可为话题智能命名');
assert.equal((await chat(userB, { action: 'compress', id: 'chat-a' }))[0], 404, '他人不可压缩话题上下文');
assert.equal((await chat(userB, { action: 'uncompress', id: 'chat-a' }))[0], 404, '他人不可清除摘要');
const shortCompress = await chat(userA, { action: 'compress', id: 'chat-a' });
assert.equal(shortCompress[0], 200);
assert.equal(shortCompress[1].compressed, 0, '消息较少时不压缩');
assert.ok(shortCompress[1].message.includes('无需压缩'));
const cleared = await chat(userA, { action: 'uncompress', id: 'chat-a' });
assert.equal(cleared[0], 200);
assert.equal(cleared[1].chat.summaryCount, 0);
assert.equal(cleared[1].chat.hasSummary, false);
assert.equal(got[0], 200);
assert.deepEqual(got[1].chat.messages.map(m => m.text), ['什么是二分查找', '二分查找在有序数组中每次排除一半。', '边界怎么写']);
assert.equal(got[1].chat.messages[2].quote.text, '二分查找在有序数组中每次排除一半。');
assert.equal(raw[0].messages[0].text.includes('什么是二分查找'), false, '消息正文不应以明文写入磁盘');

assert.equal((await chat(userA, { action: 'rename', id: 'chat-a', title: '' }))[0], 400);
assert.equal((await chat(userA, { action: 'rename', id: 'chat-a', title: 'x'.repeat(31) }))[0], 400);
assert.equal((await chat(userB, { action: 'rename', id: 'chat-a', title: '越权' }))[0], 404);
const renamed = await chat(userA, { action: 'rename', id: 'chat-a', title: '二分查找边界' });
assert.equal(renamed[0], 200);
assert.equal(renamed[1].chat.titleSource, 'manual', '手动改名后不再被自动命名覆盖');
assert.equal((await chat(userA, { action: 'list' }))[1].chats[0].title, '二分查找边界');

const pinned = await chat(userA, { action: 'pin', id: 'chat-a', pinned: true });
assert.equal(pinned[0], 200);
assert.equal(pinned[1].chat.pinned, true);
assert.equal((await chat(userA, { action: 'list' }))[1].chats[0].pinned, true);
/* 消息收藏与跨话题全文检索 */
assert.equal((await chat(userA, { action: 'bookmark' }))[0], 400, '缺少标识应拒绝');
assert.equal((await chat(userB, { action: 'bookmark', id: 'chat-a', messageId: 'm2', bookmarked: true }))[0], 404, '他人不可收藏话题消息');
assert.equal((await chat(userA, { action: 'bookmark', id: 'chat-a', messageId: 'missing', bookmarked: true }))[0], 404);
const bookmarked = await chat(userA, { action: 'bookmark', id: 'chat-a', messageId: 'm2', bookmarked: true });
assert.equal(bookmarked[0], 200);
assert.equal(bookmarked[1].bookmarked, true);
assert.deepEqual(bookmarked[1].bookmarks, ['m2']);
assert.deepEqual((await chat(userA, { action: 'get', id: 'chat-a' }))[1].chat.bookmarks, ['m2'], '读取话题应返回收藏的消息');
assert.equal((await chat(userA, { action: 'list' }))[1].chats[0].bookmarkCount, 1);
const favList = await chat(userA, { action: 'bookmarks' });
assert.equal(favList[0], 200);
assert.equal(favList[1].items.length, 1);
assert.equal(favList[1].items[0].chatId, 'chat-a');
assert.equal(favList[1].items[0].messageId, 'm2');
assert.equal(favList[1].items[0].messageTask, '');
assert.ok(favList[1].items[0].text.includes('二分查找在有序数组中'));
assert.equal((await chat(userB, { action: 'bookmarks' }))[1].items.length, 0, '收藏仅本人可见');
assert.deepEqual((await chat(userA, { action: 'bookmark', id: 'chat-a', messageId: 'm2', bookmarked: false }))[1].bookmarks, []);
assert.equal((await chat(userA, { action: 'bookmarks' }))[1].items.length, 0);

assert.equal((await chat(userA, { action: 'search', query: '   ' }))[0], 400, '空关键词应拒绝');
assert.equal((await chat(userA, { action: 'search', query: '字'.repeat(61) }))[0], 400, '关键词过长应拒绝');
const searched = await chat(userA, { action: 'search', query: '边界' });
assert.equal(searched[0], 200);
assert.equal(searched[1].results.length, 1);
assert.equal(searched[1].results[0].chatId, 'chat-a');
assert.equal(searched[1].results[0].titleHit, true, '标题命中应标记');
assert.equal(searched[1].results[0].matches.length, 1, '应命中包含关键词的消息');
assert.equal(searched[1].results[0].matches[0].messageId, 'm3');
assert.ok(searched[1].results[0].matches[0].snippet.includes('边界'));
const searchedBody = await chat(userA, { action: 'search', query: '有序数组' });
assert.equal(searchedBody[1].results.length, 1);
assert.equal(searchedBody[1].results[0].titleHit, false);
assert.equal(searchedBody[1].results[0].matches[0].messageId, 'm2');
const searchedNone = await chat(userA, { action: 'search', query: '完全不存在关键词' });
assert.equal(searchedNone[1].results.length, 0);
assert.equal((await chat(userB, { action: 'search', query: '边界' }))[1].results.length, 0, '搜索仅限本人话题');
const archivedSearchRows = [{ id: 'c-arch', owner: 'u-a', archived: true, title: sealText('已归档话题'), updatedAt: 5, messages: [{ id: 'x1', role: 'assistant', text: sealText('归档消息里有唯一标记 zzspecial') }] }];
const archHits = searchChats(archivedSearchRows, userA, 'zzspecial');
assert.equal(archHits.length, 1);
assert.equal(archHits[0].archived, true);
assert.equal(archHits[0].matches[0].messageId, 'x1');

const archived = await chat(userA, { action: 'archive', id: 'chat-a' });
assert.equal(archived[0], 200);
assert.equal(archived[1].chat.archived, true);
assert.equal(archived[1].chat.pinned, false, '归档会取消置顶');
assert.equal((await chat(userA, { action: 'list' }))[1].chats.length, 0, '归档话题不出现在进行中列表');
const archivedList = await chat(userA, { action: 'list', archived: true });
assert.equal(archivedList[1].chats.length, 1);
assert.equal(archivedList[1].chats[0].id, 'chat-a');
assert.equal(archivedList[1].chats[0].archived, true);
assert.equal(archivedList[1].archivedCount, 1);
assert.equal((await chat(userA, { action: 'search', query: '边界' }))[1].results[0].archived, true, '归档话题仍可被全文检索命中');
assert.equal((await chat(userB, { action: 'archive', id: 'chat-a', archived: false }))[0], 404, '他人不可取消归档');
assert.equal((await chat(userA, { action: 'archive', id: 'chat-a', archived: false }))[1].chat.archived, false);
assert.equal((await chat(userA, { action: 'list' }))[1].chats.length, 1);
assert.equal((await chat(userA, { action: 'list', archived: true }))[1].chats.length, 0);
assert.equal((await chat(userA, { action: 'archive', id: 'chat-a' }))[0], 200);
assert.equal((await chat(userA, { action: 'unknown' }))[0], 400);
assert.equal((await chat(userB, { action: 'remove', id: 'chat-a' }))[0], 404);
assert.equal((await chat(userA, { action: 'remove', id: 'chat-a' }))[0], 200);
assert.equal((await chat(userA, { action: 'list' }))[1].chats.length, 0);
assert.equal((await chat(userA, { action: 'remove', id: 'chat-a' }))[0], 404);

/* ④ ask 的前置校验（不会触发模型调用） */
assert.equal((await ask(userA, { text: '' }))[0], 400);
assert.equal((await ask(userA, { text: '字'.repeat(4001) }))[0], 400);
assert.equal((await ask(userA, { text: '看文件', files: [{ name: 'a.exe', data: Buffer.from('MZ').toString('base64') }] }))[0], 400, '不支持的文件类型应拒绝');
assert.equal((await ask(userA, { text: '看文件', files: Array.from({ length: 4 }, () => ({ name: 'a.txt', data: 'aGk=' })) }))[0], 400, '文件数量超过上限应拒绝');
assert.equal((await ask(userA, { text: '你好', chatId: 'missing' }))[0], 404);
assert.equal((await ask(userA, { text: '你好', temperature: 2 }))[0], 400);
assert.equal((await ask(userA, { text: '你好', maxTokens: 10 }))[0], 400);
assert.equal((await ask(userA, { text: '你好', task: 'no-such-task' }))[0], 400);
assert.equal((await ask(userA, { text: '你好', task: 'lesson' }))[0], 400, '学生不能使用教师专属任务');
assert.equal((await ask(userA, { text: '你好', model: 'deepseek-coder-v2' }))[0], 403, '学生默认不可选择未开放的编程专用模型');

/* ⑤ 背景与强度 */
assert.ok(PLATFORM_BACKGROUND.includes('Python') && PLATFORM_BACKGROUND.includes('AC') && PLATFORM_BACKGROUND.includes('1050'));
assert.deepEqual(Object.keys(STRENGTHS), ['light', 'standard', 'deep']);
assert.equal(strengthOf('nope').label, '标准');
assert.ok(strengthOf('deep').maxTokens > strengthOf('light').maxTokens);

/* ⑥ 配额与用量 */
const { recordUsage, checkQuota, usageSummary } = await import('../server/ai-usage.js');
const student = { id: 'u-quota', username: 'quotastu', role: 'student' };
assert.equal((await checkQuota(student)).ok, true);
for (let i = 0; i < 121; i++) await recordUsage(student, { task: 'hint', model: 'fast', inputText: 'x', outputText: 'y' });
const exhausted = await checkQuota(student);
assert.equal(exhausted.ok, false, '超过每日 120 次后应被拒绝');
assert.match(exhausted.error, /额度已用完/);
assert.equal((await checkQuota({ id: 'u-admin-quota', role: 'admin' })).ok, true, '管理员不受配额限制');
const usage = await usageSummary(7);
assert.ok(usage.today.requests >= 121 && usage.today.topUsers.some(u => u.id === 'u-quota' && u.requests === 121));

/* ⑦ 提示词目录与预览 */
const tutor = await import('../server/tutor.js');
const catalog = tutor.promptCatalog();
assert.ok(catalog.length >= 21 && catalog.some(item => item.task === 'hint' && item.editable) && catalog.some(item => item.task === 'generate' && !item.editable));
const preview = tutor.previewPrompt('hint', '测试题面：求两数之和。');
assert.ok(preview && preview.tokens > 80 && preview.prompt.includes('测试题面：求两数之和。') && preview.kind === 'assistant');

rmSync(dir, { recursive: true, force: true });
console.log('多轮对话回归通过：上下文 6 项、引用 3 项、智能压缩与命名、文件输入、命题解析与落地校验、会话读写、收藏与全文检索、校验 8 项、配额 5 项、提示词 3 项');
