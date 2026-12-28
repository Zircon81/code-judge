/**
 * 回归护栏自检：确保「用例」真的会失败。
 *
 * 背景：2026-12 核对时发现 54 个 core 脚本里有 24 个只打印 JSON，
 * 既不等断言、也不设退出码 —— 判题坏了、C/C++ 判不了，运行器仍报「全部通过」。
 * 这个脚本把「core 脚本必须带机读结论」变成一条常驻断言，
 * 并检查分级表与磁盘文件一致，避免新增脚本悄悄变成纯打印。
 *
 * 用法：node tools/check-harness.js
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TIERS } from './test-tiers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TOOLS = path.join(ROOT, 'tools');

/**
 * 判定一个脚本有没有「失败信号」。
 *
 * 三种都算：设置退出码、使用 node:assert、输出 FAIL/✗ 让运行器识别。
 * 只看静态文本是有意的：动态执行 200 多个脚本不可能放进一条自检里。
 */
export function hasFailureSignal(source) {
  if (/process\.exitCode\s*=/.test(source)) return true;
  if (/process\.exit\s*\(/.test(source)) return true;
  if (/from ['"]node:assert|require\(['"]node:assert/.test(source)) return true;
  if (/\[FAIL\]|\bFAIL\b|✗/.test(source)) return true;
  return false;
}

/*
 * 白名单：确属「观测型」的 core 脚本。
 *
 * 目前为空。以后若确实需要一个只记录数据的脚本，必须在这里写明理由，
 * 否则自检失败 —— 这是为了防止「顺手加一个只看输出的用例」再次发生。
 */
const OBSERVATIONAL_ALLOWED = new Map([]);

const files = fs.readdirSync(TOOLS)
  .filter(name => /^check-.*\.js$/.test(name))
  .sort();

const tierFiles = new Set();
for (const list of Object.values(TIERS)) {
  for (const name of list) tierFiles.add(name);
}

const missingFromTiers = files.filter(name => !tierFiles.has(name));
/* 只校验 check-*.js：分级表里还登记了 audit-bank.mjs 等辅助脚本 */
const phantom = [...tierFiles]
  .filter(name => /^check-.*\.js$/.test(name) && !files.includes(name));

const unguardedCore = [];
const allowedObservational = [];
for (const name of TIERS.core) {
  if (!files.includes(name)) continue;
  const source = fs.readFileSync(path.join(TOOLS, name), 'utf8');
  if (hasFailureSignal(source)) continue;
  if (OBSERVATIONAL_ALLOWED.has(name)) allowedObservational.push(name);
  else unguardedCore.push(name);
}

/*
 * 判定函数本身也要能识别两种输入：
 * 纯打印必须被判为「没有信号」，典型退出码写法必须被判为「有信号」。
 * 少了这一步，hasFailureSignal 写成恒真也能让整条自检通过。
 */
const predicateSelfCheck = hasFailureSignal("console.log(JSON.stringify(out, null, 1));") === false
  && hasFailureSignal('if (!out.verdict.allOk) process.exitCode = 1;') === true
  && hasFailureSignal("import assert from 'node:assert';") === true;

const verdict = {
  scriptsFound: files.length > 0,
  predicateSelfCheck,
  everyScriptRegistered: missingFromTiers.length === 0,
  noPhantomEntries: phantom.length === 0,
  coreGuarded: unguardedCore.length === 0,
};
const allPass = Object.values(verdict).every(Boolean);

console.log(JSON.stringify({
  scripts: files.length,
  core: TIERS.core.length,
  missingFromTiers,
  phantom,
  unguardedCore,
  allowedObservational,
  verdict: { ...verdict, allPass },
}, null, 1));

if (!allPass) process.exitCode = 1;
