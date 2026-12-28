/**
 * 多轮对话实测（diag，默认不跑）：连续两轮问答 + 引用上一轮回答 + 会话历史读取。
 * 需要本机模型可用；首次调用会加载模型，耗时数十秒。
 * 用法：node tools/check-ai-chat-live.js
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data-test-chat-live');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || 5447;
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'chat-live-admin-1234';
const sleep = ms => new Promise(r => setTimeout(r, ms));

fs.rmSync(DATA, { recursive: true, force: true });
const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1', ADMIN_PASSWORD: PASS, PYEXAM_DATA_DIR: DATA, PYEXAM_AI_WARMUP: '0', PYEXAM_TEST_MODE: '1' },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

let token = '';
async function post(body) {
  const res = await fetch(BASE + '/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(240000),
  });
  let data = null;
  try { data = await res.json(); } catch { /* ignore */ }
  return { status: res.status, data };
}

try {
  let ready = false;
  for (let i = 0; i < 100; i++) { await sleep(300); if (/机考训练/.test(log)) { ready = true; break; } }
  if (!ready) throw Error('服务未就绪');
  await sleep(600);
  const login = await fetch(BASE + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'administrator', password: PASS }),
  }).then(r => r.json());
  token = login.token;
  assert.ok(token, '管理员登录失败');

  const first = await post({ action: 'ask', task: 'learn', text: '用一句话解释二分查找。', strength: 'light' });
  assert.equal(first.status, 200, JSON.stringify(first.data).slice(0, 200));
  assert.ok(first.data.answer.length > 10, '第一轮回答为空');
  assert.equal(first.data.chat.messages.length, 2);
  const chatId = first.data.chat.id;
  const answerId = first.data.chat.messages[1].id;

  const second = await post({ action: 'ask', chatId, task: 'hint', text: '那它的边界条件怎么处理？', quoteId: answerId, strength: 'light', model: 'advanced' });
  assert.equal(second.status, 200, JSON.stringify(second.data).slice(0, 200));
  assert.ok(second.data.answer.length > 10, '第二轮回答为空');
  assert.equal(second.data.chat.messages.length, 4, '两轮后应有 4 条消息');
  assert.equal(second.data.chat.messages[2].role, 'user');
  assert.equal(second.data.chat.messages[2].quote.id, answerId, '第二轮应保存引用');
  assert.equal(second.data.chat.messages[3].role, 'assistant');
  assert.equal(second.data.chat.messages[3].model, 'advanced', '指定模型应生效');

  const list = await post({ action: 'list' });
  assert.equal(list.data.chats.length, 1);
  assert.equal(list.data.chats[0].count, 4);
  const got = await post({ action: 'get', id: chatId });
  assert.equal(got.data.chat.messages.length, 4);
  assert.equal(got.data.chat.title.length > 0, true);

  const disk = JSON.parse(fs.readFileSync(path.join(DATA, 'ai-chats.json'), 'utf8'));
  assert.equal(disk.length, 1);
  assert.ok(!JSON.stringify(disk).includes('那它的边界条件怎么处理'), '消息正文不应明文落盘');

  console.log('多轮对话实测通过：2 轮问答 · 引用 ' + answerId.slice(0, 8) + '… · 历史 4 条 · 模型 advanced');
  console.log('第一轮回答：', first.data.answer.replace(/\s+/g, ' ').slice(0, 80));
  console.log('第二轮回答：', second.data.answer.replace(/\s+/g, ' ').slice(0, 80));
} catch (error) {
  console.error('多轮对话实测失败：', error.message);
  process.exitCode = 1;
} finally {
  child.kill();
  await sleep(600);
  fs.rmSync(DATA, { recursive: true, force: true });
}
