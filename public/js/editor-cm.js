/**
 * CodeMirror 6 适配层。
 *
 * 用的是**本地打包产物**（public/vendor/codemirror.js，由 npm run build:cm 生成），
 * 不是 CDN 上的散装子包。原因见 vendor/codemirror-entry.js 的注释：
 * 散装加载会让每个子包各带一份 @codemirror/state / language，
 * 类标识对不上，语法树永远是空的 —— 高亮和折叠装得上但不生效，且不报错。
 *
 * 打包后额外的好处：完全不依赖外网，断网教室也能编辑。
 *
 * 与 editor.js 的 createEditor 保持同一套接口，main.js 不需要区分。
 * 拿不到产物时返回 null，调用方回退到 textarea 编辑器。
 */

import { PROXY_PREFIX } from './config.js';

const VENDOR_URL = PROXY_PREFIX + '/vendor/codemirror.js';

let coreCache = null;
let coreError = null;

/** 加载打包好的 CodeMirror。只加载一次。 */
async function loadCore() {
  if (coreCache) return coreCache;
  if (coreError) throw coreError;

  try {
    coreCache = await import(VENDOR_URL);
    return coreCache;
  } catch (err) {
    coreError = err;
    throw err;
  }
}

/** 语言 id → 语言包模块名，用于取 LANG_FACTORY。 */
const LANG_KEY = { python: 'python', c: 'c', cpp: 'cpp' };

/**
 * 建一个 CodeMirror 编辑器。
 *
 * @param {{mount: HTMLElement, onChange?: Function, onSave?: Function,
 *          onCursor?: Function, language?: string, fontSize?: number}} opts
 * @returns {Promise<object|null>} 拿不到产物时返回 null
 */
