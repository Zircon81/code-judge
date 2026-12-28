/**
 * P2 本地知识库 RAG 与 AI 调度回归（独立数据目录 + 独立端口）。
 *   ① 管理员发布共享资料、个人资料，向量随资料落盘
 *   ② 检索（searchOnly）返回命中片段与序号来源
 *   ③ 带生成问答返回回答；资料变更后旧索引失效
 *   ④ 学生看不到管理员个人资料，仅能看到共享资料
 *   ⑤ AI 管理接口可读配置、可切换调度策略并校验参数
 * 用法：node tools/check-ai-rag.mjs
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = process.env.PYEXAM_TEST_DIR ? path.resolve(ROOT, process.env.PYEXAM_TEST_DIR) : path.join(ROOT, 'data-test-ai');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || 5433;
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'test-admin-ai-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));

function client() {
  let token = '';
  return async (pathname, { method = 'GET', body } = {}) => {
    const headers = {};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(BASE + pathname, {
      method, headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(300000),
    });
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    if (data && data.token) token = data.token;
    return { status: res.status, data };
  };
}

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? '  [通过]' : '  [失败]'} ${name}${detail ? '  ' + detail : ''}`);
}

await rm(DATA, { recursive: true, force: true });
const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1', ADMIN_PASSWORD: PASS, PYEXAM_DATA_DIR: DATA, PYEXAM_AI_WARMUP: '0' },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

try {
  let ready = false;
  for (let i = 0; i < 100; i++) { await sleep(300); if (/机考训练/.test(log)) { ready = true; break; } }
  if (!ready) throw Error('服务未就绪\n' + log.slice(-800));
  await sleep(800);

  const admin = client();
  const student = client();
  const login = await admin('/api/auth/login', { method: 'POST', body: { username: 'administrator', password: PASS } });
  check('管理员登录', login.status === 200, `HTTP ${login.status}`);
  const reg = await student('/api/auth/register', { method: 'POST', body: { username: 'ragstudent', password: 'ragpass2468' } });
  check('学生注册', reg.status === 200 || reg.status === 201, `HTTP ${reg.status}`);

  // ① 发布共享资料与个人资料
  const guide = [
    '二分查找与边界处理讲义',
    '二分查找只能在有序序列上进行。每次取中点 mid = (lo + hi) / 2，比较 a[mid] 与目标值。',
    '查找第一个大于等于目标的位置时，循环条件为 lo < hi；若 a[mid] >= target 则 hi = mid，否则 lo = mid + 1。',
    '闭区间写法使用 lo <= hi，循环结束时未找到则返回 -1。注意 mid 计算使用 lo + (hi - lo) / 2 防止整数溢出。',
    '边界错误常见于区间开闭与返回值选择不一致，例如把 lower_bound 写成 upper_bound 会跳过重复元素。',
  ].join('\n');
  const priv = [
    '管理员私人备课笔记',
    '差分约束系统可以转化为最短路问题：对于不等式 x[j] - x[i] <= c，建立从 i 到 j 权重为 c 的边。',
    '若图中存在负环则不等式组无解。SPFA 可用于判定负环，但最坏复杂度较高，可用 Bellman-Ford 替代。',
  ].join('\n');
  const a1 = await admin('/api/knowledge', { method: 'POST', body: { task: 'add', title: '二分查找讲义', text: guide, shared: true } });
  check('管理员发布共享资料', a1.status === 200 && a1.data?.document?.chunks > 0, `HTTP ${a1.status} 片段 ${a1.data?.document?.chunks}`);
  const a2 = await admin('/api/knowledge', { method: 'POST', body: { task: 'add', title: '管理员私人笔记', text: priv } });
  check('管理员添加个人资料', a2.status === 200 && a2.data?.document?.chunks > 0, `HTTP ${a2.status}`);

  const list = await admin('/api/knowledge', { method: 'POST', body: { task: 'list' } });
  const mine = (list.data?.documents || []).filter(d => !d.seed);
  const seeds = (list.data?.documents || []).filter(d => d.seed);
  check('管理员资料列表', list.status === 200 && mine.length === 2, `自建 ${mine.length} 份`);
  check('知识库预置资料自动写入', seeds.length === 7 && seeds.some(d => /平台使用/.test(d.title)) && seeds.every(d => d.shared), `预置 ${seeds.length} 份`);

  // ② 仅检索：向量 + 词项 + 重排
  const search = await admin('/api/knowledge', { method: 'POST', body: { task: 'ask', query: '二分查找第一个大于等于目标的位置怎么写', searchOnly: true, scope: 'all' } });
  const titles = (search.data?.sources || []).map(s => s.title);
  check('检索返回命中资料', search.status === 200 && search.data.sources.length > 0 && titles.includes('二分查找讲义'), `命中 ${search.data?.sources?.length} 条 ${JSON.stringify(titles)}`);
  check('检索结果带相关度与序号', (search.data?.sources || []).every(s => s.number >= 1 && s.relevance > 0));

  // ③ 带生成问答
  const ask = await admin('/api/knowledge', { method: 'POST', body: { task: 'ask', query: '二分查找的区间边界和溢出怎么处理', scope: 'all' } });
  const answer = String(ask.data?.answer || '');
  check('RAG 问答返回回答', ask.status === 200 && answer.length > 20, `HTTP ${ask.status} 长度 ${answer.length} 模型 ${ask.data?.model || '-'}`);
  check('问答附带引用来源', (ask.data?.sources || []).length > 0, `来源 ${ask.data?.sources?.length} 条`);

  // ④ 学生权限：看不到管理员私人资料
  const slist = await student('/api/knowledge', { method: 'POST', body: { task: 'list' } });
  const studentMine = (slist.data?.documents || []).filter(d => !d.seed);
  const studentSeeds = (slist.data?.documents || []).filter(d => d.seed);
  check('学生看不到管理员私人资料', slist.status === 200 && studentMine.length === 1 && studentSeeds.length === 7, `自建 ${studentMine.length} 份 · 预置 ${studentSeeds.length} 份`);
  const seedAsk = await student('/api/knowledge', { method: 'POST', body: { task: 'ask', query: '判题结果 TLE 和 RE 分别是什么意思', searchOnly: true, scope: 'all' } });
  check('可检索预置资料', seedAsk.status === 200 && (seedAsk.data?.sources || []).some(source => /判题结果/.test(source.title || '')), `来源 ${seedAsk.data?.sources?.length} 条`);
  const sask = await student('/api/knowledge', { method: 'POST', body: { task: 'ask', query: '差分约束和负环怎么判定', searchOnly: true, scope: 'all' } });
  const leaked = (sask.data?.sources || []).some(s => s.kind === '个人资料' || /私人/.test(s.title || ''));
  check('学生检索不泄露私人资料', sask.status === 200 && !leaked, `来源 ${sask.data?.sources?.length} 条`);
  const sadd = await student('/api/knowledge', { method: 'POST', body: { task: 'add', title: '越权共享', text: '测试内容', shared: true } });
  check('学生不能发布共享资料', sadd.status === 403, `HTTP ${sadd.status}`);

  // ⑤ 删除后旧索引失效
  const docId = a1.data.document.id;
  const rmDoc = await admin('/api/knowledge', { method: 'POST', body: { task: 'remove', id: docId } });
  check('管理员删除资料', rmDoc.status === 200, `HTTP ${rmDoc.status}`);
  const after = await admin('/api/knowledge', { method: 'POST', body: { task: 'ask', query: '二分查找第一个大于等于目标的位置', searchOnly: true, scope: 'all', documentId: docId } });
  check('删除后不再返回该资料', after.status === 200 && (after.data?.sources || []).length === 0, `剩余来源 ${after.data?.sources?.length}`);

  // 删除预置资料后不会在下次访问时自动恢复
  const delSeed = await admin('/api/knowledge', { method: 'POST', body: { task: 'remove', id: 'seed-oop-design' } });
  const listAfter = await admin('/api/knowledge', { method: 'POST', body: { task: 'list' } });
  const seedsAfter = (listAfter.data?.documents || []).filter(d => d.seed);
  check('删除预置资料后不会自动恢复', delSeed.status === 200 && seedsAfter.length === 6 && !seedsAfter.some(d => /面向对象/.test(d.title)), `剩余 ${seedsAfter.length} 份`);

  // ⑥ AI 调度管理
  const mg = await admin('/api/ai-management');
  check('AI 管理接口返回配置与状态', mg.status === 200 && mg.data.config && mg.data.status && mg.data.inventory, `策略 ${mg.data?.config?.strategy}`);
  const bad = await admin('/api/ai-management', { method: 'POST', body: { action: 'save', config: { strategy: 'invalid-strategy' } } });
  check('拒绝非法调度策略', bad.status === 400, `HTTP ${bad.status}`);
  const sv = await admin('/api/ai-management', { method: 'POST', body: { action: 'save', config: { strategy: 'quality', ragIdle: 600 } } });
  check('保存调度策略与空闲时间', sv.status === 200 && sv.data?.config?.strategy === 'quality' && sv.data?.config?.ragIdle === 600, `HTTP ${sv.status} 策略 ${sv.data?.config?.strategy}`);
  const saved = JSON.parse(readFileSync(path.join(DATA, 'ai-config.json'), 'utf8'));
  check('调度策略写入配置文件', saved.strategy === 'quality' && saved.ragIdle === 600, `策略 ${saved.strategy} 空闲 ${saved.ragIdle}s`);
  const badModel = await admin('/api/ai-management', { method: 'POST', body: { action: 'save', config: { customModels: [{ id: 'Bad_Id', label: 'x', file: 'x.gguf' }] } } });
  check('拒绝非法自定义模型', badModel.status === 400, `HTTP ${badModel.status}`);
  const badPath = await admin('/api/ai-management', { method: 'POST', body: { action: 'save', config: { customModels: [{ id: 'demo', label: 'Demo', file: '../evil.gguf' }] } } });
  check('拒绝越界模型文件路径', badPath.status === 400, `HTTP ${badPath.status}`);
  const savedModels = await admin('/api/ai-management', { method: 'POST', body: { action: 'save', config: { systemPrompt: '本校作业要求先写思路。', customModels: [{ id: 'demo-gguf', label: 'Demo 模型', file: 'demo.gguf' }] } } });
  check('保存自定义模型与系统提示词', savedModels.status === 200 && (savedModels.data?.config?.customModels || []).some(m => m.id === 'demo-gguf') && savedModels.data?.config?.systemPrompt.includes('先写思路'), `HTTP ${savedModels.status}`);
  const catalog = await admin('/api/tutor-status');
  check('模型列表包含自定义模型', catalog.status === 200 && (catalog.data?.catalog || []).some(m => m.id === 'demo-gguf' && m.custom && m.installed === false), `目录 ${(catalog.data?.catalog || []).length} 项`);
  const onDisk = JSON.parse(readFileSync(path.join(DATA, 'ai-config.json'), 'utf8'));
  check('自定义模型写入配置文件', Array.isArray(onDisk.customModels) && onDisk.customModels.some(m => m.id === 'demo-gguf') && onDisk.systemPrompt.includes('先写思路'));

  const failed = results.filter(r => !r.ok);
  console.log(`\n共 ${results.length} 项，通过 ${results.length - failed.length}，失败 ${failed.length}`);
  if (failed.length) process.exitCode = 1;
} catch (e) {
  console.error('测试异常：', e.message);
  process.exitCode = 1;
} finally {
  child.kill();
  await sleep(500);
  await rm(DATA, { recursive: true, force: true }).catch(() => {});
}
