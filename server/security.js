/**
 * 账号安全中心：IP 检测、异常登录检测、反制与惩罚。
 *
 * 设计目标：
 *   · 检测：同一 IP 多账号试错 / 批量注册、同一账号跨网络位置频繁登录、
 *     新设备、自动化 UA、会话在异地被复用（令牌被拷走）等；
 *   · 反制：中等风险要求完成一次性安全验证（算术挑战，服务端保存答案），
 *     会话跨网络/设备突变直接强制下线，同一 IP 注册数量受限；
 *   · 惩罚：高风险自动临时锁定账号（阶梯 30 分钟 → 2 小时 → 24 小时），
 *     失败过多的 IP 自动封禁（阶梯 15 分钟 → 2 小时 → 24 小时），
 *     管理员可在后台手动封禁/解封/加白/锁定/解锁。
 *
 * 状态持久化在 data/security.json（与 users.json 分开，避免每次登录写大文件）。
 * 本机回环地址（127.0.0.1 / ::1）不参与自动封禁与验证挑战，避免本机运维被锁死。
 */
import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { readFile, writeFile, mkdir, rename, unlink } from 'node:fs/promises';
import { isIP } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGate } from './gate.js';
import { record } from './audit.js';
import { staticMapDataUrl, mapStatus as tencentMapStatus } from './tencent-map.js';
import {
  lookupIpIntel, localIntel, analyzeProxyHeaders, evaluateClientSignals,
  parseClientSignals, remoteHostScan, intelStats, intelTags,
} from './ip-intel.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = process.env.PYEXAM_DATA_DIR
  ? path.resolve(process.env.PYEXAM_DATA_DIR)
  : path.join(ROOT, 'data');
const STATE_FILE = path.join(DATA_DIR, 'security.json');

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

/** 阈值集中在这里，测试与文档都引用同一份。 */
export const SECURITY_LIMITS = {
  /* IP 维度：10 分钟内失败 12 次，或 8 次且涉及 ≥3 个账号 → 封禁 */
  ipFailWindowMs: 10 * MINUTE,
  ipFailThreshold: 12,
  ipMultiAccountFails: 8,
  ipMultiAccountMin: 3,
  /* 阶梯封禁时长：首次 15 分钟，再犯 2 小时，累犯 24 小时 */
  ipBlockSteps: [15 * MINUTE, 2 * HOUR, 24 * HOUR],
  /* 账号维度：15 分钟内跨 IP 失败 12 次 → 锁定 */
  accountFailWindowMs: 15 * MINUTE,
  accountFailThreshold: 12,
  accountLockSteps: [30 * MINUTE, 2 * HOUR, 24 * HOUR],
  /* 同一 IP 24 小时最多注册 4 个账号 */
  registerLimit: 4,
  registerWindowMs: 24 * HOUR,
  /* 风险评分权重与阈值 */
  risk: {
    automation: 25,
    newDevice: 20,
    newScope: 28,
    scopeBurst: 30,
    multiAccount: 20,
    ipFailBurst: 20,
    accountFails: 15,
    proxyHeader: 30,
    tor: 50,
    proxy: 38,
    datacenter: 28,
    geoCountry: 35,
    geoCity: 18,
    geoIsp: 8,
    timezoneMismatch: 10,
  },
  challengeScore: 45,
  lockScore: 75,
  scopeBurstMin: 3,
  multiAccountMin: 5,
  challengeTtlMs: 3 * MINUTE,
  challengeMaxTries: 5,
};

/* ---------------- 安全策略严格程度 ----------------
 * loose / standard / strict 三档预设 + custom 自定义（以 standard 为基准覆盖若干字段）。
 * 阈值、评分权重、封禁/锁定阶梯、注册上限与远程遥测动作都随策略生效。
 */
export const POLICY_PRESETS = {
  loose: {
    label: '宽松',
    hint: '阈值较高、权重 ×0.8；封禁与锁定阶梯更短；远程环境仅记录。适合可信内网或演示环境。',
    challengeScore: 60, lockScore: 90, weightScale: 0.8,
    ipFailThreshold: 16, ipMultiAccountFails: 12, accountFailThreshold: 16, registerLimit: 6,
    remoteAction: 'record',
    ipBlockSteps: [10 * MINUTE, HOUR, 24 * HOUR],
    accountLockSteps: [15 * MINUTE, HOUR, 24 * HOUR],
  },
  standard: {
    label: '标准',
    hint: '默认策略：挑战阈值 45、锁定阈值 75、权重 ×1；远程环境记录并告警。',
    challengeScore: 45, lockScore: 75, weightScale: 1,
    ipFailThreshold: 12, ipMultiAccountFails: 8, accountFailThreshold: 12, registerLimit: 4,
    remoteAction: 'warn',
    ipBlockSteps: [15 * MINUTE, 2 * HOUR, 24 * HOUR],
    accountLockSteps: [30 * MINUTE, 2 * HOUR, 24 * HOUR],
  },
  strict: {
    label: '严格',
    hint: '阈值较低、权重 ×1.2；封禁与锁定阶梯更长；远程环境强制下线并锁定。适合考试或高安全场景。',
    challengeScore: 30, lockScore: 60, weightScale: 1.2,
    ipFailThreshold: 8, ipMultiAccountFails: 6, accountFailThreshold: 8, registerLimit: 2,
    remoteAction: 'block',
    ipBlockSteps: [30 * MINUTE, 4 * HOUR, 24 * HOUR],
    accountLockSteps: [HOUR, 4 * HOUR, 24 * HOUR],
  },
};
export const POLICY_LEVELS = ['loose', 'standard', 'strict', 'custom'];
const REMOTE_ACTIONS = ['record', 'warn', 'block'];

function defaultPolicyState() {
  return { strictness: 'standard', overrides: {} };
}

function normalizeOverrides(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const num = (key, min, max, decimals = 0) => {
    if (raw[key] === undefined || raw[key] === null || raw[key] === '') return;
    const value = Number(raw[key]);
    if (!Number.isFinite(value)) return;
    const clamped = Math.max(min, Math.min(max, value));
    const factor = 10 ** decimals;
    out[key] = Math.round(clamped * factor) / factor;
  };
  num('challengeScore', 10, 95);
  num('lockScore', 20, 100);
  num('weightScale', 0.5, 2, 1);
  num('ipFailThreshold', 4, 30);
  num('ipMultiAccountFails', 3, 20);
  num('accountFailThreshold', 4, 30);
  num('registerLimit', 1, 10);
  if (REMOTE_ACTIONS.includes(raw.remoteAction)) out.remoteAction = raw.remoteAction;
  return out;
}

/** 计算当前生效策略（纯函数）。 */
function effectivePolicy(state) {
  const stored = state && state.policy && typeof state.policy === 'object' ? state.policy : defaultPolicyState();
  const strictness = POLICY_LEVELS.includes(stored.strictness) ? stored.strictness : 'standard';
  const baseKey = strictness === 'custom' ? 'standard' : strictness;
  const preset = POLICY_PRESETS[baseKey];
  const overrides = strictness === 'custom' ? normalizeOverrides(stored.overrides) : {};
  const merged = { ...preset, ...overrides };
  if (merged.lockScore <= merged.challengeScore) merged.lockScore = Math.min(100, merged.challengeScore + 10);
  return {
    strictness,
    label: strictness === 'custom' ? '自定义' : preset.label,
    challengeScore: merged.challengeScore,
    lockScore: merged.lockScore,
    weightScale: merged.weightScale,
    ipFailThreshold: merged.ipFailThreshold,
    ipMultiAccountFails: merged.ipMultiAccountFails,
    accountFailThreshold: merged.accountFailThreshold,
    registerLimit: merged.registerLimit,
    remoteAction: merged.remoteAction,
    ipBlockSteps: [...preset.ipBlockSteps],
    accountLockSteps: [...preset.accountLockSteps],
  };
}