export async function createCodeMirrorEditor(opts = {}) {
  const {
    mount,
    onChange = () => {},
    onSave = () => {},
    onCursor = () => {},
    language = 'python',
    fontSize = 14,
  } = opts;

  let cm$ = null;
  try {
    cm$ = await loadCore();
  } catch (err) {
    console.warn('[editor] 本地 CodeMirror 产物加载失败，使用内置编辑器：', err);
    return null;
  }

  const {
    EditorState, EditorView, keymap, lineNumbers, highlightActiveLine,
    highlightActiveLineGutter, drawSelection, dropCursor, Decoration,
    history, defaultKeymap, historyKeymap, undo, redo,
    indentWithTab,
    syntaxHighlighting, defaultHighlightStyle, indentOnInput, indentUnit,
    bracketMatching, foldGutter, foldKeymap, codeFolding,
    autocompletion, completionKeymap, closeBrackets, closeBracketsKeymap,
    startCompletion, closeCompletion, LANG_FACTORY,
  } = cm$;

  let changeHandler = onChange;
  let saveHandler = onSave;
  let errorLine = 0;
  let currentLang = language;

  let editorView = null;   // 先声明，new EditorView 之后再赋值

  /* ---------------- 行级操作 ---------------- */

  /** 选区覆盖的完整行号范围（1 起）。 */
  function selectedLineRange(v) {
    const doc = v.state.doc;
    const sel = v.state.selection.main;
    return { fromLine: doc.lineAt(sel.from).number, toLine: doc.lineAt(sel.to).number, doc };
  }

  /** Ctrl+D：把当前行（或选中整段）复制一份接在后面。 */
  function duplicateLines(v) {
    const { fromLine, toLine, doc } = selectedLineRange(v);
    const block = doc.sliceString(doc.line(fromLine).from, doc.line(toLine).to);
    const insertAt = doc.line(toLine).to;

    v.dispatch({
      changes: { from: insertAt, insert: '\n' + block },
      selection: { anchor: insertAt + 1 + block.length },
      scrollIntoView: true,
    });
    return true;
  }

  /** Alt+↑/↓：整行（或选中段）与相邻行交换。到顶/到底不动。 */
  function moveLines(v, dir) {
    const { fromLine, toLine, doc } = selectedLineRange(v);

    if (dir < 0) {
      if (fromLine === 1) return true;
      const prev = doc.line(fromLine - 1);
      const block = doc.sliceString(doc.line(fromLine).from, doc.line(toLine).to);

      v.dispatch({
        changes: { from: prev.from, to: doc.line(toLine).to, insert: block + '\n' + prev.text },
        selection: { anchor: prev.from, head: prev.from + block.length },
        scrollIntoView: true,
      });
      return true;
    }

    if (toLine === doc.lines) return true;
    const next = doc.line(toLine + 1);
    const block = doc.sliceString(doc.line(fromLine).from, doc.line(toLine).to);
    const head = doc.line(fromLine).from;

    v.dispatch({
      changes: { from: head, to: next.to, insert: next.text + '\n' + block },
      selection: { anchor: head + next.text.length + 1 },
      scrollIntoView: true,
    });
    return true;
  }

  /* ---------------- 补齐各语言的关键字补全源 ---------------- */

  const KEYWORDS = {
    python: [
      'def', 'class', 'return', 'if', 'elif', 'else', 'for', 'while', 'break',
      'continue', 'import', 'from', 'as', 'try', 'except', 'finally', 'with',
      'lambda', 'global', 'nonlocal', 'pass', 'raise', 'yield', 'assert', 'del',
      'in', 'is', 'not', 'and', 'or', 'None', 'True', 'False', 'async', 'await',
      'print', 'input', 'range', 'len', 'int', 'str', 'float', 'list', 'dict',
      'set', 'tuple', 'map', 'sum', 'min', 'max', 'abs', 'sorted', 'enumerate',
      'zip', 'reversed', 'round', 'open', 'format', 'split', 'join', 'strip',
      'append', 'extend', 'insert', 'pop', 'remove', 'keys', 'values', 'items',
    ],
    c: [
      'int', 'long', 'short', 'char', 'float', 'double', 'void', 'unsigned',
      'signed', 'const', 'static', 'struct', 'union', 'enum', 'typedef',
      'return', 'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'default',
      'break', 'continue', 'sizeof', 'goto', 'extern', 'register', 'volatile',
      'printf', 'scanf', 'malloc', 'calloc', 'realloc', 'free', 'strlen',
      'strcpy', 'strcmp', 'memset', 'memcpy', 'NULL', 'main',
    ],
  };
  KEYWORDS.cpp = KEYWORDS.c.concat([
    'class', 'public', 'private', 'protected', 'namespace', 'using', 'template',
    'typename', 'virtual', 'override', 'new', 'delete', 'nullptr', 'true', 'false',
    'bool', 'auto', 'this', 'friend', 'operator', 'cout', 'cin', 'endl', 'std',
    'vector', 'string', 'map', 'set', 'pair', 'push_back', 'size', 'begin', 'end',
  ]);

  /**
   * 补全源：关键字 + 当前文档里出现过的标识符。
   *
   * 用官方的 autocompletion() 外壳，只提供候选来源。
   * 不用 completeFromList 是因为它对候选格式有额外要求；
   * 直接返回 { from, options } 最稳。
   */
  const completionSource = ctx => {
    const word = ctx.matchBefore(/[A-Za-z_]\w*/);
    if (!word) return null;
    if (word.from === word.to && !ctx.explicit) return null;

    const typed = ctx.state.sliceDoc(word.from, word.to).toLowerCase();
    const doc = ctx.state.doc.toString();
    const words = KEYWORDS[currentLang] || KEYWORDS.python;

    const options = [];
    for (const w of words) {
      if (w.toLowerCase().startsWith(typed)) options.push({ label: w, type: 'keyword' });
      if (options.length >= 30) break;
    }

    // 文档里出现过的标识符：学生给变量起的名字，打前几个字母也能补出来
    if (options.length < 40) {
      const seen = new Set();
      for (const m of doc.matchAll(/[A-Za-z_]\w{2,}/g)) {
        if (seen.size >= 50) break;
        const w = m[0];
        if (w.toLowerCase() === typed || seen.has(w)) continue;
        seen.add(w);
        if (w.toLowerCase().startsWith(typed)) options.push({ label: w, type: 'variable' });
      }
    }

    if (!options.length) return null;
    return { from: word.from, options };
  };

  /* ---------------- 键位 ---------------- */

  /*
   * 官方 keymap（defaultKeymap / historyKeymap / foldKeymap / completionKeymap）
   * 现在可以放心用了 —— 打包后它们和 EditorState 是同一份实现。
   *
   * 列表顺序就是优先级：自定义键位放前面，能覆盖官方里同名的。
   */
  const customKeymap = [
    { key: 'Mod-s', preventDefault: true, run: () => { saveHandler(); return true; } },
    { key: 'Mod-d', preventDefault: true, run: duplicateLines },
    { key: 'Alt-ArrowUp', preventDefault: true, run: v => moveLines(v, -1) },
    { key: 'Alt-ArrowDown', preventDefault: true, run: v => moveLines(v, 1) },
    // Ctrl+Space 在 Windows 上常被输入法占用，额外给一个 F1
    { key: 'F1', preventDefault: true, run: v => { startCompletion(v); return true; } },
  ];

  /* ---------------- 错误行标记 ---------------- */

  const errorLineField = cm$.StateField.define({
    create: () => Decoration.none,
    update(deco, tr) {
      if (!errorLine || errorLine > tr.state.doc.lines) return Decoration.none;
      const line = tr.state.doc.line(errorLine);
      return Decoration.set([Decoration.line({ class: 'cm-error-line' }).range(line.from)], true);
    },
  });

  /* ---------------- 主题 ---------------- */

  function theme(size) {
    return EditorView.theme({
      '&': {
        backgroundColor: 'transparent',
        color: '#dbe6f5',
        fontSize: size + 'px',
        height: '100%',
      },
      '.cm-content': {
        fontFamily: 'ui-monospace, Consolas, "Liberation Mono", monospace',
        padding: '12px 0',
        caretColor: '#7db1ff',
      },
      '.cm-scroller': { lineHeight: '1.6' },
      '.cm-gutters': {
        backgroundColor: '#152237',
        color: '#667e9f',
        border: 'none',
        borderRight: '1px solid #253651',
      },
      '.cm-activeLine': { backgroundColor: 'rgba(59, 130, 246, 0.10)' },
      '.cm-activeLineGutter': { backgroundColor: 'rgba(59, 130, 246, 0.14)', color: '#cfe0f7' },
      '.cm-cursor': { borderLeftColor: '#7db1ff' },
      '.cm-selectionBackground': { backgroundColor: 'rgba(77, 139, 245, 0.28)' },
      '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground': {
        backgroundColor: 'rgba(77, 139, 245, 0.34)',
      },
      '.cm-foldGutter span': { color: '#667e9f', cursor: 'pointer', fontSize: '11px' },
      '.cm-foldGutter span:hover': { color: '#7db1ff' },
      '.cm-tooltip-autocomplete': {
        backgroundColor: '#1b273d',
        border: '1px solid #2f405e',
        borderRadius: '6px',
      },
      '.cm-tooltip-autocomplete ul li[aria-selected]': {
        backgroundColor: '#2f405e',
        color: '#fff',
      },
    }, { dark: true });
  }

  /* ---------------- 兜底着色 ---------------- */

  /**
   * 正则着色插件。
   *
   * syntaxHighlighting(defaultHighlightStyle) 已经装上，但它依赖「视口装饰」，
   * 在某些布局下（编辑器高度由外层 flex 决定时）不会产生任何 span ——
   * 不报错、样式表里也有 ͼ 类，但 DOM 上一个 span 都没有。
   *
   * 这里补一层正则可视着色：官方那层生效时颜色更准（能区分字符串里的关键字），
   * 不生效时至少不会一片白。两层叠加不冲突，后者的 class 覆盖前者。
   */
  function simpleHighlight(getLang) {
    const RULES = {
      python: [
        { re: /#[^\n]*/g, cls: 'cm-tok-comment' },
        { re: /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, cls: 'cm-tok-string' },
        { re: /\b(?:def|class|return|if|elif|else|for|while|break|continue|import|from|as|try|except|finally|with|lambda|global|nonlocal|pass|raise|yield|assert|del|in|is|not|and|or|None|True|False|async|await)\b/g, cls: 'cm-tok-keyword' },
        { re: /\b(?:print|input|range|len|int|str|float|list|dict|set|tuple|map|sum|min|max|abs|sorted|enumerate|zip|open|format)\b/g, cls: 'cm-tok-builtin' },
        { re: /\b\d+(?:\.\d+)?\b/g, cls: 'cm-tok-number' },
      ],
      c: [
        { re: /\/\/[^\n]*|\/\*[\s\S]*?\*\//g, cls: 'cm-tok-comment' },
        { re: /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, cls: 'cm-tok-string' },
        { re: /^\s*#\s*\w+/gm, cls: 'cm-tok-meta' },
        { re: /\b(?:int|long|short|char|float|double|void|unsigned|signed|const|static|struct|union|enum|typedef|return|if|else|for|while|do|switch|case|break|continue|sizeof|goto|extern|register|volatile)\b/g, cls: 'cm-tok-keyword' },
        { re: /\b(?:printf|scanf|malloc|free|strlen|strcpy|memset|main)\b/g, cls: 'cm-tok-builtin' },
        { re: /\b\d+(?:\.\d+)?[fFlLuU]*\b/g, cls: 'cm-tok-number' },
      ],
    };
    RULES.cpp = RULES.c;

    return cm$.ViewPlugin.fromClass(class {
      constructor(v) {
        this.decorations = this.build(v);
      }
      update(u) {
        if (u.docChanged || u.viewportChanged) this.decorations = this.build(u.view);
      }
      build(v) {
        const builder = [];
        const rules = RULES[getLang()] || RULES.python;

        for (const { from, to } of v.visibleRanges) {
          const text = v.state.doc.sliceString(from, to);

          for (const rule of rules) {
            rule.re.lastIndex = 0;
            let m;
            while ((m = rule.re.exec(text)) !== null) {
              if (m[0].length === 0) { rule.re.lastIndex += 1; continue; }
              builder.push(
                Decoration.mark({ class: rule.cls }).range(from + m.index, from + m.index + m[0].length)
              );
            }
          }
        }

        builder.sort((a, b) => a.from - b.from || a.to - b.to);
        return Decoration.set(builder, true);
      }
    }, {
      decorations: p => p.decorations,
    });
  }

  /* ---------------- 组装 ---------------- */

  const langSupport = LANG_FACTORY[LANG_KEY[language]]?.() || null;

  const baseExtensions = [
    lineNumbers(),
    highlightActiveLine(),
    highlightActiveLineGutter(),
    drawSelection(),
    dropCursor(),
    EditorView.lineWrapping,

    // 官方语法树能力：着色、自动缩进、括号匹配、折叠
    syntaxHighlighting(defaultHighlightStyle),
    simpleHighlight(() => currentLang),
    indentOnInput(),
    indentUnit.of('    '),
    bracketMatching(),
    foldGutter(),
    codeFolding(),

    autocompletion({
      override: [completionSource],
      activateOnTyping: true,
      maxRenderedOptions: 12,
    }),
    closeBrackets(),

    history(),
    EditorState.allowMultipleSelections.of(true),
    EditorState.tabSize.of(4),

    errorLineField,

    keymap.of([
      ...customKeymap,
      ...closeBracketsKeymap,
      ...completionKeymap,
      ...foldKeymap,
      ...historyKeymap,
      ...defaultKeymap,
      // Tab 缩进不在 defaultKeymap 里，要单独加 ——
      // 否则按 Tab 只会把焦点移走，代码里什么都不发生
      indentWithTab,
    ]),

    theme(fontSize),

    EditorView.updateListener.of(update => {
      /*
       * 光标位置。
       *
       * 原来这里第一行就是 `if (!update.docChanged) return;` ——
       * 于是方向键、鼠标点击移动光标时整个回调直接返回，
       * 页脚的 Ln/Col 永远停在最后一次改文字的位置。
       *
       * `selectionSet` 在光标或选区变化时为 true，和 docChanged 分开判断。
       */
      if (update.selectionSet || update.docChanged) {
        const head = update.state.selection.main.head;
        const line = update.state.doc.lineAt(head);
        onCursor({ line: line.number, col: head - line.from + 1 });
      }

      if (!update.docChanged) return;
      // 同步回隐藏的 textarea，保持 #source.value 与实际内容一致
      const el = document.getElementById('source');
      if (el) el.value = update.state.doc.toString();
      changeHandler();
    }),
    EditorView.domEventHandlers({
      blur: () => { saveHandler(); return false; },
    }),
  ];

  // 语言扩展用 Compartment 装，切语言时只重配这一块，不动其它配置
  const langCompartment = new cm$.Compartment();

  const extensions = baseExtensions.concat(
    langCompartment.of(langSupport ? langSupport.extension || langSupport : [])
  );

  const cm = new EditorView({
    state: EditorState.create({ doc: '', extensions }),
    parent: mount,
  });
  editorView = cm;

  /*
   * 与原 textarea 双向同步。
   *
   * CM 接管后 #source 被隐藏，但页面里仍有相当多代码（尤其是测试脚本）
   * 通过 `document.getElementById('source').value` 读写编辑器内容。
   * 不同步的话，那些读写会静默失效 —— 读到的永远是旧值，
   * 写入的内容则完全不进编辑器，表现出来就是「代码没变，判题 0 分」。
   *
   * CM → textarea 用 updateListener 推；textarea → CM 监听 input。
   * 注意 `textarea.value = x` 不会触发 input 事件，所以不会形成回环。
   */
  const sourceEl = document.getElementById('source');

  const syncToTextarea = () => {
    if (sourceEl) sourceEl.value = cm.state.doc.toString();
  };

  if (sourceEl) {
    sourceEl.addEventListener('input', () => {
      const text = sourceEl.value;
      if (text === cm.state.doc.toString()) return;
      cm.dispatch({
        changes: { from: 0, to: cm.state.doc.length, insert: text },
      });
    });

    /*
     * 注意：这里**不能**无条件 syncToTextarea()。
     *
     * 构造时 CM 还是空的，而 textarea 里可能刚被 loadQuestion 填入了草稿。
     * 无条件同步会把「空」推回去，把草稿冲掉 —— 表现出来就是
     * 「写的内容刷新后消失，而那题的草稿 key 还在」。
     *
     * 只有 CM 里确实有内容时才回推。
     */
    if (cm.state.doc.length > 0) syncToTextarea();
  }

  return {
    kind: 'codemirror',

    focus: () => cm.focus(),
    getValue: () => cm.state.doc.toString(),
    selectionOffsets(){
      const {from,to}=cm.state.selection.main;
      return [from,to];
    },
    applySuggestion(from,to,insert){cm.dispatch({changes:{from,to,insert}});},

    setValue(value) {
      cm.dispatch({
        changes: { from: 0, to: cm.state.doc.length, insert: String(value ?? '') },
        selection: { anchor: 0 },
        scrollIntoView: true,
      });
      syncToTextarea();
      changeHandler();
    },

    onChange(fn) { changeHandler = fn; },
    onSave(fn) { saveHandler = fn; },

    undo() { const ok = undo(cm); if (ok) changeHandler(); return ok; },
    redo() { const ok = redo(cm); if (ok) changeHandler(); return ok; },

    showSuggestions() { cm.focus(); startCompletion(cm); },
    hideSuggestions() { closeCompletion(cm); },

    /** Ctrl+/：用官方 toggleComment，注释符号由语言数据决定。 */
    toggleComment() {
      cm$.toggleComment(cm);
    },

    refresh() { cm.requestMeasure(); },

    setErrorLine(lineNo) {
      errorLine = Math.max(0, Number(lineNo) || 0);
      cm.dispatch({});
    },
    getErrorLine: () => errorLine,

    /** 切语言：只重配语言那一块，光标与内容都不受影响。 */
    setLanguage(id) {
      currentLang = id;
      const support = LANG_FACTORY[LANG_KEY[id]]?.();
      if (!support) return;
      cm.dispatch({
        effects: langCompartment.reconfigure(support.extension || support),
      });
    },

    setFontSize(size) {
      cm.dispatch({
        effects: cm$.StateEffect.reconfigure.of([
          ...extensions,
          theme(size),
        ]),
      });
    },

    getCursor() {
      const head = cm.state.selection.main.head;
      const line = cm.state.doc.lineAt(head);
      return { line: line.number, col: head - line.from + 1 };
    },

    destroy: () => cm.destroy(),
  };
}

/** toggleComment 是 commands 包的函数，单独包一层避免与上面的解构重名。 */
function toggleCommentOf(view, cm$) {
  cm$.toggleComment(view);
}

/** 探测本地产物是否可用，供启动时决定走哪条路。 */
export async function probeCodeMirror() {
  try {
    await loadCore();
    return true;
  } catch {
    return false;
  }
}
