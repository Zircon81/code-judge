/**
 * 给 190 道题生成三级提示。
 *
 * 现状：每题只有一条 `hint`，而且写得很「直给」——
 * b01「两数之和」的提示是「Python 的整数没有溢出问题，直接相加即可」，
 * 学生看一眼就知道该写什么，等于没有思考空间；
 * 而真正该卡一下的地方（输入什么形状、输出格式有没有要求）它一个字没提。
 *
 * 三级设计：
 *
 *   L1 观察   这题要解决什么、输入输出分别是什么形状 —— 不给方法
 *   L2 思路   用什么手段（保留原 hint，它本来就是这一层）
 *   L3 关键   完整思路 + 复杂度（取自标程里的 idea）
 *
 * 生成方式是**推导**而不是重写：L1 从 description / inputFormat / limits 拼，
 * L3 从 solutions.json 的 idea / complexity 取。
 * 这样 190 道题一次性都有三级，且不会凭空编造题目里没有的信息。
 *
 * 用法：node tools/gen-hints.js [--dry]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HINT_OVERRIDES, L3_OVERRIDES } from './hint-overrides.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const Q_FILE = path.join(ROOT, 'data', 'questions.json');
const S_FILE = path.join(ROOT, 'data', 'solutions.json');
const T_FILE = path.join(ROOT, 'public', 'data', 'topics.json');

const dry = process.argv.includes('--dry');

const bank = JSON.parse(fs.readFileSync(Q_FILE, 'utf8'));
const list = Array.isArray(bank) ? bank : bank.questions;
const solutions = JSON.parse(fs.readFileSync(S_FILE, 'utf8'));

const topicsRaw = JSON.parse(fs.readFileSync(T_FILE, 'utf8'));
const topics = Array.isArray(topicsRaw) ? topicsRaw : topicsRaw.topics;
const topicName = new Map(topics.map(t => [t.key, t.name]));

/** 取第一句，太长就截断。 */
function firstSentence(text, maxLen = 52) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  const cut = s.split(/[。；;]/)[0];
  return cut.length > maxLen ? cut.slice(0, maxLen) + '…' : cut;
}

/**
 * L1：引导观察，不给方法。
 *
 * 刻意不写「用什么算法」—— 那是 L2 的事。
 * 这一级只回答「我要从什么算出什么」。
 */
function buildL1(q) {
  const chapter = q.chapter || topicName.get(q.topic) || q.topic || '';
  const input = firstSentence(q.inputFormat, 40);
  const output = firstSentence(q.outputFormat, 40);

  const parts = [];
  if (chapter) parts.push(`这题属于「${chapter}」。`);
  /* 每条都带句号 —— 拼起来才不会变成「…用空格分隔 要输出的是…」 */
  if (input) parts.push(`输入是${input}。`);
  if (output) parts.push(`要输出的是${output}。`);

  /*
   * 数据规模只在它真会影响写法时才提。
   *
   * 判据是「**规模变量**的上限够大」，不是「出现了一个大数」：
   *
   *   -10⁹ ≤ a, b ≤ 10⁹        → 这是数值范围，不影响复杂度，不该提
   *   n ≤ 2×10⁵                  → 数组长度，O(n²) 会超时，该提
   *
   * 第一版用 `/10[⁵-⁹]/` 匹配，结果「两数之和」也被安上了
   * 「数据规模不小，先估一下复杂度」—— 那道题是 O(1) 的。
   */
  const lim = String(q.limits || '');
  const scaleMatch = lim.match(/(?:^|[^\w])[nNmMkK]\s*[≤<]\s*([\d.]+)\s*[×x*]?\s*10\s*[⁴-⁹]/);
  if (scaleMatch) {
    parts.push('数据规模不小，写完先估一下复杂度。');
  }

  return parts.join(' ');
}

/**
 * L3：完整思路 + 复杂度。
 *
 * 取标程里的 `idea`（出题人写的解法说明），再补复杂度。
 * 这一级本来就应该接近答案 —— 学生点开第三级，是想确认自己想对了没有。
 */
function buildL3(q) {
  const sol = solutions[q.id];
  if (!sol) return '';

  let idea = '';
  let complexity = '';

  for (const lang of ['python', 'c', 'cpp']) {
    const s = sol[lang];
    if (!s) continue;
    if (!idea && s.idea) idea = String(s.idea).trim();
    if (!complexity && s.complexity) complexity = String(s.complexity).trim();
  }

  const parts = [];
  if (idea) parts.push(idea);
  if (complexity) parts.push(`复杂度 ${complexity}。`);

  return parts.join(' ');
}

