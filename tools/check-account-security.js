/**
 * 账号安全中心回归：IP 检测、异常登录检测、反制与惩罚。
 *
 * 覆盖：
 *   ① IP / UA 解析与网段归类（回环、内网、IPv6、自动化工具特征）
 *   ② 注册限流（同一 IP 24 小时 4 个账号）
 *   ③ 正常登录 → 异地 + 新设备触发一次性安全验证（错答重发、正答放行并附安全提醒）
 *   ④ 同一账号 15 分钟内跨 3 个网络位置 → 自动锁定；管理员解锁后恢复
 *   ⑤ 同一 IP 跨账号大量失败 → 自动封禁；封禁期间登录被拒；管理员解封
 *   ⑥ 账号跨 IP 大量失败 → 自动锁定
 *   ⑦ 会话漂移：同网段换 IP 放行、跨网首次告警、再次强制下线、设备指纹突变立即下线
 *   ⑧ 管理员处置：封禁/解封/白名单/清空事件；回环地址不可封禁；白名单跳过风险挑战
 *   ⑨ 接线检查：路由、入口中间件、后台安全中心、登录挑战界面与审计标签
 * 用法：node tools/check-account-security.js
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(path.join(tmpdir(), 'judge-account-security-'));
process.env.PYEXAM_DATA_DIR = dir;
process.env.PYEXAM_TEST_MODE = '1';
process.env.PYEXAM_DISABLE_DOCKER = '1';

const sec = await import('../server/security.js');
const auth = await import('../server/auth.js');
const intel = await import('../server/ip-intel.js');

const UA_WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const UA_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
const UA_CHROME_NEXT = UA_WIN.replace('Chrome/130.0.0.0', 'Chrome/131.0.0.0');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function solve(question) {
  const m = /(\d+)\s*([+×])\s*(\d+)/.exec(String(question || ''));
  if (!m) throw Error('无法解析安全验证题目：' + question);
  return String(m[2] === '×' ? Number(m[1]) * Number(m[3]) : Number(m[1]) + Number(m[3]));
}

async function loginWithChallenge(args, { wrongFirst = false } = {}) {
  try {
    return await auth.login(args);
  } catch (err) {
    if (err.code !== 'SECURITY_CHALLENGE') throw err;
    if (wrongFirst) {
      let wrongErr = null;
      try {
        await auth.login({ ...args, challengeToken: err.challenge.token, challengeAnswer: '-1' });
      } catch (e) { wrongErr = e; }
      assert.equal(wrongErr?.code, 'SECURITY_CHALLENGE', '安全验证答案错误应重新发起挑战');
      assert.ok(wrongErr.challenge?.token && wrongErr.challenge.token !== err.challenge.token, '错答后应签发新的挑战令牌');
      err = wrongErr;
    }
    const answer = solve(err.challenge.question);
    return await auth.login({ ...args, challengeToken: err.challenge.token, challengeAnswer: answer });
  }
}

try {
  /* ① IP / UA 解析 */
  assert.equal(sec.normalizeIp('::ffff:203.0.113.9'), '203.0.113.9');
  assert.equal(sec.normalizeIp('fe80::1%12'), 'fe80::1');
  assert.equal(sec.isLoopback('127.0.0.1'), true);
  assert.equal(sec.isLoopback('::1'), true);
  assert.equal(sec.isLoopback('203.0.113.9'), false);
  assert.equal(sec.isPrivateIp('192.168.1.20'), true);
  assert.equal(sec.isPrivateIp('10.1.2.3'), true);
  assert.equal(sec.isPrivateIp('203.0.113.9'), false);
  assert.equal(sec.ipScope('203.0.113.9'), '203.0.0.0/16');
  assert.equal(sec.ipScope('203.0.114.1'), '203.0.0.0/16');
  assert.equal(sec.ipScope('2001:db8:1:2::5'), '2001:db8:1:2::/64');
  assert.equal(sec.maskIp('203.0.113.9'), '203.0');
  assert.equal(sec.uaProfile('curl/8.4.0').automation, true);
  assert.equal(sec.uaProfile('python-requests/2.31').automation, true);
  assert.equal(sec.uaProfile('Mozilla/5.0 HeadlessChrome/120.0').automation, true);
  assert.equal(sec.uaProfile(UA_WIN).automation, false);
  assert.equal(sec.uaProfile(UA_WIN).label, 'Chrome · Windows');
  assert.equal(sec.devicePrint(UA_WIN), sec.devicePrint(UA_CHROME_NEXT), '浏览器小版本升级不应视为新设备');

  /* ② 注册限流：同一公网 IP 24 小时内最多 4 个账号 */
  const REG_IP = '203.0.113.10';
  for (let i = 1; i <= 4; i += 1) {
    const r = await auth.register({ username: 'reg_user_' + i, password: 'reg-pass-12345', ip: REG_IP, ua: UA_WIN });
    assert.ok(r.token, '第 ' + i + ' 个账号应注册成功');
  }
  let limitErr = null;
  try {
    await auth.register({ username: 'reg_user_5', password: 'reg-pass-12345', ip: REG_IP, ua: UA_WIN });
  } catch (e) { limitErr = e; }
  assert.equal(limitErr?.status, 429, '同一 IP 第 5 个账号应被注册限流');
  assert.equal(limitErr?.code, 'REGISTER_LIMIT');
  assert.ok(/24 小时内最多注册 4 个账号/.test(limitErr.message));

  /* ③ 正常登录 / 异地 + 新设备 → 一次性安全验证 */
  const first = await auth.login({ username: 'reg_user_1', password: 'reg-pass-12345', ip: '203.0.113.10', ua: UA_WIN });
  assert.equal(first.security.level, 'low');
  assert.equal(first.security.notice, null, '首次登录没有上次记录，不产生提醒');
  const second = await auth.login({ username: 'reg_user_1', password: 'reg-pass-12345', ip: '203.0.113.10', ua: UA_CHROME_NEXT });
  assert.equal(second.security.level, 'low', '同网络、同设备家族再次登录应为低风险');
  assert.ok(second.security.notice?.includes('上次登录'), '再次登录应附带上一次登录提醒');

  let challengeErr = null;
  try {
    await auth.login({ username: 'reg_user_1', password: 'reg-pass-12345', ip: '198.51.100.20', ua: UA_MAC });
  } catch (e) { challengeErr = e; }
  assert.equal(challengeErr?.status, 428, '异地 + 新设备应要求安全验证');
  assert.equal(challengeErr?.code, 'SECURITY_CHALLENGE');
  assert.ok(challengeErr.challenge?.question && challengeErr.challenge?.token, '应返回安全验证题目与令牌');
  assert.ok(challengeErr.reasons.some(item => item.includes('登录网络位置变化')), '应说明触发原因（网络位置变化）');
  assert.ok(challengeErr.reasons.some(item => item.includes('新设备')), '应说明触发原因（新设备）');

  const passed = await loginWithChallenge({ username: 'reg_user_1', password: 'reg-pass-12345', ip: '198.51.100.20', ua: UA_MAC }, { wrongFirst: true });
  assert.equal(passed.security.challengePassed, true, '正确完成安全验证后应标记通过');
  assert.ok(passed.security.notice?.includes('新的网络位置') && passed.security.notice.includes('安全验证'), '通过验证后应附带异地登录提醒');

  /* ④ 同一账号跨 3 个网络位置 → 自动锁定 */
  const share = await auth.register({ username: 'share_user', password: 'share-pass-12345', ip: '203.0.113.30', ua: UA_WIN });
  assert.ok(share.token);
  await auth.login({ username: 'share_user', password: 'share-pass-12345', ip: '203.0.113.30', ua: UA_WIN });
  const shareB = await loginWithChallenge({ username: 'share_user', password: 'share-pass-12345', ip: '198.51.100.30', ua: UA_WIN });
  assert.equal(shareB.security.level, 'low', '同一设备切换网络位置只提示、不阻断');
  assert.ok(shareB.security.notice?.includes('新的网络位置'), '切换网络位置应附带安全提醒');
  let lockErr = null;
  try {
    await loginWithChallenge({ username: 'share_user', password: 'share-pass-12345', ip: '192.0.2.30', ua: UA_WIN });
  } catch (e) { lockErr = e; }
  assert.equal(lockErr?.status, 423, '15 分钟内第 3 个网络位置应自动锁定账号');
  assert.equal(lockErr?.code, 'ACCOUNT_LOCKED');
  const shareUser = (await auth.listUsers()).find(u => u.username === 'share_user');
  const lockState = await sec.accountLock(shareUser.id);
  assert.equal(lockState.locked, true, '账号锁定状态应可查询');
  assert.ok(lockState.retryAfterMs > 20 * 60 * 1000, '首次锁定应为 30 分钟档');

  /* ⑤ 管理员解锁后可恢复登录（同一网络/设备不再触发验证） */
  await sec.applyAction({ action: 'unlock-user', userId: shareUser.id, username: 'share_user' });
  assert.equal((await sec.accountLock(shareUser.id)).locked, false, '解锁后应解除锁定');
  const back = await loginWithChallenge({ username: 'share_user', password: 'share-pass-12345', ip: '198.51.100.30', ua: UA_WIN });
  assert.ok(back.token, '解锁后应能正常登录');

  /* ⑥ 同一 IP 跨账号失败 → 自动封禁；封禁期间登录被拒；管理员解封 */
  const FAIL_IP = '192.0.2.50';
  let blockOutcome = null;
  for (let i = 0; i < 12; i += 1) {
    const outcome = await sec.recordFailure({ ip: FAIL_IP, username: 'bulk_' + (i % 4) });
    if (outcome.ipBlocked) { blockOutcome = outcome.ipBlocked; break; }
  }
  assert.ok(blockOutcome, '同一 IP 跨多个账号大量失败应触发自动封禁');
  assert.ok(blockOutcome.durationMs <= 15 * 60 * 1000, '首次自动封禁为 15 分钟档');
  const blockedState = await sec.checkIpBlock(FAIL_IP);
  assert.equal(blockedState.blocked, true);
  let ipErr = null;
  try {
    await auth.login({ username: 'reg_user_2', password: 'reg-pass-12345', ip: FAIL_IP, ua: UA_WIN });
  } catch (e) { ipErr = e; }
  assert.equal(ipErr?.status, 429, '被封禁 IP 的登录请求应被直接拒绝');
  assert.equal(ipErr?.code, 'IP_BLOCKED');
  let regErr = null;
  try {
    await auth.register({ username: 'blocked_reg', password: 'reg-pass-12345', ip: FAIL_IP, ua: UA_WIN });
  } catch (e) { regErr = e; }
  assert.equal(regErr?.code, 'IP_BLOCKED', '被封禁 IP 也不允许注册');

  /* ⑦ 账号跨 IP 大量失败 → 自动锁定 */
  const failUser = (await auth.listUsers()).find(u => u.username === 'reg_user_4');
  let accOutcome = null;
  for (let i = 0; i < 12; i += 1) {
    const outcome = await sec.recordFailure({ ip: '198.51.100.' + (60 + i), username: 'reg_user_4', userId: failUser.id, role: 'student' });
    if (outcome.accountLocked) { accOutcome = outcome.accountLocked; break; }
  }
  assert.ok(accOutcome, '同一账号跨 IP 大量失败应自动锁定');
  let failLockErr = null;
  try {
    await auth.login({ username: 'reg_user_4', password: 'reg-pass-12345', ip: '198.51.100.60', ua: UA_WIN });
  } catch (e) { failLockErr = e; }
  assert.equal(failLockErr?.code, 'ACCOUNT_LOCKED', '被锁定账号即使密码正确也应提示锁定');

  /* ⑧ 会话漂移检测 */
  const drift = await auth.register({ username: 'drift_user', password: 'drift-pass-12345', ip: '203.0.113.70', ua: UA_WIN });
  const verified = await auth.verifyToken(drift.token);
  assert.equal(verified.session?.scope, '203.0.0.0/16', '会话应记录登录网段');
  const sameScope = await sec.checkSession({ userId: verified.user.id, session: verified.session, ip: '203.0.113.99', ua: UA_WIN });
  assert.equal(sameScope.ok, true, '同网段更换 IP 不应判定漂移');
  const firstDrift = await sec.checkSession({ userId: verified.user.id, session: verified.session, ip: '198.51.100.70', ua: UA_WIN });
  assert.equal(firstDrift.ok, true);
  assert.equal(firstDrift.drift, true, '首次跨网段应记录并放行');
  const secondDrift = await sec.checkSession({ userId: verified.user.id, session: verified.session, ip: '198.51.100.70', ua: UA_WIN });
  assert.equal(secondDrift.revoke, true, '短时间内再次跨网段应强制下线');
  assert.ok(secondDrift.message.includes('强制下线'));
  const drift2 = await auth.register({ username: 'drift_user2', password: 'drift-pass-12345', ip: '203.0.113.70', ua: UA_WIN });
  const verified2 = await auth.verifyToken(drift2.token);
  const deviceDrift = await sec.checkSession({ userId: verified2.user.id, session: verified2.session, ip: '203.0.113.70', ua: UA_MAC });
  assert.equal(deviceDrift.revoke, true, '会话设备指纹突变应立即强制下线');

  /* ⑨ 管理员快照与手动处置 */
  await sec.applyAction({ action: 'ban-ip', ip: '198.51.100.88', minutes: 30, reason: '测试封禁' });
  assert.equal((await sec.checkIpBlock('198.51.100.88')).blocked, true, '管理员手动封禁应生效');
  let loopErr = null;
  try { await sec.applyAction({ action: 'ban-ip', ip: '127.0.0.1', minutes: 10 }); } catch (e) { loopErr = e; }
  assert.equal(loopErr?.status, 400, '回环地址不可手动封禁');
  await sec.applyAction({ action: 'whitelist-ip', ip: '198.51.100.88' });
  assert.equal((await sec.checkIpBlock('198.51.100.88')).blocked, false, '加入白名单应同时解除封禁');
  const snap = await sec.snapshot();
  assert.ok(snap.stats.blockedIps >= 1, '快照应包含封禁中的 IP');
  assert.ok(snap.stats.lockedAccounts >= 1, '快照应包含锁定中的账号');
  assert.ok(snap.whitelist.includes('198.51.100.88'), '快照应包含白名单');
  assert.ok(snap.events.length >= 5, '快照应记录安全事件');
  assert.ok(snap.events.some(item => item.kind === 'ip_blocked'), '事件应包含 IP 自动封禁');
  assert.ok(snap.events.some(item => item.kind === 'account_locked'), '事件应包含账号自动锁定');
  assert.ok(snap.events.some(item => item.kind === 'session_drift'), '事件应包含会话漂移');
  assert.ok(snap.events.some(item => item.kind === 'suspicious_login'), '事件应包含异常登录');
  assert.ok(snap.recentAccounts.some(item => item.username === 'reg_user_1'), '近期活跃账号应包含最近登录用户');

  /* 白名单 IP 跳过风险挑战：同一账号从白名单 IP 换设备不触发验证 */
  await sec.applyAction({ action: 'whitelist-ip', ip: '198.51.100.120' });
  const whiteLogin = await auth.login({ username: 'reg_user_2', password: 'reg-pass-12345', ip: '198.51.100.120', ua: UA_MAC });
  assert.ok(whiteLogin.token, '白名单 IP 登录应跳过安全验证挑战');
  await sec.applyAction({ action: 'unban-ip', ip: FAIL_IP });
  assert.equal((await sec.checkIpBlock(FAIL_IP)).blocked, false, '管理员解封后应恢复访问');
  await sec.applyAction({ action: 'clear-events' });
  assert.equal((await sec.snapshot()).events.length, 0, '清空事件后事件列表应为空');

  /* 回环地址不参与自动惩罚（本机运维/测试不受影响） */
  const local = await sec.recordFailure({ ip: '127.0.0.1', username: 'anyone', userId: failUser.id });
  assert.equal(local.exempt, true, '回环地址应豁免自动惩罚');
  assert.equal((await sec.assessLogin({ ip: '127.0.0.1', ua: 'curl/8.0', user: failUser })).exempt, true);

  /* ⑩ 接线检查 */
  const read = rel => readFileSync(path.join(ROOT, rel), 'utf8');
  const authSrc = read('server/auth.js');
  const indexSrc = read('server/index.js');
  const routesSrc = read('server/routes/system.js');
  const adminIndexSrc = read('server/routes/admin/index.js');
  assert.ok(existsSync(path.join(ROOT, 'server/routes/admin/security.js')), '应存在后台安全中心路由模块');
  assert.ok(adminIndexSrc.includes('createAdminSecurityRoutes') && adminIndexSrc.includes('createAdminSecurityRoutes($ctx)'), '后台路由应注册安全中心');
  assert.ok(authSrc.includes('assessLogin') && authSrc.includes('SECURITY_CHALLENGE') && authSrc.includes('ACCOUNT_LOCKED') && authSrc.includes('IP_BLOCKED'), '登录流程应接入风险评分与安全验证');
  assert.ok(authSrc.includes('registerGuard') && authSrc.includes('noteRegister'), '注册流程应接入 IP 限流');
  assert.ok(authSrc.includes('scope,') && authSrc.includes('session }'), '会话应记录网段并随校验结果返回');
  assert.ok(indexSrc.includes('checkIpBlock(clientIp(req))') && indexSrc.includes('checkSession({'), '入口应接入 IP 拦截与会话漂移检测');
  const configSrc = read('server/config.js');
  assert.ok(indexSrc.includes('TRUST_PROXY') && configSrc.includes("TRUST_PROXY = process.env.TRUST_PROXY === '1'"), '默认不信任 X-Forwarded-For，需显式开启 TRUST_PROXY（集中配置在 server/config.js）');
  assert.ok(routesSrc.includes('challengeToken') && routesSrc.includes('challenge: err.challenge'), '登录路由应透传挑战令牌与挑战数据');
  const adminHtml = read('public/admin.html');
  const adminJs = read('public/js/admin.js');
  assert.ok(adminHtml.includes('data-view="security"') && adminHtml.includes('id="securityBlocked"'), '后台页面应包含安全中心视图');
  assert.ok(adminJs.includes("'security'") && adminJs.includes('loadSecurity') && adminJs.includes('adminSecurityAction'), '后台脚本应加载并操作安全中心');
  const mainJs = read('public/js/main.js');
  const apiJs = read('public/js/api.js');
  assert.ok(mainJs.includes("err?.data?.code === 'SECURITY_CHALLENGE'") && mainJs.includes('authChallengeAnswer'), '登录界面应处理安全验证挑战');
  assert.ok(apiJs.includes('challengeToken') && apiJs.includes('adminSecurity'), '前端 API 应支持挑战令牌与安全中心接口');
  const labels = read('public/js/audit-labels.js');
  assert.ok(labels.includes("'security.ip.ban'") && labels.includes("'security.accountLocked'") && labels.includes("'security.sessionDrift'"), '审计标签应覆盖安全中心动作');

  /* ⑪ IP 情报与代理检测 */
  assert.equal(intel.classifyIp('127.0.0.1').kind, 'loopback');
  assert.equal(intel.classifyIp('10.1.2.3').kind, 'private');
  assert.equal(intel.classifyIp('203.0.113.5').kind, 'reserved');
  assert.equal(intel.classifyIp('203.0.113.5').prefix, '203.0.113.0/24');
  assert.equal(intel.classifyIp('2001:db8:1:2::5').kind, 'reserved');
  assert.equal(intel.classifyIp('2001:db8:1:2::5').prefix, '2001:db8:1:2::/64');
  const google = intel.localIntel('8.8.8.8');
  assert.equal(google.network.type, 'datacenter', '8.8.8.8 应识别为数据中心/云服务');
  assert.equal(google.geo.country, 'US', '内置地理样例应返回美国');
  const tor = intel.localIntel('185.220.101.7');
  assert.equal(tor.network.type, 'tor');
  assert.equal(tor.proxyLikely, true, 'Tor 出口应标记代理风险');
  assert.equal(intel.localIntel('52.10.20.30').network.type, 'datacenter', 'AWS 段应识别为数据中心');
  assert.equal(intel.localIntel('198.51.100.200').geo, null, '未配置自定义情报前无地理信息');
  writeFileSync(path.join(dir, 'security-intel.json'), JSON.stringify({
    geo: [{ cidr: '198.51.100.0/24', country: 'CN', region: '广东', city: '深圳', isp: '测试运营商', asn: 'AS65000' }],
    networks: [{ cidr: '198.51.100.192/26', type: 'proxy', label: '测试代理段' }],
  }), 'utf8');
  intel.reloadIntel();
  const custom = intel.localIntel('198.51.100.200');
  assert.equal(custom.geo.city, '深圳', '自定义情报库应生效（城市）');
  assert.equal(custom.geo.isp, '测试运营商');
  assert.equal(custom.network.type, 'proxy', '自定义代理网段应优先生效');
  assert.equal(intel.localIntel('198.51.100.10').network.type, 'reserved', '未命中的文档网段保持保留地址');

  const proxyHeaders = intel.analyzeProxyHeaders({ 'x-forwarded-for': '1.2.3.4, 5.6.7.8', via: '1.1 squid' }, '203.0.113.5', { trustProxy: false });
  assert.equal(proxyHeaders.proxyHint, true, '公网来源携带转发头应判定代理迹象');
  assert.equal(proxyHeaders.hops, 2, '应解析出两级转发链');
  assert.ok(proxyHeaders.present.includes('via') && proxyHeaders.present.includes('x-forwarded-for'));
  const reverseProxy = intel.analyzeProxyHeaders({ 'x-real-ip': '1.2.3.4' }, '127.0.0.1', { trustProxy: false });
  assert.equal(reverseProxy.reverseProxy, true, '内网/本机对端携带转发头应判定反向代理部署');
  assert.equal(reverseProxy.proxyHint, false, '反向代理部署不应直接判定为代理作弊');
  assert.equal(intel.analyzeProxyHeaders({}, '203.0.113.5').proxyHint, false);

  /* ⑫ 客户端信号评估：操控检测与远程检测 */
  const webdriverSig = intel.evaluateClientSignals({ webdriver: true, automationGlobals: ['Playwright'] }, { ua: UA_WIN });
  assert.equal(webdriverSig.hard, 'automation', 'webdriver/自动化框架应触发硬操控规则');
  assert.equal(webdriverSig.flags.automation, true);
  assert.ok(webdriverSig.reasons.some(item => item.includes('navigator.webdriver')) && webdriverSig.reasons.some(item => item.includes('自动化框架')));
  const syntheticSig = intel.evaluateClientSignals({ interaction: { trustedClicks: 1, trustedKeys: 0, trustedInputs: 0, synthetic: 6, samples: 0, cv: -1 } }, { ua: UA_WIN });
  assert.equal(syntheticSig.flags.manipulation, true, '大量合成事件应判定操控');
  assert.ok(syntheticSig.reasons.some(item => item.includes('脚本合成')));
  const mechanicalSig = intel.evaluateClientSignals({ interaction: { trustedClicks: 10, trustedKeys: 0, trustedInputs: 0, synthetic: 0, samples: 10, cv: 0.03 } }, { ua: UA_WIN });
  assert.ok(mechanicalSig.reasons.some(item => item.includes('节奏高度机械')), '间隔波动极低应识别机械节奏');
  const normalSig = intel.evaluateClientSignals({ webdriver: false, plugins: 3, languages: ['zh-CN'], webglRenderer: 'ANGLE (NVIDIA GeForce RTX 3060)', hardwareConcurrency: 8, deviceMemory: 8, screen: { w: 1920, h: 1080, colorDepth: 24, extended: false }, interaction: { trustedClicks: 3, trustedKeys: 20, trustedInputs: 15, synthetic: 0, samples: 12, cv: 0.6 } }, { ua: UA_WIN });
  assert.equal(normalSig.score, 0, '正常桌面浏览器环境不应产生风险分');
  assert.equal(normalSig.flags.remote, false);
  const remoteSig = intel.evaluateClientSignals({ webglRenderer: 'VMware SVGA3D; 0000', hardwareConcurrency: 2, deviceMemory: 2, screen: { w: 1024, h: 768, colorDepth: 16, extended: true }, media: { audio: 0, video: 0 }, interaction: { trustedClicks: 2, trustedKeys: 5, trustedInputs: 3, synthetic: 0, samples: 5, cv: 0.5 } }, { ua: UA_WIN });
  assert.equal(remoteSig.flags.remote, true, '虚拟渲染器/扩展屏/低规格应判定远程环境');
  assert.ok(remoteSig.reasons.some(item => item.includes('虚拟/远程图形渲染器')) && remoteSig.reasons.some(item => item.includes('扩展屏幕')));
  const remoteUaSig = intel.evaluateClientSignals({}, { ua: 'Mozilla/5.0 (Windows NT 10.0) Remote Desktop/10.0' });
  assert.equal(remoteUaSig.flags.remote, true, '远程桌面 UA 应判定远程环境');
  assert.equal(intel.parseClientSignals(['not', 'object']), null, '非对象信号应被拒绝');
  const sanitized = intel.parseClientSignals({ webdriver: true, screen: { w: 99999999 }, languages: new Array(100).fill('x'), junk: 'ignored' });
  assert.ok(sanitized && !('junk' in sanitized) && sanitized.screen.w <= 20000, '信号应清洗并限制字段');

  /* ⑬ 登录反制：代理头 + 新设备 → 挑战；自动化操控 → 直接锁定；远程环境 → 挑战 */
  const envUser = await auth.register({ username: 'env_user', password: 'env-pass-12345', ip: '203.0.113.150', ua: UA_WIN });
  assert.ok(envUser.token);
  await auth.login({ username: 'env_user', password: 'env-pass-12345', ip: '203.0.113.150', ua: UA_WIN });
  let proxyErr = null;
  try {
    await auth.login({ username: 'env_user', password: 'env-pass-12345', ip: '203.0.113.151', ua: UA_MAC, headers: { 'x-forwarded-for': '198.51.100.5', via: '1.1 proxy' } });
  } catch (e) { proxyErr = e; }
  assert.equal(proxyErr?.code, 'SECURITY_CHALLENGE', '代理头 + 新设备应触发安全验证');
  assert.ok(proxyErr.reasons.some(item => item.includes('代理检测')), '原因应包含代理检测');
  const proxyPassed = await loginWithChallenge({ username: 'env_user', password: 'env-pass-12345', ip: '203.0.113.151', ua: UA_MAC, headers: { 'x-forwarded-for': '198.51.100.5', via: '1.1 proxy' } });
  assert.equal(proxyPassed.security.environment.proxy, true, '登录结果应标记代理环境');
  assert.ok(proxyPassed.security.notice?.includes('代理/数据中心网络'), '安全提醒应包含代理网络提示');

  const bot = await auth.register({ username: 'bot_user', password: 'bot-pass-12345', ip: '203.0.113.160', ua: UA_WIN });
  assert.ok(bot.token);
  let botErr = null;
  try {
    await auth.login({ username: 'bot_user', password: 'bot-pass-12345', ip: '203.0.113.160', ua: UA_WIN, signals: { webdriver: true, automationGlobals: ['Playwright'], interaction: { trustedClicks: 0, trustedKeys: 0, trustedInputs: 0, synthetic: 4 } } });
  } catch (e) { botErr = e; }
  assert.equal(botErr?.status, 423, '自动化操控登录应直接锁定账号');
  assert.equal(botErr?.code, 'AUTOMATION_DETECTED');
  const botUser = (await auth.listUsers()).find(u => u.username === 'bot_user');
  assert.equal((await sec.accountLock(botUser.id)).locked, true, '自动化操控后账号应处于锁定状态');
  await sec.applyAction({ action: 'unlock-user', userId: botUser.id, username: 'bot_user' });
  let botRegErr = null;
  try {
    await auth.register({ username: 'bot_reg', password: 'bot-pass-12345', ip: '203.0.113.161', ua: UA_WIN, signals: { webdriver: true } });
  } catch (e) { botRegErr = e; }
  assert.equal(botRegErr?.code, 'AUTOMATION_DETECTED', '自动化操控环境应被拒绝注册');

  const remoteUser = await auth.register({ username: 'remote_user', password: 'remote-pass-12345', ip: '203.0.113.170', ua: UA_WIN });
  assert.ok(remoteUser.token);
  const remoteSignals = { webglRenderer: 'VMware SVGA3D; 0000', hardwareConcurrency: 2, deviceMemory: 2, interaction: { trustedClicks: 2, trustedKeys: 5, trustedInputs: 3, synthetic: 0, samples: 5, cv: 0.5 } };
  let remoteErr = null;
  try {
    await auth.login({ username: 'remote_user', password: 'remote-pass-12345', ip: '203.0.113.170', ua: UA_WIN, signals: remoteSignals });
  } catch (e) { remoteErr = e; }
  assert.equal(remoteErr?.code, 'SECURITY_CHALLENGE', '远程/虚拟环境应触发安全验证');
  assert.ok(remoteErr.reasons.some(item => item.includes('远程检测')), '原因应包含远程检测');
  const remotePassed = await loginWithChallenge({ username: 'remote_user', password: 'remote-pass-12345', ip: '203.0.113.170', ua: UA_WIN, signals: remoteSignals });
  assert.equal(remotePassed.security.environment.remote, true, '登录结果应标记远程环境');
  assert.ok(remotePassed.security.notice?.includes('远程/虚拟环境'), '安全提醒应包含远程环境提示');

  /* ⑭ 登录后环境遥测：自动化 → 强制下线并锁定；远程环境 → 记录告警 */
  const teleUser = (await auth.listUsers()).find(u => u.username === 'remote_user');
  const teleBlock = await sec.handleTelemetry({ userId: teleUser.id, username: 'remote_user', ip: '203.0.113.170', ua: UA_WIN, signals: { webdriver: true, automationGlobals: ['Puppeteer'] } });
  assert.equal(teleBlock.blocked, true, '遥测命中自动化操控应返回阻断');
  assert.equal(teleBlock.code, 'AUTOMATION_DETECTED');
  assert.equal((await sec.accountLock(teleUser.id)).locked, true, '遥测命中自动化操控应锁定账号');
  await sec.applyAction({ action: 'unlock-user', userId: teleUser.id, username: 'remote_user' });

  const tele2 = await auth.register({ username: 'tele_user', password: 'tele-pass-12345', ip: '203.0.113.180', ua: UA_WIN });
  assert.ok(tele2.token);
  const tele2User = (await auth.listUsers()).find(u => u.username === 'tele_user');
  const teleRemote = await sec.handleTelemetry({ userId: tele2User.id, username: 'tele_user', ip: '203.0.113.180', ua: UA_WIN, signals: { webglRenderer: 'VirtualBox Graphics Adapter', hardwareConcurrency: 2, deviceMemory: 2 } });
  assert.equal(teleRemote.ok, true, '远程环境遥测不应直接阻断');
  assert.ok(teleRemote.warning.includes('远程'), '远程环境遥测应返回告警');
  const teleNormal = await sec.handleTelemetry({ userId: tele2User.id, username: 'tele_user', ip: '203.0.113.180', ua: UA_WIN, signals: { interaction: { trustedClicks: 3, trustedKeys: 10, trustedInputs: 8, synthetic: 0, samples: 10, cv: 0.5 }, webglRenderer: 'ANGLE (Intel)', hardwareConcurrency: 8, deviceMemory: 8 } });
  assert.equal(teleNormal.ok, true);
  assert.equal(teleNormal.warning, undefined, '正常环境遥测不应告警');
  const teleLocal = await sec.handleTelemetry({ userId: tele2User.id, username: 'tele_user', ip: '127.0.0.1', ua: UA_WIN, signals: { webdriver: true } });
  assert.equal(teleLocal.ignored, true, '回环地址遥测应豁免');

  const snap2 = await sec.snapshot();
  assert.equal(snap2.hostRemote?.skipped, true, '测试模式应跳过本机远程控制扫描');
  assert.equal(snap2.intel?.online, false, '测试模式应关闭在线地理查询');
  assert.ok(snap2.intel?.customNetworks >= 1, '快照应反映自定义情报库已加载');
  assert.ok(snap2.recentAccounts.some(item => item.username === 'env_user' && (item.tags || []).includes('代理风险')), '账号画像应保留代理标记');
  assert.ok(snap2.events.some(item => item.kind === 'automation_detected'), '安全事件应记录自动化操控');
  assert.ok(snap2.events.some(item => item.kind === 'remote_environment'), '安全事件应记录远程环境');

  /* ⑮ 接线检查（代理/操控/远程/遥测） */
  const intelSrc = read('server/ip-intel.js');
  assert.ok(intelSrc.includes('analyzeProxyHeaders') && intelSrc.includes('evaluateClientSignals') && intelSrc.includes('remoteHostScan') && intelSrc.includes('lookupIpIntel'), 'IP 情报模块应覆盖代理/操控/远程/精确地址');
  assert.ok(authSrc.includes('trustProxy') && authSrc.includes('signals'), '登录流程应透传代理头与客户端信号');
  const sysRouteSrc = read('server/routes/system.js');
  assert.ok(sysRouteSrc.includes("route === 'security' && parts[1] === 'telemetry'") && sysRouteSrc.includes('handleTelemetry') && sysRouteSrc.includes('clientSignals'), '系统路由应提供环境遥测接口并透传客户端信号');
  const secSrc = read('server/security.js');
  assert.ok(secSrc.includes('handleTelemetry') && secSrc.includes('AUTOMATION_DETECTED') && secSrc.includes('remote_environment'), '安全中心应处理遥测与自动化/远程反制');
  const signalsSrc = read('public/js/security-signals.js');
  assert.ok(signalsSrc.includes('navigator.webdriver') && signalsSrc.includes('WEBGL_debug_renderer_info') && signalsSrc.includes('collectSecuritySignals'), '前端信号模块应采集自动化与远程环境特征');
  assert.ok(mainJs.includes('collectSecuritySignals') && mainJs.includes('securityTelemetry') && mainJs.includes('installSecurityTracker'), '主界面应安装交互追踪并上报遥测');
  assert.ok(apiJs.includes('securityTelemetry') && apiJs.includes('clientSignals'), '前端 API 应支持环境信号与遥测');
  assert.ok(adminJs.includes('自动化操控') && adminJs.includes('远程/虚拟环境') && adminJs.includes('hostRemote'), '后台安全中心应展示操控/远程/本机巡检信息');
  assert.ok(read('public/js/audit-labels.js').includes('security.automationDetected'), '审计标签应覆盖自动化操控锁定');

  /* ⑯ 严格程度策略与 IP 情报查询 */
  const snapBase = await sec.snapshot();
  assert.equal(snapBase.policy?.strictness, 'standard', '默认严格程度应为标准');
  assert.equal(snapBase.policy.effective.challengeScore, 45);
  assert.equal(snapBase.policy.effective.lockScore, 75);
  assert.equal(snapBase.policy.effective.weightScale, 1);
  assert.equal(snapBase.policy.effective.remoteAction, 'warn');
  assert.ok(snapBase.policy.presets?.loose && snapBase.policy.presets?.strict, '快照应包含宽松/严格预设');
  let badPolicy = null;
  try { await sec.applyAction({ action: 'set-policy', strictness: 'ultra' }); } catch (e) { badPolicy = e; }
  assert.equal(badPolicy?.status, 400, '未知严格程度应被拒绝');
  let badCustom = null;
  try { await sec.applyAction({ action: 'set-policy', strictness: 'custom', overrides: { challengeScore: 70, lockScore: 60 } }); } catch (e) { badCustom = e; }
  assert.equal(badCustom?.status, 400, '自定义策略锁定阈值不高于挑战阈值应被拒绝');
  assert.ok(/锁定阈值必须高于挑战阈值/.test(badCustom.message));

  const looseResult = await sec.applyAction({ action: 'set-policy', strictness: 'loose' });
  assert.equal(looseResult.action, 'policy.set');
  assert.equal(looseResult.target, '宽松');
  assert.equal(looseResult.policy.effective.challengeScore, 60);
  assert.equal(looseResult.policy.effective.lockScore, 90);
  assert.equal(looseResult.policy.effective.weightScale, 0.8);
  assert.equal(looseResult.policy.effective.remoteAction, 'record');
  const snapLoose = await sec.snapshot();
  assert.equal(snapLoose.policy.strictness, 'loose');
  assert.equal(snapLoose.limits.ipFailThreshold, 16, '宽松策略 IP 失败阈值应为 16');
  assert.equal(snapLoose.policy.effective.registerLimit, 6);

  const looseIp = '192.0.2.200';
  for (let i = 0; i < 12; i += 1) await sec.recordFailure({ ip: looseIp, username: 'same_user' });
  assert.equal((await sec.checkIpBlock(looseIp)).blocked, false, '宽松策略下 12 次失败不应触发 IP 封禁');
  for (let i = 0; i < 4; i += 1) await sec.recordFailure({ ip: looseIp, username: 'same_user' });
  assert.equal((await sec.checkIpBlock(looseIp)).blocked, true, '宽松策略下 16 次失败应触发 IP 封禁');

  const strictResult = await sec.applyAction({ action: 'set-policy', strictness: 'strict' });
  assert.equal(strictResult.policy.effective.challengeScore, 30);
  assert.equal(strictResult.policy.effective.lockScore, 60);
  assert.equal(strictResult.policy.effective.weightScale, 1.2);
  assert.equal(strictResult.policy.effective.remoteAction, 'block');
  assert.equal(strictResult.policy.effective.registerLimit, 2);
  const strictIp = '203.0.113.210';
  for (let i = 1; i <= 2; i += 1) {
    const r = await auth.register({ username: 'policy_reg_' + i, password: 'policy-pass-12345', ip: strictIp, ua: UA_WIN });
    assert.ok(r.token, '严格策略下第 ' + i + ' 个账号应注册成功');
  }
  let strictLimit = null;
  try { await auth.register({ username: 'policy_reg_3', password: 'policy-pass-12345', ip: strictIp, ua: UA_WIN }); } catch (e) { strictLimit = e; }
  assert.equal(strictLimit?.code, 'REGISTER_LIMIT', '严格策略下同一 IP 第 3 个账号应被注册限流');
  assert.ok(/最多注册 2 个账号/.test(strictLimit.message), '限流文案应反映严格策略的 2 个上限');

  const teleStrictUser = (await auth.listUsers()).find(u => u.username === 'tele_user');
  const strictTele = await sec.handleTelemetry({ userId: teleStrictUser.id, username: 'tele_user', ip: '203.0.113.180', ua: UA_WIN, signals: { webglRenderer: 'VirtualBox Graphics Adapter', hardwareConcurrency: 2, deviceMemory: 2 } });
  assert.equal(strictTele.blocked, true, '严格策略下远程环境遥测应强制下线并锁定');
  assert.equal(strictTele.code, 'ENVIRONMENT_BLOCKED');
  assert.equal((await sec.accountLock(teleStrictUser.id)).locked, true);
  await sec.applyAction({ action: 'unlock-user', userId: teleStrictUser.id, username: 'tele_user' });

  await sec.applyAction({ action: 'set-policy', strictness: 'loose' });
  const looseTele = await sec.handleTelemetry({ userId: teleStrictUser.id, username: 'tele_user', ip: '203.0.113.180', ua: UA_WIN, signals: { webglRenderer: 'VirtualBox Graphics Adapter', hardwareConcurrency: 2, deviceMemory: 2 } });
  assert.equal(looseTele.ok, true, '宽松策略下远程环境遥测不应阻断');
  assert.equal(looseTele.recorded, true, '宽松策略下远程环境遥测应仅记录');
  assert.equal(looseTele.warning, undefined, '宽松策略下远程环境遥测不返回警告');

  const customResult = await sec.applyAction({ action: 'set-policy', strictness: 'custom', overrides: { challengeScore: 40, lockScore: 80, weightScale: 1.5, ipFailThreshold: 10, accountFailThreshold: 10, registerLimit: 3, remoteAction: 'warn' } });
  assert.equal(customResult.policy.strictness, 'custom');
  assert.equal(customResult.policy.label, '自定义');
  assert.equal(customResult.policy.effective.challengeScore, 40);
  assert.equal(customResult.policy.effective.lockScore, 80);
  assert.equal(customResult.policy.effective.weightScale, 1.5);
  assert.equal(customResult.policy.effective.registerLimit, 3);
  assert.equal(customResult.policy.effective.remoteAction, 'warn');
  const customSnap = await sec.snapshot();
  assert.equal(customSnap.policy.overrides.challengeScore, 40, '快照应保留自定义覆盖值');
  await sec.applyAction({ action: 'set-policy', strictness: 'standard' });
  assert.equal((await sec.snapshot()).policy.effective.challengeScore, 45, '恢复标准策略后阈值应回到 45');

  const lookupGoogle = await sec.lookupIpForAdmin('8.8.8.8');
  assert.equal(lookupGoogle.ip, '8.8.8.8');
  assert.equal(lookupGoogle.kind, 'public');
  assert.equal(lookupGoogle.prefix, '8.8.8.0/24');
  assert.equal(lookupGoogle.network.type, 'datacenter');
  assert.equal(lookupGoogle.geo.country, 'US');
  assert.equal(lookupGoogle.proxyLikely, false);
  const lookupLocal = await sec.lookupIpForAdmin('127.0.0.1');
  assert.equal(lookupLocal.loopback, true);
  assert.equal(lookupLocal.kind, 'loopback');
  let lookupErr = null;
  try { await sec.lookupIpForAdmin('not-an-ip'); } catch (e) { lookupErr = e; }
  assert.equal(lookupErr?.status, 400, '非法 IP 查询应返回 400');

  /* ⑰ 接线检查（策略与查询） */
  const adminHtmlSrc = read('public/admin.html');
  assert.ok(adminHtmlSrc.includes('id="securityStrictness"') && adminHtmlSrc.includes('id="securityPolicySave"') && adminHtmlSrc.includes('id="securityLookupBtn"'), '后台页面应包含严格程度选择、保存策略与 IP 查询入口');
  assert.ok(adminJs.includes('renderSecurityPolicy') && adminJs.includes("action: 'set-policy'") && adminJs.includes('adminSecurityLookup'), '后台脚本应渲染策略、保存严格程度并查询 IP');
  assert.ok(apiJs.includes('adminSecurityLookup'), '前端 API 应提供 IP 情报查询');
  const adminSecRoute = read('server/routes/admin/security.js');
  assert.ok(adminSecRoute.includes("parts[2] === 'lookup'") && adminSecRoute.includes('lookupIpForAdmin'), '后台安全路由应支持 IP 情报查询');
  assert.ok(secSrc.includes('POLICY_PRESETS') && secSrc.includes("act === 'set-policy'") && secSrc.includes('effectivePolicy'), '安全中心应实现策略预设与生效策略');
  assert.ok(read('public/js/audit-labels.js').includes("'security.policy.set'"), '审计标签应覆盖策略调整');

  console.log('安全中心回归通过：IP/UA 解析 15 项、注册限流、异地+新设备安全验证（错答重发/正答放行）、多网络锁定与解锁、IP 自动封禁与解封、账号失败锁定、会话漂移 4 类、后台快照与处置、白名单豁免、精确地址/代理头/自定义情报、操控与远程信号评估、自动化锁定与注册拒绝、远程环境挑战、环境遥测阻断与告警、严格程度策略（宽松/标准/严格/自定义与校验）、IP 情报查询、接线检查 29 项');
} finally {
  await sleep(50);
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* 忽略清理失败 */ }
}
