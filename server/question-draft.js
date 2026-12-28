/**
 * 命题结果解析：把 AI「原创命题」与「题面校对」的 Markdown 结果解析为结构化字段，
 * 并为校对修订稿生成逐字段差异，供工作台「保存到题库 / 应用到题目」使用。
 *
 * 纯函数模块，不依赖模型、判题与存储，便于单元测试。
 */

const FIELD_LABELS = {
  title: '题目名称',
  description: '题目描述',
  inputFormat: '输入格式',
  outputFormat: '输出格式',
  limits: '数据范围与说明',
  notes: '提示与说明',
};
export { FIELD_LABELS };

const DRAFT_SECTIONS = [
  ['title', /^(?:题目名称|题目|标题|题名)$/],
  ['description', /^(?:题目描述|题目背景|题目大意|题干|题目要求)$/],
  ['inputFormat', /^(?:输入格式|输入说明|输入要求)$/],
  ['outputFormat', /^(?:输出格式|输出说明|输出要求)$/],
  ['limits', /^(?:数据范围与子任务|数据范围|数据范围与限制|数据规模与子任务|数据规模|范围与子任务|约束|限制)$/],
  ['samples', /^(?:样例|样例数据|输入输出样例|样例输入与输出|输入输出示例|样例与解释)$/],
  ['notes', /^(?:说明|提示|注意事项|备注|提示与说明)$/],
];

const PROOF_SECTIONS = [
  ['conclusion', /^(?:总体结论|结论|总评)$/],
  ['issues', /^(?:问题清单|问题列表|问题与建议|问题与修改建议)$/],
  ['revised', /^(?:修订后的完整题面|修订后的题面|修订题面|修改后的完整题面|修改后的题面|完整修订题面|修订稿)$/],
];

const ALL_SECTIONS = [...DRAFT_SECTIONS, ...PROOF_SECTIONS];

