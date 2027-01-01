/**
 * 考试监考与在线监控回归（核心层）。
 *
 * 覆盖：
 *   ① 在线状态模块：单会话心跳、同设备/同地址多标签不误判多端、不同设备/地址检测多端、
 *      多端违规冷却、未进入考试不计并发、隐藏页面宽限期、离线判定、只保存状态不保存输入内容
 *   ② 考试模块集成：activeExamFor 名单过滤、multi-device 事件默认只记录可配置计点、
 *      resultsForExam 附带 presence
 *   ③ 服务端接口：/api/exam/presence 鉴权、会话标识校验、心跳返回策略/计次状态、
 *      双端并发触发多端记录并在成绩监控数据中可见
 * 用法：node tools/check-exam-proctoring.js
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, copyFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(path.join(tmpdir(), 'judge-proctor-'));
process.env.PYEXAM_DATA_DIR = dir;
process.env.PYEXAM_TEST_MODE = '1';
process.env.PYEXAM_DISABLE_DOCKER = '1';

const UA_CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const UA_FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 Firefox/132.0';
const UA_ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

const presence = await import('../server/exam-presence.js');
const { recordPresence, presenceForExam, clearExamPresence, presenceStats } = presence;

/* ---------------- ① 在线状态模块 ---------------- */
{
  const now = 1_700_000_000_000;
  const first = recordPresence({
    examId: 'e1', uid: 'u1', sessionId: 'sess-aaaa1111', questionId: 'q1',
    entered: true, fullscreen: true, hidden: false, idleSec: 12, ip: '10.0.0.5', ua: UA_CHROME,
  }, now);
  assert.equal(first.conflict, false, '单会话不应判多端');
  assert.equal(first.sessions, 1);
  let map = presenceForExam('e1', now + 1000);
  let p = map.get('u1');
  assert.equal(p.online, true);
  assert.equal(p.entered, true);
  assert.equal(p.fullscreen, true);
  assert.equal(p.questionId, 'q1');
  assert.equal(p.idleSec, 12);
  assert.ok(p.device.includes('Chrome') && p.device.includes('Windows'), '设备标签应包含浏览器与系统');
  assert.equal(p.ip, '10.0.0.5');
  assert.equal(p.conflict, false);

  const second = recordPresence({
    examId: 'e1', uid: 'u1', sessionId: 'sess-aaaa1111', questionId: 'q2',
    entered: true, fullscreen: false, hidden: false, idleSec: 0, ip: '10.0.0.5', ua: UA_CHROME,
  }, now + 2000);
  assert.equal(second.conflict, false, '同一会话再次心跳不应判多端');
  map = presenceForExam('e1', now + 2500);
  p = map.get('u1');
  assert.equal(p.questionId, 'q2', '应取最新心跳的当前题');
  assert.equal(p.fullscreen, false);
  assert.equal(p.sessions, 1);

  const phone = recordPresence({
    examId: 'e1', uid: 'u1', sessionId: 'sess-bbbb2222', questionId: 'q1',
    entered: true, fullscreen: true, hidden: false, idleSec: 0, ip: '10.0.0.9', ua: UA_ANDROID,
  }, now + 3000);
  assert.equal(phone.conflict, true, '不同设备/地址同时进入应检测为多端并发');
  assert.equal(phone.conflictNew, true, '首次多端应触发记录');
  assert.equal(phone.sessions, 2);
  const repeat = recordPresence({
    examId: 'e1', uid: 'u1', sessionId: 'sess-bbbb2222', questionId: 'q1',
    entered: true, fullscreen: true, hidden: false, idleSec: 0, ip: '10.0.0.9', ua: UA_ANDROID,
  }, now + 4000);
  assert.equal(repeat.conflict, true);
  assert.equal(repeat.conflictNew, false, '冷却期内不应重复触发多端违规');
  // 21 秒后两端仍在活跃窗口（≤25 秒）内，超过 20 秒冷却应重新触发
  const again = recordPresence({
    examId: 'e1', uid: 'u1', sessionId: 'sess-bbbb2222', questionId: 'q1',
    entered: true, fullscreen: true, hidden: false, idleSec: 0, ip: '10.0.0.9', ua: UA_ANDROID,
  }, now + 24000);
  assert.equal(again.conflict, true);
  assert.equal(again.conflictNew, true, '超过冷却时间后再次出现多端应重新触发');
  map = presenceForExam('e1', now + 25000);
  p = map.get('u1');
  assert.equal(p.sessions, 2);
  assert.equal(p.conflict, true);

  // 同一浏览器不同标签页：同设备同地址，不判多端（由前端 multi-tab 负责）
  recordPresence({
    examId: 'e2', uid: 'u2', sessionId: 'tab-aaaa1111', questionId: 'q1',
    entered: true, fullscreen: true, ip: '10.0.0.8', ua: UA_CHROME,
  }, now);
  const sameDevice = recordPresence({
    examId: 'e2', uid: 'u2', sessionId: 'tab-bbbb2222', questionId: 'q1',
    entered: true, fullscreen: true, ip: '10.0.0.8', ua: UA_CHROME,
  }, now + 500);
  assert.equal(sameDevice.sessions, 2, '同浏览器两个标签页应计为两个进入会话');
  assert.equal(sameDevice.conflict, false, '同设备同地址不升级为多端违规，避免与 multi-tab 重复');

  // 未点击「进入考试」不算并发
  const notEntered = recordPresence({
    examId: 'e2', uid: 'u3', sessionId: 'tab-cccc1111', questionId: '',
    entered: false, fullscreen: false, ip: '10.0.0.3', ua: UA_CHROME,
  }, now);
  assert.equal(notEntered.sessions, 0, '未进入考试的会话不计入并发');
  const p3 = presenceForExam('e2', now + 600).get('u3');
  assert.equal(p3.online, true);
  assert.equal(p3.entered, false);
  assert.equal(p3.sessions, 0);

  // 隐藏页面定时器被节流时给更长宽限
  recordPresence({
    examId: 'e3', uid: 'u4', sessionId: 'sess-dddd1111', entered: true, fullscreen: true,
    hidden: false, ip: '10.0.0.4', ua: UA_CHROME,
  }, now);
  recordPresence({
    examId: 'e3', uid: 'u5', sessionId: 'sess-eeee1111', entered: true, fullscreen: true,
    hidden: true, ip: '10.0.0.4', ua: UA_CHROME,
  }, now);
  const later = presenceForExam('e3', now + 45000);
  assert.equal(later.get('u4').online, false, '超过 30 秒无心跳应判离线');
  assert.equal(later.get('u5').online, true, '后台标签页心跳被节流时应给 90 秒宽限');
  assert.equal(later.get('u5').hidden, true);

  // 每题作答时间段：合并多次心跳/多端，取最早开始与最晚结束；非法时间被清洗
  recordPresence({
    examId: 'e4', uid: 't1', sessionId: 'sess-time-0001', entered: true, questionId: 'q1',
    timings: [
      { id: 'q1', firstAt: now - 90000, lastAt: now - 60000 },
      { id: 'q2', firstAt: now - 50000, lastAt: now - 10000 },
    ],
  }, now);
  recordPresence({
    examId: 'e4', uid: 't1', sessionId: 'sess-time-0001', entered: true, questionId: 'q3',
    timings: [
      { id: 'q1', firstAt: now - 80000, lastAt: now - 30000 },
      { id: 'q2', firstAt: now - 40000, lastAt: now - 20000 },
      { id: 'q3', firstAt: now, lastAt: now },
    ],
  }, now + 1000);
  const timed = presenceForExam('e4', now + 1500).get('t1');
  assert.equal(timed.timings.length, 3, '应保留三题的作答时间段');
  const tq1 = timed.timings.find(t => t.id === 'q1');
  assert.equal(tq1.firstAt, now - 90000, '同题多次心跳取最早开始时间');
  assert.equal(tq1.lastAt, now - 30000, '同题多次心跳取最晚结束时间');
  recordPresence({
    examId: 'e4', uid: 't2', sessionId: 'sess-time-0002', entered: true,
    timings: [
      { id: 'q1', firstAt: now + 9999999, lastAt: now + 9999999 },
      { id: 'q2', firstAt: 'x', lastAt: 1 },
    ],
  }, now);
  const cleaned = presenceForExam('e4', now + 200).get('t2');
  assert.equal(cleaned.timings.length, 1, '非法时间条目应被丢弃');
  assert.ok(cleaned.timings[0].firstAt <= now + 5000, '未来时间应限制到当前时间附近');
  clearExamPresence('e4');

  // 只保存状态字段
  const stored = JSON.stringify([...presenceForExam('e1', now + 31000).values()]);
  assert.ok(!/code|input|clipboard|keystroke/i.test(stored), '在线状态不应包含代码、输入或剪贴板字段');
  assert.ok(presenceStats().sessions >= 4, '应保留会话统计');

  clearExamPresence('e1');
  assert.equal(presenceForExam('e1', now).size, 0, '清空后不应保留该场在线状态');
  clearExamPresence();
  assert.equal(presenceStats().sessions, 0);
}

