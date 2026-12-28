/**
 * 题面的行内排版：强调、行内代码、数学。
 *
 * 一次扫描处理四类标记：
 *
 *   `代码`         → <code class="inline-code">
 *   **加粗**        → <strong>
 *   $...$          → 数学块（内部再解析上下标与常见命令）
 *   Unicode 上下标   → 10⁹ / aᵢ 这类，拆成 <sup>/<sub>
 *
 * 为什么不用 KaTeX / MathJax：
 *
 *   1. 离线部署，一套 KaTeX 是 300 KB JS + 20 个字体文件
 *   2. **题库里的公式是 Unicode 写的**（`−10⁹ ≤ a, b ≤ 10⁹`），
 *      不是 LaTeX 源码 —— 引了渲染器也没东西可喂
 *   3. 需要的东西只有「上下标 + 数学字体」，为它引一个排版引擎不划算
 *
 * 所以这里做两件事：把已有的 Unicode 写法排得好看，
 * 同时支持 `$...$` 让以后想写 LaTeX 的题面也能用。
 *
 * 不拼 HTML 字符串，全部走 DOM API —— 题面来自管理员输入，
 * 走 innerHTML 等于开一个 XSS 口子。
 */

const TICK = String.fromCharCode(96);

/* KaTeX：本地打包（vendor/katex.js），不接 CDN。 */
let formulaModule;
function loadFormulaModule() {
  return formulaModule ??= import('../vendor/katex.js').catch(error => {
    formulaModule = null;
    throw error;
  });
}

/*
 * Unicode 上标 / 下标 → 普通字符。
 *
 * 只收数学里真会用的那些。`ⁿ` `ⁱ` 是字母，其余是数字和运算符。
 */
const SUP_MAP = {
  '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4',
  '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9',
  '⁺': '+', '⁻': '−', '⁼': '=', '⁽': '(', '⁾': ')',
  'ⁿ': 'n', 'ⁱ': 'i',
};

const SUB_MAP = {
  '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4',
  '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9',
  '₊': '+', '₋': '−', '₌': '=', '₍': '(', '₎': ')',
  'ₐ': 'a', 'ₑ': 'e', 'ₒ': 'o', 'ₓ': 'x',
  'ₕ': 'h', 'ₖ': 'k', 'ₗ': 'l', 'ₘ': 'm', 'ₙ': 'n',
  'ₚ': 'p', 'ₛ': 's', 'ₜ': 't',
};

const SUP_CHARS = Object.keys(SUP_MAP).join('');
const SUB_CHARS = Object.keys(SUB_MAP).join('');

/** 判断这个字符是不是 Unicode 上标/下标。 */
const isSup = (ch) => ch in SUP_MAP;
const isSub = (ch) => ch in SUB_MAP;

/**
 * 判断一段文字里有没有需要特殊排版的东西。
 *
 * 用来决定要不要走富文本路径 —— 纯文字直接 textContent 更快。
 */
export function hasInlineMd(text) {
  const raw = String(text ?? '');
  if (!raw) return false;
  if (/\*\*[^*\n]+\*\*/.test(raw)) return true;
  if (new RegExp(TICK + '[^' + TICK + '\\n]+' + TICK).test(raw)) return true;
  if (/\$[^$\n]+\$/.test(raw)) return true;
  return new RegExp('[' + SUP_CHARS + SUB_CHARS + ']').test(raw);
}

/* ---------------- 数学 ---------------- */

/*
 * LaTeX 命令 → Unicode。
 *
 * 只收题面里真会用到的：关系符、运算符、希腊字母。
 * 没收录的命令原样输出（带反斜杠），看着奇怪但不会丢内容 ——
 * 比默默吞掉好排查。
 */
