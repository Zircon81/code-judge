/**
 * 教师教学文档导出（纯函数，可在浏览器与 Node 测试中复用）。
 *
 * 将课堂教案 / 学情分析 / 分层作业 / 评分细则导出为自带打印样式的独立 HTML：
 * 可在浏览器中直接打印或「另存为 PDF」，也便于归档与分享。
 */

export const TEACHER_DOC_TASKS = {
  lesson: '课堂教案',
  report: '学情分析',
  assignment: '分层作业',
  rubric: '评分细则',
};
export const TEACHER_DOC_TASK_KEYS = Object.freeze(Object.keys(TEACHER_DOC_TASKS));

const GENERIC_TITLES = new Set(['', 'AI 话题', '新话题', 'AI 工作台', '新对话', 'ai-topic']);

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** 文档标题：任务类型 + 话题标题（通用标题只保留任务类型）。 */
export function teacherDocTitle(task, chatTitle = '') {
  const label = TEACHER_DOC_TASKS[task] || '教学文档';
  const topic = String(chatTitle || '').replace(/\s+/g, ' ').trim();
  if (GENERIC_TITLES.has(topic)) return label;
  return `${label} · ${topic}`.slice(0, 80);
}

/** 下载文件名（去除文件系统不允许的字符）。 */
export function teacherDocFilename(task, chatTitle = '') {
  const base = teacherDocTitle(task, chatTitle).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
  return (base || '教学文档').slice(0, 80) + '.html';
}

function formatStamp(value) {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('zh-CN', { hour12: false });
}

/**
 * 生成完整的可打印 HTML 文档。
 * @param {{task:string, chatTitle?:string, text?:string, bodyHtml?:string, modelLabel?:string, createdAt?:number|string, contextLabel?:string}} opts
 */
export function buildTeacherDocHtml({ task, chatTitle = '', text = '', bodyHtml = '', modelLabel = '', createdAt = 0, contextLabel = '' } = {}) {
  const title = teacherDocTitle(task, chatTitle);
  const label = TEACHER_DOC_TASKS[task] || '教学文档';
  const stamp = formatStamp(createdAt);
  const meta = [
    stamp ? `生成时间：${stamp}` : '',
    modelLabel ? `生成模型：${modelLabel}` : '',
    contextLabel ? `带入资料：${contextLabel}` : '',
  ].filter(Boolean);
  const safeBody = typeof bodyHtml === 'string' && bodyHtml.trim()
    ? bodyHtml
    : `<pre class="doc-plain">${escapeHtml(text)}</pre>`;
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 32px 20px 56px; background: #f4f5f8; color: #1f2430; font: 15px/1.75 -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif; }
  .doc { max-width: 820px; margin: 0 auto; background: #fff; border: 1px solid #e2e5ec; border-radius: 12px; padding: 36px 44px 28px; box-shadow: 0 8px 26px rgba(20, 30, 60, .08); }
  .doc-kicker { margin: 0 0 6px; color: #5b5bd6; font-size: 12px; font-weight: 700; letter-spacing: .08em; }
  .doc h1 { margin: 0 0 10px; font-size: 26px; line-height: 1.35; }
  .doc-meta { display: flex; flex-wrap: wrap; gap: 6px 18px; margin: 0 0 18px; padding: 0 0 14px; border-bottom: 1px solid #e6e9f0; color: #5f6778; font-size: 12.5px; }
  .doc-tools { margin: 0 0 20px; }
  .doc-tools button { appearance: none; border: 1px solid #5b5bd6; background: #5b5bd6; color: #fff; border-radius: 8px; padding: 7px 14px; font-size: 13px; cursor: pointer; }
  .doc-tools small { margin-left: 10px; color: #7a8294; }
  .doc-body { font-size: 15px; overflow-wrap: anywhere; }
  .doc-body h1, .doc-body h2, .doc-body h3 { line-height: 1.4; margin: 1.4em 0 .55em; }
  .doc-body h2 { font-size: 19px; padding-bottom: 6px; border-bottom: 1px solid #edf0f5; }
  .doc-body h3 { font-size: 16px; }
  .doc-body p { margin: .6em 0; }
  .doc-body ul, .doc-body ol { padding-left: 1.5em; }
  .doc-body table { width: 100%; border-collapse: collapse; margin: 12px 0; font-size: 13.5px; }
  .doc-body th, .doc-body td { border: 1px solid #dfe3eb; padding: 6px 9px; text-align: left; vertical-align: top; }
  .doc-body th { background: #f5f6fa; }
  .doc-body pre, .doc-body code { font-family: ui-monospace, Consolas, "Cascadia Mono", monospace; }
  .doc-body pre { background: #f6f7fa; border: 1px solid #e4e7ee; border-radius: 8px; padding: 12px 14px; overflow: auto; font-size: 13px; line-height: 1.6; }
  .doc-body code { background: #f2f3f7; border-radius: 4px; padding: .12em .35em; font-size: .92em; }
  .doc-body pre code { background: none; padding: 0; }
  .doc-plain { white-space: pre-wrap; word-break: break-word; margin: 0; font: inherit; }
  .doc-foot { margin-top: 28px; padding-top: 14px; border-top: 1px dashed #dfe3eb; color: #7a8294; font-size: 12px; }
  @media print {
    body { background: #fff; padding: 0; }
    .doc { max-width: none; border: 0; border-radius: 0; box-shadow: none; padding: 0 4mm; }
    .doc-tools { display: none; }
    .doc-body pre { white-space: pre-wrap; }
    @page { margin: 14mm 12mm; }
  }
</style>
</head>
<body>
<article class="doc" data-task="${escapeHtml(task || '')}">
  <p class="doc-kicker">${escapeHtml(label)} · AI 生成</p>
  <h1>${escapeHtml(title)}</h1>
  <div class="doc-meta">${meta.map(item => `<span>${escapeHtml(item)}</span>`).join('')}</div>
  <div class="doc-tools"><button type="button" onclick="window.print()">打印 / 保存为 PDF</button><small>打印对话框中选择「另存为 PDF」即可导出</small></div>
  <section class="doc-body">${safeBody}</section>
  <footer class="doc-foot">本文件由 AI 生成，仅供教学参考，请人工复核后使用。</footer>
</article>
</body>
</html>
`;
}
