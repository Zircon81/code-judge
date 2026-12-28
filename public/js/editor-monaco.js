/**
 * Monaco 适配层（第一优先级编辑器）。
 *
 * 与 editor.js / editor-cm.js 保持同一套接口，main.js 不区分用的是哪个。
 * 加载不了就返回 null，由调用方降级到 CodeMirror，再降级到自研 textarea。
 *
 * 用的是本地打包产物（public/vendor/monaco.js），不是 CDN：
 * Monaco 有上百个 ESM 模块，散装加载既慢又容易踩路径/版本问题。
 *
 * 三样东西必须一起就位，缺一样就出问题：
 *   · monaco.js —— 主模块
 *   · monaco.worker.js —— 语法校验、基础补全跑在 worker 里
 *   · monaco.css + codicon.ttf —— 少了会看到图标变成方块
 */

import { PROXY_PREFIX } from './config.js';

const VENDOR = PROXY_PREFIX + '/vendor';

let monacoPromise = null;

/**
 * 加载 Monaco（含 CSS 与 worker 配置）。
 *
 * 三件事必须都成功才算可用 —— 只加载主模块的话，编辑器能显示能打字，
 * 但补全和错误提示全都没有，而且不报错，很难查。
 */
async function loadMonaco() {
  if (monacoPromise) return monacoPromise;

  monacoPromise = (async () => {
    // CSS 先注入：否则编辑器第一次渲染会闪一下无样式状态
    if (!document.querySelector('link[data-monaco]')) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = VENDOR + '/monaco.css';
      link.dataset.monaco = '1';
      document.head.append(link);
    }

    /*
     * Worker 路径必须显式指定，否则 Monaco 会去默认位置找，那是 404。
     *
     * 用 getWorker 直接返回 Worker 实例，而不是 getWorkerUrl + Blob：
     * 后者在模块上下文里会被当作 module script，而 monaco.worker.js 是
     * IIFE 产物，里面用的 importScripts 在 module worker 里不可用 ——
     * 报 "Module scripts don't support importScripts()"，worker 起不来，
     * 补全和校验就都没有了（编辑器本身还能用，所以很容易被忽略）。
     */
    self.MonacoEnvironment = {
      getWorker() {
        // 经典 worker：IIFE 产物直接 new Worker 即可
        return new Worker(VENDOR + '/monaco.worker.js');
      },
    };

    const mod = await import(VENDOR + '/monaco.js');
    return mod.default || mod;
  })();

  return monacoPromise;
}

/** 深色主题：贴近站点配色，不引 vs-dark 之外的东西。 */
const THEME_NAME = 'pyexam-dark';

function defineTheme(monaco) {
  monaco.editor.defineTheme(THEME_NAME, {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'comment', foreground: '6b7f9e', fontStyle: 'italic' },
      { token: 'keyword', foreground: 'c792ea', fontStyle: 'bold' },
      { token: 'string', foreground: 'a8e79a' },
      { token: 'number', foreground: 'f6c177' },
      { token: 'type', foreground: '7db1ff' },
      { token: 'identifier', foreground: 'dbe6f5' },
    ],
    colors: {
      'editor.background': '#101b2d',
      'editor.foreground': '#dbe6f5',
      'editorLineNumber.foreground': '#667e9f',
      'editorLineNumber.activeForeground': '#cfe0f7',
      'editor.lineHighlightBackground': '#1b273d',
      'editor.selectionBackground': '#2f4a72',
      'editorCursor.foreground': '#7db1ff',
      'editorGutter.background': '#152237',
      'editorIndentGuide.background1': '#253651',
    },
  });
}

/** 语言 id → Monaco languageId。 */
const LANG_MAP = { python: 'python', c: 'cpp', cpp: 'cpp' };

/**
 * 建一个 Monaco 编辑器。
 *
 * @param {{mount: HTMLElement, onChange?: Function, onSave?: Function,
 *          language?: string, fontSize?: number}} opts
 * @returns {Promise<object|null>} 加载失败返回 null
 */