function policyForClient(effective, stored) {
  const presets = {};
  for (const [key, preset] of Object.entries(POLICY_PRESETS)) {
    presets[key] = {
      label: preset.label, hint: preset.hint,
      challengeScore: preset.challengeScore, lockScore: preset.lockScore, weightScale: preset.weightScale,
      ipFailThreshold: preset.ipFailThreshold, ipMultiAccountFails: preset.ipMultiAccountFails,
      accountFailThreshold: preset.accountFailThreshold, registerLimit: preset.registerLimit,
      remoteAction: preset.remoteAction,
    };
  }
  return {
    strictness: effective.strictness,
    label: effective.label,
    overrides: stored && typeof stored.overrides === 'object' ? stored.overrides : {},
    effective: {
      challengeScore: effective.challengeScore,
      lockScore: effective.lockScore,
      weightScale: effective.weightScale,
      ipFailThreshold: effective.ipFailThreshold,
      ipMultiAccountFails: effective.ipMultiAccountFails,
      accountFailThreshold: effective.accountFailThreshold,
      registerLimit: effective.registerLimit,
      remoteAction: effective.remoteAction,
    },
    presets,
    levels: [
      { id: 'loose', label: POLICY_PRESETS.loose.label },
      { id: 'standard', label: POLICY_PRESETS.standard.label },
      { id: 'strict', label: POLICY_PRESETS.strict.label },
      { id: 'custom', label: '自定义' },
    ],
  };
}

const gate = createGate(1);
let stateCache = null;

function freshState() {
  return { version: 1, updatedAt: 0, ips: {}, accounts: {}, sessions: {}, events: [], whitelist: [], policy: defaultPolicyState() };
}

function freshIpRecord() {
  return { fails: [], regs: [], logins: [], strikes: 0, blockedUntil: 0, blockedAt: 0, reason: '', lastAt: 0, info: null };
}

function freshAccountRecord() {
  return {
    username: '', strikes: 0, lockedUntil: 0, lockedAt: 0, reason: '',
    lastLoginAt: 0, lastIp: '', lastScope: '', lastUa: '', scopes: [], fails: [],
    lastGeo: '', lastIsp: '', lastNetwork: '', lastRisk: null, tags: [],
  };
}

/* ---------------- IP / UA 解析 ---------------- */

export function normalizeIp(value) {
  let ip = String(value || '').trim();
  if (!ip) return '';
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  const zone = ip.indexOf('%');
  if (zone > 0) ip = ip.slice(0, zone);
  return ip;
}

export function isLoopback(value) {
  const ip = normalizeIp(value);
  return ip === '::1' || /^127\./.test(ip);
}

export function isPrivateIp(value) {
  const ip = normalizeIp(value);
  if (!ip) return false;
  if (isLoopback(ip)) return true;
  if (ip.includes(':')) return /^(fc|fd|fe8|fe9|fea|feb)/i.test(ip);
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  if (parts[0] === 10) return true;
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  if (parts[0] === 192 && parts[1] === 168) return true;
  if (parts[0] === 169 && parts[1] === 254) return true;
  if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
  return false;
}

/**
 * 网络位置标识：IPv4 取 /16，IPv6 取前四段。用于「是否换了网络」判断，
 * 不保存完整 IP，兼顾隐私与稳定性（同一局域网/Wi-Fi 切换不会误报）。
 */
export function ipScope(value) {
  const ip = normalizeIp(value);
  if (!ip) return 'unknown';
  if (isLoopback(ip)) return 'loopback';
  if (ip.includes(':')) {
    const groups = ip.split(':').filter(Boolean);
    if (!groups.length) return 'unknown';
    return groups.slice(0, 4).join(':') + '::/64';
  }
  const parts = ip.split('.');
  if (parts.length === 4) return parts.slice(0, 2).join('.') + '.0.0/16';
  return 'unknown';
}

/** 会话列表里展示的脱敏 IP：IPv4 保留前两段，IPv6 保留前三段。 */
export function maskIp(value) {
  const ip = normalizeIp(value);
  if (!ip) return '';
  if (isLoopback(ip)) return ip;
  if (ip.includes(':')) {
    const groups = ip.split(':').filter(Boolean);
    return (groups.slice(0, 3).join(':') || '::') + '::';
  }
  const parts = ip.split('.');
  return parts.length === 4 ? parts.slice(0, 2).join('.') : ip;
}

const AUTOMATION_RE = /(curl|wget|python-requests|python-urllib|aiohttp|httpx|scrapy|go-http-client|libwww-perl|headlesschrome|phantomjs|selenium|playwright|puppeteer|postmanruntime|insomnia|apache-httpclient)/i;

