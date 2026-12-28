/**
 * Monaco 打包入口。
 *
 * 为什么要本地打包（和 CodeMirror 同理）：Monaco 的 ESM 版本有上百个模块，
 * 直接从 CDN 逐个 import 既慢又容易因为路径/版本不一致出问题。
 * 打成一个文件后只有一份实现，也不再依赖外网。
 *
 * 与 CodeMirror 不同的是，Monaco 还多两样东西必须一起处理：
 *   · Web Worker：语法高亮和校验跑在 worker 里，不打就没有智能提示
 *   · CSS：样式分散在各模块，esbuild 会抽成单独的 .css
 *   · 字体：codicon.ttf 是图标字体，漏了会看到一堆方块
 *
 * 注意这里用**相对路径**而不是包名：
 * monaco-editor 的 package.json 里有
 *   "./*.js": "./esm/vs/*.js"
 * 这样的 exports 通配，写 `monaco-editor/esm/vs/xxx.js` 会被拼成
 * `esm/vs/esm/vs/xxx.js`，直接解析失败。
 *
 * 重新生成：npm run build:monaco
 */
import * as monaco from '../node_modules/monaco-editor/esm/vs/editor/editor.main.js';

// 只注册需要的语言。全量注册会把所有语言定义都打进来，体积翻倍。
import '../node_modules/monaco-editor/esm/vs/languages/definitions/python/register.js';
import '../node_modules/monaco-editor/esm/vs/languages/definitions/cpp/register.js';

/** 语言 id → Monaco 的 languageId。C 与 C++ 共用 cpp。 */
const MONACO_LANG = {
  python: 'python',
  c: 'cpp',
  cpp: 'cpp',
};

export { MONACO_LANG };
export default monaco;