export async function createMonacoEditor(opts = {}) {
  const {
    mount,
    onChange = () => {},
    onSave = () => {},
    onCursor = () => {},
    language = 'python',
    fontSize = 14,
  } = opts;

  let monaco = null;
  try {
    monaco = await loadMonaco();
  } catch (err) {
    console.warn('[editor] Monaco 加载失败，将降级到 CodeMirror：', err);
    return null;
  }

  defineTheme(monaco);

  let changeHandler = onChange;
  let saveHandler = onSave;
  let currentLang = language;
  let decorationIds = [];

  // Monaco 需要自己的容器；原来的 textarea 层由 CSS 隐藏
  const host = document.createElement('div');
  host.className = 'monaco-host';
  host.style.cssText = 'position:absolute;inset:0;';
  mount.append(host);

  let editor;
  try {
    editor = monaco.editor.create(host, {
      value: '',
      language: LANG_MAP[language] || 'python',
      theme: THEME_NAME,
      fontSize,
      fontFamily: 'ui-monospace, Consolas, "Liberation Mono", monospace',
      lineHeight: Math.round(fontSize * 1.6),
      automaticLayout: true,     // 容器尺寸变化时自动重算，省掉手动 observe
      minimap: { enabled: false },  // 教学题不需要缩略图，占地方
      scrollBeyondLastLine: false,
      smoothScrolling: true,
      cursorBlinking: 'smooth',
      renderLineHighlight: 'all',
      tabSize: 4,
      insertSpaces: true,
      wordWrap: 'on',
      folding: true,
      lineNumbersMinChars: 3,
      glyphMargin: false,
      scrollbar: { verticalScrollbarSize: 8, horizontalScrollbarSize: 8 },
      suggestOnTriggerCharacters: true,
      quickSuggestions: { other: true, comments: false, strings: false },
      padding: { top: 10, bottom: 10 },
    });
  } catch (err) {
    console.warn('[editor] Monaco 创建失败，将降级：', err);
    host.remove();
    return null;
  }

  /*
   * 光标位置同步到页脚。
   *
   * 不在 onDidChangeModelContent 里做：那个只在改文字时触发，
   * 方向键、鼠标点击移动光标时内容没变，页脚就会停在旧位置。
   */
  editor.onDidChangeCursorPosition(e => {
    onCursor({ line: e.position.lineNumber, col: e.position.column });
  });

  /* 创建后先报一次，否则页脚一直显示上一套编辑器留下的值 */
  {
    const p = editor.getPosition();
    if (p) onCursor({ line: p.lineNumber, col: p.column });
  }

  /* ---------------- 键位 ---------------- */

  const KeyMod = monaco.KeyMod;
  const KeyCode = monaco.KeyCode;

  // Ctrl/Cmd+S：保存草稿，同时挡掉浏览器「另存为」
  editor.addCommand(KeyMod.CtrlCmd | KeyCode.KeyS, () => saveHandler());

  // Ctrl+D：复制当前行。
  // Monaco 默认的 Ctrl+D 是「选中下一个相同词」，这里改成复制行 ——
  // 与 CodeMirror 版和 textarea 版保持一致，学生换环境不会突然失灵。
  editor.addCommand(KeyMod.CtrlCmd | KeyCode.KeyD, () => {
    const sel = editor.getSelection();
    const model = editor.getModel();
    if (!sel || !model) return;

    const lineText = model.getLineContent(sel.endLineNumber);
    editor.executeEdits('duplicate-line', [{
      range: {
        startLineNumber: sel.endLineNumber,
        startColumn: model.getLineMaxColumn(sel.endLineNumber),
        endLineNumber: sel.endLineNumber,
        endColumn: model.getLineMaxColumn(sel.endLineNumber),
      },
      text: '\n' + lineText,
    }]);
  });

  // Alt+↑/↓：整行上移 / 下移（Monaco 自带这个命令，直接复用）
  editor.addCommand(KeyMod.Alt | KeyCode.UpArrow, () => {
    editor.trigger('keyboard', 'editor.action.moveLinesUpAction', null);
  });
  editor.addCommand(KeyMod.Alt | KeyCode.DownArrow, () => {
    editor.trigger('keyboard', 'editor.action.moveLinesDownAction', null);
  });

  /* ---------------- 内容变化 ---------------- */

  const syncToTextarea = () => {
    const el = document.getElementById('source');
    if (el) el.value = editor.getValue();
  };

  editor.onDidChangeModelContent(() => {
    syncToTextarea();
    changeHandler();
  });

  // 失焦时也存一次，和另两个实现保持一致
  editor.onDidBlurEditorText(() => saveHandler());

  /* ---------------- 与隐藏的 textarea 双向同步 ---------------- */

  /*
   * CM / Monaco 接管后 #source 都被隐藏，但页面里仍有代码
   * （尤其是测试脚本）通过 `document.getElementById('source').value` 读写。
   * 不同步的话那些读写会静默失效。
   */
  const sourceEl = document.getElementById('source');
  if (sourceEl) {
    sourceEl.addEventListener('input', () => {
      const text = sourceEl.value;
      if (text === editor.getValue()) return;
      editor.setValue(text);
    });
    if (editor.getValue()) syncToTextarea();
  }

  return {
    kind: 'monaco',

    focus: () => editor.focus(),
    getValue: () => editor.getValue(),
    selectionOffsets(){
      const model=editor.getModel(),sel=editor.getSelection();
      return [model.getOffsetAt(sel.getStartPosition()),model.getOffsetAt(sel.getEndPosition())];
    },
    applySuggestion(a,b,text){
      const model=editor.getModel(),start=model.getPositionAt(a),end=model.getPositionAt(b);
      editor.pushUndoStop();
      editor.executeEdits('ai-suggestion',[{range:{
        startLineNumber:start.lineNumber,startColumn:start.column,
        endLineNumber:end.lineNumber,endColumn:end.column
      },text}]);
      editor.pushUndoStop();
    },

    setValue(value) {
      editor.setValue(String(value ?? ''));
      syncToTextarea();
      changeHandler();
    },

    onChange(fn) { changeHandler = fn; },
    onSave(fn) { saveHandler = fn; },

    undo() {
      editor.trigger('keyboard', 'undo', null);
      changeHandler();
      return true;
    },
    redo() {
      editor.trigger('keyboard', 'redo', null);
      changeHandler();
      return true;
    },

    showSuggestions() {
      editor.focus();
      editor.trigger('keyboard', 'editor.action.triggerSuggest', null);
    },
    hideSuggestions() {
      editor.trigger('keyboard', 'hideSuggestWidget', null);
    },

    toggleComment() {
      editor.trigger('keyboard', 'editor.action.commentLine', null);
    },

    refresh() {
      editor.layout();
    },

    /** 标红第 n 行（1 起）。传 0 清除。 */
    setErrorLine(lineNo) {
      const n = Math.max(0, Number(lineNo) || 0);
      const model = editor.getModel();
      if (!model) return;

      const next = [];
      if (n && n <= model.getLineCount()) {
        next.push({
          range: new monaco.Range(n, 1, n, 1),
          options: {
            isWholeLine: true,
            className: 'monaco-error-line',
            glyphMarginClassName: 'monaco-error-glyph',
          },
        });
      }
      decorationIds = editor.deltaDecorations(decorationIds, next);
    },

    setLanguage(id) {
      currentLang = id;
      const model = editor.getModel();
      if (model) monaco.editor.setModelLanguage(model, LANG_MAP[id] || 'python');
    },

    setFontSize(size) {
      editor.updateOptions({
        fontSize: size,
        lineHeight: Math.round(size * 1.6),
      });
    },

    getCursor() {
      const pos = editor.getPosition();
      return pos ? { line: pos.lineNumber, col: pos.column } : { line: 1, col: 1 };
    },

    destroy() {
      editor.dispose();
      host.remove();
    },
  };
}

/** 探测 Monaco 是否可用（供启动时决定走哪条路）。 */
export async function probeMonaco() {
  try {
    await loadMonaco();
    return true;
  } catch {
    return false;
  }
}