/* ---------------- ② 考试模块集成 ---------------- */
{
  const real = Date.now();
  writeFileSync(path.join(dir, 'users.json'), JSON.stringify([
    { id: 'u1', username: 'u1', role: 'student' },
    { id: 'u2', username: 'u2', role: 'student' },
  ]));
  writeFileSync(path.join(dir, 'exams.json'), JSON.stringify([{
    id: 'exam1', title: '监考集成测试', questionIds: ['q1'], startAt: real - 1000, endsAt: real + 3600000,
    durationMs: 3600000, createdBy: 'admin', createdAt: real - 2000, participants: ['u1', 'u2'],
    answers: {}, submitted: {}, violations: {},
  }], null, 2));
  const examMod = await import('../server/exam.js');
  assert.equal(await examMod.activeExamFor('', 'exam1'), null, '缺用户时不应命中');
  const active = await examMod.activeExamFor('u1', 'exam1');
  assert.ok(active && active.id === 'exam1', '应能查到考生所在进行中考试');
  assert.equal(await examMod.activeExamFor('u9', 'exam1'), null, '名单外用户不应返回该场考试');

  // 默认策略不含 multi-device：只记录不处罚
  const uncounted = await examMod.addViolation('q1', 'multi-device', 'u1', 'exam1');
  assert.equal(uncounted.counted, false, '默认规则下多端只记录不自动处罚');
  assert.equal(uncounted.strikes, 0);

  // 配置后可按权重计点并触发扣分
  await examMod.setPolicy('exam1', {
    kinds: ['multi-device'], limit: 2, action: 'deduct', seconds: 5, weights: { 'multi-device': 2 }, points: 5,
  }, 'teacher');
  const counted = await examMod.addViolation('q1', 'multi-device', 'u1', 'exam1');
  assert.equal(counted.counted, true);
  assert.equal(counted.penalty, 'deduct');
  assert.equal(counted.deduction, 5, '达到阈值后应按权重 2 计点并扣分');
  assert.equal(counted.strikes, 0, '扣分后累计点数应清零');

  // 监控数据附带在线状态、答题时间段、已答题数与投屏元数据
  const screenMod = await import('../server/exam-screen.js');
  recordPresence({
    examId: 'exam1', uid: 'u1', sessionId: 'sess-live-0001', questionId: 'q1',
    entered: true, fullscreen: true, idleSec: 3, ip: '10.0.0.5', ua: UA_CHROME,
    timings: [{ id: 'q1', firstAt: real - 20000, lastAt: real - 5000 }],
  }, real);
  await examMod.recordAnswer('exam1', 'q1', { passed: 1, total: 1, all: true }, 'u1', 'print(1)', 'python');
  const frameBuf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
  const put = screenMod.putScreen({ examId: 'exam1', uid: 'u1', buffer: frameBuf, width: 480, height: 270 }, real);
  assert.ok(put && put.at === real);
  assert.deepEqual(screenMod.getScreen('exam1', 'u1', real + 100).buffer, frameBuf, '应能取回刚上传的投屏帧');
  assert.equal(screenMod.screenForExam('exam1', real + 100).get('u1').width, 480);
  const results = await examMod.resultsForExam('exam1', [{ id: 'q1', score: 10, title: '题一' }], new Map([['u1', '考生一']]));
  const row = results.monitoring.find(x => x.uid === 'u1');
  assert.ok(row, '监控列表应包含考生');
  assert.ok(row.presence && row.presence.online === true && row.presence.entered === true, 'resultsForExam 应附带在线状态');
  assert.equal(row.presence.questionId, 'q1');
  assert.equal(row.answered, 1, '应统计已答题数');
  assert.equal(row.solved, 1, '应统计通过题数');
  assert.equal(row.questionCount, 1);
  assert.ok(Array.isArray(row.questionTimings) && row.questionTimings.length === 1, '应附带每题作答时间段');
  assert.equal(row.questionTimings[0].questionId, 'q1');
  assert.equal(row.questionTimings[0].firstAt, real - 20000, '开始时间应与心跳记录一致');
  assert.ok(row.questionTimings[0].lastAt >= real - 5000, '结束时间应不早于最后活动');
  assert.equal(row.questionTimings[0].passed, true);
  assert.equal(row.questionTimings[0].attempts, 1);
  assert.ok(row.screen && row.screen.at === real && row.screen.width === 480 && row.screen.height === 270, '监控数据应附带投屏元数据');
  assert.ok(row.events.some(e => e.kind === 'multi-device'), '监控事件应记录多端同时进入');
  // 过期帧应被清理
  assert.equal(screenMod.getScreen('exam1', 'u1', real + 11 * 60 * 1000), null, '超过保留时间的投屏帧应清理');
  clearExamPresence('exam1');
  screenMod.clearExamScreen();
}