function cleanText(value) {
  return String(value ?? '')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function cleanInline(value) {
  return String(value ?? '').replace(/[\u200b-\u200d\ufeff]/g, '').replace(/\s+/g, ' ').trim();
}

/** 标题行：`## 标题` 或单独的 `**标题**`（仅后者匹配已知小节名时才视为小节）。 */
function headingOf(line) {
  const hash = /^\s{0,3}(#{1,4})\s*(.+?)\s*#*\s*$/.exec(line);
  if (hash) return { text: cleanInline(hash[2]).replace(/[：:]$/, ''), strong: false };
  const bold = /^\s{0,3}\*\*(.{1,30}?)\*\*\s*[：:]?\s*$/.exec(line);
  if (bold) {
    const text = cleanInline(bold[1]).replace(/[：:]$/, '');
    if (ALL_SECTIONS.some(([, re]) => re.test(text))) return { text, strong: true };
  }
  return null;
}

function sectionKey(heading) {
  const normalized = cleanInline(heading).replace(/[（(].*?[）)]/g, '').replace(/[：:]$/, '').trim();
  for (const [key, re] of ALL_SECTIONS) if (re.test(normalized)) return key;
  return null;
}

/** 按标题切分小节；未知标题并入上一节正文，避免丢失内容。 */
function splitSections(markdown, matcher = sectionKey) {
  const lines = String(markdown ?? '').replace(/\r\n?/g, '\n').replace(/[\u200b-\u200d\ufeff]/g, '').split('\n');
  const raw = [];
  let current = { key: null, heading: '', lines: [] };
  let inFence = false;
  for (const line of lines) {
    if (/^\s*(?:```|~~~)/.test(line)) inFence = !inFence;
    const heading = inFence ? null : headingOf(line);
    if (heading) {
      if (current.key || current.heading || current.lines.some(entry => entry.trim())) raw.push(current);
      current = { key: matcher(heading.text), heading: heading.text, lines: [] };
    } else {
      current.lines.push(line);
    }
  }
  if (current.key || current.heading || current.lines.some(entry => entry.trim())) raw.push(current);

  const merged = [];
  for (const section of raw) {
    if (section.key) {
      merged.push({ key: section.key, heading: section.heading, body: cleanText(section.lines.join('\n')) });
    } else if (merged.length) {
      const prefix = section.heading ? `\n\n${section.heading}\n` : '';
      merged[merged.length - 1].body = cleanText(merged[merged.length - 1].body + prefix + section.lines.join('\n'));
    }
  }
  const map = new Map();
  for (const section of merged) {
    if (!map.has(section.key)) map.set(section.key, section);
    else map.get(section.key).body = cleanText(map.get(section.key).body + '\n\n' + section.body);
  }
  return { map, sections: merged };
}

function trimCodeBlock(text) {
  return cleanText(text).replace(/^\n+|\n+$/g, '');
}

const INPUT_LABEL = /(?:样例\s*\d*\s*[:：]?\s*)?(?:样例输入|输入样例|输入)/;
const OUTPUT_LABEL = /(?:样例\s*\d*\s*[:：]?\s*)?(?:样例输出|输出样例|输出)/;
const SAMPLE_EXPLAIN_LABEL = /^\s*(?:样例解释|样例说明|解释|说明|提示)\s*[:：]?\s*/;

function labelKind(line) {
  const text = cleanInline(line).replace(/^[-*>#\s]+/, '');
  if (!text) return '';
  const out = OUTPUT_LABEL.test(text);
  const input = INPUT_LABEL.test(text);
  if (out && !input) return 'output';
  if (input && !out) return 'input';
  return '';
}

/** 从「样例」小节提取输入 / 输出 / 解释；支持连续代码块与纯文本标签两类写法。 */
function parseSamples(body) {
  const lines = String(body ?? '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let index = 0;
  while (index < lines.length) {
    const open = /^(\s*)(`{3,}|~{3,})\s*([\w+-]*)\s*$/.exec(lines[index]);
    if (!open) { index++; continue; }
    const fence = open[2][0];
    const closeRe = new RegExp('^\\s*' + (fence === '`' ? '`{3,}' : '~{3,}') + '\\s*$');
    const start = index;
    index++;
    const content = [];
    while (index < lines.length && !closeRe.test(lines[index])) { content.push(lines[index]); index++; }
    const end = Math.min(index, lines.length - 1);
    blocks.push({ start, end, lang: open[3] || '', content: trimCodeBlock(content.join('\n')) });
    index++;
  }

  const samples = [];
  if (blocks.length >= 2) {
    let pending = null;
    for (let b = 0; b < blocks.length; b++) {
      const block = blocks[b];
      const previousLine = b === 0 ? 0 : blocks[b - 1].end + 1;
      const before = lines.slice(previousLine, block.start).filter(entry => entry.trim());
      const labelText = before.length ? before[before.length - 1] : '';
      let role = labelKind(labelText);
      if (!role && before.length > 1) role = labelKind(before.slice(-2).join(' '));
      if (!role) role = pending ? 'output' : 'input';
      // 找到该代码块对应的标签行下标，用于计算上一组样例的解释边界
      let labelLine = block.start;
      for (let j = block.start - 1; j >= previousLine; j--) {
        if (labelKind(lines[j])) { labelLine = j; break; }
      }
      if (role === 'input') {
        pending = { input: block.content, inputLine: labelLine, output: '', outputEnd: block.end, outputLine: block.end };
      } else if (pending) {
        pending.output = block.content;
        pending.outputEnd = block.end;
        samples.push(pending);
        pending = null;
      } else {
        // 没有成对的输入块时，按缺失输入处理，跳过该输出
      }
    }
    // 计算样例解释
    for (let s = 0; s < samples.length; s++) {
      const sample = samples[s];
      const boundary = s + 1 < samples.length ? samples[s + 1].inputLine : lines.length;
      const tailLines = lines.slice(sample.outputEnd + 1, Math.max(sample.outputEnd + 1, boundary));
      const cut = tailLines.findIndex(line => /^\s*(?:#{1,4}\s*)?\*{0,2}(?:样例|示例)\s*\d+\s*[:：]?\*{0,2}\s*$/.test(line) || labelKind(line));
      const tail = (cut >= 0 ? tailLines.slice(0, cut) : tailLines).join('\n');
      const explanation = cleanText(tail).replace(SAMPLE_EXPLAIN_LABEL, '').trim();
      sample.explanation = explanation && !labelKind(explanation.split('\n')[0]) ? explanation : '';
      delete sample.inputLine; delete sample.outputEnd; delete sample.outputLine;
    }
  }

  if (!samples.length) {
    // 纯文本回退：按「样例 N」或「输入 / 输出」标签逐段抽取
    const plain = lines.join('\n');
    const chunkRe = /(?:样例\s*\d*\s*[:：]?\s*\n)?\s*(?:样例)?输入(?:样例)?\s*[:：]?\s*\n([\s\S]*?)\n\s*(?:样例)?输出(?:样例)?\s*[:：]?\s*\n([\s\S]*?)(?=\n\s*(?:样例\s*\d+|(?:样例)?输入(?:样例)?\s*[:：]?\s*\n|$))/g;
    let match;
    while ((match = chunkRe.exec(plain))) {
      const input = trimCodeBlock(match[1]);
      const output = trimCodeBlock(match[2]);
      if (input && output) samples.push({ input, output, explanation: '' });
    }
  }

  return samples
    .filter(sample => sample && sample.input && sample.output)
    .map(sample => {
      const rest = sample.explanation ? cleanText(sample.explanation) : '';
      return {
        input: cleanText(sample.input),
        output: cleanText(sample.output),
        explanation: rest && !labelKind(rest.split('\n')[0]) ? rest : '',
      };
    });
}

/**
 * 解析原创命题的最终 Markdown。
 * @returns {{ ok:boolean, title:string, description:string, inputFormat:string, outputFormat:string,
 *   limits:string, notes:string, samples:Array<{input:string,output:string,explanation:string}>,
 *   missing:string[], raw:string }}
 */
export function parseDraft(markdown) {
  const raw = cleanText(markdown);
  const { map } = splitSections(raw);
  const bodyOf = key => map.get(key)?.body || '';
  const title = cleanInline(bodyOf('title')).replace(/^[「『“"《【\[]+|[」』”"》】\]]+$/g, '').replace(/[。.!！]+$/, '').slice(0, 60);
  const description = bodyOf('description');
  const inputFormat = bodyOf('inputFormat');
  const outputFormat = bodyOf('outputFormat');
  const limits = bodyOf('limits');
  const notes = bodyOf('notes');
  const samples = parseSamples(bodyOf('samples'));

  const missing = [];
  if (!title) missing.push('题目名称');
  if (!description) missing.push('题目描述');
  if (!inputFormat) missing.push('输入格式');
  if (!outputFormat) missing.push('输出格式');
  if (!limits) missing.push('数据范围与子任务');
  if (!samples.length) missing.push('样例');
  if (!notes) missing.push('说明');

  return {
    ok: !!(title && description && inputFormat && outputFormat && samples.length),
    title, description, inputFormat, outputFormat, limits, notes, samples, missing, raw,
  };
}

/** 解析问题清单表格；表头缺失时按「位置｜类型｜严重程度｜问题说明｜修改建议」顺序取值。 */
function parseIssues(body) {
  const lines = String(body ?? '').replace(/\r\n?/g, '\n').split('\n');
  const table = lines.filter(line => /^\s*\|.*\|\s*$/.test(line));
  if (table.length < 2) return [];
  const cellsOf = line => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cleanInline(cell));
  const header = cellsOf(table[0]);
  const isSeparator = row => row.every(cell => /^:?-{2,}:?$/.test(cell) || cell === '');
  const findIndex = (patterns, fallback) => {
    const at = header.findIndex(cell => patterns.some(re => re.test(cell)));
    return at >= 0 ? at : fallback;
  };
  const idx = {
    location: findIndex([/位置|小节|原句|题面/], 0),
    type: findIndex([/类型|类别/], 1),
    severity: findIndex([/严重|程度|级别/], 2),
    problem: findIndex([/问题|说明|描述/], 3),
    suggestion: findIndex([/建议|修改|替换/], 4),
  };
  const issues = [];
  for (const line of table.slice(1)) {
    const cells = cellsOf(line);
    if (isSeparator(cells) || cells.length < 2) continue;
    const location = cells[idx.location] || '';
    const problem = cells[idx.problem] || '';
    const type = cells[idx.type] || '';
    const joined = cells.join(' ');
    if (/^(?:未发现|无|暂无|没有)(?:问题|异常)?$/.test(location + problem)) continue;
    if (!problem && !type) continue;
    issues.push({
      location,
      type,
      severity: cells[idx.severity] || '',
      problem,
      suggestion: cells[idx.suggestion] || '',
      raw: joined,
    });
  }
  return issues;
}

/**
 * 解析题面校对的最终报告。
 * @returns {{ ok:boolean, conclusion:string, issues:Array, issuesRaw:string,
 *   revised:ReturnType<typeof parseDraft>|null, hasRevised:boolean, raw:string }}
 */
export function parseProof(markdown) {
  const raw = cleanText(markdown);
  const lines = raw.split('\n');
  // 先在顶层定位「修订后的完整题面」：其后的「## 题目名称」等小节都属于修订稿正文
  let revisedStart = -1;
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(?:\`\`\`|~~~)/.test(lines[i])) { inFence = !inFence; continue; }
    if (inFence) continue;
    const heading = headingOf(lines[i]);
    if (heading && sectionKey(heading.text) === 'revised') { revisedStart = i; break; }
  }
  let headLines;
  let revisedBody = '';
  if (revisedStart >= 0) {
    headLines = lines.slice(0, revisedStart);
    let endLine = lines.length;
    inFence = false;
    for (let i = revisedStart + 1; i < lines.length; i++) {
      if (/^\s*(?:\`\`\`|~~~)/.test(lines[i])) { inFence = !inFence; continue; }
      if (inFence) continue;
      const heading = headingOf(lines[i]);
      const key = heading ? sectionKey(heading.text) : null;
      if (!heading) continue;
      if (key === 'conclusion' || key === 'issues' || key === 'revised') { endLine = i; break; }
      // 修订稿之外的未知顶级章节：视为报告附录，不再属于题面
      if (!key && /^\s{0,3}#{1,2}\s+/.test(lines[i])) { endLine = i; break; }
    }
    revisedBody = cleanText(lines.slice(revisedStart + 1, endLine).join('\n'));
  } else {
    headLines = lines;
  }
  const { map } = splitSections(headLines.join('\n'));
  const conclusion = map.get('conclusion')?.body || '';
  const issuesRaw = map.get('issues')?.body || '';
  const issues = parseIssues(issuesRaw);
  const hasRevised = !!revisedBody;
  const revised = hasRevised ? parseDraft(revisedBody) : null;
  return {
    ok: !!(conclusion || issues.length || hasRevised),
    conclusion, issues, issuesRaw, revised, hasRevised, raw,
  };
}

/** 由解析结果拼回规范题面（供测试点生成与重新校对作为材料，限制 4000 字）。 */
export function statementMaterial(parsed, maxLength = 4000) {
  if (!parsed) return '';
  const parts = [];
  const add = (label, value) => { if (value && String(value).trim()) parts.push(`## ${label}\n${String(value).trim()}`); };
  add('题目名称', parsed.title);
  add('题目描述', parsed.description);
  add('输入格式', parsed.inputFormat);
  add('输出格式', parsed.outputFormat);
  add('数据范围与子任务', parsed.limits);
  if (Array.isArray(parsed.samples) && parsed.samples.length) {
    const lines = ['## 样例'];
    parsed.samples.forEach((sample, index) => {
      lines.push(`样例 ${index + 1} 输入：\n\`\`\`\n${sample.input}\n\`\`\``);
      lines.push(`样例 ${index + 1} 输出：\n\`\`\`\n${sample.output}\n\`\`\``);
      if (sample.explanation) lines.push(`样例 ${index + 1} 解释：\n${sample.explanation}`);
    });
    parts.push(lines.join('\n\n'));
  }
  add('说明', parsed.notes);
  const text = parts.join('\n\n');
  return text.length > maxLength ? text.slice(0, maxLength) : text;
}

const compact = value => String(value ?? '').replace(/\s+/g, ' ').trim();

/**
 * 对比原题与校对修订稿：只涉及题面文字字段，不改测试点、样例与代码模板。
 * @returns {{ fields:Array<{field:string,label:string,before:string,after:string,changed:boolean}>, patch:Object, changedFields:string[] }}
 */
export function diffStatement(question, revised) {
  const fields = [];
  if (!question || !revised) return { fields, patch: {}, changedFields: [] };
  const pairs = [
    ['title', revised.title],
    ['description', revised.description],
    ['inputFormat', revised.inputFormat],
    ['outputFormat', revised.outputFormat],
    ['limits', revised.limits],
    ['hint', revised.notes],
  ];
  const patch = {};
  const changedFields = [];
  for (const [field, after] of pairs) {
    const before = String(question[field] ?? '');
    const next = String(after ?? '').trim();
    const changed = !!next && compact(before) !== compact(next);
    fields.push({ field, label: FIELD_LABELS[field] || field, before, after: next, changed });
    if (changed) { patch[field] = next; changedFields.push(field); }
  }
  return { fields, patch, changedFields };
}
