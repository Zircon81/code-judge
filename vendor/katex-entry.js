/**
 * KaTeX 打包入口。
 *
 * KaTeX 的 ESM 产物是 `export default`，esbuild 无法直接从它
 * re-export 命名成员，所以这里先 import 默认导出，再挂成命名导出。
 *
 * esbuild 会把整棵树打成单文件 ESM，供 `public/js/md.js` 静态 import。
 * 走这一层而不是直接用 `katex.mjs`：打包后更小，且和 codemirror /
 * monaco 走同一条 vendor 构建流程。
 */
import katex from 'katex';

export default katex;
export const renderToString = katex.renderToString;
export const render = katex.render;