/* ---------------- ③ 服务端接口 ---------------- */
const srvDir = mkdtempSync(path.join(tmpdir(), 'judge-proctor-srv-'));
const PORT = Number(process.env.PYEXAM_TEST_PORT) ? Number(process.env.PYEXAM_TEST_PORT) + 47 : (8700 + Math.floor(Math.random() * 80));
const BASE = 'http://127.0.0.1:' + PORT;
const PASS = 'test-proctor-admin';
const sleep = ms => new Promise(r => setTimeout(r, ms));

for (const f of ['questions.json', 'solutions.json', 'topics.json']) {
  const src = path.join(ROOT, f === 'questions.json' ? 'data' : 'public/data', f);
  if (existsSync(src)) copyFileSync(src, path.join(srvDir, f));
}
writeFileSync(path.join(srvDir, 'users.json'), '[]', 'utf8');
writeFileSync(path.join(srvDir, 'submissions.json'), '[]', 'utf8');

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env, PORT: String(PORT), HTTPS: '0', HOST: '127.0.0.1', ADMIN_PASSWORD: PASS,
    PYEXAM_DATA_DIR: srvDir, PYEXAM_DISABLE_DOCKER: '1', PYEXAM_TEST_MODE: '1',
    PYEXAM_AI_WARMUP: '0', SECURITY_GEO_LOOKUP: '0',
  },
  stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
});
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

