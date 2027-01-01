import { PROXY_PREFIX } from './config.js';

/**
 * 对话回答中的代码块增强：
 *   · 把 Markdown 渲染出的 <pre><code> 升级为只读代码编辑器（复用本地打包的 CodeMirror 6）；
 *   · 顶部工具栏显示语言与「复制」按钮，主体带行号、等宽字体与语法着色，与站点编辑器同一套配色；
 *   · 语言包不可用或加载失败时自动保留带工具栏的纯文本代码块，不影响阅读与复制。
 */

let corePromise = null;
function loadCore() {
  if (corePromise) return corePromise;
  corePromise = import(PROXY_PREFIX + '/vendor/codemirror.js').catch(error => {
    corePromise = null;
    throw error;
  });
  return corePromise;
}

const LANG_ALIAS = {
  'c++': 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp', hxx: 'cpp',
  py: 'python', python3: 'python', js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
  ts: 'typescript', tsx: 'typescript', sh: 'bash', shell: 'bash', zsh: 'bash', console: 'bash',
  'c#': 'csharp', cs: 'csharp', jsonc: 'json', yml: 'yaml', html5: 'html', xhtml: 'html', svg: 'html',
  md: 'markdown', text: 'text', plaintext: 'text', plain: 'text', txt: 'text',
};
const LANG_LABELS = {
  cpp: 'C++', c: 'C', python: 'Python', java: 'Java', javascript: 'JavaScript', typescript: 'TypeScript',
  sql: 'SQL', html: 'HTML', css: 'CSS', json: 'JSON', yaml: 'YAML', bash: 'Bash', csharp: 'C#',
  go: 'Go', rust: 'Rust', kotlin: 'Kotlin', swift: 'Swift', php: 'PHP', ruby: 'Ruby', markdown: 'Markdown',
  text: '纯文本',
};

function normalizeLang(raw) {
  const key = String(raw || '').trim().toLowerCase().split(/[\s,]+/)[0] || '';
  return LANG_ALIAS[key] || key;
}

function languageLabel(lang) {
  return LANG_LABELS[lang] || (lang ? lang.toUpperCase() : '代码');
}

/* ---------------- 语法着色（沿用 editor.css 的 .cm-tok-* 配色） ---------------- */

const C_KEYWORDS = 'auto|bool|break|case|catch|char|class|const|constexpr|continue|default|delete|do|double|else|enum|explicit|export|extern|false|float|for|friend|goto|if|inline|int|long|mutable|namespace|new|noexcept|nullptr|operator|private|protected|public|register|return|short|signed|sizeof|static|struct|switch|template|this|throw|true|try|typedef|typename|union|unsigned|using|virtual|void|volatile|while';
const C_BUILTINS = 'std|string|vector|queue|stack|deque|map|set|multiset|unordered_set|unordered_map|pair|tuple|array|list|priority_queue|cout|cin|cerr|endl|printf|scanf|malloc|free|memcpy|memset|strlen|strcmp|main|size_t|int64_t|uint64_t';