const TEX_CMD = {
  le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠',
  times: '×', cdot: '·', div: '÷', pm: '±', mp: '∓',
  infty: '∞', sum: '∑', prod: '∏', int: '∫',
  to: '→', rightarrow: '→', gets: '←', leftarrow: '←',
  approx: '≈', equiv: '≡', sim: '∼', propto: '∝',
  in: '∈', notin: '∉', subset: '⊂', cup: '∪', cap: '∩',
  forall: '∀', exists: '∃', emptyset: '∅', varnothing: '∅',
  cdots: '⋯', ldots: '…', dots: '…',
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε',
  theta: 'θ', lambda: 'λ', mu: 'μ', pi: 'π', rho: 'ρ',
  sigma: 'σ', tau: 'τ', phi: 'φ', omega: 'ω', Delta: 'Δ', Sigma: 'Σ',
  mod: ' mod ', bmod: ' mod ', quad: ' ', qquad: '   ',
  left: '', right: '', displaystyle: '', text: '', mathrm: '',
};

/** 把 `\le` 这类命令换成字符；不认识的保留原样。 */
function expandTexCommands(s) {
  return s.replace(/\\([a-zA-Z]+)/g, (whole, name) => {
    if (Object.prototype.hasOwnProperty.call(TEX_CMD, name)) return TEX_CMD[name];
    return whole;
  });
}

/**
 * 解析一段数学内容，生成节点数组。
 *
 * 支持的语法：
 *   a^2  a^{n+1}   上标
 *   a_i  a_{i,j}   下标
 *   \le \times \alpha …  常见命令
 *   {}  分组
 *
 * 不支持分数、根号、矩阵 —— 题面里没有，实现了也只是放着。
 *
 * @param {string} src
 * @returns {Node[]}
 */
function appendMathInto(parent, src) {
  const text = expandTexCommands(String(src ?? ''));
  let buf = '';

  /*
   * 文本片段走 `appendWithScripts`，而不是直接塞一个文本节点 ——
   * 题库里的公式是 Unicode 写的（`10⁹`），不是 LaTeX 的 `10^9`，
   * 那份拆上下标的逻辑要复用，否则整段公式里的 `⁹` 还是小字形。
   */
  /*
   * 单字母变量排斜体。
   *
   * 这是「看着像公式」最关键的细节之一：数学排版里变量斜体、
   * 数字和函数名正体（`n` 斜、`10` 正、`log` 正）。
   * 只认**单个** ASCII 字母 —— 多字母的词（`mod`、`max`、
   * 中文）保持正体，否则整段会歪。
   */
  const italicVars = (s) => {
    let out = '';
    let i = 0;
    while (i < s.length) {
      const ch = s[i];
      const prev = i > 0 ? s[i - 1] : '';
      const next = i + 1 < s.length ? s[i + 1] : '';

      /* 前后都不是字母数字，说明这是个独立的单字母 */
      const standalone = /[A-Za-z]/.test(ch)
        && !/[A-Za-z0-9]/.test(prev)
        && !/[A-Za-z0-9]/.test(next);

      if (standalone) {
        out += '<i>' + ch + '</i>';
        i += 1;
        continue;
      }

      /* 连续的字母数字整块保留，原样输出 */
      let j = i;
      while (j < s.length && /[A-Za-z0-9]/.test(s[j])) j += 1;
      if (j > i) {
        out += s.slice(i, j);
        i = j;
        continue;
      }

      out += ch;
      i += 1;
    }
    return out;
  };

  const flush = () => {
    if (!buf) return;

    /*
     * 斜体用一段极小的 HTML 片段而不是再拆一遍节点 ——
     * 这里的内容已经过 `expandTexCommands`，只剩字母数字和符号，
     * 拼进去没有注入风险。
     */
    const marked = italicVars(buf);
    if (marked.includes('<i>')) {
      const parts = marked.split(/(<i>.*?<\/i>)/g);
      for (const p of parts) {
        if (!p) continue;
        if (p.startsWith('<i>')) {
          const it = document.createElement('i');
          it.textContent = p.slice(3, -4);
          parent.append(it);
        } else {
          appendWithScripts(parent, p);
        }
      }
    } else {
      appendWithScripts(parent, buf);
    }

    buf = '';
  };

  /** 从 at 开始读一个「操作数」：`{...}` 或单个字符。 */
  const readOperand = (at) => {
    if (text[at] === '{') {
      let depth = 1;
      let i = at + 1;
      while (i < text.length && depth > 0) {
        if (text[i] === '{') depth += 1;
        else if (text[i] === '}') depth -= 1;
        i += 1;
      }
      return { value: text.slice(at + 1, depth === 0 ? i - 1 : i), next: i };
    }
    return { value: text[at] ?? '', next: at + 1 };
  };

  let i = 0;
  while (i < text.length) {
    const ch = text[i];

    if (ch === '^' || ch === '_') {
      const { value, next } = readOperand(i + 1);
      flush();

      const tag = document.createElement(ch === '^' ? 'sup' : 'sub');
      /*
       * 上下标内部不再递归解析 —— 题面里的上下标内容都很短
       *（`10^9`、`a_i`、`a_{i,j}`），够用且不会绕进死循环。
       */
      tag.textContent = value;
      parent.append(tag);

      i = next;
      continue;
    }

    /* `{` 在非上下标上下文里当普通分组，直接吃掉括号 */
    if (ch === '{' || ch === '}') {
      i += 1;
      continue;
    }

    buf += ch;
    i += 1;
  }

  flush();
}