const api = async (token, p, body, extraHeaders = {}, method) => {
  const r = await fetch(BASE + p, {
    method: method || (body ? 'POST' : 'GET'),
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...extraHeaders,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let data = null;
  try { data = await r.json(); } catch { /* ignore */ }
  return { status: r.status, data };
};

try {
  let ready = false;
  for (let i = 0; i < 120; i++) {
    await sleep(250);
    try { if ((await fetch(BASE + '/api/health')).ok) { ready = true; break; } } catch { /* waiting */ }
  }
  if (!ready) throw new Error('测试服务未就绪：' + log.slice(-400));

  const admin = await api(null, '/api/auth/login', { username: 'administrator', password: PASS });
  assert.equal(admin.status, 200, '管理员登录应成功');
  const adminToken = admin.data?.token;
  assert.ok(adminToken, '管理员应取得令牌');

  const username = 'proctor_' + Math.random().toString(36).slice(2, 7);
  const reg = await api(null, '/api/auth/register', { username, password: 'proctor1234' });
  assert.equal(reg.status, 200, '测试学生注册应成功：' + JSON.stringify(reg.data));
  const token = reg.data.token;
  const uid = reg.data.user.id;

  const bank = JSON.parse(readFileSync(path.join(srvDir, 'questions.json'), 'utf8'));
  const list = Array.isArray(bank) ? bank : bank.questions;
  const q0 = list.find(q => q.published !== false) || list[0];

  const started = await api(adminToken, '/api/exam/start', {
    title: '监考心跳接口测试', durationMs: 10 * 60 * 1000, questionIds: [q0.id],
  });
  assert.equal(started.status, 200, '发布考试应成功：' + JSON.stringify(started.data));
  const examId = started.data.exam.id;

  const badSession = await api(token, '/api/exam/presence', {
    examId, sessionId: 'x', entered: true,
  });
  assert.equal(badSession.status, 400, '非法会话标识应返回 400');

  const adminBeat = await api(adminToken, '/api/exam/presence', {
    examId, sessionId: 'sess-admin-0001', entered: true,
  });
  assert.equal(adminBeat.status, 403, '管理员不参加考试');

  const timingBase = Date.now() - 15000;
  const beat1 = await api(token, '/api/exam/presence', {
    examId, sessionId: 'sess-api-0001', questionId: q0.id, entered: true, fullscreen: true, hidden: false, idleSec: 5,
    timings: [{ id: q0.id, firstAt: timingBase, lastAt: timingBase + 12000 }],
  }, { 'User-Agent': UA_CHROME });
  assert.equal(beat1.status, 200, '学生心跳应成功：' + JSON.stringify(beat1.data));
  assert.equal(beat1.data.examId, examId);
  assert.ok(beat1.data.conflict !== true, '单会话不应报多端');
  assert.equal(beat1.data.strikes, 0);
  assert.ok(beat1.data.policy && Array.isArray(beat1.data.policy.kinds), '心跳响应应返回当前生效规则');

  const beat2 = await api(token, '/api/exam/presence', {
    examId, sessionId: 'sess-api-0001', questionId: q0.id, entered: true, fullscreen: false, hidden: false, idleSec: 0,
  }, { 'User-Agent': UA_CHROME });
  assert.equal(beat2.status, 200);
  assert.ok(beat2.data.conflict !== true, '同一会话再次心跳不应判多端');

  const beat3 = await api(token, '/api/exam/presence', {
    examId, sessionId: 'sess-api-0002', questionId: q0.id, entered: true, fullscreen: true, hidden: false, idleSec: 0,
  }, { 'User-Agent': UA_FIREFOX });
  assert.equal(beat3.status, 200, '第二端心跳应成功：' + JSON.stringify(beat3.data));
  assert.equal(beat3.data.conflict, true, '不同浏览器并发进入应检测为多端');
  assert.equal(beat3.data.sessions, 2);
  assert.equal(beat3.data.examId, examId);

  // 界面投屏上传与管理员拉取
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 1]);
  const uploadUrl = BASE + '/api/exam/screen?' + new URLSearchParams({
    examId, sessionId: 'sess-api-0001', w: '480', h: '270',
  });
  const uploadRes = await fetch(uploadUrl, {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'image/jpeg' }, body: jpeg,
  });
  const uploadData = await uploadRes.json().catch(() => null);
  assert.equal(uploadRes.status, 200, '投屏上传应成功：' + JSON.stringify(uploadData));
  assert.equal(uploadData.ok, true);
  assert.ok(uploadData.at > 0);
  const screenRes = await fetch(BASE + '/api/admin/exams/' + encodeURIComponent(examId) + '/screen?'
    + new URLSearchParams({ uid, t: String(uploadData.at) }), {
    headers: { Authorization: 'Bearer ' + adminToken },
  });
  assert.equal(screenRes.status, 200, '管理员应能取回投屏帧');
  assert.ok(String(screenRes.headers.get('content-type') || '').includes('image/jpeg'));
  assert.deepEqual(Buffer.from(await screenRes.arrayBuffer()), jpeg, '取回的投屏帧应与上传一致');
  const forbiddenScreen = await api(token, '/api/admin/exams/' + encodeURIComponent(examId) + '/screen?uid=' + encodeURIComponent(uid));
  assert.equal(forbiddenScreen.status, 403, '学生不能访问管理员投屏接口');
  const badMime = await fetch(BASE + '/api/exam/screen?' + new URLSearchParams({
    examId, sessionId: 'sess-api-0001',
  }), { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'text/plain' }, body: 'hi' });
  assert.equal(badMime.status, 415, '投屏接口只接受 JPEG');
  const badJpeg = await fetch(uploadUrl, {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'image/jpeg' }, body: Buffer.from('not jpeg'),
  });
  assert.equal(badJpeg.status, 400, '非 JPEG 魔数的内容应被拒绝');

  const results = await api(adminToken, `/api/admin/exams/${examId}/results`);
  assert.equal(results.status, 200, '管理员应能读取成绩与监控数据');
  const row = results.data.monitoring.find(m => m.uid === uid);
  assert.ok(row, '监控列表应包含该考生');
  assert.ok(row.presence, '监控数据应包含在线状态');
  assert.equal(row.presence.online, true);
  assert.equal(row.presence.entered, true);
  assert.equal(row.presence.questionId, q0.id);
  assert.equal(row.presence.conflict, true);
  assert.equal(row.presence.sessions, 2);
  assert.ok(row.events.some(e => e.kind === 'multi-device'), '多端并发应写入监考事件');
  assert.equal(row.events.find(e => e.kind === 'multi-device').counted, false, '默认规则下多端事件仅供复核');
  assert.ok(row.presence.device.includes('Firefox') || row.presence.device.includes('Chrome'), '应记录设备标签');
  assert.ok(Array.isArray(row.presence.timings) && row.presence.timings.some(t => t.id === q0.id), '心跳应携带每题时间段');
  assert.ok(Array.isArray(row.questionTimings) && row.questionTimings.some(t =>
    t.questionId === q0.id && t.firstAt === timingBase && t.lastAt === timingBase + 12000), '监控数据应返回每题起止时间');
  assert.ok(typeof row.answered === 'number' && typeof row.questionCount === 'number', '监控数据应包含已答题数与题数');
  assert.ok(row.screen && row.screen.width === 480 && row.screen.height === 270, '监控数据应包含投屏元数据');
  assert.ok(row.screen.at === uploadData.at);

  console.log('考试监考与在线监控回归通过：在线心跳、多端检测与冷却、名单过滤、multi-device 计点、results presence 与接口鉴权');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  try { child.kill('SIGKILL'); } catch { /* ignore */ }
  await sleep(250);
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  try { rmSync(srvDir, { recursive: true, force: true }); } catch { /* ignore */ }
}
