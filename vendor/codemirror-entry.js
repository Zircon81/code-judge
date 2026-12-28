/**
 * CodeMirror 打包入口。
 *
 * 为什么需要这一步：
 *
 * 之前直接 import esm.sh 上的各个子包，每个包内部又各自 import 一份
 * @codemirror/state / @codemirror/language。ES 模块按 URL 去重，
 * 只要 URL 有一点不同（版本范围写法、query 参数），浏览器就会给它
 * 两份独立实例，于是 Facet / StateField / Language 的类标识对不上：
 *
 *   · 轻则报 Unrecognized extension value in extension set
 *   · 重则装得上但不生效 —— 语法树永远为空，高亮和折叠静默失效
 *
 * 打包之后所有模块在同一个文件里、共享同一份实现，这类问题从根上消失，
 * 而且不再依赖任何 CDN（断网也能编辑）。
 *
 * 重新生成：
 *   npm run build:cm
 */
import { EditorState, StateField, StateEffect, Facet, Compartment, Prec } from '@codemirror/state';
import {
  EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter,
  drawSelection, dropCursor, placeholder, Decoration, ViewPlugin, WidgetType,
} from '@codemirror/view';
import {
  history, historyKeymap, defaultKeymap, undo, redo,
  toggleComment, indentWithTab, indentMore, indentLess,
} from '@codemirror/commands';
import {
  syntaxHighlighting, defaultHighlightStyle, indentOnInput, indentUnit,
  bracketMatching, foldGutter, foldKeymap, codeFolding, foldedRanges, foldAll, unfoldAll,
  HighlightStyle, syntaxTree, LanguageSupport, StreamLanguage,
} from '@codemirror/language';
import {
  autocompletion, completionKeymap, closeBrackets, closeBracketsKeymap,
  startCompletion, closeCompletion, acceptCompletion,
} from '@codemirror/autocomplete';
import { python } from '@codemirror/lang-python';
import { cpp } from '@codemirror/lang-cpp';

/** 语言 id → 语言扩展工厂。C 与 C++ 共用 lang-cpp。 */
const LANG_FACTORY = {
  python: () => python(),
  c: () => cpp(),
  cpp: () => cpp(),
};

export {
  // state
  EditorState, StateField, StateEffect, Facet, Compartment, Prec,
  // view
  EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter,
  drawSelection, dropCursor, placeholder, Decoration, ViewPlugin, WidgetType,
  // commands
  history, historyKeymap, defaultKeymap, undo, redo,
  toggleComment, indentWithTab, indentMore, indentLess,
  // language
  syntaxHighlighting, defaultHighlightStyle, indentOnInput, indentUnit,
  bracketMatching, foldGutter, foldKeymap, codeFolding, foldedRanges, foldAll, unfoldAll,
  HighlightStyle, syntaxTree, LanguageSupport, StreamLanguage,
  // autocomplete
  autocompletion, completionKeymap, closeBrackets, closeBracketsKeymap,
  startCompletion, closeCompletion, acceptCompletion,
  // 语言
  python, cpp,
  LANG_FACTORY,
};
