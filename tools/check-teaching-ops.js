/**
 * 阶段 9.2 教学资料组织回归（纯模块 + 临时数据目录）。
 * 覆盖：适用范围（全校 / 指定班级）与学期标签、旧资料兼容、学生可见性隔离、
 *      元数据更新免重建索引与版本递增、版本查看 / 回滚、撤回 / 恢复、
 *      班级已发布教学资料与周期汇总、审计标签登记。
 */
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const DATA = mkdtempSync(path.join(tmpdir(), 'judge-teaching-ops-'));
process.env.PYEXAM_DATA_DIR = DATA;
mkdirSync(DATA, { recursive: true });

const { SEEDS, SEED_VERSION } = await import('../server/knowledge-seed.js');
writeFileSync(path.join(DATA, 'knowledge-seeds.json'), JSON.stringify({
  version: SEED_VERSION,
  removed: SEEDS.map(seed => seed.id),
}));
writeFileSync(path.join(DATA, 'classes.json'), JSON.stringify([
  { id: 'c1', name: '高一 1 班', members: ['s1'], createdAt: 1 },
  { id: 'c2', name: '高一 2 班', members: ['s2'], createdAt: 2 },
]));

const { initVault, sealText } = await import('../server/vault.js');
await initVault();
const { knowledge, canView, scopeOf, classMaterials } = await import('../server/knowledge.js');
const { buildClassPeriod } = await import('../server/class-analytics.js');

const EMBEDDING = 'qwen3-embedding-0.6b-int8-v2';
const now = Date.now();
const legacyText = '旧版共享讲义正文：二分查找与边界处理。';
const c1Text = '高一 1 班专题讲义正文：动态规划入门与状态转移。';
const legacy = {
  id: 'doc-legacy', owner: 'admin1', title: sealText('旧版全校讲义'), shared: true,
  createdAt: now - 5000, updatedAt: now - 4000, embedding: EMBEDDING,
  content: sealText(legacyText), chunks: [{ text: sealText(legacyText), vector: '' }],
};
const classDoc = {
  id: 'doc-c1', owner: 'admin1', title: sealText('高一 1 班专题讲义'), shared: true,
  category: '课程讲义', term: '2026-2027-2', scope: 'classes', classIds: ['c1'],
  status: 'active', version: 2, createdAt: now - 3000, updatedAt: now - 2000, updatedBy: 'admin1',
  embedding: EMBEDDING, content: sealText(c1Text), chunks: [{ text: sealText(c1Text), vector: '' }],
  history: [{
    version: 1, at: now - 3000, actor: 'admin1', title: sealText('高一 1 班专题讲义'),
    category: '课程讲义', term: '2026-2027-1', scope: 'classes', classIds: ['c1'],
    shared: true, content: sealText(c1Text),
  }],
};
const withdrawn = {
  id: 'doc-withdrawn', owner: 'admin1', title: sealText('已撤回讲义'), shared: true,
  category: '课程讲义', term: '2026-2027-1', scope: 'school', classIds: [],
  status: 'withdrawn', withdrawnAt: now - 1500, version: 1,
  createdAt: now - 2500, updatedAt: now - 1500, embedding: EMBEDDING,
  content: sealText('撤回前内容：图论基础。'), chunks: [{ text: sealText('撤回前内容：图论基础。'), vector: '' }],
};
const personal = {
  id: 'doc-personal', owner: 'admin1', title: sealText('管理员私人备课'), shared: false,
  category: '备课', term: '', version: 1, createdAt: now - 1200, updatedAt: now - 1100,
  embedding: EMBEDDING, content: sealText('私人备课内容：贪心与反例。'),
  chunks: [{ text: sealText('私人备课内容：贪心与反例。'), vector: '' }],
};
writeFileSync(path.join(DATA, 'knowledge.json'), JSON.stringify([legacy, classDoc, withdrawn, personal]));

const admin = { id: 'admin1', role: 'admin', username: 'administrator' };
const s1 = { id: 's1', role: 'student', username: 'stu1' };
const s2 = { id: 's2', role: 'student', username: 'stu2' };
const s3 = { id: 's3', role: 'student', username: 'stu3' };
const setC1 = new Set(['c1']);
const setC2 = new Set(['c2']);

let passed = 0;
const failed = [];
function check(name, cond, detail = '') {
  if (cond) { passed += 1; console.log('  ✓ ' + name); }
  else { failed.push(name + (detail ? ' — ' + detail : '')); console.error('  ✗ ' + name + (detail ? ' — ' + detail : '')); }
}
const idsOf = result => (result?.[1]?.documents || []).map(doc => doc.id).sort();
const rawRow = id => JSON.parse(readFileSync(path.join(DATA, 'knowledge.json'), 'utf8')).find(row => row.id === id);

