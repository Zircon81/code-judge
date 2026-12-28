// Generates desktop/nsis/license-pages.nsh (language-specific, non-selectable paged license;
// 12 fixed line slots per page set into separate static labels by CjLicenseSetText) and
// the bilingual desktop/nsis/LICENSE.txt installed with the application.
//
// Layout rules (must match the 412 DLU-wide static label on the license page):
// - Widths are measured in tenths of a half-width unit (CJK = 20, ASCII from a
//   conservative Tahoma/MS Shell Dlg 8pt advance table). The label holds about
//   103 units; MAX_UNITS keeps a safety margin so Windows never re-wraps a line.
// - Chinese text is segmented into words; lines only break between words, so
//   terms like "使用", "安装包", "运行时" or "服务器" are never split.
// - Closing punctuation stays with the preceding word, opening punctuation with
//   the following word, and single function characters are glued to their host.
// - Lines are filled greedily, then short trailing lines (widows) pull whole
//   words down from the previous line when they still fit.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const LINES_PER_PAGE = 12;
const MAX_UNITS = 990; // 99.0 half-width units; label holds ~103 units (412 DLU)

const ASCII_WIDTH = {
  ' ': 5, '!': 5, '"': 7, '#': 10, '$': 10, '%': 15, '&': 12, "'": 3, '(': 7, ')': 7,
  '*': 8, '+': 10, ',': 5, '-': 7, '.': 5, '/': 7, ':': 5, ';': 5, '<': 10, '=': 10,
  '>': 10, '?': 8, '@': 17, '[': 7, '\\': 7, ']': 7, '^': 10, '_': 8, '`': 5, '{': 7,
  '|': 5, '}': 7, '~': 10,
  A: 10, B: 10, C: 11, D: 12, E: 10, F: 9, G: 12, H: 12, I: 5, J: 7, K: 10, L: 8,
  M: 14, N: 12, O: 12, P: 10, Q: 12, R: 10, S: 9, T: 9, U: 12, V: 10, W: 15, X: 10,
  Y: 9, Z: 9,
  a: 8, b: 10, c: 9, d: 10, e: 9, f: 5, g: 10, h: 10, i: 4, j: 5, k: 9, l: 4, m: 15,
  n: 10, o: 10, p: 10, q: 10, r: 6, s: 8, t: 6, u: 10, v: 8, w: 13, x: 8, y: 8, z: 7,
};

// Chinese words that must never be split across lines (longest match wins).
const ZH_WORDS = [
  '协议确认', '授权范围', '数据与隐私', '第三方组件', '安装与卸载', '免责声明', '未尽事宜',
  '桌面客户端', '软件许可', '使用协议', '发布者', '适用版本', '适用平台', '安装程序', '安装位置',
  '开始菜单', '安装选项', '安装摘要', '当前用户', '本地应用目录', '系统目录', '系统服务', '防火墙',
  '开机自动启动', '桌面快捷方式', '离线工作台', '设备配对', '判题平台', '服务器标识', '连接记录',
  '偏好设置', '诊断信息', '本机用户目录', '第三方服务器', '局域网地址', '运行诊断', '导出档案',
  '保存校验说明', '主动触发', '个人身份信息', '广告组件', '后台遥测', '离线运行时', '离线安装器',
  '开源组件', '开源许可', '各自', '版权', '原作者', '发布者证书', '内置 CA', '校验说明', '程序签名',
  '操作系统', '安全策略', '安装包', '注册表', '卸载信息', '卸载程序', '卸载选项', '程序文件',
  '快捷方式', '应用数据', '题库数据', '服务器档案', '本地文件', '身份信息', '书面许可', '商业转售',
  '反向工程', '去除签名', '发布者标识', '重新分发', '教育机构', '机构内部', '禁止', '中华人民共和国',
  '但不限于', '适销性', '特定用途', '适用性', '不侵权', '适用法律', '最大范围', '后果性', '承担责任',
  '成绩记录', '在线', '使用者', '可通过', '可用于', '局域网内', '校验值', '考试',
  '离线工作台组件', '相关库', '主动保存', '无法使用', '无法',
  '安装', '复制', '使用', '本软件', '表示', '阅读', '同意', '本协议', '不同意', '退出', '删除', '文件',
  '连接', '管理', '局域网', '内置', '离线工作台', '设备配对', '功能', '允许', '个人', '学校',
  '免费', '部署', '目的', '机构', '内部', '分发', '未修改', '完整', '未经', '签名', '篡改', '标识',
  '数据', '隐私', '本地', '优先', '工具', '服务器', '记录', '别名', '诊断', '信息', '保存在', '用户',
  '目录', '自动', '上传', '第三方', '访问', '指定', '地址', '诊断', '导出', '档案', '校验', '触发',
  '收集', '个人身份', '包含', '广告', '进行', '后台', '基于', '构建', '系统', '运行时', '微软',
  '官方', '安装器', '缺少', '启用', '可能', '调用', '开源', '相关', '遵循', '许可', '证书', '仅用于',
  '核对', '程序', '改变', '默认', '安装到', '写入', '改动', '服务', '选择', '创建', '开启', '开机',
  '自动启动', '托盘', '卸载', '确认页', '是否', '移除', '启动项', '保存', '为准', '现状', '提供',
  '附带', '任何', '明示', '暗示', '担保', '包括', '范围', '导致', '直接', '间接', '附带', '损失',
  '责任', '来源', '评测', '成绩', '规定', '做好', '备份', '其他', '适用', '法律', '更新', '新版本',
  '一并', '发布', '继续', '视为', '接受', '软件', '协议', '桌面', '用户目录', '权限', '网络', '设备',
];
const ZH_DICT = [...new Set(ZH_WORDS)].sort((a, b) => b.length - a.length);