/**
 * 手工补的第三级。
 *
 * 只有「标程没写 idea」且「hint 是单段」的题会落到这里 —— 目前就一道。
 * 放在脚本里而不是直接改 JSON，是为了让 `node tools/gen-hints.js`
 * 重跑时能复现同样的结果。
 */
const MANUAL_L3 = {
  ds06: '以 `strs[0]` 作为答案候选，每遇到一个串就把它截断到「第一个不同字符」之前。'
    + '公共前缀只可能越缩越短，不会变长，所以全部比完剩下的就是答案。'
    + '复杂度 O(n·L)，L 是当前前缀长度。'
    + '注意一个串是另一个串的前缀时（如 `ab` 与 `abc`），要返回短的那个。',
};

/* ---------------- 分语言 ---------------- */

const LANGS = ['python', 'c', 'cpp'];

/**
 * 把「可能带分语言覆盖」的字段整理成 { python, c, cpp }。
 *
 * 规则：
 *   1. 有覆盖就给覆盖
 *   2. 没覆盖的语言回退到 python（那是最完整的一份）
 *   3. 全空返回 null，由调用方决定怎么兜底
 *
 * @param {string} base 通用文案
 * @param {object|null} override 形如 { python: '...', c: '...' }
 */
function perLang(base, override) {
  const text = String(base || '').trim();
  if (!override) {
    /* 没有覆盖：三种语言用同一句 */
    return text ? { python: text, c: text, cpp: text } : null;
  }

  const out = {};
  for (const lang of LANGS) {
    out[lang] = String(override[lang] || override.python || text || '').trim();
  }
  return LANGS.some(l => out[l]) ? out : null;
}

/* ---------------- 生成 ---------------- */

let changed = 0;
const stats = { l1: 0, l2: 0, l3: 0 };
const missing = [];
/* 记录哪些题真的分语言了，便于核对工作量 */
const split = [];

for (const q of list) {
  const ov = HINT_OVERRIDES[q.id] || {};
  const ov3 = L3_OVERRIDES[q.id] || {};

  const hints = {
    /* L1 是「输入输出什么形状」，和语言无关，保持一个字符串 */
    l1: buildL1(q),
    /* L2 = 原 hint，有覆盖时按语言分开 */
    l2: perLang(q.hint, ov.l2),
    /* L3 = 标程 idea，同样按语言分开 */
    l3: perLang(buildL3(q), ov3),
  };

  /* 注意 `{}` 是真值 —— 判「有没有覆盖」要看键，不能直接判对象 */
  if (ov.l2 || Object.keys(ov3).length) split.push(q.id);

  if (hints.l1) stats.l1 += 1;
  if (hints.l2) stats.l2 += 1;
  if (hints.l3) stats.l3 += 1;

  /*
   * 少数题（6 道）在标程里没有 idea —— 它们的 hint 本身就是长文，
   * 分了好几段、写满易错点，实际上已经是 L3 的内容。
   *
   * 对这几种题的规则：
   *   L2 取 hint 的第一段（方法）
   *   L3 取完整 hint（方法 + 易错点）
   *
   * 否则就得凭空编一段，而那正是「提示过期」的来源。
   */
  if (!hints.l3 && hints.l2) {
    const blocks = String(q.hint).split(/\n\s*\n/).map(s => s.trim()).filter(Boolean);
    if (blocks.length > 1) {
      /* 这几道题的 hint 是长文，三种语言通用（讲的是算法不是语法） */
      const first = blocks[0];
      const whole = blocks.join('\n\n');
      hints.l2 = { python: first, c: first, cpp: first };
      hints.l3 = { python: whole, c: whole, cpp: whole };
    }
  }

  /* 兜底：个别题既没有 idea、hint 又是单段，只能手工补一条 */
  if (!hints.l3 && MANUAL_L3[q.id]) {
    const t = MANUAL_L3[q.id];
    hints.l3 = { python: t, c: t, cpp: t };
  }

  /* 三级都有内容才写入，避免前端出现空级别 */
  if (hints.l1 && hints.l2 && hints.l3) {
    q.hints = hints;
    changed += 1;
  } else {
    missing.push(q.id);
  }
}

console.log(`  共 ${list.length} 题，写入 hints 的 ${changed} 题`);
console.log(`  L1 ${stats.l1} · L2 ${stats.l2} · L3 ${stats.l3}`);
console.log(`  分语言覆盖的 ${split.length} 题：${split.join(', ')}`);
if (missing.length) console.log(`  缺级的 ${missing.length} 题：${missing.slice(0, 8).join(', ')}`);

if (!dry) {
  fs.writeFileSync(Q_FILE, JSON.stringify(bank, null, 2) + '\n', 'utf8');
  console.log('  已写回 data/questions.json');
} else {
  console.log('  --dry 模式，未写入');
}
