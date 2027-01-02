/**
 * 审计动作的中文映射要和服务端埋点对齐。
 *
 * 漏一个，后台「操作审计」那一列就会混进一条英文原名 ——
 * 老师看不懂 user.kickSession 是什么，但看得懂「下线设备」。
 *
 * 这里直接扫服务端所有 audit(req, 'xxx') 埋点，
 * 逐个确认在前端的映射表里有登记。
 */
import fs from 'node:fs';
import path from 'node:path';

function serverSources(dir = 'server') {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...serverSources(target));
    else if (entry.name.endsWith('.js')) out.push(fs.readFileSync(target, 'utf8'));
  }
  return out;
}

const out = {};

try {
  const server = serverSources().join('\n');

  /* 静态 action（含安全模块里 auditOnce('...') 的封装写法） */
  const actions = new Set();
  for (const m of server.matchAll(/audit\(req,\s*'([^']+)'/g)) actions.add(m[1]);
  for (const m of server.matchAll(/auditOnce\(\s*'([^']+)'/g)) actions.add(m[1]);

  /* 动态拼接的（三元表达式 / 前缀拼接选出来的），手工点名 */
  const dynamic = [
    'class.addMembers', 'class.removeMembers', 'ai.quota.configure', 'ai.quota.reset',
    'security.policy.set', 'security.ip.ban', 'security.ip.unban',
    'security.ip.whitelist', 'security.ip.unwhitelist',
    'security.user.lock', 'security.user.unlock', 'security.events.clear',
    'security.automationDetected', 'security.environmentBlocked',
  ];
  for (const a of dynamic) actions.add(a);
  /* security.js 里 `'security.' + result.action` 的前缀表达式会扫出 `security.`，不是真实动作 */
  for (const a of [...actions]) if (a.endsWith('.')) actions.delete(a);

  const admin = fs.readFileSync('public/js/audit-labels.js', 'utf8');
  const table = admin.match(/const AUDIT_LABELS = \{([\s\S]*?)\};/)[1];
  const known = new Set([...table.matchAll(/'([^']+)':/g)].map(m => m[1]));

  out.serverActions = [...actions].sort();
  out.missing = out.serverActions.filter(a => !known.has(a));

  /* 映射表里不该有服务端根本没用的死键 */
  out.stale = [...known].filter(a => !actions.has(a));
} catch (e) {
  out.fatal = e.message;
}

const verdict = {
  allMapped: (out.missing || []).length === 0,
  noStaleKeys: (out.stale || []).length === 0,
  actionCountAtLeast: (out.serverActions || []).length >= 26,
};

const allOk = Object.values(verdict).every(Boolean);
console.log(JSON.stringify({ ...out, verdict, allOk }, null, 1));
if (!allOk) process.exitCode = 1;