try {
  // ① 纯函数：范围归一化与可见性矩阵
  check('旧资料默认按全校共享处理', scopeOf(legacy).scope === 'school' && scopeOf(legacy).classIds.length === 0);
  check('空班级范围回退为全校共享', scopeOf({ scope: 'classes', classIds: [] }).scope === 'school');
  check('本人资料始终可见', canView(personal, admin, null) && canView(personal, s1, setC1) === false);
  check('全校旧资料对所有学生可见', canView(legacy, s1, setC1) && canView(legacy, s3, new Set()));
  check('班级资料仅本班成员与管理员可见', canView(classDoc, s1, setC1)
    && !canView(classDoc, s2, setC2) && !canView(classDoc, s3, new Set()) && canView(classDoc, admin, null));
  check('未提供班级集合时按非成员处理', !canView(classDoc, s1, null));
  check('撤回资料学生不可见、管理员可见', !canView({ ...classDoc, status: 'withdrawn' }, s1, setC1)
    && !canView(withdrawn, s3, new Set()) && canView(withdrawn, admin, null));

  // ② 列表与查询：旧数据兼容与班级隔离
  const adminList = await knowledge(admin, { task: 'list' });
  check('管理员列表包含全部自建资料', adminList[0] === 200 && idsOf(adminList).join(',') === 'doc-c1,doc-legacy,doc-personal,doc-withdrawn', idsOf(adminList).join(','));
  const adminDocs = Object.fromEntries(adminList[1].documents.map(doc => [doc.id, doc]));
  check('旧资料摘要补齐默认字段', adminDocs['doc-legacy'].scope === 'school'
    && adminDocs['doc-legacy'].term === '' && adminDocs['doc-legacy'].version === 1
    && adminDocs['doc-legacy'].status === 'active' && adminDocs['doc-legacy'].versions === 0);
  check('管理员摘要返回班级范围与版本信息', adminDocs['doc-c1'].scope === 'classes'
    && adminDocs['doc-c1'].classIds.join(',') === 'c1' && adminDocs['doc-c1'].term === '2026-2027-2'
    && adminDocs['doc-c1'].version === 2 && adminDocs['doc-c1'].versions === 1);
  check('已撤回资料带撤回状态与时间', adminDocs['doc-withdrawn'].status === 'withdrawn' && adminDocs['doc-withdrawn'].withdrawnAt > 0);

  const s1List = await knowledge(s1, { task: 'list' });
  check('本班学生可见全校与本班资料', s1List[0] === 200 && idsOf(s1List).join(',') === 'doc-c1,doc-legacy', idsOf(s1List).join(','));
  const s2List = await knowledge(s2, { task: 'list' });
  check('其他班学生看不到定向资料', s2List[0] === 200 && idsOf(s2List).join(',') === 'doc-legacy', idsOf(s2List).join(','));
  const s3List = await knowledge(s3, { task: 'list' });
  check('无班级学生仅见全校资料', s3List[0] === 200 && idsOf(s3List).join(',') === 'doc-legacy', idsOf(s3List).join(','));
  const studentDoc = s1List[1].documents.find(doc => doc.id === 'doc-c1');
  check('学生摘要不暴露定向班级编号', studentDoc.scope === 'classes' && Array.isArray(studentDoc.classIds) && studentDoc.classIds.length === 0 && studentDoc.editable === false);

  const s1Get = await knowledge(s1, { task: 'get', id: 'doc-c1' });
  check('本班学生可读取定向资料原文', s1Get[0] === 200 && s1Get[1].text === c1Text);
  const s2Get = await knowledge(s2, { task: 'get', id: 'doc-c1' });
  check('其他班学生读取定向资料被拒绝', s2Get[0] === 404);
  const withdrawnGet = await knowledge(s1, { task: 'get', id: 'doc-withdrawn' });
  check('学生读取撤回资料被拒绝', withdrawnGet[0] === 404);
  const adminWithdrawnGet = await knowledge(admin, { task: 'get', id: 'doc-withdrawn' });
  check('管理员仍可读取撤回资料以恢复', adminWithdrawnGet[0] === 200 && adminWithdrawnGet[1].text.includes('图论基础'));

  // ③ 元数据更新：免重建索引、版本递增、历史快照
  const studentAdd = await knowledge(s1, { task: 'add', id: 'doc-c1', title: '高一 1 班专题讲义', text: c1Text, shared: true });
  check('学生不能借更新修改共享资料', studentAdd[0] === 403);
  const blankScope = await knowledge(admin, { task: 'add', title: '空范围', text: '测试', shared: true, scope: 'classes', classIds: [] });
  check('指定班级但未选班级被拒绝', blankScope[0] === 400, `HTTP ${blankScope[0]}`);
  const badClass = await knowledge(admin, { task: 'add', title: '坏班级', text: '测试', shared: true, scope: 'classes', classIds: ['nope'] });
  check('不存在的班级被拒绝', badClass[0] === 400, `HTTP ${badClass[0]}`);
  const longTerm = await knowledge(admin, { task: 'add', id: 'doc-c1', title: '高一 1 班专题讲义', text: c1Text, shared: true, term: '学'.repeat(41) });
  check('超长学期标签被拒绝', longTerm[0] === 400, `HTTP ${longTerm[0]}`);
  const badScope = await knowledge(admin, { task: 'add', id: 'doc-c1', title: '高一 1 班专题讲义', text: c1Text, shared: true, scope: 'world' });
  check('非法适用范围被拒绝', badScope[0] === 400, `HTTP ${badScope[0]}`);

  const updated = await knowledge(admin, {
    task: 'add', id: 'doc-c1', title: '高一 1 班专题讲义', category: '课程讲义',
    term: '2026-2027-3', scope: 'classes', classIds: ['c1', 'c2'], shared: true, text: c1Text,
  });
  check('元数据更新成功且复用原索引', updated[0] === 200 && updated[1].updated === true && updated[1].document.chunks === 1, `HTTP ${updated[0]} ${updated[1]?.error || ''}`);
  check('更新后版本递增且保留快照', updated[1].document.version === 3 && updated[1].document.versions === 2
    && updated[1].document.term === '2026-2027-3' && updated[1].document.classIds.sort().join(',') === 'c1,c2');
  const s2AfterUpdate = await knowledge(s2, { task: 'list' });
  check('新增适用班级后该班学生可见', idsOf(s2AfterUpdate).includes('doc-c1'));

  const versions = await knowledge(admin, { task: 'versions', id: 'doc-c1' });
  check('版本记录包含当前与历史版本', versions[0] === 200 && versions[1].versions.map(v => v.version).join(',') === '3,2,1'
    && versions[1].versions[0].current === true && versions[1].versions.every(v => !v.text), JSON.stringify((versions[1]?.versions || []).map(v => v.version)));
  const studentVersions = await knowledge(s1, { task: 'versions', id: 'doc-c1' });
  check('学生不能查看版本记录', studentVersions[0] === 404);
  const oldVersion = await knowledge(admin, { task: 'version', id: 'doc-c1', version: 1 });
  check('可查看历史版本内容与学期', oldVersion[0] === 200 && oldVersion[1].term === '2026-2027-1'
    && oldVersion[1].text === c1Text && oldVersion[1].current === false);
  const missingVersion = await knowledge(admin, { task: 'version', id: 'doc-c1', version: 99 });
  check('不存在的版本返回 404', missingVersion[0] === 404);

  // ④ 撤回 / 恢复与审计标签
  const studentWithdraw = await knowledge(s1, { task: 'withdraw', id: 'doc-c1' });
  check('学生不能撤回共享资料', studentWithdraw[0] === 404);
  const personalWithdraw = await knowledge(admin, { task: 'withdraw', id: 'doc-personal' });
  check('个人资料不可撤回', personalWithdraw[0] === 400);
  const withdrawnRes = await knowledge(admin, { task: 'withdraw', id: 'doc-c1' });
  check('管理员撤回共享资料', withdrawnRes[0] === 200 && withdrawnRes[1].document.status === 'withdrawn' && rawRow('doc-c1').withdrawnAt > 0);
  const s1AfterWithdraw = await knowledge(s1, { task: 'list' });
  const s2AfterWithdraw = await knowledge(s2, { task: 'list' });
  check('撤回后学生列表与原文均不可见', !idsOf(s1AfterWithdraw).includes('doc-c1') && !idsOf(s2AfterWithdraw).includes('doc-c1')
    && (await knowledge(s1, { task: 'get', id: 'doc-c1' }))[0] === 404);
  const adminAfterWithdraw = await knowledge(admin, { task: 'list' });
  check('撤回后管理员仍可管理', idsOf(adminAfterWithdraw).includes('doc-c1'));
  const withdrawAgain = await knowledge(admin, { task: 'withdraw', id: 'doc-c1' });
  check('重复撤回幂等', withdrawAgain[0] === 200 && withdrawAgain[1].already === true);
  const restored = await knowledge(admin, { task: 'restore', id: 'doc-c1' });
  check('管理员恢复共享资料', restored[0] === 200 && restored[1].document.status === 'active' && rawRow('doc-c1').withdrawnAt === undefined);
  const s1Restored = await knowledge(s1, { task: 'list' });
  check('恢复后本班学生重新可见', idsOf(s1Restored).includes('doc-c1'));
  const auditLabels = readFileSync(path.join(process.cwd(), 'public/js/audit-labels.js'), 'utf8');
  check('审计标签覆盖更新/撤回/恢复/回滚', ['knowledge.update', 'knowledge.withdraw', 'knowledge.restore', 'knowledge.rollback']
    .every(key => auditLabels.includes(`'${key}'`)));

  // ⑤ 版本回滚：快照内容与当前一致时复用索引，元数据按历史版本恢复
  const rollback = await knowledge(admin, { task: 'rollback', id: 'doc-c1', version: 1 });
  check('回滚历史版本生成新版本', rollback[0] === 200 && rollback[1].rolledBackTo === 1 && rollback[1].document.version === 4, `HTTP ${rollback[0]} ${rollback[1]?.error || ''}`);
  check('回滚恢复历史学期与范围', rollback[1].document.term === '2026-2027-1'
    && rollback[1].document.scope === 'classes' && rollback[1].document.classIds.join(',') === 'c1');
  const s2AfterRollback = await knowledge(s2, { task: 'list' });
  check('回滚移除其他班可见性', !idsOf(s2AfterRollback).includes('doc-c1'));
  const rollbackCurrent = await knowledge(admin, { task: 'rollback', id: 'doc-c1', version: 4 });
  check('回滚当前版本被拒绝', rollbackCurrent[0] === 409);
  const versionsAfterRollback = await knowledge(admin, { task: 'versions', id: 'doc-c1' });
  check('回滚后版本记录完整', versionsAfterRollback[1].versions.map(v => v.version).join(',') === '4,3,2,1',
    JSON.stringify((versionsAfterRollback[1]?.versions || []).map(v => v.version)));

  // ⑥ 班级教学资料与周期汇总
  const c1Materials = await classMaterials('c1');
  const c2Materials = await classMaterials('c2');
  check('本班教学资料包含全校与本班定向资料', c1Materials.map(item => item.id).sort().join(',') === 'doc-c1,doc-legacy', JSON.stringify(c1Materials.map(item => item.id)));
  check('其他班教学资料不含未定向到该班的资料', c2Materials.map(item => item.id).join(',') === 'doc-legacy', JSON.stringify(c2Materials.map(item => item.id)));
  check('教学资料字段完整且排除撤回/个人资料', c1Materials[0].term === '2026-2027-1' && c1Materials[0].scope === 'classes'
    && c1Materials[0].version === 4 && !c1Materials.some(item => item.id === 'doc-withdrawn' || item.id === 'doc-personal'));
  const emptyMaterials = await classMaterials('c-unknown');
  check('未知班级仍返回全校共享资料', emptyMaterials.map(item => item.id).join(',') === 'doc-legacy');

  const period = buildClassPeriod({
    classInfo: { id: 'c1', name: '高一 1 班', members: ['s1', 's2', 'ghost'] },
    users: [s1, s2],
    submissions: [
      { userId: 's1', ts: now - 1000, all: true },
      { userId: 's1', ts: now - 500, all: false },
      { userId: 's2', ts: now - 40 * 24 * 3600 * 1000, all: true },
      { userId: 'ghost', ts: now - 1000, all: true },
      { userId: 's3', ts: now - 1000, all: true },
    ],
    materials: [
      { term: '2026-2027-1', updatedAt: 1000 },
      { term: '2026-2027-1', updatedAt: 3000 },
      { term: '2026-2027-2', updatedAt: 2000 },
      { term: '', updatedAt: 500 },
    ],
    now,
    days: 30,
  });
  check('周期汇总仅统计存活本班成员近 30 天提交', period.days === 30 && period.members === 2
    && period.activeStudents === 1 && period.submissions === 2 && period.passed === 1, JSON.stringify(period));
  check('周期汇总按学期聚合教学资料', period.materials === 4 && period.terms.length === 3
    && period.terms[0].term === '2026-2027-1' && period.terms[0].materials === 2 && period.terms[0].updatedAt === 3000
    && period.terms.some(item => item.term === '未标注学期'));

  // ⑦ 旧资料版本接口兼容
  const legacyVersions = await knowledge(admin, { task: 'versions', id: 'doc-legacy' });
  check('旧资料可读取仅含当前的版本记录', legacyVersions[0] === 200 && legacyVersions[1].versions.length === 1
    && legacyVersions[1].versions[0].current === true && legacyVersions[1].versions[0].version === 1);
} finally {
  try { rmSync(DATA, { recursive: true, force: true }); } catch { /* 清理失败不影响结论 */ }
}

if (failed.length) {
  console.error(`\n教学资料组织回归失败 ${failed.length} 项：`);
  for (const item of failed) console.error('  - ' + item);
  process.exitCode = 1;
} else {
  console.log(`\n教学资料组织回归通过：${passed} 项断言`);
  assert.ok(passed >= 30, '断言数量不足');
}
