/**
 * 代码编辑器：三层叠加（行号 / 高亮 pre / 透明 textarea）。
 *
 * 之所以不用现成的编辑器库：整个项目零依赖，且这三个功能
 * （着色、行号、补全）各几十行就能覆盖训练场景。
 */
import { PY_KEYWORDS, PY_BUILTINS, COMPLETIONS, BRACKET_PAIRS, INDENT_AFTER } from './config.js';

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };
const escapeHtml = s => String(s).replace(/[&<>]/g, c => HTML_ESCAPES[c]);

/** 单行着色：注释 > 字符串 > 数字 > 关键字 > 内置函数 > 运算符。 */
function colorLine(line) {
  const re = /(#[^\n]*|"(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?|\b[A-Za-z_]\w*\b|\b\d+(?:\.\d+)?\b|[+\-*%=<>!&|^~]+)/g;
  let out = '';
  let last = 0;
  let m;
  while ((m = re.exec(line)) !== null) {
    const token = m[0];
    out += escapeHtml(line.slice(last, m.index));
    let cls = '';
    if (token[0] === '#') cls = 'com';
    else if (token[0] === '"' || token[0] === "'") cls = 'str';
    else if (/^\d/.test(token)) cls = 'num';
    else if (PY_KEYWORDS.has(token)) cls = 'kw';
    else if (PY_BUILTINS.has(token)) cls = 'bi';
    else if (/^[+\-*%=<>!&|^~]/.test(token)) cls = 'ops';
    out += cls ? `<span class="${cls}">${escapeHtml(token)}</span>` : escapeHtml(token);
    last = re.lastIndex;
  }
  return out + escapeHtml(line.slice(last));
}

/**
 * 行高与上下内边距。
 *
 * 不能写死：字号可以调（--code-font-size），行高跟着变，
 * 写死 22px 时把字号调到 18px，当前行高亮就会偏到上一行去。
 * 每帧从实际计算样式里读，代价可以忽略，换来的是任何字号都对得准。
 */
function metrics(textarea) {
  const cs = getComputedStyle(textarea);
  const lineHeight = parseFloat(cs.lineHeight);
  const padTop = parseFloat(cs.paddingTop);
  return {
    lineHeight: Number.isFinite(lineHeight) ? lineHeight : 22,
    padTop: Number.isFinite(padTop) ? padTop : 12,
  };
}

export function createEditor(elements) {
  const { textarea, highlight, lineNumbers, cursorPos, suggestBox } = elements;
  let matches = [];
  let pendingFrame = null;
  let changeHandler = () => {};
  let saveHandler = () => {};
  let errorLineNo = 0;

  /* ---------- 背景层：当前行高亮 + 出错行 ---------- */

  const marks = document.createElement('div');
  marks.className = 'line-marks';
  const activeLine = document.createElement('div');
  activeLine.className = 'active-line';
  const errorLine = document.createElement('div');
  errorLine.className = 'error-line';
  errorLine.style.display = 'none';
  marks.append(activeLine, errorLine);
  textarea.parentElement.prepend(marks);

  function positionMarks(caretLineIndex) {
    const m = metrics(textarea);
    activeLine.style.top = (m.padTop + caretLineIndex * m.lineHeight - textarea.scrollTop) + 'px';
    if (errorLineNo > 0) {
      errorLine.style.top = (m.padTop + (errorLineNo - 1) * m.lineHeight - textarea.scrollTop) + 'px';
    }
  }

  /* ---------- 渲染 ---------- */

  function syncScroll() {
    highlight.style.transform = `translate(${-textarea.scrollLeft}px,${-textarea.scrollTop}px)`;
    lineNumbers.style.transform = `translateY(${-textarea.scrollTop}px)`;
  }

  /**
   * 只更新页脚的光标位置。
   *
   * 单独摘出来是因为 `paint()` 会重排整块高亮 —— 每按一次方向键
   * 就做一次全量着色不值得，而光标位置又是必须实时的。
   */
  function updateCursorPos() {
    if (!cursorPos) return;
    const before = textarea.value.slice(0, textarea.selectionStart).split('\n');
    cursorPos.textContent = `Ln ${before.length}, Col ${before[before.length - 1].length + 1}`;
  }

  function paint() {
    pendingFrame = null;
    const lines = textarea.value.split('\n');
    highlight.innerHTML = lines.map(colorLine).join('\n') + '\n';
    lineNumbers.textContent = lines.map((_, i) => i + 1).join('\n');
    updateCursorPos();
    syncScroll();
    const before = textarea.value.slice(0, textarea.selectionStart).split('\n');
    positionMarks(before.length - 1);
  }

  /** 合并同一帧内的多次重绘，避免快速输入时反复做全量着色。 */
  function render() {
    if (pendingFrame) return;
    pendingFrame = requestAnimationFrame(paint);
  }

  /* ---------- 编辑操作 ---------- */

  function replaceRange(text, caretBack = 0, start = textarea.selectionStart, end = textarea.selectionEnd) {
    textarea.setRangeText(text, start, end, 'end');
    const pos = start + text.length - caretBack;
    textarea.setSelectionRange(pos, pos);
    render();
    changeHandler();
  }

  function wordPrefix() {
    const m = textarea.value.slice(0, textarea.selectionStart).match(/[A-Za-z_]\w*$/);
    return m ? m[0] : '';
  }

  function hideSuggestions() {
    suggestBox.style.display = 'none';
    matches = [];
  }

  function showSuggestions() {
    const prefix = wordPrefix();
    matches = COMPLETIONS.filter(word => word.startsWith(prefix) && word !== prefix).slice(0, 9);
    suggestBox.replaceChildren();
    if (!matches.length) { hideSuggestions(); return; }
    matches.forEach(word => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = word;
      btn.addEventListener('mousedown', e => e.preventDefault());
      btn.addEventListener('click', () => chooseSuggestion(word));
      suggestBox.append(btn);
    });
    suggestBox.style.display = 'block';
  }

  function chooseSuggestion(word) {
    const prefix = wordPrefix();
    const needsCall = /^(print|input|range|len|sum|int|str|float|enumerate|sorted|map)$/.test(word);
    hideSuggestions();
    replaceRange(word + (needsCall ? '()' : ''), needsCall ? 1 : 0,
      textarea.selectionStart - prefix.length, textarea.selectionStart);
  }

  /* ---- 行级操作：缩进、复制、移动 ---- */

  /** 选区覆盖的完整行范围 [from, to)，from 指向首字符，to 指向换行前。 */
  function lineRange(start, end) {
    const value = textarea.value;
    const from = value.lastIndexOf('\n', start - 1) + 1;
    let to = value.indexOf('\n', end);
    if (to === -1) to = value.length;
    return { from, to, value };
  }

  /**
   * 多行缩进 / 反缩进。
   *
   * 单选一行时 Tab 是「插入缩进」，多选时必须变成「整块右移」——
   * 否则选中 5 行按 Tab，只有光标处多出空格，其余行纹丝不动。
   */
  function indentLines(dir, start, end) {
    const { from, to, value } = lineRange(start, end);
    const block = value.slice(from, to);
    const lines = block.split('\n');

    let deltaFirst = 0;
    let deltaTotal = 0;

    const next = lines.map((line, i) => {
      if (dir > 0) {
        const add = '    ';
        if (i === 0) deltaFirst = add.length;
        deltaTotal += add.length;
        return add + line;
      }

      // 反缩进：优先去掉一个制表符，否则最多 4 个空格
      const m = /^(\t| {1,4})/.exec(line);
      if (!m) return line;
      if (i === 0) deltaFirst = -m[0].length;
      deltaTotal += m[0].length;
      return line.slice(m[0].length);
    }).join('\n');

    textarea.setRangeText(next, from, to, 'end');
    render();

    // 尽量保住原来的选中范围，缩进后还能继续按 Tab
    const newStart = Math.max(from, start + deltaFirst);
    const newEnd = Math.max(newStart, end + (dir > 0 ? deltaTotal : -deltaTotal));
    textarea.setSelectionRange(newStart, newEnd);
  }

  /** Ctrl+D：把当前行（或选中的整段）复制一份接在后面。 */
  function duplicateLine() {
    const { from, to } = lineRange(textarea.selectionStart, textarea.selectionEnd);
    const block = textarea.value.slice(from, to);

    // 插到本段末尾的换行之后
    const insertAt = to;
    const text = '\n' + block;
    textarea.setRangeText(text, insertAt, insertAt, 'end');

    const caret = insertAt + text.length;
    render();
    textarea.setSelectionRange(caret, caret);
  }

  /**
   * Alt+↑/↓：整行（或选中段）与相邻行交换。
   * 到顶 / 到底时什么都不做，避免把内容绕到另一端。
   */
  function moveLines(dir) {
    const value = textarea.value;
    const { from, to } = lineRange(textarea.selectionStart, textarea.selectionEnd);
    const block = value.slice(from, to);

    if (dir < 0) {
      if (from === 0) return;                       // 已经是第一行
      const prevStart = value.lastIndexOf('\n', from - 2) + 1;
      const prev = value.slice(prevStart, from - 1);
      const rest = value.slice(to);
      const head = value.slice(0, prevStart);

      textarea.value = head + block + '\n' + prev + rest;
      render();
      const caret = head.length + block.length;
      textarea.setSelectionRange(head.length, caret);
      return;
    }

    const nextEnd = value.indexOf('\n', to + 1);
    if (nextEnd === -1) return;                     // 已经是最后一行

    const next = value.slice(to + 1, nextEnd);
    const head = value.slice(0, from);
    const rest = value.slice(nextEnd);

    textarea.value = head + next + '\n' + block + rest;
    render();
    const start = head.length + next.length + 1;
    textarea.setSelectionRange(start, start + block.length);
  }

  function toggleComment() {
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const value = textarea.value;
    const lineStart = value.lastIndexOf('\n', start - 1) + 1;
    const nextBreak = value.indexOf('\n', end);
    const lineEnd = nextBreak === -1 ? value.length : nextBreak;
    const lines = value.slice(lineStart, lineEnd).split('\n');
    const allCommented = lines.every(line => /^\s*#/.test(line));
    const next = lines.map(line =>
      allCommented ? line.replace(/^(\s*)# ?/, '$1') : line.replace(/^(\s*)/, '$1# ')
    ).join('\n');
    replaceRange(next, 0, lineStart, lineEnd);
  }

  /* ---------- 键盘 ---------- */

  textarea.addEventListener('keydown', e => {
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;

    if ((e.ctrlKey || e.metaKey) && e.code === 'Space') { e.preventDefault(); showSuggestions(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key === '/') { e.preventDefault(); toggleComment(); return; }
    // Ctrl/Cmd+S：交给外部保存草稿，浏览器自己的「另存为」要挡掉
    if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) {
      e.preventDefault();
      saveHandler();
      return;
    }

    if (suggestBox.style.display !== 'none') {
      if (e.key === 'Escape') { e.preventDefault(); hideSuggestions(); return; }
      if ((e.key === 'Tab' || e.key === 'Enter') && matches.length) {
        e.preventDefault();
        chooseSuggestion(matches[0]);
        return;
      }
    }

    if (e.key === 'Tab') {
      e.preventDefault();

      /*
       * 与 CodeMirror 版的 indentWithTab 保持完全一致：Tab 一律是**整行缩进**，
       * 不管光标在行首还是行尾；Shift+Tab 反缩进；多选时整块处理。
       *
       * 两版行为必须一样，否则同一个快捷键在降级前后表现不同 ——
       * 学生换个环境就会发现 Tab 突然不好使了。
       *
       * （CM 的 indentWithTab 在行内也是缩进整行，所以这里不做「插空格」分支。
       *   想对齐参数时用空格键更可预期。）
       */
      indentLines(e.shiftKey ? -1 : 1, start, end);
      return;
      }

    // Ctrl/Cmd+D：把当前行复制到下一行（不用手动选中再粘贴）
    if ((e.ctrlKey || e.metaKey) && (e.key === 'd' || e.key === 'D')) {
      e.preventDefault();
      duplicateLine();
      return;
    }

    // Alt+↑/↓：把当前行（或多选覆盖的整段）上下移动
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      moveLines(e.key === 'ArrowUp' ? -1 : 1);
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      const before = textarea.value.slice(0, start);
      const line = before.slice(before.lastIndexOf('\n') + 1);
      let indent = (line.match(/^[ \t]*/) || [''])[0];
      if (INDENT_AFTER.test(line)) indent += '    ';
      replaceRange('\n' + indent);
      return;
    }

    if (e.key === 'Backspace' && start === end && start > 0 && BRACKET_PAIRS[textarea.value[start - 1]] === textarea.value[start]) {
      e.preventDefault();
      replaceRange('', 0, start - 1, start + 1);
      return;
    }

    // 已有右括号时，直接越过而不是再插一个
    if (start === end && ')]}'.includes(e.key) && textarea.value[start] === e.key) {
      e.preventDefault();
      textarea.setSelectionRange(start + 1, start + 1);
      render();
      return;
    }

    if (start === end && (e.key === '"' || e.key === "'") && textarea.value[start] === e.key) {
      e.preventDefault();
      textarea.setSelectionRange(start + 1, start + 1);
      render();
      return;
    }

    if (BRACKET_PAIRS[e.key]) {
      if ((e.key === '"' || e.key === "'") && textarea.value[start - 1] === '\\') return;
      e.preventDefault();
      if (start === end) {
        replaceRange(e.key + BRACKET_PAIRS[e.key], 1);
      } else {
        const selected = textarea.value.slice(start, end);
        textarea.setRangeText(e.key + selected + BRACKET_PAIRS[e.key], start, end, 'end');
        textarea.setSelectionRange(start + 1, start + 1 + selected.length);
        render();
        changeHandler();
      }
    }
  });

  textarea.addEventListener('input', () => { render(); changeHandler(); });
  textarea.addEventListener('scroll', syncScroll);

  /*
   * 光标移动也要刷新页脚。
   *
   * 原来只有 `input` 会触发 paint —— 方向键、鼠标点击、选中
   * 都不改内容，也就不会触发，Ln/Col 一直停在最后一次输入的位置。
   *
   * 用 keyup + click + select 覆盖三种移动方式：
   *   keyup   方向键、Home/End、Ctrl+方向
   *   click   鼠标点进某一行
   *   select  拖选、双击选词
   * keydown 不行 —— 那时 selectionStart 还是移动前的值。
   */
  for (const evt of ['keyup', 'click', 'select']) {
    textarea.addEventListener(evt, updateCursorPos);
  }
  for (const type of ['click', 'keyup', 'select']) {
    textarea.addEventListener(type, render);
  }

  return {
    render,
    focus: () => textarea.focus(),
    getValue: () => textarea.value,
    selectionOffsets:()=>[textarea.selectionStart,textarea.selectionEnd],
    applySuggestion:(a,b,text)=>replaceRange(text,0,a,b),
    setValue(value) {
      textarea.value = value;
      textarea.scrollTop = 0;
      textarea.scrollLeft = 0;
      render();
      changeHandler();
    },
    onChange(fn) { changeHandler = fn; },
    onSave(fn) { saveHandler = fn; },

    /**
     * 撤销 / 重做。
     *
     * textarea 的撤销栈由浏览器维护，代码没法直接读写，
     * 只能借 execCommand 触发。它虽被标记废弃，但在 textarea 上仍是
     * 唯一能驱动原生撤销栈的方式；真接 CodeMirror 后走的是 CM 自己的 history。
     */
    undo() {
      textarea.focus();
      document.execCommand('undo');
      render();
      changeHandler();
    },
    redo() {
      textarea.focus();
      document.execCommand('redo');
      render();
      changeHandler();
    },

    showSuggestions,
    hideSuggestions,
    toggleComment,
    /** 字号或容器尺寸变了之后重画：行高、行号、当前行标记都要重算。 */
    refresh: render,
    /** 标红第 n 行（1 起）。传 0 清除。 */
    setErrorLine(lineNo) {
      errorLineNo = Math.max(0, Number(lineNo) || 0);
      errorLine.style.display = errorLineNo > 0 ? 'block' : 'none';
      render();
    },
    getErrorLine() { return errorLineNo; },
  };
}
