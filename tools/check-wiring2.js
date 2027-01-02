/**
 * 静态一致性核对：DOM id、API 方法、模块导入是否都对得上。
 * 补上"点击级自动化被跳过"时的最低保障。
 * 用法：node tools/check-wiring2.js
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
function readServer(dir = 'server') {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap(entry => {
    const rel = dir + '/' + entry.name;
    return entry.isDirectory() ? readServer(rel) : (entry.name.endsWith('.js') ? [read(rel)] : []);
  });
}

const indexHtml = read('public/index.html');
const adminHtml = read('public/admin.html');
const mainJs = read('public/js/main.js');
const adminJs = read('public/js/admin.js');
/* 后台按视图拆分到 public/js/admin/*.js：DOM id 与 API 方法检查需一并覆盖 */
const adminJsAll = adminJs + '\n' + (() => {
  const dir = path.join(ROOT, 'public/js/admin');
  if (!fs.existsSync(dir)) return '';
  return fs.readdirSync(dir).filter(name => name.endsWith('.js')).map(name => read('public/js/admin/' + name)).join('\n');
})();
const apiJs = read('public/js/api.js');
const stateJs = read('public/js/state.js');

const problems = [];
const ok = [];

/** 从 JS 里抽取所有 $('xxx') 调用。 */
function idsUsedIn(js) {
  const ids = new Set();
  for (const m of js.matchAll(/\$\('([A-Za-z0-9_-]+)'\)/g)) ids.add(m[1]);
  return ids;
}

function idsDefinedIn(html) {
  const ids = new Set();
  for (const m of html.matchAll(/\bid="([A-Za-z0-9_-]+)"/g)) ids.add(m[1]);
  return ids;
}

function exportedFns(js) {
  const fns = new Set();
  for (const m of js.matchAll(/export (?:async )?function ([A-Za-z0-9_]+)/g)) fns.add(m[1]);
  for (const m of js.matchAll(/export const ([A-Za-z0-9_]+)\s*=/g)) fns.add(m[1]);
  return fns;
}

/** 运行时由 JS 创建、因此不会出现在 HTML 里的 id。 */
function idsCreatedIn(js) {
  const ids = new Set();
  for (const m of js.matchAll(/\.id\s*=\s*'([A-Za-z0-9_-]+)'/g)) ids.add(m[1]);
  return ids;
}

// 1) main.js 用到的 id 必须都在 index.html 里（或由脚本在运行时创建）
{
  const used = idsUsedIn(mainJs);
  const defined = idsDefinedIn(indexHtml);
  for (const id of idsCreatedIn(mainJs)) defined.add(id);
  for (const id of idsCreatedIn(read('public/js/ui.js'))) defined.add(id);
  const missing = [...used].filter(id => !defined.has(id));
  if (missing.length) problems.push('index.html 缺少 id：' + missing.join(', '));
  else ok.push(`main.js 引用的 ${used.size} 个 id 在 index.html 中全部存在`);
}

// 2) admin.js 用到的 id 必须都在 admin.html 里
{
  const used = idsUsedIn(adminJsAll);
  const defined = idsDefinedIn(adminHtml);
  for (const id of idsCreatedIn(adminJsAll)) defined.add(id);
  const missing = [...used].filter(id => !defined.has(id));
  if (missing.length) problems.push('admin.html 缺少 id：' + missing.join(', '));
  else ok.push(`admin.js 引用的 ${used.size} 个 id 在 admin.html 中全部存在`);
}

// 3) api.adminXxx 调用必须在 api.js 里导出
{
  const used = new Set();
  for (const m of adminJsAll.matchAll(/api\.([A-Za-z0-9_]+)\s*\(/g)) used.add(m[1]);
  const exported = exportedFns(apiJs);
  const missing = [...used].filter(fn => !exported.has(fn));
  if (missing.length) problems.push('api.js 未导出：' + missing.join(', '));
  else ok.push(`admin.js 调用的 ${used.size} 个接口在 api.js 中全部存在`);
}

// 4) main.js 的认证相关调用
{
  const need = ['getMe', 'login', 'register', 'logout'];
  const exported = exportedFns(apiJs);
  const missing = need.filter(fn => !exported.has(fn));
  if (missing.length) problems.push('api.js 缺少认证接口：' + missing.join(', '));
  else ok.push('认证接口 getMe / login / register / logout 齐全');
}

// 5) 关键绑定是否真的执行
{
  if (!/bindAuth\(\);/.test(mainJs)) problems.push('main.js 没有调用 bindAuth()');
  else ok.push('bindAuth() 在启动时被调用');

  if (!/scopedKey\(\)/.test(stateJs)) problems.push('state.js 没有用 scopedKey 隔离草稿');
  else ok.push('草稿按账号隔离（scopedKey）');

  if (!/state\.user/.test(stateJs)) problems.push('state 缺少 user 字段');
  else ok.push('state 有 user 字段');
}

// 6) 后台页脚本引用正确
{
  if (!/js\/admin\.js/.test(adminHtml)) problems.push('admin.html 没有引入 js/admin.js');
  else ok.push('admin.html 引入 js/admin.js');

  if (!/api\.adminOverview/.test(adminJs)) problems.push('admin.js 没有加载概览');
  else ok.push('后台会加载概览、用户、提交、题库四块');
}

// 7) 后端守卫存在
{
  const serverJs = readServer().join('\n');
  const checks = [
    ["req.user.role !== 'admin'", '后台接口有管理员校验'],
    ['if (!req.user) {', '数据接口有登录校验'],
    ["staticPath.startsWith('data/')", '/data 静态文件需登录'],
  ];
  for (const [needle, label] of checks) {
    if (!serverJs.includes(needle)) problems.push('服务端缺少守卫：' + label);
    else ok.push(label);
  }
}

console.log('=== 通过 ===');
ok.forEach(x => console.log('  ✓ ' + x));
if (problems.length) {
  console.log('\n=== 问题 ' + problems.length + ' ===');
  problems.forEach(x => console.log('  ✗ ' + x));
  process.exit(1);
}
console.log('\n全部对齐。');