/**
 * 数学块。
 *
 * 用 `class="math"` 挂数学衬线字体 —— 这是视觉上「像公式」的关键，
 * 比把每个符号都换成特殊字符有效得多。
 */
function mathSpan(src) {
  const el = document.createElement('span');
  el.className = 'math';

  /*
   * `$...$` 里的内容交给 KaTeX 全量渲染 —— 分数、根号、矩阵、
   * 上下标、希腊字母、运算符都能认。
   *
   * `throwOnError: false`：遇到不认识的命令时 KaTeX 把它标红显示
   * 而不是抛错 —— 宁可让作者看到「这里写错了」，也别让整段题面消失。
   *
   * 安全：`trust` 默认 false，KaTeX 不会把题面里的 HTML 当标签执行。
   */
  el.textContent = String(src ?? '');
  loadFormulaModule().then(({ default: katex }) => {
    el.innerHTML = katex.renderToString(String(src ?? ''), {
      throwOnError: false,
      displayMode: false,
      /* 和正文一致，不搞独立颜色 —— 深色主题下默认黑字会看不见 */
      strict: 'ignore',
    });
  }).catch(() => {
    /* KaTeX 彻底解析不了（极少见）时退回轻量层，至少上下标还在 */
    el.replaceChildren();
    appendMathInto(el, src);
  });
  return el;
}

/* ---------------- 上下标 ---------------- */

/**
 * 把一段纯文字里的 Unicode 上下标拆成 `<sup>` / `<sub>`。
 *
 * `10⁹` 现在是「10」+ 上标字符 ⁹，字体里那个字形偏小、基线也不一定对，
 * 和后面的 `≤` 混在一起看着参差。拆成真正的上标标签，
 * 大小和位置就由 CSS 统一控制了。
 */
