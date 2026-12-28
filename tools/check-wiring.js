/**
 * 静态一致性核对：ui.js 调用的 handlers 键必须由 main.js 提供，
 * 且这些动作要依赖的 API 函数必须真实存在于 api.js。
 * 不需要启动浏览器，几毫秒出结果。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = f => readFile(path.join(ROOT, f), 'utf8');

const [ui, main, api, store] = await Promise.all([
  read('public/js/ui.js'),
  read('public/js/main.js'),
  read('public/js/api.js'),
  read('server/store.js'),
]);

const problems = [];
const ok = [];

/** 从源码里抓 `handlers.xxx` 的调用。 */
function handlersUsed(text) {
  return [...new Set([...text.matchAll(/handlers\.([A-Za-z_$][\w$]*)/g)].map(m => m[1]))];
}

/** 从 `ui.renderHistory(list, { ... })` 的对象字面量里抓顶层键。 */
function handlersProvided(text) {
  const start = text.indexOf('ui.renderHistory(list,');
  if (start < 0) return [];
  const braceStart = text.indexOf('{', start);
  if (braceStart < 0) return [];
  // 简单括号配平，够用：这一段里没有嵌套对象字面量以外的干扰
  let depth = 0;
  let end = -1;
  for (let i = braceStart; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}') {
      depth--;
      if (depth === 0) { end = i; break; }
    }
  }
  if (end < 0) return [];
  const body = text.slice(braceStart + 1, end);
  const keys = [];
  let level = 0;
  let buf = '';
  for (const ch of body) {
    if (ch === '{' || ch === '(' || ch === '[') level++;
    if (ch === '}' || ch === ')' || ch === ']') level--;
    if (level === 0 && (ch === ',' || ch === '\n')) {
      const m = buf.match(/([A-Za-z_$][\w$]*)\s*(?:\(|:)/);
      if (m) keys.push(m[1]);
      buf = '';
    } else {
      buf += ch;
    }
  }
  const m = buf.match(/([A-Za-z_$][\w$]*)\s*(?:\(|:)/);
  if (m) keys.push(m[1]);
  return [...new Set(keys)];
}

const used = handlersUsed(ui);
const provided = handlersProvided(main);

for (const key of used) {
  if (provided.includes(key)) ok.push(`handlers.${key} 有实现`);
  else problems.push(`ui.js 调用了 handlers.${key}，但 main.js 没有提供`);
}
for (const key of provided) {
  if (!used.includes(key)) problems.push(`main.js 提供了 ${key}，但 ui.js 从未使用`);
}

// 三个动作各自依赖的函数是否存在
const deps = [
  ['api.js getSubmission', /export function getSubmission\(/.test(api)],
  ['api.js deleteSubmission', /export function deleteSubmission\(/.test(api)],
  ['store.js getSubmission', /export async function getSubmission\(/.test(store)],
  ['store.js deleteSubmission', /export async function deleteSubmission\(/.test(store)],
  ['store.js packCode', /export function packCode\(/.test(store)],
  ['main.js 回填调用 setValue', /editor\.setValue\(record\.code\)/.test(main)],
  ['main.js 删除后刷新', /await api\.deleteSubmission[\s\S]{0,120}refreshHistory\(\)/.test(main)],
  ['ui.js 渲染代码块', /history-code/.test(ui)],
  ['ui.js 截断提示', /codeTruncated/.test(ui)],
];
for (const [name, pass] of deps) {
  if (pass) ok.push(name);
  else problems.push(name + ' 缺失');
}

console.log('通过 ' + ok.length + ' 项');
ok.forEach(x => console.log('  OK   ' + x));
if (problems.length) {
  console.log('\n问题 ' + problems.length + ' 项');
  problems.forEach(x => console.log('  FAIL ' + x));
}
process.exit(problems.length ? 1 : 0);
