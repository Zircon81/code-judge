import { questionCode } from './question-codes.js';
import { richTextInto, mathInto } from './md.js';
import { difficultyLabel } from './format.js';

const clean = text => text.replace(/[\u200b-\u200d]/g, '');
const marker = /^\*\*(题型|样例说明|建模要求|类设计)\*\*[：:]\s*/;

// Only recognise complete paragraph headings. Keep the original wording and
// invisible authorship marks, including marks embedded in a heading.
export function statementParts(description = '') {
  const result = { type: '', body: [], model: [], explanation: [] };
  const source = String(description)
    .replace(/\r?\n([\u200b-\u200d]+)(?=\r?\n)/g, '$1\n')
    .replace(/^(\*\*题型\*\*[：:][^\n]+)\n(?!\n)/, '$1\n\n');
  for (const block of source.split(/\r?\n[ \t]*\r?\n+/)) {
    const match = clean(block).match(marker);
    if (!match || (match[1] === '题型' && (result.type || block.includes('\n')))) {
      result.body.push(block);
      continue;
    }
    let end = 0;
    for (let n = 0; n < match[0].length; end++) if (clean(block[end])) n++;
    const marks = block.slice(0, end).replace(/[^\u200b-\u200d]/g, '');
    const value = marks + block.slice(end);
    if (match[1] === '题型') result.type = value;
    else result[match[1] === '样例说明' ? 'explanation' : 'model'].push(value);
  }
  for (const key of ['body','model','explanation']) result[key] = result[key].join('\n\n');
  return result;
}

export function optionLabel(q, index, solved = false) {
  return (index + 1) + '. ' + q.title + ' · ' + questionCode(q.id) + ' · ' + difficultyLabel(q) + (solved ? ' · 已通过' : '');
}

export function matchesQuestion(q, query) {
  const words = query.trim().toLowerCase().split(/\s+/);
  if (!words[0]) return true;
  const type = q.questionType ?? statementParts(q.description).type;
  const text = clean([q.id,questionCode(q.id),q.title,q.chapter,q.topic,type,difficultyLabel(q)].join(' ')).toLowerCase();
  return words.every(word => text.includes(word));
}

export function markDifficulty(node, q) {
  node.classList.add('question-level');
  node.dataset.band = difficultyLabel(q).split(' ')[0];
  node.textContent = difficultyLabel(q);
  return node;
}

function element(tag, className, text = '') {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
}

export function renderStatement(root, q, student = false) {
  const parts = statementParts(q.description);
  root.classList.add('statement');
  root.replaceChildren();
  function section(label, text, id, math = false) {
    if (!text && !id) return;
    const item = element('section', 'statement-section');
    const heading = element('h3','statement-heading',label);
    const content = element('div','statement-text q-preview-text' + (math ? ' is-mono' : ''));
    if (student && id) content.id = id;
    if (math) mathInto(content, text || '未提供');
    else richTextInto(content, text || '未提供');
    item.append(heading,content);
    root.append(item);
  }
  section('题目描述', parts.body, 'qDesc');
  section('建模要求', parts.model);
  section('输入格式', q.inputFormat, 'qInputFormat');
  section('输出格式', q.outputFormat, 'qOutputFormat');
  section('数据范围', q.limits, 'qLimits', true);
  const grid = element('div','q-preview-io statement-samples');
  for (const [label, value, id] of [['样例输入',q.sampleInput,'qSampleIn'],['样例输出',q.sampleOutput,'qSampleOut']]) {
    const cell = element('div','statement-sample');
    const heading = element('h3','statement-heading',label);
    const pre = element('pre','sample q-preview-text',value ?? '');
    if (student) pre.id = id;
    const copy = element('button','tiny copy-btn','复制');
    copy.type = 'button';
    copy.disabled = !value || (student && document.body.classList.contains('is-exam'));
    copy.setAttribute('aria-label','复制' + label);
    copy.dataset.copy = id;
    copy.onclick = async () => {
      if (student && document.body.classList.contains('is-exam')) return;
      const ok = await copyText(pre.textContent);
      copy.textContent = ok ? '已复制' : '复制失败';
      copy.classList.toggle('copied',ok);
      setTimeout(() => { copy.textContent = '复制'; copy.classList.remove('copied'); },1400);
    };
    heading.append(copy);
    cell.append(heading,pre);
    grid.append(cell);
  }
  root.append(grid);
  section('样例说明', parts.explanation);
}


async function copyText(text) {
  if (!text) return false;

  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* 落到下面的兜底 */ }

  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}
