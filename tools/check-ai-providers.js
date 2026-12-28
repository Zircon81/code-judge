/**
 * 外部 API 服务商与个人 API Key 回归（不依赖真实网络与本地模型）：
 *   ① 后台服务商配置：密钥加密落盘、接口只返回掩码、省略密钥保留原值
 *   ② 外部模型：目录与权限、非流式 / 流式 / 视觉调用、模型列表与连通性测试
 *   ③ 个人 API：加密存储、仅本人可见、自动调度优先个人模型、配额不计费仍记统计
 *   ④ 策略与安全：管理员开关、普通用户禁止 http / 内网地址、错误不泄露 Key
 * 用法：node tools/check-ai-providers.js
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'judge-providers-'));
process.env.PYEXAM_DATA_DIR = dir;

const calls = [];
const mock = http.createServer((req, res) => {
  let raw = '';
  req.on('data', chunk => { raw += chunk; });
  req.on('end', () => {
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'mock-chat' }, { id: 'mock-vision' }, { id: 'bad model' }] }));
      return;
    }
    if (req.url === '/v1/chat/completions') {
      let body = {};
      try { body = JSON.parse(raw); } catch { /* 非法 JSON 按空对象处理 */ }
      const auth = req.headers.authorization || '';
      calls.push({ auth, body });
      if (!['Bearer sk-test-1234567890', 'Bearer sk-student-1234567890', 'Bearer sk-wrong-000000000'].includes(auth)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'invalid key ' + auth } }));
        return;
      }
      if (auth.includes('sk-wrong')) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'invalid key ' + auth } }));
        return;
      }
      const last = body.messages?.[body.messages.length - 1];
      const hasImage = Array.isArray(last?.content) && last.content.some(part => part.type === 'image_url');
      if (body.stream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: 'mock-' } }] }) + '\n\n');
        res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: 'stream' } }] }) + '\n\n');
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ model: body.model, choices: [{ message: { content: hasImage ? 'vision-ok' : 'mock-answer' } }] }));
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });
});
await new Promise(resolve => mock.listen(0, '127.0.0.1', resolve));
const baseUrl = `http://127.0.0.1:${mock.address().port}/v1`;

const { initVault } = await import('../server/vault.js');
await initVault();
const engine = await import('../server/ai-engine.js');
const providers = await import('../server/ai-providers.js');
const usage = await import('../server/ai-usage.js');

