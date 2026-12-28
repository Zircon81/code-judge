/**
 * 题面文本 → 草稿题目字段的拆分（纯函数，无 DOM 依赖）。
 *
 * 批量识题（图片 OCR 文本）与文档导入（PDF/DOCX 提取文本）共用这一实现，
 * 评测脚本 tools/eval-mm-import.js 也直接引用它来核对字段准确率。
 *
 * 兼容多种小标题写法：`题目描述`、`【输入格式】`、`1. 输出格式`、
 * `**数据范围**`、`## 样例输入`、`题 目 描 述`（OCR 可能在汉字间插空格）。
 * 无法识别的行按当前字段原样累积；第一段正文前不超过 36 字的短行视为标题。
 * 「样例说明」「建模要求」「类设计」不单独成字段，而是按题库规范以
 * `**样例说明**：…` 等形式并入 description 末尾。
 */

const FIELD_HEADS = new Map([
  ['题目描述', 'description'], ['题目要求', 'description'], ['题面描述', 'description'],
  ['输入格式', 'inputFormat'], ['输出格式', 'outputFormat'],
  ['数据范围', 'limits'], ['数据规模', 'limits'],
  ['样例输入', 'sampleInput'], ['输入样例', 'sampleInput'],
  ['样例输出', 'sampleOutput'], ['输出样例', 'sampleOutput'],
]);
const EXTRA_HEADS = new Set(['样例说明', '建模要求', '类设计']);

/** 全角字母、数字与全角空格折叠为半角；不改动中文标点。 */
function fold(text) {
  return String(text ?? '')
    .replace(/[\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .replace(/\u3000/g, ' ');
}

/** 判断一行是否为小标题；返回 { field } / { extra } / { rest }，不是则返回 null。 */
function headingOf(line) {
  let s = line.trim();
  if (!s) return null;
  s = s
    .replace(/\u00a0/g, ' ')
    .replace(/\*\*|__/g, '')
    .replace(/^#{1,6}\s*/, '')
    .replace(/^[（(]\s*[0-9０-９一二三四五六七八九十]+\s*[）)]\s*/, '')
    .replace(/^[0-9０-９]+[、.．)）]\s*/, '')
    .replace(/^[一二三四五六七八九十]+[、.．]\s*/, '')
    .replace(/^[-•·]\s*/, '')
    .replace(/([\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g, '$1');
  const m = s.match(/^(题目描述|题目要求|题面描述|输入格式|输出格式|数据范围|数据规模|样例输入|输入样例|样例输出|输出样例|样例说明|建模要求|类设计)\s*[:：]?\s*(.*)$/);
  if (!m) return null;
  const label = m[1];
  const rest = m[2] || '';
  if (FIELD_HEADS.has(label)) return { field: FIELD_HEADS.get(label), rest };
  if (EXTRA_HEADS.has(label)) return { extra: label, rest };
  return null;
}

export function draft(text, index = 0) {
  const q = { id: 'scan' + Date.now() + index, title: '', chapter: '', topic: '', score: 10, description: '', tests: [], published: false };
  let key = 'description';
  let active = null;
  const extras = [];
  const lines = fold(text).replace(/\r\n?/g, '\n').split('\n');
  for (const raw of lines) {
    const line = raw.replace(/\u00a0/g, ' ').trimEnd();
    const head = headingOf(line);
    if (head?.field) {
      active = null;
      key = head.field;
      if (!head.rest) continue;
      q[key] = ((q[key] || '') + '\n' + head.rest).trim();
      continue;
    }
    if (head?.extra) {
      active = { label: head.extra, text: head.rest || '' };
      extras.push(active);
      continue;
    }
    if (active) {
      active.text = ((active.text || '') + '\n' + line).trim();
      continue;
    }
    if (!q.title && !q.description && key === 'description' && line.trim()) {
      const candidate = line.trim().replace(/^#{1,6}\s*/, '').replace(/^\*\*|\*\*$/g, '');
      if (candidate.length < 36) { q.title = candidate; continue; }
    }
    q[key] = ((q[key] || '') + '\n' + line).trim();
  }
  for (const extra of extras) {
    if (extra.text) q.description = ((q.description || '') + '\n\n**' + extra.label + '**：' + extra.text).trim();
  }
  if (q.sampleInput && q.sampleOutput) q.tests.push({ input: q.sampleInput, expected: q.sampleOutput });
  return q;
}
