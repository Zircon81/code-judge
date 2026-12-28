/**
 * 每日一题与打卡热力图。
 *   ① /api/daily 每天固定同一题，且是已发布的题
 *   ② 同一天重复请求结果一致
 *   ③ /api/heatmap 统计到刚才的提交
 *   ④ 匿名访问被拒
 * 用法：node tools/check-daily-heatmap.js
 */
import { spawn, execFileSync } from 'node:child_process';
import path from 'node:path';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_TEST = process.env.PYEXAM_TEST_DIR
  ? path.resolve(process.env.PYEXAM_TEST_DIR)
  : path.join(ROOT, 'data-test');
const PORT = Number(process.env.PYEXAM_TEST_PORT) || (5411);
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'test-admin-pass';
const sleep = ms => new Promise(r => setTimeout(r, ms));

await rm(DATA_TEST, { recursive: true, force: true });
const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1', ADMIN_PASSWORD: PASS, PYEXAM_DATA_DIR: DATA_TEST },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

const out = {};
try {
  for (let i = 0; i < 100; i++) { await sleep(300); if (/机考训练/.test(log)) break; }
  await sleep(700);

  const reg = await fetch(BASE + '/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'stu_daily', password: 'pass1234' }),
  });
  const { token } = await reg.json();
  const auth = { Authorization: 'Bearer ' + token };

  // ① 两次请求应一致
  const d1 = await (await fetch(BASE + '/api/daily', { headers: auth })).json();
  const d2 = await (await fetch(BASE + '/api/daily', { headers: auth })).json();
  out.daily = {
    date: d1.date,
    id: d1.question?.id,
    title: d1.question?.title,
    stable: d1.question?.id === d2.question?.id,
  };

  // ④ 匿名
  const anon = await fetch(BASE + '/api/daily');
  out.anonymousStatus = anon.status;

  // 打两次判题，看热力图
  for (const code of ['print(1)', 'print(2)']) {
    await fetch(BASE + '/api/judge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...auth },
      body: JSON.stringify({ questionId: 'b01', code }),
    });
  }
  await sleep(500);

  // ③ 热力图
  const h = await (await fetch(BASE + '/api/heatmap', { headers: auth })).json();
  const today = new Date();
  const pad = n => String(n).padStart(2, '0');
  const todayKey = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
  const mine = (h.days || []).find(d => d.date === todayKey);

  out.heatmap = {
    dayCount: (h.days || []).length,
    todayCount: mine ? mine.count : 0,
    todayKey,
  };

  // 另一个账号看不到我的打卡
  const reg2 = await fetch(BASE + '/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'stu_other', password: 'pass1234' }),
  });
  const t2 = (await reg2.json()).token;
  const h2 = await (await fetch(BASE + '/api/heatmap', { headers: { Authorization: 'Bearer ' + t2 } })).json();
  out.isolation = { otherDays: (h2.days || []).length };
} catch (e) {
  out.fatal = e.message;
} finally {
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { }
  await sleep(300);
  await rm(DATA_TEST, { recursive: true, force: true }).catch(() => {});
}

console.log(JSON.stringify(out, null, 1));