// Single characters that should stay with the following word (cannot end a line).
const RIGHT_ATTACH = new Set([...'已未不没可将并且或及与和在对为以按由从向把被使让给于只仅均也都还即应须需能会要若如因则所其之每各本该此这那非请才']);
// Single characters that should stay with the preceding word (cannot start a line).
const LEFT_ATTACH = new Set([...'的了着过吗呢吧啊们后']);
// Conjunctions that bind two neighbouring Chinese words into one unbreakable phrase.
const BRIDGE = new Set([...'和与及或']);
// Closing punctuation (cannot start a line) and opening punctuation (cannot end a line).
const CLOSING = new Set([...'，。；：、）】》」』”’！？,.;:)]}']);
const OPENING = new Set([...'（【《「『“‘([{']);

function isWide(ch) {
  return ch.codePointAt(0) >= 0x2000;
}

function charWidth(ch) {
  if (isWide(ch)) return 20;
  const w = ASCII_WIDTH[ch];
  if (w !== undefined) return w;
  return 20;
}

function textWidth(text) {
  let sum = 0;
  for (const ch of text) sum += charWidth(ch);
  return sum;
}

function tokenize(text) {
  const chars = Array.from(text.trim());
  const units = [];
  let pendingLead = false;
  let prefix = '';
  let i = 0;
  const isAsciiWord = ch => {
    const cp = ch.codePointAt(0);
    return cp > 0x20 && cp < 0x7f && !CLOSING.has(ch) && !OPENING.has(ch);
  };
  while (i < chars.length) {
    const ch = chars[i];
    if (/\s/.test(ch)) {
      pendingLead = units.length > 0;
      i += 1;
      continue;
    }
    if (CLOSING.has(ch)) {
      if (units.length && !prefix) {
        units[units.length - 1].text += ch;
      } else {
        units.push({ text: prefix + ch, lead: pendingLead });
        prefix = '';
        pendingLead = false;
      }
      i += 1;
      continue;
    }
    if (OPENING.has(ch)) {
      prefix += ch;
      i += 1;
      continue;
    }
    if (isAsciiWord(ch)) {
      let next = i + 1;
      while (next < chars.length && isAsciiWord(chars[next])) next += 1;
      const word = chars.slice(i, next).join('');
      units.push({ text: prefix + word, lead: pendingLead, ascii: true });
      prefix = '';
      pendingLead = false;
      i = next;
      continue;
    }
    // Chinese word: longest dictionary match, otherwise a single character.
    let matched = '';
    for (const word of ZH_DICT) {
      if (chars.length - i >= word.length
        && chars.slice(i, i + word.length).join('') === word) {
        matched = word;
        break;
      }
    }
    if (!matched) matched = ch;
    units.push({ text: prefix + matched, lead: pendingLead, ascii: false });
    prefix = '';
    pendingLead = false;
    i += Array.from(matched).length;
  }
  if (prefix) {
    // Dangling opening punctuation: keep it on its own unit.
    units.push({ text: prefix, lead: pendingLead });
  }

  // Merge runs of ASCII words separated by single spaces ("Code Judge",
  // "127 MB", "Windows 10 / 11 (x64)") so they never split across lines.
  const merged = [];
  for (const unit of units) {
    const prev = merged[merged.length - 1];
    if (prev && prev.ascii && unit.ascii && unit.lead && prev.text.length + 1 + unit.text.length <= 28) {
      prev.text += ' ' + unit.text;
    } else {
      merged.push({ ...unit });
    }
  }

  // Bridge "A 与 B" / "A 或 B": keep the conjunction and the following word
  // on the same line as the preceding word so it never dangles at a line edge.
  const bridged = [];
  for (let index = 0; index < merged.length; index += 1) {
    const unit = merged[index];
    const prev = bridged[bridged.length - 1];
    const next = merged[index + 1];
    if (prev && next && !unit.ascii && unit.text.length === 1 && BRIDGE.has(unit.text)
      && !CLOSING.has(prev.text[prev.text.length - 1]) && !OPENING.has(next.text[0])) {
      prev.text += (prev.ascii && unit.lead ? ' ' : '') + unit.text;
      if (next.ascii && next.lead) prev.text += ' ';
      prev.text += next.text;
      prev.ascii = prev.ascii && next.ascii;
      index += 1;
      continue;
    }
    bridged.push({ ...unit });
  }

  // Glue single Chinese function characters to their neighbours. Opening
  // punctuation stays in front of the glued word ("（仅" + "在系统").
  const glued = [];
  for (const unit of bridged) {
    const prev = glued[glued.length - 1];
    let open = '';
    let core = unit.text;
    while (core && OPENING.has(core[0])) { open += core[0]; core = core.slice(1); }
    if (!unit.ascii && core.length === 1 && RIGHT_ATTACH.has(core)) {
      if (open) {
        glued.push({ text: open + core, lead: unit.lead, attachNext: true });
      } else if (prev && prev.attachNext) {
        prev.text += core;
      } else {
        glued.push({ text: core, lead: unit.lead, attachNext: true });
      }
      continue;
    }
    if (!unit.ascii && !open && core.length === 1 && LEFT_ATTACH.has(core) && prev && !unit.lead) {
      prev.text += core;
      continue;
    }
    if (prev && prev.attachNext && !open) {
      prev.text += (unit.lead ? ' ' : '') + unit.text;
      prev.attachNext = false;
      prev.ascii = false;
      continue;
    }
    glued.push({ ...unit });
  }
  for (const unit of glued) delete unit.attachNext;
  return glued;
}