export function uaProfile(value) {
  const raw = String(value || '');
  const low = raw.toLowerCase();
  let browser = '未知客户端';
  if (/edg\//.test(low)) browser = 'Edge';
  else if (/opr\//.test(low)) browser = 'Opera';
  else if (/firefox\//.test(low)) browser = 'Firefox';
  else if (/chrome\//.test(low) || /crios\//.test(low)) browser = 'Chrome';
  else if (/safari\//.test(low)) browser = 'Safari';
  else if (/okhttp|dalvik/.test(low)) browser = '移动端客户端';
  else if (!raw.trim()) browser = '空 UA';
  else if (AUTOMATION_RE.test(raw)) browser = '自动化工具';
  let os = '未知系统';
  if (/windows nt|win64|windows/.test(low)) os = 'Windows';
  else if (/harmonyos|openharmony/.test(low)) os = 'HarmonyOS';
  else if (/android/.test(low)) os = 'Android';
  else if (/iphone|ipad|ios/.test(low)) os = 'iOS';
  else if (/mac os x|macintosh/.test(low)) os = 'macOS';
  else if (/linux/.test(low)) os = 'Linux';
  const automation = AUTOMATION_RE.test(raw);
  return {
    browser,
    os,
    label: browser === '未知客户端' || browser === '空 UA' ? browser : browser + ' · ' + os,
    automation,
  };
}

/** 设备指纹（浏览器家族 + 系统），浏览器小版本升级不会误判成新设备。 */
export function devicePrint(value) {
  const profile = uaProfile(value);
  return profile.browser + '|' + profile.os;
}

/* ---------------- 持久化 ---------------- */

async function loadState() {
  if (stateCache) return stateCache;
  try {
    const raw = await readFile(STATE_FILE, 'utf8');
    const data = JSON.parse(raw);
    const state = { ...freshState(), ...(data && typeof data === 'object' ? data : {}) };
    if (!state.ips || typeof state.ips !== 'object') state.ips = {};
    if (!state.accounts || typeof state.accounts !== 'object') state.accounts = {};
    if (!state.sessions || typeof state.sessions !== 'object') state.sessions = {};
    if (!Array.isArray(state.events)) state.events = [];
    if (!Array.isArray(state.whitelist)) state.whitelist = [];
    if (!state.policy || typeof state.policy !== 'object') state.policy = defaultPolicyState();
    if (!POLICY_LEVELS.includes(state.policy.strictness)) state.policy.strictness = 'standard';
    if (!state.policy.overrides || typeof state.policy.overrides !== 'object' || Array.isArray(state.policy.overrides)) state.policy.overrides = {};
    stateCache = state;
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn('[security] 状态文件读取失败，按空状态启动：', err.message);
    stateCache = freshState();
  }
  return stateCache;
}

async function persist(state) {
  await mkdir(DATA_DIR, { recursive: true });
  const tmp = STATE_FILE + '.' + randomBytes(4).toString('hex') + '.tmp';
  await writeFile(tmp, JSON.stringify(state, null, 1), 'utf8');
  try {
    await rename(tmp, STATE_FILE);
  } catch (err) {
    await new Promise(resolve => setTimeout(resolve, 30));
    try {
      await rename(tmp, STATE_FILE);
    } catch (err2) {
      try { await unlink(tmp); } catch { /* 忽略 */ }
      throw err2;
    }
  }
}

function prune(state, now) {
  const ipCut = now - 24 * HOUR;
  for (const [ip, rec] of Object.entries(state.ips)) {
    rec.fails = (rec.fails || []).filter(item => item.at > now - 30 * MINUTE);
    rec.regs = (rec.regs || []).filter(ts => ts > now - SECURITY_LIMITS.registerWindowMs);
    rec.logins = (rec.logins || []).filter(item => item.at > now - HOUR);
    if (rec.blockedUntil > now) continue;
    if (!rec.fails.length && !rec.regs.length && !rec.logins.length && (rec.lastAt || 0) < ipCut) delete state.ips[ip];
  }
  for (const [uid, rec] of Object.entries(state.accounts)) {
    rec.fails = (rec.fails || []).filter(ts => ts > now - 30 * MINUTE);
    rec.scopes = (rec.scopes || []).filter(item => item.at > now - 15 * MINUTE);
    if (rec.lockedUntil > now) continue;
    if (!rec.fails.length && !rec.scopes.length && (rec.lastLoginAt || 0) < now - 90 * 24 * HOUR) delete state.accounts[uid];
  }
  for (const [sid, rec] of Object.entries(state.sessions)) {
    if ((rec.lastAt || 0) < now - 2 * HOUR) delete state.sessions[sid];
  }
  if (state.events.length > 200) state.events.length = 200;
  if (state.whitelist.length > 200) state.whitelist.length = 200;
}

async function mutate(fn) {
  return gate.run(async () => {
    const state = await loadState();
    const result = await fn(state);
    prune(state, Date.now());
    state.updatedAt = Date.now();
    try {
      await persist(state);
    } catch (err) {
      console.warn('[security] 状态写入失败：', err.message);
    }
    return result;
  });
}

function pushEvent(state, event) {
  const now = Date.now();
  state.events.unshift({
    id: 's' + now.toString(36) + randomBytes(2).toString('hex'),
    ts: now,
    kind: 'event',
    level: 'medium',
    ip: '',
    scope: '',
    username: '',
    uid: '',
    detail: '',
    action: 'noted',
    ...event,
  });
  if (state.events.length > 200) state.events.length = 200;
}

/* 自动处置写入审计：同一动作 + 目标 60 秒内只记一次，避免攻击时刷爆审计链。 */
const auditSeen = new Map();
function auditOnce(action, target, detail, ip = '') {
  const key = action + '|' + target;
  const now = Date.now();
  const last = auditSeen.get(key);
  if (last && now - last < MINUTE) return;
  auditSeen.set(key, now);
  if (auditSeen.size > 500) {
    for (const [k, ts] of auditSeen) if (now - ts > MINUTE) auditSeen.delete(k);
  }
  record({
    actor: { id: 'system', name: '安全中心' },
    action,
    target: String(target || '').slice(0, 120),
    detail: String(detail || '').slice(0, 300),
    ok: true,
    ip,
  }).catch(() => null);
}

/* ---------------- 对外查询 ---------------- */

/** 当前 IP 是否处于封禁期。本机回环与白名单永远放行。 */
export async function checkIpBlock(value) {
  const ip = normalizeIp(value);
  if (!ip || isLoopback(ip)) return { blocked: false };
  const state = await loadState();
  if (state.whitelist.includes(ip)) return { blocked: false };
  const rec = state.ips[ip];
  const now = Date.now();
  if (rec && rec.blockedUntil > now) {
    return { blocked: true, until: rec.blockedUntil, retryAfterMs: rec.blockedUntil - now, reason: rec.reason || '异常行为' };
  }
  return { blocked: false };
}

/** 账号是否被自动/手动锁定。 */
export async function accountLock(uid) {
  if (!uid) return { locked: false };
  const state = await loadState();
  const rec = state.accounts[uid];
  const now = Date.now();
  if (rec && rec.lockedUntil > now) {
    return { locked: true, until: rec.lockedUntil, retryAfterMs: rec.lockedUntil - now, reason: rec.reason || '异常登录' };
  }
  return { locked: false };
}

/* ---------------- 失败计数与自动惩罚 ---------------- */

/**
 * 记一次登录失败并评估是否触发自动惩罚。
 * 回环地址直接放行（不计入）；白名单 IP 只计数不触发封禁/锁定。
 */
export async function recordFailure({ ip: rawIp, username = '', ua = '', userId = '', role = '' } = {}) {
  const ip = normalizeIp(rawIp);
  const display = String(username || '').trim().slice(0, 40);
  const nameKey = display.toLowerCase();
  if (!ip || isLoopback(ip)) return { exempt: true, ipBlocked: null, accountLocked: null };

  return mutate(state => {
    const now = Date.now();
    const policy = effectivePolicy(state);
    const white = state.whitelist.includes(ip);
    const result = { ipBlocked: null, accountLocked: null };

    const ipRec = state.ips[ip] || (state.ips[ip] = freshIpRecord());
    ipRec.lastAt = now;
    ipRec.fails = (ipRec.fails || []).filter(item => item.at > now - 30 * MINUTE);
    ipRec.fails.push({ at: now, name: nameKey });
    if (ipRec.fails.length > 80) ipRec.fails.splice(0, ipRec.fails.length - 80);

    if (!white && !(ipRec.blockedUntil > now)) {
      const recent = ipRec.fails.filter(item => item.at > now - SECURITY_LIMITS.ipFailWindowMs);
      const names = new Set(recent.map(item => item.name).filter(Boolean));
      const hit = recent.length >= policy.ipFailThreshold
        || (recent.length >= policy.ipMultiAccountFails && names.size >= SECURITY_LIMITS.ipMultiAccountMin);
      if (hit) {
        ipRec.strikes = (ipRec.strikes || 0) + 1;
        const steps = policy.ipBlockSteps;
        const duration = steps[Math.min(ipRec.strikes - 1, steps.length - 1)];
        ipRec.blockedUntil = now + duration;
        ipRec.blockedAt = now;
        ipRec.reason = `10 分钟内登录失败 ${recent.length} 次（涉及 ${names.size} 个账号）`;
        result.ipBlocked = { until: ipRec.blockedUntil, durationMs: duration, reason: ipRec.reason };
        pushEvent(state, {
          kind: 'ip_blocked', level: 'high', ip, scope: ipScope(ip),
          detail: `${ipRec.reason}，已自动封禁 ${Math.round(duration / MINUTE)} 分钟`,
          action: 'blocked',
        });
        auditOnce('security.ipBlocked', ip, ipRec.reason, ip);
      }
    }

    if (userId && !white && role !== 'admin') {
      const acc = state.accounts[userId] || (state.accounts[userId] = freshAccountRecord());
      if (display) acc.username = acc.username || display;
      acc.fails = (acc.fails || []).filter(ts => ts > now - 30 * MINUTE);
      acc.fails.push(now);
      if (!(acc.lockedUntil > now)) {
        const recent = acc.fails.filter(ts => ts > now - SECURITY_LIMITS.accountFailWindowMs);
        if (recent.length >= policy.accountFailThreshold) {
          acc.strikes = (acc.strikes || 0) + 1;
          const steps = policy.accountLockSteps;
          const duration = steps[Math.min(acc.strikes - 1, steps.length - 1)];
          acc.lockedUntil = now + duration;
          acc.lockedAt = now;
          acc.reason = `15 分钟内跨网络登录失败 ${recent.length} 次`;
          result.accountLocked = { until: acc.lockedUntil, durationMs: duration, reason: acc.reason };
          pushEvent(state, {
            kind: 'account_locked', level: 'high', ip, scope: ipScope(ip),
            username: acc.username || display, uid: userId,
            detail: `${acc.reason}，已自动锁定 ${Math.round(duration / MINUTE)} 分钟`,
            action: 'locked',
          });
          auditOnce('security.accountLocked', acc.username || userId, acc.reason, ip);
        }
      }
    }

    return result;
  });
}

/* ---------------- 登录风险评分 ---------------- */

/** 时区偏移容忍范围（分钟，Date.getTimezoneOffset() 值，UTC+8 为 -480）。 */
const TZ_RANGES = {
  CN: [-600, -420], HK: [-540, -420], MO: [-540, -420], TW: [-540, -420],
  JP: [-600, -540], KR: [-600, -540], SG: [-540, -420], MY: [-540, -420], TH: [-540, -420],
  US: [-660, -240], CA: [-600, -210], GB: [-60, 60], DE: [-60, 120], FR: [-60, 120],
  AU: [-660, -480], IN: [-390, -300], RU: [-720, 180],
};

function geoKeyOf(geo) {
  if (!geo) return '';
  return [geo.country, geo.region, geo.city].filter(Boolean).join('|');
}

function geoLabelOf(geo) {
  if (!geo) return '';
  return [geo.country, geo.region, geo.city].filter(Boolean).join(' ');
}

function summarizeInfo(info) {
  if (!info) return null;
  return {
    kind: info.kind || '',
    type: info.network?.type || '',
    networkLabel: info.network?.label || '',
    geo: geoLabelOf(info.geo),
    isp: info.geo?.isp || '',
    proxy: !!info.proxy,
    automation: !!info.automation,
    manipulation: !!info.manipulation,
    remote: !!info.remote,
    tags: info.tags || [],
  };
}

/* 事件节流：同一账号同一类环境事件 60 秒内只记一次，避免心跳遥测刷屏 */
const eventSeen = new Map();
function eventAllowed(key, ms = MINUTE) {
  const now = Date.now();
  if (eventSeen.size > 500) {
    for (const [k, ts] of eventSeen) if (now - ts > ms) eventSeen.delete(k);
  }
  const last = eventSeen.get(key);
  if (last && now - last < ms) return false;
  eventSeen.set(key, now);
  return true;
}

/**
 * 密码验证通过后评估本次登录的风险。
 *   low    直接放行（可附带安全提醒）
 *   medium 需要完成一次性安全验证（算术挑战）
 *   high   自动锁定账号并踢掉已有会话（自动化操控硬信号直接判高风险）
 *
 * 检测维度：网络位置/设备/多账号等既有信号 + 精确地址与地理变化 + 代理/转发头 +
 * 代理/Tor/数据中心网络类型 + 客户端操控信号（webdriver/合成事件/机械节奏）+
 * 远程环境信号（虚拟渲染器/远程桌面 UA/扩展屏/低规格）+ 时区一致性。
 */
export async function assessLogin({ ip: rawIp, ua = '', user, headers = {}, signals = null, trustProxy = false } = {}) {
  const ip = normalizeIp(rawIp);
  const empty = { score: 0, level: 'low', reasons: [], exempt: true, tags: [], info: null };
  if (!ip || !user) return empty;
  if (isLoopback(ip)) return { ...empty };
  const state = await loadState();
  if (state.whitelist.includes(ip)) return { ...empty };
  const policy = effectivePolicy(state);

  const now = Date.now();
  const scope = ipScope(ip);
  const profile = uaProfile(ua);
  const print = devicePrint(ua);
  const rec = state.accounts[user.id] || null;
  const ipRec = state.ips[ip] || null;
  const weights = Object.fromEntries(Object.entries(SECURITY_LIMITS.risk).map(([key, value]) => [key, Math.round(value * policy.weightScale * 10) / 10]));
  const reasons = [];
  let score = 0;
  let burst = false;

  /* 精确地址、代理与客户端环境检测 */
  const intel = await lookupIpIntel(ip);
  const proxyInfo = analyzeProxyHeaders(headers, ip, { trustProxy });
  const sig = evaluateClientSignals(signals, { ua });
  const parsedSignals = parseClientSignals(signals);
  const tags = intelTags(intel);
  const networkType = intel.network?.type || 'unknown';
  let proxyDetected = proxyInfo.proxyHint;

  if (proxyInfo.proxyHint) {
    score += weights.proxyHeader;
    reasons.push('代理检测：' + (proxyInfo.reasons[0] || '携带代理转发请求头'));
  }
  if (networkType === 'tor') {
    score += weights.tor;
    proxyDetected = true;
    reasons.push('代理检测：Tor 出口节点（' + (intel.network?.label || 'Tor') + '）');
  } else if (networkType === 'proxy' || networkType === 'vpn') {
    score += weights.proxy;
    proxyDetected = true;
    reasons.push('代理检测：' + (intel.network?.label || '代理/VPN 网络'));
  } else if (networkType === 'datacenter') {
    score += weights.datacenter;
    reasons.push('代理检测：数据中心/云服务地址（' + (intel.network?.label || '数据中心') + '）');
  }

  /* 精确地址变化：国家/地区 → 城市/地区 → 运营商 */
  const geo = intel.geo;
  const geoKey = geoKeyOf(geo);
  if (rec && rec.lastGeo && geoKey) {
    const prev = String(rec.lastGeo).split('|');
    const cur = geoKey.split('|');
    if (prev[0] && cur[0] && prev[0] !== cur[0]) {
      score += weights.geoCountry;
      reasons.push('异地登录：国家/地区变化（' + prev[0] + ' → ' + cur[0] + '）');
    } else if ((prev[1] && cur[1] && prev[1] !== cur[1]) || (prev[2] && cur[2] && prev[2] !== cur[2])) {
      score += weights.geoCity;
      reasons.push('异地登录：城市/地区变化（' + [prev[1], prev[2]].filter(Boolean).join(' ') + ' → ' + [cur[1], cur[2]].filter(Boolean).join(' ') + '）');
    } else if (rec.lastIsp && geo.isp && rec.lastIsp !== geo.isp) {
      score += weights.geoIsp;
      reasons.push('网络运营商变化（' + rec.lastIsp + ' → ' + geo.isp + '）');
    }
  }
  const tz = parsedSignals && Number.isFinite(parsedSignals.timezoneOffset) ? parsedSignals.timezoneOffset : null;
  if (geo?.country && tz !== null && TZ_RANGES[geo.country]) {
    const [min, max] = TZ_RANGES[geo.country];
    if (tz < min || tz > max) {
      score += weights.timezoneMismatch;
      reasons.push('时区与 IP 归属地不一致（' + geo.country + '，时区偏移 ' + tz + ' 分钟）');
    }
  }

  /* 客户端信号：操控检测（自动化/合成事件/机械节奏）与远程检测（虚拟渲染器/远程桌面/投屏等） */
  if (sig.score > 0) {
    score += Math.round(sig.score * policy.weightScale);
    reasons.push(...sig.reasons);
  }

  if (profile.automation) {
    score += weights.automation;
    reasons.push('自动化工具特征（' + profile.browser + '）');
  }
  if (rec) {
    if (rec.lastUa && ua && devicePrint(rec.lastUa) !== print) {
      score += weights.newDevice;
      reasons.push('新设备或浏览器（上次：' + uaProfile(rec.lastUa).label + '）');
    }
    if (rec.lastScope && rec.lastScope !== scope) {
      score += weights.newScope;
      reasons.push('登录网络位置变化（' + rec.lastScope + ' → ' + scope + '）');
    }
    const scopes = new Set((rec.scopes || []).filter(item => item.at > now - 15 * MINUTE).map(item => item.scope));
    if (scope !== 'unknown') scopes.add(scope);
    if (scopes.size >= SECURITY_LIMITS.scopeBurstMin) {
      score += weights.scopeBurst;
      burst = true;
      reasons.push('15 分钟内出现 ' + scopes.size + ' 个不同网络位置');
    }
    const fails = (rec.fails || []).filter(ts => ts > now - SECURITY_LIMITS.accountFailWindowMs).length;
    if (fails >= 5) {
      score += weights.accountFails;
      reasons.push('该账号近期登录失败 ' + fails + ' 次');
    }
  }
  if (ipRec) {
    const uids = new Set((ipRec.logins || []).filter(item => item.at > now - 30 * MINUTE).map(item => item.uid));
    uids.add(user.id);
    if (uids.size >= SECURITY_LIMITS.multiAccountMin) {
      score += weights.multiAccount;
      reasons.push('同一网络 30 分钟内登录 ' + uids.size + ' 个账号');
    }
    const fails = (ipRec.fails || []).filter(item => item.at > now - SECURITY_LIMITS.ipFailWindowMs).length;
    if (fails >= 8) {
      score += weights.ipFailBurst;
      reasons.push('该网络 10 分钟内登录失败 ' + fails + ' 次');
    }
  }

  score = Math.min(100, score);
  const hard = sig.hard === 'automation';
  let level = burst || hard || score >= policy.lockScore ? 'high' : score >= policy.challengeScore ? 'medium' : 'low';
  /* 管理员账号不自动锁定（避免把后台锁死），最高只要求安全验证 */
  if (level === 'high' && user.role === 'admin') level = 'medium';

  const info = {
    kind: intel.kind,
    prefix: intel.prefix,
    network: intel.network,
    geo,
    proxy: proxyDetected,
    proxyHeaders: proxyInfo.present,
    reverseProxy: proxyInfo.reverseProxy,
    automation: sig.flags.automation || profile.automation || hard,
    manipulation: sig.flags.manipulation,
    remote: sig.flags.remote,
    signals: sig.flags,
    tags,
  };
  const assessment = { score, level, reasons, scope, hard: sig.hard, tags, info, strictness: policy.strictness };

  if (level === 'high') {
    return mutate(state2 => {
      const acc = state2.accounts[user.id] || (state2.accounts[user.id] = freshAccountRecord());
      acc.username = String(user.username || user.nickname || user.id).slice(0, 40);
      if (!(acc.lockedUntil > now)) {
        acc.strikes = (acc.strikes || 0) + 1;
        const steps = policy.accountLockSteps;
        const duration = steps[Math.min(acc.strikes - 1, steps.length - 1)];
        acc.lockedUntil = now + duration;
        acc.lockedAt = now;
        acc.reason = (hard ? '检测到自动化操控环境：' : '异常登录风险：') + reasons.slice(0, 3).join('；');
        acc.tags = [...new Set([...(acc.tags || []), ...tags])].slice(-12);
        acc.lastRisk = { at: now, score, level, tags, flags: info.signals };
        pushEvent(state2, {
          kind: hard ? 'automation_detected' : 'suspicious_login', level: 'high', ip, scope,
          username: acc.username, uid: user.id, tags, geo: geoLabelOf(geo),
          detail: '风险评分 ' + score + '：' + reasons.join('；') + ' → 账号锁定 ' + Math.round(duration / MINUTE) + ' 分钟',
          action: 'locked',
        });
        auditOnce(hard ? 'security.automationDetected' : 'security.accountLocked', acc.username, acc.reason, ip);
      }
      return { ...assessment, locked: true, until: acc.lockedUntil, retryAfterMs: Math.max(0, acc.lockedUntil - now), reason: acc.reason };
    });
  }

  if (level === 'medium') {
    auditOnce('security.suspiciousLogin', user.username || user.id, '风险评分 ' + score + '：' + reasons.join('；'), ip);
    return { ...assessment, challenge: true };
  }
  return assessment;
}

/**
 * 登录成功后的状态更新与安全提醒。
 * 更新最近设备/网络/位置/环境基线、清空账号失败计数、记录多账号共用 IP 的情况。
 */
export async function noteLoginSuccess({ ip: rawIp, ua = '', user, risk = {}, challengePassed = false } = {}) {
  const ip = normalizeIp(rawIp);
  if (!user) return { notice: null };
  const now = Date.now();
  const scope = ipScope(ip);
  const profile = uaProfile(ua);
  const print = devicePrint(ua);
  const info = risk.info || null;
  const geo = info?.geo || null;
  const geoKey = geoKeyOf(geo);
  const geoLabel = geoLabelOf(geo);
  const networkLabel = info?.network?.label || '';
  const riskTags = [...new Set([
    ...(risk.tags || []),
    ...(info?.remote ? ['远程环境'] : []),
    ...(info?.automation ? ['自动化操控'] : []),
    ...(info?.manipulation ? ['脚本操控'] : []),
    ...(info?.proxy ? ['代理风险'] : []),
  ])].slice(0, 12);

  return mutate(state => {
    const acc = state.accounts[user.id] || (state.accounts[user.id] = freshAccountRecord());
    acc.username = String(user.username || user.nickname || user.id).slice(0, 40);
    const prev = { at: acc.lastLoginAt || 0, scope: acc.lastScope || '', ua: acc.lastUa || '' };
    const parts = [];
    if (prev.at) {
      parts.push('上次登录 ' + new Date(prev.at).toLocaleString('zh-CN', { hour12: false }));
      if (prev.scope && prev.scope !== scope) {
        parts.push('本次登录来自新的网络位置（' + prev.scope + ' → ' + scope + '），如非本人操作请立即修改密码并下线可疑设备');
      } else if (prev.ua && ua && devicePrint(prev.ua) !== print) {
        parts.push('检测到新设备（' + profile.label + '），如非本人操作请立即修改密码');
      }
    }
    /* 精确地址与网络类型提示：有地理信息时给出城市/运营商，命中代理/数据中心时明确告知 */
    if (geoLabel || info?.proxy) {
      const location = [];
      if (geoLabel) location.push('登录位置：' + geoLabel + (geo?.isp ? ' · ' + geo.isp : ''));
      else location.push('网络类型：' + (networkLabel || '未知'));
      if (info?.proxy) location.push('检测到代理/数据中心网络（' + (networkLabel || '代理') + '）');
      else if (info?.network?.type === 'datacenter') location.push('数据中心/云服务网络');
      parts.push(location.join('，'));
    }
    if (info?.remote) parts.push('检测到远程/虚拟环境特征');
    if (info?.automation) parts.push('检测到自动化操控特征');
    if (risk.level === 'medium' && challengePassed) parts.push('本次异常登录已通过安全验证');
    const notice = parts.length ? parts.join('；') + '。' : null;

    acc.lastLoginAt = now;
    acc.lastIp = maskIp(ip);
    acc.lastScope = scope;
    acc.lastUa = String(ua || '').slice(0, 120);
    acc.scopes = (acc.scopes || []).filter(item => item.at > now - 15 * MINUTE);
    if (scope !== 'loopback' && scope !== 'unknown' && !acc.scopes.some(item => item.scope === scope)) {
      acc.scopes.push({ scope, at: now });
    }
    acc.fails = [];
    acc.lastGeo = geoKey || acc.lastGeo || '';
    acc.lastIsp = geo?.isp || acc.lastIsp || '';
    acc.lastNetwork = info?.network?.type || '';
    acc.tags = [...new Set([...(acc.tags || []), ...riskTags])].slice(-12);
    acc.lastRisk = { at: now, score: risk.score || 0, level: risk.level || 'low', tags: riskTags, flags: info?.signals || null };

    if (ip && !isLoopback(ip)) {
      const ipRec = state.ips[ip] || (state.ips[ip] = freshIpRecord());
      ipRec.lastAt = now;
      ipRec.logins = (ipRec.logins || []).filter(item => item.at > now - HOUR);
      ipRec.logins.push({ uid: user.id, at: now });
      if (info) ipRec.info = { ...summarizeInfo(info), at: now };
    }

    if (risk.level === 'medium' || risk.level === 'high') {
      pushEvent(state, {
        kind: 'suspicious_login', level: risk.level, ip, scope,
        username: acc.username, uid: user.id, tags: riskTags, geo: geoLabel,
        detail: '风险评分 ' + (risk.score || 0) + (risk.reasons && risk.reasons.length ? '：' + risk.reasons.join('；') : '')
          + (challengePassed ? ' → 已通过安全验证' : ''),
        action: challengePassed ? 'verified' : 'noted',
      });
    } else if (risk.reasons && risk.reasons.length) {
      pushEvent(state, {
        kind: 'login_notice', level: 'low', ip, scope,
        username: acc.username, uid: user.id, tags: riskTags, geo: geoLabel,
        detail: risk.reasons.join('；'), action: 'noted',
      });
    }

    return { notice, lastLoginAt: prev.at, lastScope: prev.scope, geo: geoLabel, network: info?.network?.type || '', tags: riskTags };
  });
}

/* ---------------- 一次性安全验证（算术挑战） ---------------- */

const challengeSecret = randomBytes(32);
const pendingChallenges = new Map();

function signChallenge(id) {
  return createHmac('sha256', challengeSecret).update(id).digest('base64url');
}

export async function createChallenge({ ip: rawIp, username = '' } = {}) {
  const now = Date.now();
  const id = randomBytes(12).toString('hex');
  const a = randomInt(10, 50);
  const b = randomInt(10, 50);
  const multiply = randomInt(0, 2) === 0;
  const answer = String(multiply ? a * b : a + b);
  const question = `请计算：${a} ${multiply ? '×' : '+'} ${b} = ?`;
  pendingChallenges.set(id, {
    answer,
    scope: ipScope(rawIp),
    name: String(username || '').toLowerCase(),
    exp: now + SECURITY_LIMITS.challengeTtlMs,
    tries: 0,
  });
  while (pendingChallenges.size > 2000) {
    pendingChallenges.delete(pendingChallenges.keys().next().value);
  }
  return { token: id + '.' + signChallenge(id), question, expiresInMs: SECURITY_LIMITS.challengeTtlMs };
}

export async function verifyChallenge({ token, answer, ip: rawIp, username = '' } = {}) {
  const raw = String(token || '');
  const dot = raw.lastIndexOf('.');
  if (dot <= 0) return { ok: false, expired: true };
  const id = raw.slice(0, dot);
  const mac = raw.slice(dot + 1);
  const expect = signChallenge(id);
  const left = Buffer.from(mac);
  const right = Buffer.from(expect);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return { ok: false, expired: true };
  const entry = pendingChallenges.get(id);
  if (!entry || entry.exp < Date.now()) {
    pendingChallenges.delete(id);
    return { ok: false, expired: true };
  }
  if (entry.scope !== ipScope(rawIp) || entry.name !== String(username || '').toLowerCase()) {
    pendingChallenges.delete(id);
    return { ok: false, expired: true };
  }
  entry.tries += 1;
  if (entry.tries > SECURITY_LIMITS.challengeMaxTries) {
    pendingChallenges.delete(id);
    return { ok: false, expired: true };
  }
  if (String(answer ?? '').trim() !== entry.answer) return { ok: false, wrong: true };
  pendingChallenges.delete(id);
  return { ok: true };
}

/* ---------------- 会话漂移检测 ---------------- */

/**
 * 校验已登录会话是否在异常网络/设备上被使用。
 *   · 设备指纹突变：立即强制下线；
 *   · 同一会话 30 分钟内两次跨网络位置：强制下线；
 *   · 首次跨网络：记录事件并放行（允许正常换网）。
 */
export async function checkSession({ userId, session, ip: rawIp, ua = '' } = {}) {
  if (!userId || !session || !session.scope) return { ok: true };
  const ip = normalizeIp(rawIp);
  if (!ip || isLoopback(ip)) return { ok: true };
  const state = await loadState();
  if (state.whitelist.includes(ip)) return { ok: true };
  const sid = String(session.id || '');
  if (!sid) return { ok: true };

  const storedPrint = session.ua ? devicePrint(session.ua) : '';
  const currentPrint = ua ? devicePrint(ua) : '';
  if (storedPrint && currentPrint && storedPrint !== currentPrint) {
    return mutate(state2 => {
      pushEvent(state2, {
        kind: 'session_drift', level: 'high', ip, scope: ipScope(ip), uid: userId,
        username: state2.accounts[userId]?.username || '',
        detail: '会话设备信息突变（' + storedPrint + ' → ' + currentPrint + '），已强制下线',
        action: 'revoked',
      });
      auditOnce('security.sessionDrift', userId, '会话设备信息突变，已强制下线', ip);
      delete state2.sessions[sid];
      return { ok: false, revoke: true, message: '检测到会话设备信息异常，为保护账号已强制下线，请重新登录。' };
    });
  }

  const scope = ipScope(ip);
  if (session.scope === scope) return { ok: true };

  const now = Date.now();
  return mutate(state2 => {
    const rec = state2.sessions[sid] || (state2.sessions[sid] = { count: 0, firstAt: now, lastAt: now });
    if (now - rec.firstAt > 30 * MINUTE) {
      rec.count = 0;
      rec.firstAt = now;
    }
    rec.count += 1;
    rec.lastAt = now;
    const acc = state2.accounts[userId];
    if (acc) {
      acc.scopes = (acc.scopes || []).filter(item => item.at > now - 15 * MINUTE);
      if (!acc.scopes.some(item => item.scope === scope)) acc.scopes.push({ scope, at: now });
    }
    if (rec.count >= 2) {
      pushEvent(state2, {
        kind: 'session_drift', level: 'high', ip, scope, uid: userId,
        username: acc?.username || '',
        detail: '会话在短时间内跨网络位置使用（' + session.scope + ' → ' + scope + '，第 ' + rec.count + ' 次），已强制下线',
        action: 'revoked',
      });
      auditOnce('security.sessionDrift', userId, '会话跨网络使用，已强制下线', ip);
      delete state2.sessions[sid];
      return { ok: false, revoke: true, message: '检测到登录网络环境异常变化，为保护账号已强制下线，请重新登录。' };
    }
    pushEvent(state2, {
      kind: 'session_drift', level: 'medium', ip, scope, uid: userId,
      username: acc?.username || '',
      detail: '会话网络位置变化（' + session.scope + ' → ' + scope + '），已记录',
      action: 'noted',
    });
    return { ok: true, drift: true };
  });
}

/* ---------------- 注册限流 ---------------- */

export async function registerGuard({ ip: rawIp, ua = '', signals = null } = {}) {
  const ip = normalizeIp(rawIp);
  const blocked = await checkIpBlock(ip);
  if (blocked.blocked) {
    const minutes = Math.max(1, Math.ceil(blocked.retryAfterMs / MINUTE));
    throw Object.assign(
      new Error(`当前网络因异常行为已被临时限制，请 ${minutes} 分钟后重试`),
      { status: 429, code: 'IP_BLOCKED', retryAfterMs: blocked.retryAfterMs },
    );
  }
  /* 操控检测：自动化框架/脚本环境直接拒绝注册。
   * 本地测试模式（PYEXAM_TEST_MODE=1 且回环地址）放行，避免无头浏览器回归被误拦；
   * 生产环境与非回环地址始终按硬规则拒绝。 */
  const sig = evaluateClientSignals(signals, { ua });
  const testLoopback = String(process.env.PYEXAM_TEST_MODE || '') === '1' && (!ip || isLoopback(ip));
  if (sig.hard === 'automation' && !testLoopback) {
    throw Object.assign(
      new Error('检测到自动化操控环境，已拒绝本次注册'),
      { status: 403, code: 'AUTOMATION_DETECTED', flags: sig.flags },
    );
  }
  if (!ip || isLoopback(ip)) return;
  const state = await loadState();
  if (state.whitelist.includes(ip)) return;
  const policy = effectivePolicy(state);
  const rec = state.ips[ip];
  const now = Date.now();
  const recent = (rec?.regs || []).filter(ts => ts > now - SECURITY_LIMITS.registerWindowMs);
  if (recent.length >= policy.registerLimit) {
    const retryAfterMs = Math.min(...recent.map(ts => ts + SECURITY_LIMITS.registerWindowMs - now));
    throw Object.assign(
      new Error(`同一网络 24 小时内最多注册 ${policy.registerLimit} 个账号，请稍后再试`),
      { status: 429, code: 'REGISTER_LIMIT', retryAfterMs },
    );
  }
}

export async function noteRegister({ ip: rawIp, user } = {}) {
  const ip = normalizeIp(rawIp);
  if (!ip || isLoopback(ip) || !user) return;
  await mutate(state => {
    const now = Date.now();
    const rec = state.ips[ip] || (state.ips[ip] = freshIpRecord());
    rec.lastAt = now;
    rec.regs = (rec.regs || []).filter(ts => ts > now - SECURITY_LIMITS.registerWindowMs);
    rec.regs.push(now);
  });
}

/* ---------------- 会话环境遥测（登录后上报） ---------------- */

/**
 * 已登录会话的环境遥测：检测操控（自动化/合成事件/机械节奏）与远程环境。
 *   · 硬操控信号（webdriver/自动化框架）或评分 ≥ 锁定阈值 → 记录事件、锁定账号（阶梯）并返回 blocked（由路由撤销会话）；
 *   · 远程/虚拟环境或中等评分 → 记录事件并返回 warning，不打断正常使用；
 *   · 其他 → 静默通过。
 */
export async function handleTelemetry({ userId, username = '', ip: rawIp, ua = '', headers = {}, signals = null, trustProxy = false, context = 'app' } = {}) {
  const ip = normalizeIp(rawIp);
  if (!userId || !signals) return { ok: true, ignored: true };
  if (!ip || isLoopback(ip)) return { ok: true, ignored: true };
  const state = await loadState();
  if (state.whitelist.includes(ip)) return { ok: true, ignored: true };
  const policy = effectivePolicy(state);

  const sig = evaluateClientSignals(signals, { ua });
  const proxyInfo = analyzeProxyHeaders(headers, ip, { trustProxy });
  const intel = localIntel(ip);
  const tags = intelTags(intel);
  if (sig.score <= 0 && !proxyInfo.proxyHint) return { ok: true, flags: sig.flags, score: 0 };
  if (proxyInfo.proxyHint) {
    sig.score = Math.min(100, sig.score + Math.round(SECURITY_LIMITS.risk.proxyHeader * policy.weightScale));
    sig.reasons.push('代理检测：' + (proxyInfo.reasons[0] || '携带代理转发请求头'));
    tags.push('代理风险');
  }
  const hard = sig.hard === 'automation';
  const now = Date.now();
  const flagTags = [...new Set([
    ...tags,
    ...(sig.flags.remote ? ['远程环境'] : []),
    ...(sig.flags.automation ? ['自动化操控'] : []),
    ...(sig.flags.manipulation ? ['脚本操控'] : []),
  ])].slice(0, 12);

  const remoteBlock = sig.flags.remote && policy.remoteAction === 'block';
  if (hard || remoteBlock || sig.score >= policy.lockScore) {
    return mutate(state2 => {
      const acc = state2.accounts[userId] || (state2.accounts[userId] = freshAccountRecord());
      if (username) acc.username = String(username).slice(0, 40);
      acc.tags = [...new Set([...(acc.tags || []), ...flagTags])].slice(-12);
      acc.lastRisk = { at: now, score: sig.score, level: 'high', tags: flagTags, flags: sig.flags };
      if (!(acc.lockedUntil > now)) {
        acc.strikes = (acc.strikes || 0) + 1;
        const steps = policy.accountLockSteps;
        const duration = steps[Math.min(acc.strikes - 1, steps.length - 1)];
        acc.lockedUntil = now + duration;
        acc.lockedAt = now;
        acc.reason = (hard ? '检测到自动化操控环境：' : remoteBlock && sig.flags.remote ? '检测到远程/虚拟环境（严格策略）：' : '检测到异常远程/代理环境：') + sig.reasons.slice(0, 3).join('；');
        pushEvent(state2, {
          kind: hard ? 'automation_detected' : 'environment_blocked', level: 'high',
          ip, scope: ipScope(ip), username: acc.username, uid: userId, tags: flagTags,
          detail: '环境遥测（' + context + '）风险评分 ' + sig.score + '：' + sig.reasons.join('；')
            + ' → 强制下线并锁定 ' + Math.round(duration / MINUTE) + ' 分钟',
          action: 'locked',
        });
        auditOnce(hard ? 'security.automationDetected' : 'security.environmentBlocked', acc.username || userId, acc.reason, ip);
      }
      return {
        ok: false, blocked: true,
        code: hard ? 'AUTOMATION_DETECTED' : 'ENVIRONMENT_BLOCKED',
        message: hard ? '检测到自动化操控环境，已强制下线并临时锁定账号。'
          : remoteBlock && sig.flags.remote ? '检测到远程/虚拟环境特征，已强制下线并临时锁定账号。'
            : '检测到异常远程/代理环境，已强制下线并临时锁定账号。',
        flags: sig.flags, score: sig.score, reasons: sig.reasons, until: acc.lockedUntil,
      };
    });
  }

  if (sig.flags.remote || sig.score >= policy.challengeScore) {
    const softRemote = sig.flags.remote && policy.remoteAction === 'record' && sig.score < policy.challengeScore;
    return mutate(state2 => {
      const acc = state2.accounts[userId] || (state2.accounts[userId] = freshAccountRecord());
      if (username) acc.username = String(username).slice(0, 40);
      acc.tags = [...new Set([...(acc.tags || []), ...flagTags])].slice(-12);
      acc.lastRisk = { at: now, score: sig.score, level: softRemote ? 'low' : 'medium', tags: flagTags, flags: sig.flags };
      if (eventAllowed('telemetry:' + userId + ':' + (sig.flags.remote ? 'remote' : 'env'))) {
        pushEvent(state2, {
          kind: sig.flags.remote ? 'remote_environment' : 'telemetry_warning', level: softRemote ? 'low' : 'medium',
          ip, scope: ipScope(ip), username: acc.username, uid: userId, tags: flagTags,
          detail: '环境遥测（' + context + '）风险评分 ' + sig.score + (softRemote ? '（宽松策略仅记录）' : '') + '：' + sig.reasons.join('；'),
          action: 'noted',
        });
      }
      return softRemote
        ? { ok: true, recorded: true, flags: sig.flags, score: sig.score, reasons: sig.reasons }
        : {
          ok: true,
          warning: sig.flags.remote ? '检测到远程/虚拟环境特征，本次操作已被记录。' : '检测到可疑环境特征，本次操作已被记录。',
          flags: sig.flags, score: sig.score, reasons: sig.reasons,
        };
    });
  }

  return { ok: true, flags: sig.flags, score: sig.score };
}

/* ---------------- 后台：快照与手动处置 ---------------- */

export async function snapshot() {
  const state = await loadState();
  const now = Date.now();
  const entries = Object.entries(state.ips);

  const infoOf = (ip, rec) => {
    if (rec?.info) return rec.info;
    const local = localIntel(ip);
    return {
      ...summarizeInfo({ kind: local.kind, network: local.network, geo: local.geo, proxy: local.proxyLikely, tags: intelTags(local) }),
      at: rec?.lastAt || 0,
    };
  };

  const blockedIps = entries
    .filter(([, rec]) => rec.blockedUntil > now)
    .map(([ip, rec]) => ({
      ip,
      until: rec.blockedUntil,
      remainingMs: rec.blockedUntil - now,
      reason: rec.reason || '',
      strikes: rec.strikes || 0,
      fails10m: (rec.fails || []).filter(item => item.at > now - 10 * MINUTE).length,
      accounts: new Set((rec.fails || []).filter(item => item.at > now - 10 * MINUTE).map(item => item.name).filter(Boolean)).size,
      private: isPrivateIp(ip),
      info: infoOf(ip, rec),
    }))
    .sort((a, b) => b.until - a.until);

  const watchedIps = entries
    .filter(([, rec]) => rec.blockedUntil <= now && (rec.fails || []).filter(item => item.at > now - 10 * MINUTE).length >= 3)
    .map(([ip, rec]) => ({
      ip,
      fails10m: (rec.fails || []).filter(item => item.at > now - 10 * MINUTE).length,
      accounts: new Set((rec.fails || []).filter(item => item.at > now - 10 * MINUTE).map(item => item.name).filter(Boolean)).size,
      lastAt: rec.lastAt || 0,
      strikes: rec.strikes || 0,
      info: infoOf(ip, rec),
    }))
    .sort((a, b) => b.fails10m - a.fails10m)
    .slice(0, 20);

  const accountEntries = Object.entries(state.accounts);
  const lockedAccounts = accountEntries
    .filter(([, rec]) => rec.lockedUntil > now)
    .map(([userId, rec]) => ({
      userId,
      username: rec.username || userId,
      until: rec.lockedUntil,
      remainingMs: rec.lockedUntil - now,
      reason: rec.reason || '',
      strikes: rec.strikes || 0,
      tags: rec.tags || [],
      geo: rec.lastGeo || '',
      network: rec.lastNetwork || '',
      riskScore: rec.lastRisk?.score ?? null,
    }))
    .sort((a, b) => b.until - a.until);

  const recentAccounts = accountEntries
    .filter(([, rec]) => rec.lockedUntil <= now && rec.lastLoginAt)
    .sort((a, b) => (b[1].lastLoginAt || 0) - (a[1].lastLoginAt || 0))
    .slice(0, 30)
    .map(([userId, rec]) => ({
      userId,
      username: rec.username || userId,
      lastLoginAt: rec.lastLoginAt,
      lastIp: rec.lastIp || '',
      lastScope: rec.lastScope || '',
      device: uaProfile(rec.lastUa || '').label,
      geo: rec.lastGeo || '',
      isp: rec.lastIsp || '',
      network: rec.lastNetwork || '',
      tags: rec.tags || [],
      riskScore: rec.lastRisk?.score ?? null,
      riskLevel: rec.lastRisk?.level || '',
      flags: rec.lastRisk?.flags || null,
    }));

  const events = (state.events || []).slice(0, 120).map(event => ({ ...event, tags: event.tags || [] }));
  const events24h = (state.events || []).filter(event => event.ts > now - 24 * HOUR).length;
  const hostRemote = await remoteHostScan();
  const effective = effectivePolicy(state);

  return {
    now,
    blockedIps,
    lockedAccounts,
    watchedIps,
    recentAccounts,
    whitelist: [...state.whitelist],
    events,
    stats: {
      blockedIps: blockedIps.length,
      lockedAccounts: lockedAccounts.length,
      watchedIps: watchedIps.length,
      events24h,
    },
    hostRemote,
    intel: intelStats(),
    policy: policyForClient(effective, state.policy),
    limits: {
      ipFailThreshold: effective.ipFailThreshold,
      accountFailThreshold: effective.accountFailThreshold,
      registerLimit: effective.registerLimit,
      challengeScore: effective.challengeScore,
      lockScore: effective.lockScore,
    },
  };
}

function clampMinutes(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.max(1, Math.min(43200, Math.round(n)));
}

/** 管理员查询任意 IP 的精确归属、网络类型与代理迹象（在线查询受策略开关控制）。 */
export async function lookupIpForAdmin(rawIp) {
  const ip = normalizeIp(rawIp);
  if (!isIP(ip)) throw Object.assign(new Error('IP 地址格式不正确'), { status: 400 });
  const intel = await lookupIpIntel(ip);
  let mapImage = null;
  if (intel.geo?.lat != null && intel.geo?.lng != null && tencentMapStatus().configured) {
    try {
      mapImage = await staticMapDataUrl({ lat: intel.geo.lat, lng: intel.geo.lng });
    } catch { mapImage = null; }
  }
  return {
    ip,
    kind: intel.kind,
    prefix: intel.prefix,
    label: intel.label || '',
    network: intel.network,
    geo: intel.geo,
    online: intel.online || null,
    mapImage,
    proxyLikely: !!intel.proxyLikely,
    tags: intelTags(intel),
    private: isPrivateIp(ip),
    loopback: isLoopback(ip),
  };
}

/** 管理员手动处置：封禁/解封 IP、加白/移除白名单、锁定/解锁账号、清空事件。 */
export async function applyAction({ action = '', ip: rawIp = '', userId = '', username = '', minutes, reason = '', strictness = '', overrides = null } = {}) {
  const act = String(action || '');
  const now = Date.now();
  const text = String(reason || '').trim().slice(0, 120);

  return mutate(state => {
    if (act === 'set-policy') {
      const nextStrictness = String(strictness || '').trim();
      if (!POLICY_LEVELS.includes(nextStrictness)) {
        throw Object.assign(new Error('严格程度只能是 loose / standard / strict / custom'), { status: 400 });
      }
      const previous = effectivePolicy(state);
      let cleaned = {};
      if (nextStrictness === 'custom') {
        cleaned = normalizeOverrides(overrides);
        const base = { ...POLICY_PRESETS.standard, ...cleaned };
        if (base.lockScore <= base.challengeScore) {
          throw Object.assign(new Error('锁定阈值必须高于挑战阈值'), { status: 400 });
        }
      }
      state.policy = { strictness: nextStrictness, overrides: nextStrictness === 'custom' ? cleaned : {} };
      const next = effectivePolicy(state);
      const desc = next.label + '（挑战 ' + next.challengeScore + ' / 锁定 ' + next.lockScore
        + ' / 权重 ×' + next.weightScale + ' / IP 失败 ' + next.ipFailThreshold
        + ' / 账号失败 ' + next.accountFailThreshold + ' / 注册上限 ' + next.registerLimit
        + ' / 远程遥测 ' + next.remoteAction + '）';
      pushEvent(state, { kind: 'policy_changed', level: 'low', detail: '安全策略：' + previous.label + ' → ' + desc, action: 'updated' });
      return { action: 'policy.set', target: next.label, detail: desc, policy: policyForClient(next, state.policy) };
    }

    if (act === 'ban-ip') {
      const ip = normalizeIp(rawIp);
      if (!isIP(ip)) throw Object.assign(new Error('IP 地址格式不正确'), { status: 400 });
      if (isLoopback(ip)) throw Object.assign(new Error('本机回环地址不参与 IP 封禁'), { status: 400 });
      const mins = clampMinutes(minutes, 60);
      const rec = state.ips[ip] || (state.ips[ip] = freshIpRecord());
      rec.blockedUntil = now + mins * MINUTE;
      rec.blockedAt = now;
      rec.reason = text || '管理员手动封禁';
      rec.strikes = (rec.strikes || 0) + 1;
      rec.lastAt = now;
      state.whitelist = state.whitelist.filter(item => item !== ip);
      pushEvent(state, {
        kind: 'admin_ban_ip', level: 'high', ip, scope: ipScope(ip),
        detail: `${mins} 分钟 · ${rec.reason}`, action: 'blocked',
      });
      return { action: 'ip.ban', target: ip, detail: `${mins} 分钟 · ${rec.reason}` };
    }

    if (act === 'unban-ip') {
      const ip = normalizeIp(rawIp);
      if (!isIP(ip)) throw Object.assign(new Error('IP 地址格式不正确'), { status: 400 });
      const rec = state.ips[ip];
      if (rec) {
        rec.blockedUntil = 0;
        rec.blockedAt = 0;
        rec.strikes = 0;
        rec.fails = [];
        rec.reason = '';
      }
      pushEvent(state, { kind: 'admin_unban_ip', level: 'low', ip, scope: ipScope(ip), detail: '管理员解除 IP 封禁', action: 'unblocked' });
      return { action: 'ip.unban', target: ip, detail: '解除封禁并清空失败计数' };
    }

    if (act === 'whitelist-ip') {
      const ip = normalizeIp(rawIp);
      if (!isIP(ip)) throw Object.assign(new Error('IP 地址格式不正确'), { status: 400 });
      if (!state.whitelist.includes(ip)) state.whitelist.push(ip);
      const rec = state.ips[ip];
      if (rec) {
        rec.blockedUntil = 0;
        rec.blockedAt = 0;
        rec.strikes = 0;
        rec.fails = [];
        rec.reason = '';
      }
      pushEvent(state, { kind: 'admin_whitelist_ip', level: 'low', ip, scope: ipScope(ip), detail: '加入白名单（不参与自动封禁与验证挑战）', action: 'whitelisted' });
      return { action: 'ip.whitelist', target: ip, detail: '已加入白名单并解除封禁' };
    }

    if (act === 'unwhitelist-ip') {
      const ip = normalizeIp(rawIp);
      if (!isIP(ip)) throw Object.assign(new Error('IP 地址格式不正确'), { status: 400 });
      state.whitelist = state.whitelist.filter(item => item !== ip);
      pushEvent(state, { kind: 'admin_unwhitelist_ip', level: 'low', ip, scope: ipScope(ip), detail: '移出白名单', action: 'unwhitelisted' });
      return { action: 'ip.unwhitelist', target: ip, detail: '已移出白名单' };
    }

    if (act === 'lock-user') {
      const uid = String(userId || '').trim();
      if (!uid) throw Object.assign(new Error('缺少用户 id'), { status: 400 });
      const mins = clampMinutes(minutes, 30);
      const acc = state.accounts[uid] || (state.accounts[uid] = freshAccountRecord());
      if (username) acc.username = String(username).trim().slice(0, 40);
      acc.lockedUntil = now + mins * MINUTE;
      acc.lockedAt = now;
      acc.reason = text || '管理员手动锁定';
      acc.strikes = (acc.strikes || 0) + 1;
      pushEvent(state, {
        kind: 'admin_lock_user', level: 'high', username: acc.username || uid, uid,
        detail: `${mins} 分钟 · ${acc.reason}`, action: 'locked',
      });
      return { action: 'user.lock', target: acc.username || uid, detail: `${mins} 分钟 · ${acc.reason}` };
    }

    if (act === 'unlock-user') {
      const uid = String(userId || '').trim();
      if (!uid) throw Object.assign(new Error('缺少用户 id'), { status: 400 });
      const acc = state.accounts[uid];
      if (acc) {
        acc.lockedUntil = 0;
        acc.lockedAt = 0;
        acc.strikes = 0;
        acc.fails = [];
        acc.scopes = [];
        acc.reason = '';
      }
      pushEvent(state, { kind: 'admin_unlock_user', level: 'low', username: acc?.username || username || uid, uid, detail: '管理员解除账号锁定并清空失败计数', action: 'unlocked' });
      return { action: 'user.unlock', target: acc?.username || username || uid, detail: '解除锁定并清空失败计数' };
    }

    if (act === 'clear-events') {
      state.events = [];
      return { action: 'events.clear', target: '', detail: '清空安全事件列表' };
    }

    throw Object.assign(new Error('未知的安全中心操作'), { status: 400 });
  });
}