const RULES = {
  python: [
    { re: /#[^\n]*/g, cls: 'cm-tok-comment' },
    { re: /(?:[rRbBuUfF]{0,2})(?:"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')/g, cls: 'cm-tok-string' },
    { re: /^\s*@[\w.]+/gm, cls: 'cm-tok-meta' },
    { re: /\b(?:def|class|return|if|elif|else|for|while|break|continue|import|from|as|try|except|finally|with|lambda|global|nonlocal|pass|raise|yield|assert|del|in|is|not|and|or|None|True|False|async|await|match|case)\b/g, cls: 'cm-tok-keyword' },
    { re: /\b(?:print|input|range|len|int|str|float|bool|list|dict|set|tuple|map|filter|sum|min|max|abs|sorted|enumerate|zip|open|format|isinstance|super|self|type|object|Exception)\b/g, cls: 'cm-tok-builtin' },
    { re: /\b(?:0[xX][0-9a-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\b/g, cls: 'cm-tok-number' },
  ],
  c: [
    { re: /\/\/[^\n]*|\/\*[\s\S]*?\*\//g, cls: 'cm-tok-comment' },
    { re: /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, cls: 'cm-tok-string' },
    { re: /^\s*#\s*\w+/gm, cls: 'cm-tok-meta' },
    { re: new RegExp('\\b(?:' + C_KEYWORDS + ')\\b', 'g'), cls: 'cm-tok-keyword' },
    { re: new RegExp('\\b(?:' + C_BUILTINS + ')\\b', 'g'), cls: 'cm-tok-builtin' },
    { re: /\b(?:0[xX][0-9a-fA-F]+|\d+(?:\.\d+)?[fFlLuU]*)\b/g, cls: 'cm-tok-number' },
  ],
  javascript: [
    { re: /\/\/[^\n]*|\/\*[\s\S]*?\*\//g, cls: 'cm-tok-comment' },
    { re: /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`/g, cls: 'cm-tok-string' },
    { re: /\b(?:const|let|var|function|return|if|else|for|while|do|switch|case|break|continue|new|class|extends|super|this|typeof|instanceof|in|of|try|catch|finally|throw|async|await|yield|import|export|from|as|default|null|undefined|true|false|void|delete|static|get|set)\b/g, cls: 'cm-tok-keyword' },
    { re: /\b(?:console|document|window|Math|JSON|Object|Array|String|Number|Boolean|Promise|Map|Set|Date|RegExp|Error|parseInt|parseFloat|setTimeout|setInterval|fetch|require|module|exports|process|globalThis)\b/g, cls: 'cm-tok-builtin' },
    { re: /\b\d+(?:\.\d+)?\b/g, cls: 'cm-tok-number' },
  ],
  sql: [
    { re: /--[^\n]*|\/\*[\s\S]*?\*\//g, cls: 'cm-tok-comment' },
    { re: /'(?:''|[^'])*'|"(?:""|[^"])*"/g, cls: 'cm-tok-string' },
    { re: /\b(?:SELECT|FROM|WHERE|JOIN|LEFT|RIGHT|INNER|OUTER|CROSS|ON|GROUP|BY|ORDER|HAVING|LIMIT|OFFSET|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|TABLE|ALTER|DROP|INDEX|VIEW|AS|AND|OR|NOT|NULL|IS|IN|LIKE|BETWEEN|DISTINCT|UNION|ALL|CASE|WHEN|THEN|ELSE|END|PRIMARY|KEY|FOREIGN|REFERENCES|DEFAULT|EXISTS|ASC|DESC)\b/gi, cls: 'cm-tok-keyword' },
    { re: /\b(?:COUNT|SUM|AVG|MIN|MAX|COALESCE|IFNULL|NOW|DATE_FORMAT|INT|INTEGER|BIGINT|VARCHAR|CHAR|TEXT|DATE|DATETIME|TIMESTAMP|DECIMAL|FLOAT|DOUBLE|BOOLEAN)\b/gi, cls: 'cm-tok-builtin' },
    { re: /\b\d+(?:\.\d+)?\b/g, cls: 'cm-tok-number' },
  ],
  html: [
    { re: /<!--[\s\S]*?-->/g, cls: 'cm-tok-comment' },
    { re: /<\/?[A-Za-z][\w:-]*/g, cls: 'cm-tok-keyword' },
    { re: /\b[\w:-]+(?=\s*=)/g, cls: 'cm-tok-builtin' },
    { re: /"[^"\n]*"|'[^'\n]*'/g, cls: 'cm-tok-string' },
  ],
  css: [
    { re: /\/\*[\s\S]*?\*\//g, cls: 'cm-tok-comment' },
    { re: /"[^"\n]*"|'[^'\n]*'/g, cls: 'cm-tok-string' },
    { re: /[a-z-]+(?=\s*:)/g, cls: 'cm-tok-builtin' },
    { re: /#[\da-fA-F]{3,8}\b/g, cls: 'cm-tok-number' },
    { re: /\b\d+(?:\.\d+)?(?:px|em|rem|%|vh|vw|s|ms|deg|fr)?\b/g, cls: 'cm-tok-number' },
  ],
  json: [
    { re: /"(?:\\.|[^"\\])*"(?=\s*:)/g, cls: 'cm-tok-builtin' },
    { re: /"(?:\\.|[^"\\])*"/g, cls: 'cm-tok-string' },
    { re: /\b(?:true|false|null)\b/g, cls: 'cm-tok-keyword' },
    { re: /-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/g, cls: 'cm-tok-number' },
  ],
  bash: [
    { re: /#[^\n]*/g, cls: 'cm-tok-comment' },
    { re: /"(?:\\.|[^"\\])*"|'[^']*'/g, cls: 'cm-tok-string' },
    { re: /\$\w+|\$\{[^}]+\}/g, cls: 'cm-tok-meta' },
    { re: /\b(?:if|then|else|elif|fi|for|while|do|done|case|esac|function|in|return|export|local|echo|cd|ls|cat|grep|sed|awk|curl|wget|sudo|chmod|mkdir|rm|cp|mv|git|npm|node|python|pip|apt|yum)\b/g, cls: 'cm-tok-keyword' },
    { re: /\b\d+(?:\.\d+)?\b/g, cls: 'cm-tok-number' },
  ],
};
RULES.cpp = RULES.c;
RULES.java = RULES.c;
RULES.csharp = RULES.c;
RULES.go = RULES.c;
RULES.rust = RULES.c;
RULES.kotlin = RULES.c;
RULES.swift = RULES.c;
RULES.typescript = RULES.javascript;
RULES.yaml = RULES.python;
RULES.markdown = RULES.python;
RULES.generic = [
  { re: /\/\/[^\n]*|\/\*[\s\S]*?\*\/|#[^\n]*/g, cls: 'cm-tok-comment' },
  { re: /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, cls: 'cm-tok-string' },
  { re: new RegExp('\\b(?:' + C_KEYWORDS + ')\\b', 'g'), cls: 'cm-tok-keyword' },
  { re: /\b\d+(?:\.\d+)?\b/g, cls: 'cm-tok-number' },
];
RULES.text = [];

function highlightPlugin(cm$, lang) {
  const rules = RULES[lang] || RULES.generic;
  if (!rules.length) return [];
  return [cm$.ViewPlugin.fromClass(class {
    constructor(view) {
      this.decorations = this.build(view);
    }
    update(update) {
      if (update.docChanged || update.viewportChanged) this.decorations = this.build(update.view);
    }
    build(view) {
      const builder = [];
      for (const { from, to } of view.visibleRanges) {
        const text = view.state.doc.sliceString(from, to);
        for (const rule of rules) {
          rule.re.lastIndex = 0;
          let match;
          while ((match = rule.re.exec(text)) !== null) {
            if (!match[0].length) { rule.re.lastIndex += 1; continue; }
            builder.push(
              cm$.Decoration.mark({ class: rule.cls }).range(from + match.index, from + match.index + match[0].length)
            );
          }
        }
      }
      builder.sort((a, b) => a.from - b.from || a.to - b.to);
      return cm$.Decoration.set(builder, true);
    }
  }, { decorations: view => view.decorations })];
}

function viewerTheme(cm$) {
  return cm$.EditorView.theme({
    '&': {
      backgroundColor: 'transparent',
      color: 'var(--ai-code-fg, #dbe6f5)',
      fontSize: '13px',
    },
    '.cm-content': {
      fontFamily: 'ui-monospace, Consolas, "Liberation Mono", "JetBrains Mono", monospace',
      padding: '12px 0',
      caretColor: 'transparent',
    },
    '.cm-scroller': {
      fontFamily: 'inherit',
      lineHeight: '1.65',
      overflow: 'auto',
    },
    '.cm-gutters': {
      backgroundColor: 'transparent',
      color: 'var(--ai-code-gutter, #5f7698)',
      border: 'none',
      borderRight: '1px solid var(--ai-code-line, #22324c)',
      paddingRight: '4px',
      userSelect: 'none',
    },
    '.cm-lineNumbers .cm-gutterElement': {
      padding: '0 10px 0 14px',
      minWidth: '28px',
    },
    '.cm-line': {
      padding: '0 16px 0 12px',
    },
    '.cm-activeLine': { backgroundColor: 'transparent' },
    '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--ai-code-gutter, #5f7698)' },
    '.cm-selectionBackground': { backgroundColor: 'rgba(77, 139, 245, .25)' },
    '&.cm-focused': { outline: 'none' },
  }, { dark: true });
}

function createViewer(cm$, raw, lang, parent) {
  const extensions = [
    cm$.lineNumbers(),
    cm$.EditorState.readOnly.of(true),
    cm$.EditorView.editable.of(false),
    cm$.EditorView.contentAttributes.of({ tabindex: '0', 'aria-label': languageLabel(lang) + ' 代码' }),
    viewerTheme(cm$),
    ...highlightPlugin(cm$, lang),
  ];
  return new cm$.EditorView({
    state: cm$.EditorState.create({ doc: raw, extensions }),
    parent,
  });
}

/* ---------------- 复制 ---------------- */

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.append(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

/* ---------------- 构建与升级 ---------------- */

function buildBlock(raw, lang) {
  const wrapper = document.createElement('div');
  wrapper.className = 'ai-code';
  wrapper.dataset.lang = lang || 'text';
  const bar = document.createElement('div');
  bar.className = 'ai-code-bar';
  const label = document.createElement('span');
  label.className = 'ai-code-lang';
  label.textContent = languageLabel(lang);
  const actions = document.createElement('div');
  actions.className = 'ai-code-actions';
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = 'ai-code-copy';
  copy.textContent = '复制';
  copy.setAttribute('aria-label', '复制代码');
  copy.onclick = async () => {
    if (copy.dataset.busy === '1') return;
    copy.dataset.busy = '1';
    const ok = await copyText(raw);
    copy.textContent = ok ? '已复制' : '复制失败';
    copy.classList.toggle('is-done', ok);
    setTimeout(() => {
      copy.textContent = '复制';
      copy.classList.remove('is-done');
      copy.dataset.busy = '';
    }, 1600);
  };
  actions.append(copy);
  bar.append(label, actions);
  const body = document.createElement('div');
  body.className = 'ai-code-body';
  const pre = document.createElement('pre');
  pre.className = 'ai-code-fallback';
  const code = document.createElement('code');
  code.textContent = raw;
  pre.append(code);
  body.append(pre);
  wrapper.append(bar, body);
  return wrapper;
}

/**
 * 把容器内 Markdown 代码块升级为只读代码编辑器。
 * 可重复调用：已升级的代码块会被跳过。
 */
export async function enhanceCodeBlocks(container) {
  if (!container) return;
  const blocks = [...container.querySelectorAll('pre > code')]
    .filter(code => !code.closest('.ai-code'));
  if (!blocks.length) return;
  const entries = [];
  for (const code of blocks) {
    const pre = code.parentElement;
    if (!pre || pre.closest('.ai-code')) continue;
    const raw = code.textContent.replace(/\n$/, '');
    if (!raw.trim()) continue;
    const langClass = [...code.classList].find(name => name.startsWith('language-'));
    const lang = normalizeLang(langClass ? langClass.slice(9) : (pre.dataset.lang || ''));
    const wrapper = buildBlock(raw, lang);
    pre.replaceWith(wrapper);
    entries.push({ wrapper, raw, lang });
  }
  if (!entries.length) return;
  let cm$ = null;
  try {
    cm$ = await loadCore();
  } catch {
    return; // 保留带工具栏与复制按钮的纯文本回退
  }
  for (const entry of entries) {
    if (!entry.wrapper.isConnected) continue;
    const body = entry.wrapper.querySelector('.ai-code-body');
    if (!body) continue;
    try {
      createViewer(cm$, entry.raw, entry.lang, body);
      body.querySelector('.ai-code-fallback')?.remove();
      entry.wrapper.classList.add('is-editor');
    } catch (error) {
      console.warn('[ai-code] 代码块渲染失败，保留纯文本：', error);
    }
  }
}