try {
  /* ① 后台服务商配置与密钥保护 */
  const saved = await engine.manageAI({ action: 'save', config: {
    externalProviders: [{
      id: 'mock', preset: 'custom', label: 'Mock API', baseUrl, apiKey: 'sk-test-1234567890', enabled: true,
      models: [{ name: 'mock-chat', label: 'Mock Chat', vision: false }, { name: 'mock-vision', label: 'Mock Vision', vision: true }],
    }],
  } });
  assert.equal(saved[0], 200, '保存外部服务商配置应成功');
  const mgmt = engine.aiManagement();
  const pub = mgmt.config.externalProviders[0];
  assert.equal(pub.hasKey, true);
  assert.equal(pub.keyHint, 'sk-••••7890');
  assert.equal('apiKey' in pub, false, '管理接口不得返回 apiKey');
  assert.ok(mgmt.presets.length >= 5, '应返回服务商预设');
  const disk = JSON.parse(readFileSync(path.join(dir, 'ai-config.json'), 'utf8'));
  assert.ok(disk.externalProviders[0].apiKey.startsWith('enc:v1:'), '服务商密钥应加密落盘');
  assert.ok(!JSON.stringify(disk).includes('sk-test-1234567890'), '磁盘不应出现明文 Key');
  assert.ok(engine.aiStatus('admin').catalog.some(item => item.id === 'api:mock:mock-chat' && item.installed), '外部模型应进入模型目录');
  assert.equal(engine.modelAllowed('student', 'api:mock:mock-chat'), false, '未开放时学生不可使用外部模型');

  const again = await engine.manageAI({ action: 'save', config: { ...mgmt.config, externalProviders: [{ ...pub }] } });
  assert.equal(again[0], 200);
  assert.equal(again[1].config.externalProviders[0].hasKey, true, '保存时省略密钥应保留原密钥');

  /* ② 外部模型调用 */
  const chat = await engine.infer('assistant', { model: 'api:mock:mock-chat', task: 'free', prompt: 'hi' });
  assert.equal(chat[0], 200);
  assert.equal(chat[1].answer, 'mock-answer');
  assert.equal(chat[1].model, 'api:mock:mock-chat');
  assert.equal(calls.at(-1).auth, 'Bearer sk-test-1234567890', '应使用后台配置的 Key');
  let streamed = '';
  const stream = await engine.inferStream('assistant', { model: 'api:mock:mock-chat', task: 'free', prompt: 'hi' }, delta => { streamed += delta; });
  assert.equal(stream[0], 200);
  assert.equal(streamed, 'mock-stream');
  assert.equal(stream[1].answer, 'mock-stream');
  const vision = await engine.infer('vision', { model: 'api:mock:mock-vision', task: 'photo', prompt: '识图', image: '/9j/4AAQSkZJRg==' });
  assert.equal(vision[0], 200);
  assert.equal(vision[1].answer, 'vision-ok', '支持图片的外部模型应直接识别图片');
  const models = await providers.fetchProviderModels({ baseUrl, apiKey: 'sk-test-1234567890', admin: true });
  assert.ok(models.includes('mock-chat') && !models.includes('bad model'), '模型列表应过滤非法标识');
  const probe = await providers.testProvider({ baseUrl, apiKey: 'sk-test-1234567890', model: 'mock-chat', admin: true });
  assert.equal(probe.ok, true);

  const config = engine.aiManagement().config;
  await engine.manageAI({ action: 'save', config: { ...config, access: { ...config.access, studentModels: ['auto', 'advanced', 'api:mock:mock-chat'] } } });
  assert.equal(engine.modelAllowed('student', 'api:mock:mock-chat'), true, '勾选后学生可使用外部模型');

  /* ③ 个人 API Key */
  const student = { id: 'u-provider-student', role: 'student', username: 'stu', nickname: '学生' };
  const personal = providers.saveUserProvider(student.id, {
    preset: 'custom', baseUrl, apiKey: 'sk-student-1234567890', models: ['mock-chat'], defaultModel: 'mock-chat', enabled: true,
  }, null, { admin: true });
  assert.equal(personal.configured, true);
  assert.equal(personal.keyHint, 'sk-••••7890');
  assert.equal('apiKey' in personal, false, '个人配置接口不得返回 apiKey');
  const userDisk = JSON.parse(readFileSync(path.join(dir, 'ai-user-keys.json'), 'utf8'));
  assert.ok(userDisk[student.id].apiKey.startsWith('enc:v1:'), '个人 Key 应加密落盘');
  assert.ok(!JSON.stringify(userDisk).includes('sk-student-1234567890'), '磁盘不应出现个人明文 Key');
  assert.equal(engine.modelAllowed('student', 'byok:mock-chat', student), true);
  assert.equal(engine.modelAllowed('student', 'byok:mock-chat', { id: 'u-other', role: 'student' }), false, '个人模型仅本人可用');
  assert.ok(engine.aiStatus('student', student).catalog.some(item => item.id === 'byok:mock-chat' && item.personal));
  assert.equal(engine.aiStatus('student', { id: 'u-other', role: 'student' }).catalog.some(item => item.personal), false);
  assert.equal(engine.willUsePersonal(student, 'auto'), true);
  assert.equal(engine.routeDecision('assistant', { task: 'free', user: student }).model, 'byok:mock-chat');

  const adminPersonal = { id: 'u-provider-admin', role: 'admin', username: 'adminp' };
  providers.saveUserProvider(adminPersonal.id, {
    preset: 'custom', baseUrl, apiKey: 'sk-student-1234567890', models: ['mock-chat'], defaultModel: 'mock-chat', enabled: true,
  }, null, { admin: true });
  const personalCall = await engine.infer('assistant', { task: 'free', prompt: 'hi', user: adminPersonal });
  assert.equal(personalCall[0], 200);
  assert.equal(personalCall[1].model, 'byok:mock-chat');
  assert.equal(calls.at(-1).auth, 'Bearer sk-student-1234567890', '个人模型应使用本人 Key');

  const before = await usage.quotaInfo(student);
  for (let i = 0; i < 3; i++) await usage.recordUsage(student, { task: 'free', model: 'byok:mock-chat', inputText: 'a', outputText: 'b', billable: false });
  const after = await usage.quotaInfo(student);
  assert.equal(after.windows.fiveHour.usedRequests, before.windows.fiveHour.usedRequests, '个人调用不应计入平台配额');
  const detail = await usage.userUsageDetail(student);
  assert.ok(detail.totals.requests >= 3, '个人调用仍应计入用量统计');
  assert.ok(detail.recent.some(row => row.personal === true), '明细应标记为个人调用');

  /* ④ 策略与安全 */
  await engine.manageAI({ action: 'save', config: { ...engine.aiManagement().config, access: { ...engine.aiManagement().config.access, allowUserKeys: false } } });
  assert.equal(engine.allowUserKeys(student), false);
  assert.equal(engine.willUsePersonal(student, 'auto'), false);
  assert.equal(engine.modelAllowed('student', 'byok:mock-chat', student), false);
  assert.equal(engine.aiStatus('student', student).catalog.some(item => item.personal), false);
  await engine.manageAI({ action: 'save', config: { ...engine.aiManagement().config, access: { ...engine.aiManagement().config.access, allowUserKeys: true } } });

  assert.throws(() => providers.saveUserProvider('u-other', {
    preset: 'custom', baseUrl: 'http://127.0.0.1:1234/v1', apiKey: 'sk-abcdefgh1234', models: ['x'],
  }, null, { admin: false }), /HTTPS/, '普通用户不得使用 http 或内网地址');
  assert.throws(() => providers.saveUserProvider('u-other', {
    preset: 'custom', baseUrl: 'https://127.0.0.1/v1', apiKey: 'sk-abcdefgh1234', models: ['x'],
  }, null, { admin: false }), /内网/, '普通用户不得指向回环地址');

  const cleared = providers.saveUserProvider(student.id, { ...personal, apiKey: '', clearKey: true, baseUrl, models: ['mock-chat'], defaultModel: 'mock-chat' }, providers.getUserProvider(student.id), { admin: true });
  assert.equal(cleared.hasKey, false);
  assert.equal(cleared.configured, false);

  providers.saveUserProvider(adminPersonal.id, {
    preset: 'custom', baseUrl, apiKey: 'sk-wrong-000000000', models: ['mock-chat'], defaultModel: 'mock-chat', enabled: true,
  }, null, { admin: true });
  const bad = await engine.infer('assistant', { task: 'free', prompt: 'hi', user: adminPersonal });
  assert.equal(bad[0], 502);
  assert.match(bad[1].error, /个人 API 调用失败/);
  assert.ok(!bad[1].error.includes('sk-wrong'), '错误信息不得泄露 API Key');

  const clearedProvider = await engine.manageAI({ action: 'save', config: { ...engine.aiManagement().config, externalProviders: [{ ...engine.aiManagement().config.externalProviders[0], clearKey: true }] } });
  assert.equal(clearedProvider[0], 200);
  assert.equal(clearedProvider[1].config.externalProviders[0].hasKey, false, '后台清除密钥后 hasKey 应为 false');
  assert.ok(existsSync(path.join(dir, 'ai-config.json')));
} finally {
  mock.close();
  rmSync(dir, { recursive: true, force: true });
}
console.log('外部 API 与个人 Key 回归通过：后台服务商 9 项、外部模型 8 项、个人 API 14 项、策略与安全 6 项');