function appendWithScripts(parent, text) {
  let buf = '';
  let i = 0;

  const flush = () => {
    if (!buf) return;
    parent.append(document.createTextNode(buf));
    buf = '';
  };

  /**
   * 判断 at 处的 `_` / `^` 该不该当成上下标。
   *
   * 条件是「前面正好一个独立字母」：
   *   `|a_i|`  → a 前面是 `|`，满足 → 下标
   *   `max_len` → x 前面是 a（字母），不满足 → 保持原样
   *
   * 不这么卡的话，`max_len`、`user_id` 这些标识符会被拆成下标，
   * 而它们本来就是要原样显示的。
   */
  const isScriptMark = (at) => {
    if (text[at] !== '_' && text[at] !== '^') return false;
    const prev = text[at - 1];
    const prev2 = text[at - 2];
    if (!prev || !/[A-Za-z0-9)\]]/.test(prev)) return false;
    if (prev2 && /[A-Za-z0-9_]/.test(prev2)) return false;
    /* 后面得真有东西 */
    return at + 1 < text.length;
  };

  /** 读一个脚本内容：`{...}` 或单字符。 */
  const readScript = (at) => {
    if (text[at] === '{') {
      const end = text.indexOf('}', at + 1);
      if (end > at) return { value: text.slice(at + 1, end), next: end + 1 };
    }
    return { value: text[at] ?? '', next: at + 1 };
  };

  while (i < text.length) {
    const ch = text[i];

    if (isScriptMark(i)) {
      const { value, next } = readScript(i + 1);
      flush();

      const tag = document.createElement(ch === '^' ? 'sup' : 'sub');
      tag.textContent = value;
      parent.append(tag);

      i = next;
      continue;
    }

    if (isSup(ch) || isSub(ch)) {
      const sup = isSup(ch);
      const map = sup ? SUP_MAP : SUB_MAP;
      const check = sup ? isSup : isSub;

      /* 连续同类字符合成一个标签：`⁵⁰` 是一个上标，不是两个 */
      let body = '';
      while (i < text.length && check(text[i])) {
        body += map[text[i]];
        i += 1;
      }

      flush();
      const tag = document.createElement(sup ? 'sup' : 'sub');
      tag.textContent = body;
      parent.append(tag);
      continue;
    }

    buf += ch;
    i += 1;
  }

  flush();
}

/* ---------------- 主入口 ---------------- */

/** 一次扫描用的总正则，四种标记按出现顺序匹配。 */
const TOKEN = new RegExp(
  '\\*\\*([^*\\n]+)\\*\\*'                                  // **加粗**
  + '|' + TICK + '([^' + TICK + '\\n]+)' + TICK             // `代码`
  + '|\\$([^$\\n]+)\\$',                                    // $数学$
  'g',
);

/**
 * 把带标记的文本渲染进一个容器。
 *
 * @param {HTMLElement|null} el 目标容器（会被清空）
 * @param {string} text 原始文本
 */
export function richTextInto(el, text) {
  if (!el) return;

  const raw = String(text ?? '');
  el.replaceChildren();

  let last = 0;
  let m;
  TOKEN.lastIndex = 0;

  while ((m = TOKEN.exec(raw)) !== null) {
    if (m.index > last) appendWithScripts(el, raw.slice(last, m.index));

    if (m[1] !== undefined) {
      const strong = document.createElement('strong');
      /* 加粗内容里也可能有上下标，比如 `**a_i 必须为正**` */
      appendWithScripts(strong, m[1]);
      el.append(strong);
    } else if (m[2] !== undefined) {
      const code = document.createElement('code');
      code.className = 'inline-code';
      /* 代码里的内容原样输出 —— 上下标在代码里是普通字符 */
      code.textContent = m[2];
      el.append(code);
    } else {
      el.append(mathSpan(m[3]));
    }

    last = m.index + m[0].length;
  }

  if (last < raw.length) appendWithScripts(el, raw.slice(last));
}

/**
 * 整段当公式渲染。
 *
 * 给「数据范围」用的 —— 那一行本来就全是公式，
 * 没必要要求作者写 `$...$` 把整段包起来。
 *
 * **注意：这里不走 KaTeX。** 数据范围是 Unicode 写的（`−10⁹ ≤ a, b ≤ 10⁹`），
 * 不是 LaTeX 源码 —— KaTeX 认 `-` 不认 `−`、认 `\le` 不认 `≤`，
 * 硬塞给它会把一堆 Unicode 符号标红。轻量层正是为这种写法准备的。
 */
export function mathInto(el, text) {
  if (!el) return;
  el.replaceChildren();
  appendMathInto(el, String(text ?? ''));
}