// Greedy filling with widow control: earlier lines stay full, and a very short
// trailing line pulls whole words down from the previous line when possible.
function wrapTokens(tokens) {
  if (!tokens.length) return [''];
  const lineWidth = line => {
    let w = 0;
    line.forEach((token, index) => {
      w += textWidth(token.text) + (index > 0 && token.lead ? 5 : 0);
    });
    return w;
  };
  const lines = [];
  let current = [];
  let currentWidth = 0;
  for (const token of tokens) {
    const tokenWidth = textWidth(token.text);
    if (tokenWidth > MAX_UNITS) {
      // A single token wider than the label: hard-split it by characters.
      if (current.length) { lines.push(current); current = []; currentWidth = 0; }
      const chars = Array.from(token.text);
      let piece = '';
      for (const ch of chars) {
        if (piece && textWidth(piece + ch) > MAX_UNITS) { lines.push([{ text: piece, lead: false }]); piece = ch; }
        else piece += ch;
      }
      if (piece) current = [{ text: piece, lead: token.lead }];
      currentWidth = piece ? textWidth(piece) : 0;
      continue;
    }
    const gap = current.length && token.lead ? 5 : 0;
    if (current.length && currentWidth + gap + tokenWidth > MAX_UNITS) {
      lines.push(current);
      current = [token];
      currentWidth = tokenWidth;
    } else {
      current.push(token);
      currentWidth += gap + tokenWidth;
    }
  }
  if (current.length) lines.push(current);

  // Avoid a widow: when the last line is under a quarter full, move trailing
  // words from the penultimate line down while everything still fits.
  while (lines.length >= 2) {
    const last = lines[lines.length - 1];
    const prev = lines[lines.length - 2];
    const minWidth = MAX_UNITS * 0.25;
    if (lineWidth(last) >= minWidth || prev.length <= 1) break;
    const candidate = [prev[prev.length - 1], ...last];
    if (lineWidth(candidate) > MAX_UNITS) break;
    prev.pop();
    lines[lines.length - 1] = candidate;
  }

  return lines.map(line => line.map((token, index) => (index > 0 && token.lead ? ' ' : '') + token.text).join(''));
}

function wrapLine(input) {
  const text = input.trimEnd();
  if (!text.trim()) return [''];
  return wrapTokens(tokenize(text));
}

function normalize(raw) {
  return raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

function paginate(raw) {
  const isHeading = text => /^[一二三四五六七八九十]+、/.test(text)
    || /^[1-7]\. (Acceptance of Terms|License Grant|Data and Privacy|Third-Party Components|Installation and Uninstallation|Disclaimer of Warranty and Liability|Miscellaneous)/.test(text);
  const blocks = [];
  let pendingSpace = false;
  for (const source of normalize(raw).split('\n')) {
    if (!source.trim()) { pendingSpace = true; continue; }
    blocks.push({ lines: wrapLine(source), heading: isHeading(source.trim()), gap: pendingSpace && blocks.length > 0 ? 1 : 0 });
    pendingSpace = false;
  }
  const n = blocks.length;
  const segLines = (i, j) => {
    let total = 0;
    for (let k = i; k < j; k += 1) {
      total += blocks[k].lines.length;
      if (k > i) total += blocks[k].gap;
    }
    return total;
  };
  // Dynamic programming: fewest pages first, then most even page fill (minimal variance).
  const best = Array.from({ length: n + 1 }, () => null);
  best[0] = { pages: 0, cost: 0, from: 0, lines: 0 };
  for (let j = 1; j <= n; j += 1) {
    for (let i = 0; i < j; i += 1) {
      if (!best[i]) continue;
      if (blocks[j - 1].heading && j < n) continue; // never end a page on a heading
      const lines = segLines(i, j);
      if (lines > LINES_PER_PAGE) continue;
      const cand = { pages: best[i].pages + 1, cost: best[i].cost + lines * lines, from: i, lines };
      if (!best[j] || cand.pages < best[j].pages || (cand.pages === best[j].pages && cand.cost < best[j].cost)) best[j] = cand;
    }
  }
  if (!best[n]) throw new Error('license pagination failed');
  const cuts = [];
  for (let j = n; j > 0; j = best[j].from) cuts.push([best[j].from, j, best[j].lines]);
  cuts.reverse();
  return cuts.map(([i, j]) => {
    const page = [];
    for (let k = i; k < j; k += 1) {
      if (k > i && blocks[k].gap && page.length && page[page.length - 1] !== '') page.push('');
      page.push(...blocks[k].lines);
    }
    while (page.length && page[0] === '') page.shift();
    while (page.length && page[page.length - 1] === '') page.pop();
    return page.join('\n');
  });
}

function nsisEscape(text) {
  return String(text)
    .replace(/\$/g, '$$$$')
    .replace(/"/g, '$\\"')
    .replace(/\r?\n/g, '$\\r$\\n');
}

export {
  LINES_PER_PAGE, MAX_UNITS, ZH_DICT, tokenize, textWidth, wrapTokens, wrapLine, normalize, paginate,
};

function generate() {
  // Keep the version shown in the license in sync with tauri.conf.json.
  const tauriConf = JSON.parse(readFileSync(join(dir, '..', 'tauri.conf.json'), 'utf8'));
  const version = String(tauriConf.version || '').trim();
  let zhSource = normalize(readFileSync(join(dir, 'LICENSE.zh-CN.txt'), 'utf8'));
  let enSource = normalize(readFileSync(join(dir, 'LICENSE.en.txt'), 'utf8'));
  if (version) {
    zhSource = zhSource.replace(/^适用版本 Version：.*$/m, `适用版本 Version：${version}`);
    enSource = enSource.replace(/^Version: .*$/m, `Version: ${version}`);
  }
  const zhPages = paginate(zhSource);
  const enPages = paginate(enSource);

  const out = [];
  out.push('; Auto-generated by make-license-pages.mjs. Do not edit manually.');
  out.push('; Each license page has 12 fixed line slots rendered as separate non-selectable');
  out.push('; static labels (custom-pages.nsh) so line spacing and paragraph spacing are controlled.');
  out.push(`!define CJ_LICENSE_PAGES_ZH ${zhPages.length}`);
  out.push(`!define CJ_LICENSE_PAGES_EN ${enPages.length}`);
  out.push('');
  for (let i = 1; i <= LINES_PER_PAGE; i += 1) out.push(`Var CjLicLine${i}`);
  out.push('');
  for (const [lang, tag, pages] of [['ZH', 'LANG_SIMPCHINESE', zhPages], ['EN', 'LANG_ENGLISH', enPages]]) {
    pages.forEach((page, index) => {
      const lines = page.split('\n');
      if (lines.length > LINES_PER_PAGE) throw new Error(`license page ${lang}${index + 1} has ${lines.length} lines`);
      for (let i = 0; i < LINES_PER_PAGE; i += 1) {
        out.push(`LangString CJ_LICENSE_${lang}_${index + 1}_${i + 1} ${'$'}{${tag}} "${nsisEscape(lines[i] ?? '')}"`);
      }
    });
    out.push('');
  }
  const emitSetPage = (lang, pages) => {
    pages.forEach((_, index) => {
      const page = index + 1;
      if (index === 0) out.push(`    ${'$'}{If} $CjLicensePageIndex = ${page}`);
      else out.push(`    ${'$'}{ElseIf} $CjLicensePageIndex = ${page}`);
      for (let i = 1; i <= LINES_PER_PAGE; i += 1) {
        out.push(`      ${'$'}{NSD_SetText} $CjLicLine${i} "$(CJ_LICENSE_${lang}_${page}_${i})"`);
      }
    });
    if (pages.length) out.push('    ${EndIf}');
  };
  out.push('Function CjLicenseSetText');
  out.push('  ${If} $LANGUAGE == ${LANG_SIMPCHINESE}');
  emitSetPage('ZH', zhPages);
  out.push('  ${Else}');
  emitSetPage('EN', enPages);
  out.push('  ${EndIf}');
  out.push('FunctionEnd');
  out.push('');

  const bom = '\uFEFF';
  writeFileSync(join(dir, 'license-pages.nsh'), bom + out.join('\r\n') + '\r\n', 'utf8');

  const bilingual = [
    zhSource.trimEnd(),
    '',
    '================================================================',
    'English',
    '================================================================',
    '',
    enSource.trimEnd(),
    '',
  ].join('\r\n');
  writeFileSync(join(dir, 'LICENSE.txt'), bom + bilingual, 'utf8');

  const dump = process.argv.includes('--dump');
  if (dump) {
    for (const [lang, pages] of [['ZH', zhPages], ['EN', enPages]]) {
      pages.forEach((page, i) => {
        console.log(`\n===== ${lang} page ${i + 1}/${pages.length} (${page.split('\n').length} lines) =====`);
        page.split('\n').forEach(line => console.log(`[${String(textWidth(line)).padStart(4)}] ${line}`));
      });
    }
  }
  console.log(`license pages generated: zh=${zhPages.length}, en=${enPages.length}, LICENSE.txt bytes=${Buffer.byteLength(bom + bilingual)}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  generate();
}
