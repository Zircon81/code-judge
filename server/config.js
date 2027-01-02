/**
 * 服务端统一配置。
 *
 * 所有可调参数集中在此：环境变量优先，未设置或留空时使用默认值。
 * 各模块不再自行读取 process.env，也不在业务代码里散落魔法数字；
 * 默认值即既有行为，升级不会改变运行结果。
 *
 * 约定：
 *   - 端口等通用变量沿用既有名称（PORT / HOST / HTTPS / TRUST_PROXY）；
 *   - 其余平台参数统一使用 PYEXAM_ 前缀，腾讯位置服务沿用 TENCENT_MAP_ 前缀；
 *   - 非法值在启动（模块加载）时直接报错并指出变量名与合法范围，避免静默回退。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
export const KiB = 1024;
export const MiB = 1024 * KiB;

function describeRange(min, max) {
  if (min !== -Infinity && max !== Infinity) return `${min}–${max} 之间的整数`;
  if (min !== -Infinity) return `不小于 ${min} 的整数`;
  if (max !== Infinity) return `不大于 ${max} 的整数`;
  return '整数';
}

/** 读取正整数/非负整数环境变量；未设置或留空取默认值，非法值抛错。 */
export function envInt(name, fallback, { min = -Infinity, max = Infinity } = {}) {
  const raw = process.env[name];
  if (raw === undefined || String(raw).trim() === '') return fallback;
  const value = Number(String(raw).trim());
  if (!Number.isFinite(value) || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`环境变量 ${name} 配置无效（当前值 ${JSON.stringify(raw)}），应为${describeRange(min, max)}`);
  }
  return value;
}

function describeNumberRange(min, max) {
  if (min !== -Infinity && max !== Infinity) return `${min}–${max} 之间的数字`;
  if (min !== -Infinity) return `不小于 ${min} 的数字`;
  if (max !== Infinity) return `不大于 ${max} 的数字`;
  return '数字';
}

/** 读取数值环境变量（允许小数）；未设置或留空取默认值，非法值抛错。 */
export function envNumber(name, fallback, { min = -Infinity, max = Infinity } = {}) {
  const raw = process.env[name];
  if (raw === undefined || String(raw).trim() === '') return fallback;
  const value = Number(String(raw).trim());
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(`环境变量 ${name} 配置无效（当前值 ${JSON.stringify(raw)}），应为${describeNumberRange(min, max)}`);
  }
  return value;
}

/** 读取布尔环境变量：1/0、true/false、yes/no、on/off；其余值抛错。 */
export function envBool(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || String(raw).trim() === '') return fallback;
  const value = String(raw).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(value)) return true;
  if (['0', 'false', 'no', 'off'].includes(value)) return false;
  throw new Error(`环境变量 ${name} 配置无效（当前值 ${JSON.stringify(raw)}），应为 1/0、true/false、yes/no 或 on/off`);
}

/** 读取字符串环境变量；未设置或留空取默认值，首尾空白会被去掉。 */
export function envString(name, fallback = '') {
  const raw = process.env[name];
  if (raw === undefined || String(raw).trim() === '') return fallback;
  return String(raw).trim();
}

/** 读取枚举型环境变量：未设置取默认值，不在允许集合内时启动报错。 */
export function envEnum(name, fallback, allowed) {
  const value = envString(name, fallback);
  if (!allowed.includes(value)) {
    throw new Error(`环境变量 ${name} 配置无效（当前值 ${JSON.stringify(value)}），应为 ${allowed.join(' / ')} 之一`);
  }
  return value;
}

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PUBLIC_DIR = path.join(ROOT, 'public');
/** 数据目录：测试用 PYEXAM_DATA_DIR 指向临时目录，避免读写真实数据。 */
export const DATA_DIR = process.env.PYEXAM_DATA_DIR
  ? path.resolve(process.env.PYEXAM_DATA_DIR)
  : path.join(ROOT, 'data');

/* ---------------- 监听与网络 ---------------- */

const HOST_RAW = String(process.env.HOST || 'lan').trim();
const HOST = (HOST_RAW === 'lan' || HOST_RAW === 'all' || HOST_RAW === '0.0.0.0') ? '0.0.0.0'
  : (HOST_RAW === 'local' || HOST_RAW === 'localhost') ? '127.0.0.1'
    : HOST_RAW;
const HTTPS_ENABLED = !'0 false no off'.split(' ').includes(String(process.env.HTTPS ?? '1').toLowerCase());
const DEFAULT_LAN_HTTPS = ['lan', 'all', '0.0.0.0'].includes(HOST_RAW) && HTTPS_ENABLED;

/** 默认监听 443（HTTPS）或 4567（HTTP）；PORT / HOST / HTTPS 均可用环境变量覆盖。 */
export const PORT = envInt('PORT', DEFAULT_LAN_HTTPS ? 443 : 4567, { min: 0, max: 65535 });
export const HOST_RAW_VALUE = HOST_RAW;
export const HOST_IP = HOST;
export const IS_LAN = HOST === '0.0.0.0';
export const HTTPS = HTTPS_ENABLED;
export const TRUST_PROXY = process.env.TRUST_PROXY === '1';

/* ---------------- 判题 ---------------- */

/** 运行时判题资源上限（题目无显式字段时的回退值）。 */
export const LIMITS = Object.freeze({
  timeoutMs: envInt('PYEXAM_JUDGE_TIMEOUT_MS', 800, { min: 100, max: 60000 }),
  outputChars: envInt('PYEXAM_JUDGE_OUTPUT_CHARS', 1 * MiB, { min: 1024, max: 50 * MiB }),
  memKb: envInt('PYEXAM_JUDGE_MEM_KB', 64 * KiB, { min: 16 * KiB, max: 4 * MiB }),
  pythonTimeoutMs: envInt('PYEXAM_JUDGE_PY_TIMEOUT_MS', 1200, { min: 100, max: 60000 }),
  pythonMemKb: envInt('PYEXAM_JUDGE_PY_MEM_KB', 48 * KiB, { min: 16 * KiB, max: 4 * MiB }),
  /** 旧题无 memoryLimitMb 字段时的 C/C++ 默认内存（MB）。 */
  defaultMemMb: envInt('PYEXAM_JUDGE_DEFAULT_MEM_MB', 32, { min: 16, max: 4096 }),
});

export const JUDGE = Object.freeze({
  /** 同一用户同一题的判题冷却。 */
  cooldownMs: envInt('PYEXAM_JUDGE_COOLDOWN_MS', 5 * SECOND, { min: 0, max: 10 * MINUTE }),
  /** 冷却表每多少次判题清理一次，以及清理时保留多久内的记录。 */
  cooldownPruneEvery: envInt('PYEXAM_JUDGE_COOLDOWN_PRUNE_EVERY', 200, { min: 1, max: 100000 }),
  cooldownCutoffMs: envInt('PYEXAM_JUDGE_COOLDOWN_CUTOFF_MS', 10 * MINUTE, { min: SECOND }),
  /** 同时执行的判题数；0 表示按 CPU 核数自动取 2–8。 */
  slots: envInt('PYEXAM_JUDGE_SLOTS', 0, { min: 0, max: 64 }),
  queueMaxPending: envInt('PYEXAM_JUDGE_QUEUE_MAX_PENDING', 32, { min: 1, max: 10000 }),
  queuePerKey: envInt('PYEXAM_JUDGE_QUEUE_PER_KEY', 2, { min: 1, max: 100 }),
  queueWaitMs: envInt('PYEXAM_JUDGE_QUEUE_WAIT_MS', 15 * SECOND, { min: 0, max: 10 * MINUTE }),
  /** 自定义校验器（Python 代码）的时限与内存。 */
  checkerTimeoutMs: envInt('PYEXAM_CHECKER_TIMEOUT_MS', 2 * SECOND, { min: 100, max: 60000 }),
  checkerMemKb: envInt('PYEXAM_CHECKER_MEM_KB', 64 * KiB, { min: 16 * KiB, max: 4 * MiB }),
  /** 启动时预热 Python 探测的时限。 */
  warmTimeoutMs: envInt('PYEXAM_JUDGE_WARM_TIMEOUT_MS', 15 * SECOND, { min: 100, max: 120 * SECOND }),
  /** 编译错误信息最多保留的字符数。 */
  compileErrorChars: envInt('PYEXAM_JUDGE_COMPILE_ERROR_CHARS', 2000, { min: 100, max: 100000 }),
});

export const BODY_LIMITS = Object.freeze({
  /** 普通 JSON 请求体上限。 */
  defaultBytes: envInt('PYEXAM_BODY_LIMIT_BYTES', 2 * MiB, { min: KiB }),
  /** 大请求体接口（AI 对话、知识库、整站恢复等）上限。 */
  largeBytes: envInt('PYEXAM_LARGE_BODY_LIMIT_BYTES', 16 * MiB, { min: KiB }),
  /** 提交代码大小上限。 */
  codeBytes: envInt('PYEXAM_CODE_LIMIT_BYTES', 256 * KiB, { min: KiB }),
  /** 标准输入大小上限。 */
  stdinBytes: envInt('PYEXAM_STDIN_LIMIT_BYTES', 1 * MiB, { min: 1 }),
});

/* ---------------- 信封会话、在线恢复与 Docker ---------------- */

export const SEAL = Object.freeze({
  sessionTtlMs: envInt('PYEXAM_SEAL_SESSION_TTL_MS', 4 * HOUR, { min: MINUTE }),
  maxSessions: envInt('PYEXAM_SEAL_MAX_SESSIONS', 2000, { min: 1, max: 1000000 }),
  replayWindowMs: envInt('PYEXAM_SEAL_REPLAY_WINDOW_MS', 5 * MINUTE, { min: SECOND }),
  /** 严格模式：写请求必须带有效信封（含 AAD、时间戳、随机 nonce），禁止明文降级。 */
  strict: envBool('PYEXAM_SEAL_STRICT', false),
  /** 已用 nonce 的去重保留时长，应不小于重放窗口。 */
  nonceTtlMs: envInt('PYEXAM_SEAL_NONCE_TTL_MS', 10 * MINUTE, { min: MINUTE }),
});

/* ---------------- 安全响应头、限流与 TLS ---------------- */

const DEFAULT_CSP = "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; "
  + "form-action 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:; "
  + "worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
  + "font-src 'self' data:; media-src 'self' blob: data:; connect-src 'self' ws: wss: blob: data:; "
  + "frame-src 'self' blob:";

export const SECURITY_HEADERS = Object.freeze({
  enabled: envBool('PYEXAM_SECURITY_HEADERS', true),
  /** enforce：直接阻断不合规资源；report-only：只上报不拦截；off：不下发 CSP。 */
  cspMode: envEnum('PYEXAM_CSP_MODE', 'enforce', ['enforce', 'report-only', 'off']),
  csp: envString('PYEXAM_CSP', DEFAULT_CSP),
  hstsMaxAge: envInt('PYEXAM_HSTS_MAX_AGE', 15552000, { min: 0, max: 63072000 }),
});

export const RATE_LIMIT = Object.freeze({
  enabled: envBool('PYEXAM_RATE_LIMIT_ENABLED', true),
  windowMs: envInt('PYEXAM_RATE_LIMIT_WINDOW_MS', MINUTE, { min: SECOND, max: HOUR }),
  /** 普通 API 每 IP 每窗口上限；登录/注册接口与握手接口单独收紧。 */
  apiMax: envInt('PYEXAM_RATE_LIMIT_API_MAX', 3000, { min: 10, max: 1000000 }),
  authMax: envInt('PYEXAM_RATE_LIMIT_AUTH_MAX', 120, { min: 5, max: 100000 }),
  handshakeMax: envInt('PYEXAM_RATE_LIMIT_HANDSHAKE_MAX', 120, { min: 5, max: 100000 }),
  maxEntries: envInt('PYEXAM_RATE_LIMIT_MAX_ENTRIES', 20000, { min: 100, max: 2000000 }),
});

export const ADMIN_GUARD = Object.freeze({
  /** 危险操作的管理员密码二次确认：连续输错次数上限与锁定时间。 */
  passwordMaxFails: envInt('PYEXAM_ADMIN_CONFIRM_MAX_FAILS', 5, { min: 1, max: 100 }),
  passwordLockMs: envInt('PYEXAM_ADMIN_CONFIRM_LOCK_MS', 15 * MINUTE, { min: SECOND, max: DAY }),
});

export const TLS = Object.freeze({
  minVersion: envEnum('PYEXAM_TLS_MIN_VERSION', 'TLSv1.2', ['TLSv1.2', 'TLSv1.3']),
  maxVersion: envEnum('PYEXAM_TLS_MAX_VERSION', 'TLSv1.3', ['TLSv1.2', 'TLSv1.3']),
  ciphers: envString(
    'PYEXAM_TLS_CIPHERS',
    'TLS_AES_256_GCM_SHA384:TLS_CHACHA20_POLY1305_SHA256:TLS_AES_128_GCM_SHA256:'
    + 'ECDHE-ECDSA-AES256-GCM-SHA384:ECDHE-RSA-AES256-GCM-SHA384:'
    + 'ECDHE-ECDSA-AES128-GCM-SHA256:ECDHE-RSA-AES128-GCM-SHA256',
  ),
});

export const VAULT = Object.freeze({
  /** 严格模式：密钥缺失/损坏/写入失败时拒绝启动，不再静默降级明文。 */
  strict: envBool('PYEXAM_VAULT_STRICT', true),
  /** 显式允许在缺失 pepper 时重建（会令所有既有密码失效，仅限运维知情操作）。 */
  allowPepperReset: envBool('PYEXAM_ALLOW_PEPPER_RESET', false),
  /**
   * 主口令（可选）：设置后 vault.key 会以 scrypt + AES-256-GCM 密文形式落盘，
   * 磁盘上的密钥文件不再直接可用；每次启动需通过环境变量提供同一口令。
   */
  masterPassphrase: envString('PYEXAM_MASTER_PASSPHRASE', ''),
});

export const WS = Object.freeze({
  /** 是否仍接受 `?token=` 查询参数完成 WebSocket 鉴权（默认关闭，前端已改用 Sec-WebSocket-Protocol 子协议）。 */
  allowQueryToken: envBool('PYEXAM_WS_ALLOW_QUERY_TOKEN', false),
});

export const BACKUP = Object.freeze({
  /** 自动备份落盘加密（密钥由 vault 主密钥派生，丢失 vault.key 将无法恢复）。 */
  encryptAuto: envBool('PYEXAM_BACKUP_ENCRYPT', true),
  /** 后台导出下载默认加密（含全部用户数据与答案，不可明文外传；`?encrypted=0` 仅供兼容/调试显式关闭）。 */
  encryptDownload: envBool('PYEXAM_BACKUP_ENCRYPT_DOWNLOAD', true),
});

/** 数据留存与隐私：按天清理过期记录，个人数据导出与账号注销（匿名化保留成绩）。 */
export const PRIVACY = Object.freeze({
  /** 是否开启定时留存清理。 */
  retentionEnabled: envBool('PYEXAM_RETENTION_ENABLED', true),
  /** 留存清理轮询间隔（毫秒）。 */
  retentionIntervalMs: envInt('PYEXAM_RETENTION_INTERVAL_MS', 6 * HOUR, { min: MINUTE }),
  /** 操作审计保留天数（起点较旧的记录会被裁剪，哈希链仍可校验剩余部分）。 */
  auditKeepDays: envInt('PYEXAM_AUDIT_KEEP_DAYS', 180, { min: 1, max: 3650 }),
  /** 管理事件保留天数。 */
  adminEventKeepDays: envInt('PYEXAM_ADMIN_EVENT_KEEP_DAYS', 180, { min: 1, max: 3650 }),
  /** AI 会话保留天数（按最近更新时间，置顶会话不清理）。 */
  aiChatKeepDays: envInt('PYEXAM_AI_CHAT_KEEP_DAYS', 90, { min: 1, max: 3650 }),
});

export const RECOVERY = Object.freeze({
  drainTimeoutMs: envInt('PYEXAM_DRAIN_TIMEOUT_MS', 15 * SECOND, { min: SECOND }),
  reloadTimeoutMs: envInt('PYEXAM_RELOAD_TIMEOUT_MS', 20 * SECOND, { min: SECOND }),
});

export const DOCKER = Object.freeze({
  hub: envString('PYEXAM_DOCKER_HUB', 'docker.m.daocloud.io/library'),
  pythonImage: envString('PYEXAM_DOCKER_PY_IMAGE', ''),
  cImage: envString('PYEXAM_DOCKER_C_IMAGE', ''),
  disabled: String(process.env.PYEXAM_DISABLE_DOCKER || '').trim() === '1',
  unavailableTtlMs: envInt('PYEXAM_DOCKER_UNAVAILABLE_TTL_MS', 30 * SECOND, { min: SECOND }),
  availableTtlMs: envInt('PYEXAM_DOCKER_AVAILABLE_TTL_MS', MINUTE, { min: SECOND }),
});

export const IP_INTEL = Object.freeze({
  customRecheckMs: envInt('PYEXAM_INTEL_RECHECK_MS', 5 * SECOND, { min: SECOND }),
  geoCacheTtlMs: envInt('PYEXAM_INTEL_GEO_TTL_MS', 24 * HOUR, { min: SECOND }),
  geoFailTtlMs: envInt('PYEXAM_INTEL_GEO_FAIL_TTL_MS', 10 * MINUTE, { min: SECOND }),
  geoTimeoutMs: envInt('PYEXAM_INTEL_GEO_TIMEOUT_MS', 1300, { min: 100, max: 60000 }),
  ipApiTimeoutMs: envInt('PYEXAM_INTEL_IPAPI_TIMEOUT_MS', 900, { min: 100, max: 60000 }),
  geoMaxEntries: envInt('PYEXAM_INTEL_GEO_MAX_ENTRIES', 800, { min: 1, max: 100000 }),
  hostScanTtlMs: envInt('PYEXAM_INTEL_HOST_SCAN_TTL_MS', MINUTE, { min: SECOND }),
});

export const STORE = Object.freeze({
  perfKeep: envInt('PYEXAM_PERF_KEEP', 200, { min: 1, max: 100000 }),
  maxCodeChars: envInt('PYEXAM_MAX_CODE_CHARS', 64 * KiB, { min: 100, max: 50 * MiB }),
  dedupeWindowMs: envInt('PYEXAM_SUBMISSION_DEDUPE_MS', MINUTE, { min: 0 }),
  draftsPerUser: envInt('PYEXAM_DRAFTS_PER_USER', 300, { min: 1, max: 100000 }),
});

/* ---------------- 账号与会话 ---------------- */

export const AUTH = Object.freeze({
  sessionTtlMs: envInt('PYEXAM_SESSION_TTL_MS', 7 * DAY, { min: MINUTE }),
  rememberTtlMs: envInt('PYEXAM_REMEMBER_TTL_MS', 30 * DAY, { min: MINUTE }),
  resetTtlMs: envInt('PYEXAM_RESET_TTL_MS', 15 * MINUTE, { min: MINUTE }),
  maxSessions: envInt('PYEXAM_MAX_SESSIONS', 3, { min: 1, max: 1000 }),
  loginMaxFails: envInt('PYEXAM_LOGIN_MAX_FAILS', 5, { min: 1, max: 1000 }),
  loginLockMs: envInt('PYEXAM_LOGIN_LOCK_MS', 15 * MINUTE, { min: SECOND }),
  minPassword: envInt('PYEXAM_MIN_PASSWORD', 8, { min: 1, max: 256 }),
  nicknameCooldownMs: envInt('PYEXAM_NICKNAME_COOLDOWN_MS', 30 * DAY, { min: 0 }),
});

/* ---------------- 安全策略基础阈值 ---------------- */

/**
 * 安全中心的基础阈值（策略预设 loose / standard / strict 在此之上覆盖）。
 * 测试与文档都引用同一份；数值可由环境变量调整。
 */
export const SECURITY_LIMITS = Object.freeze({
  ipFailWindowMs: envInt('PYEXAM_IP_FAIL_WINDOW_MS', 10 * MINUTE, { min: SECOND }),
  ipFailThreshold: envInt('PYEXAM_IP_FAIL_THRESHOLD', 12, { min: 1, max: 10000 }),
  ipMultiAccountFails: envInt('PYEXAM_IP_MULTI_ACCOUNT_FAILS', 8, { min: 1, max: 10000 }),
  ipMultiAccountMin: envInt('PYEXAM_IP_MULTI_ACCOUNT_MIN', 3, { min: 1, max: 1000 }),
  ipBlockSteps: Object.freeze([15 * MINUTE, 2 * HOUR, 24 * HOUR]),
  accountFailWindowMs: envInt('PYEXAM_ACCOUNT_FAIL_WINDOW_MS', 15 * MINUTE, { min: SECOND }),
  accountFailThreshold: envInt('PYEXAM_ACCOUNT_FAIL_THRESHOLD', 12, { min: 1, max: 10000 }),
  accountLockSteps: Object.freeze([30 * MINUTE, 2 * HOUR, 24 * HOUR]),
  registerLimit: envInt('PYEXAM_REGISTER_LIMIT', 4, { min: 1, max: 1000 }),
  registerWindowMs: envInt('PYEXAM_REGISTER_WINDOW_MS', 24 * HOUR, { min: SECOND }),
  risk: Object.freeze({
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
  }),
  challengeScore: envInt('PYEXAM_CHALLENGE_SCORE', 45, { min: 0, max: 100 }),
  lockScore: envInt('PYEXAM_LOCK_SCORE', 75, { min: 0, max: 100 }),
  scopeBurstMin: envInt('PYEXAM_SCOPE_BURST_MIN', 3, { min: 1, max: 1000 }),
  multiAccountMin: envInt('PYEXAM_MULTI_ACCOUNT_MIN', 5, { min: 1, max: 1000 }),
  challengeTtlMs: envInt('PYEXAM_CHALLENGE_TTL_MS', 3 * MINUTE, { min: SECOND }),
  challengeMaxTries: envInt('PYEXAM_CHALLENGE_MAX_TRIES', 5, { min: 1, max: 1000 }),
});

/* ---------------- 考试监考 ---------------- */

export const PRESENCE = Object.freeze({
  onlineWindowMs: envInt('PYEXAM_PRESENCE_ONLINE_MS', 30 * SECOND, { min: SECOND }),
  hiddenWindowMs: envInt('PYEXAM_PRESENCE_HIDDEN_MS', 90 * SECOND, { min: SECOND }),
  activeWindowMs: envInt('PYEXAM_PRESENCE_ACTIVE_MS', 25 * SECOND, { min: SECOND }),
  keepMs: envInt('PYEXAM_PRESENCE_KEEP_MS', 2 * HOUR, { min: MINUTE }),
  conflictCooldownMs: envInt('PYEXAM_PRESENCE_CONFLICT_COOLDOWN_MS', 20 * SECOND, { min: 0 }),
});

export const SCREEN = Object.freeze({
  maxBytes: envInt('PYEXAM_SCREEN_MAX_BYTES', 600 * KiB, { min: KiB }),
  keepMs: envInt('PYEXAM_SCREEN_KEEP_MS', 10 * MINUTE, { min: SECOND }),
  maxDimension: envInt('PYEXAM_SCREEN_MAX_DIMENSION', 4096, { min: 1, max: 100000 }),
  maxExamEntries: envInt('PYEXAM_SCREEN_MAX_EXAMS', 64, { min: 1, max: 10000 }),
});

/** 投屏上传请求体上限（与单帧上限同源，避免两处数字漂移）。 */
export const SCREEN_BODY_LIMIT = SCREEN.maxBytes;

/* ---------------- 考试地理位置监控（监考/反作弊） ---------------- */

export const EXAM_GEO = Object.freeze({
  /** 同一 IP 定位结果的缓存时长；失败结果缓存更短，便于恢复后重试。 */
  ipCacheTtlMs: envInt('PYEXAM_GEO_IP_CACHE_TTL_MS', 6 * HOUR, { min: MINUTE }),
  ipFailTtlMs: envInt('PYEXAM_GEO_IP_FAIL_TTL_MS', 10 * MINUTE, { min: SECOND }),
  ipCacheEntries: envInt('PYEXAM_GEO_IP_CACHE_ENTRIES', 500, { min: 1, max: 100000 }),
  /** 旧版默认允许距离（公里）：仅用于未单独设置允许范围的旧校区数据与兼容展示。 */
  campusRadiusKm: envNumber('PYEXAM_GEO_CAMPUS_RADIUS_KM', 80, { min: 0, max: 20000 }),
  /** 新保存校区的默认允许范围（米）。 */
  campusRadiusM: envInt('PYEXAM_GEO_CAMPUS_RADIUS_M', 1000, { min: 10, max: 500000 }),
  /** 超出警告距离后，同一考生重复提醒的最短间隔（毫秒）。 */
  warnCooldownMs: envInt('PYEXAM_GEO_WARN_COOLDOWN_MS', 3 * MINUTE, { min: 1000, max: 60 * MINUTE }),
  /** 同一考生在一次考试中的位置突变阈值（公里）与时间窗。 */
  jumpKm: envNumber('PYEXAM_GEO_JUMP_KM', 200, { min: 0, max: 20000 }),
  jumpWindowMs: envInt('PYEXAM_GEO_JUMP_WINDOW_MS', 6 * HOUR, { min: MINUTE }),
  /** 心跳触发 IP 定位预热的最大并发，避免占用过多腾讯位置服务配额。 */
  warmConcurrency: envInt('PYEXAM_GEO_WARM_CONCURRENCY', 2, { min: 1, max: 20 }),
  /** 监考汇总地图最多标注的人数与输出尺寸。 */
  maxMarkers: envInt('PYEXAM_GEO_MAX_MARKERS', 30, { min: 1, max: 100 }),
  mapSize: envString('PYEXAM_GEO_MAP_SIZE', '640*360'),
  mapZoomMin: envInt('PYEXAM_GEO_MAP_ZOOM_MIN', 4, { min: 1, max: 18 }),
  mapZoomMax: envInt('PYEXAM_GEO_MAP_ZOOM_MAX', 15, { min: 1, max: 18 }),
  /** 设备精确定位可接受的最大误差（米）：误差更大的定位不参与判定，回退到 IP 定位。 */
  positionMaxAccuracyM: envInt('PYEXAM_GEO_MAX_ACCURACY_M', 120, { min: 5, max: 5000 }),
});

/* ---------------- 腾讯位置服务与校区 ---------------- */

export const MAP = Object.freeze({
  apiBase: envString('TENCENT_MAP_API_BASE', 'https://apis.map.qq.com').replace(/\/+$/, ''),
  timeoutMs: envInt('TENCENT_MAP_TIMEOUT_MS', 3 * SECOND, { min: 500, max: 15 * SECOND }),
  keyFile: 'tencent-map.key',
  staticTtlMs: envInt('TENCENT_MAP_STATIC_TTL_MS', 30 * MINUTE, { min: SECOND }),
  staticMaxEntries: envInt('TENCENT_MAP_STATIC_MAX_ENTRIES', 40, { min: 1, max: 10000 }),
  staticSize: envString('TENCENT_MAP_STATIC_SIZE', '640*360'),
  staticZoom: envInt('TENCENT_MAP_STATIC_ZOOM', 15, { min: 1, max: 18 }),
  /** 静态图清晰度倍数：2 表示 size 的宽高各乘 2（4–17 级缩放支持），高分屏/大图更清晰。 */
  staticScale: envInt('TENCENT_MAP_STATIC_SCALE', 2, { min: 1, max: 2 }),
  /** 单张静态图体积上限（默认 2 MiB，高清图更大）。 */
  staticMaxBytes: envInt('TENCENT_MAP_STATIC_MAX_BYTES', 4 * MiB, { min: 4 * KiB, max: 8 * MiB }),
  addressMaxLength: envInt('TENCENT_MAP_ADDRESS_MAX_LENGTH', 120, { min: 1, max: 1000 }),
  nameMaxLength: envInt('TENCENT_MAP_NAME_MAX_LENGTH', 60, { min: 1, max: 1000 }),
  /** 交互地图瓦片：服务端代取腾讯瓦片并缓存（不向浏览器暴露 Key，支持本机离线局域网访问）。 */
  tileHost: envString('TENCENT_MAP_TILE_HOST', 'https://rt{s}.map.gtimg.com').replace(/\/+$/, ''),
  tileStyleId: envInt('TENCENT_MAP_TILE_STYLE_ID', 7, { min: 1, max: 100 }),
  tileVersion: envString('TENCENT_MAP_TILE_VERSION', '257'),
  tileMinZoom: envInt('TENCENT_MAP_TILE_MIN_ZOOM', 4, { min: 1, max: 18 }),
  tileMaxZoom: envInt('TENCENT_MAP_TILE_MAX_ZOOM', 18, { min: 1, max: 20 }),
  tileCacheEntries: envInt('TENCENT_MAP_TILE_CACHE_ENTRIES', 600, { min: 16, max: 5000 }),
  tileCacheBytes: envInt('TENCENT_MAP_TILE_CACHE_BYTES', 8 * MiB, { min: 128 * KiB, max: 128 * MiB }),
  tileTimeoutMs: envInt('TENCENT_MAP_TILE_TIMEOUT_MS', 5 * SECOND, { min: 500, max: 15 * SECOND }),
  tileMaxBytes: envInt('TENCENT_MAP_TILE_MAX_BYTES', 512 * KiB, { min: 4 * KiB, max: 4 * MiB }),
  /** 交互地图高清快照（按当前视野请求 scale=2 静态图，低倍率/大尺寸下比 256 瓦片更清晰）。 */
  snapshotTtlMs: envInt('TENCENT_MAP_SNAPSHOT_TTL_MS', 10 * MINUTE, { min: SECOND }),
  snapshotMaxEntries: envInt('TENCENT_MAP_SNAPSHOT_MAX_ENTRIES', 60, { min: 1, max: 1000 }),
  snapshotCacheBytes: envInt('TENCENT_MAP_SNAPSHOT_CACHE_BYTES', 32 * MiB, { min: 1 * MiB, max: 256 * MiB }),
});

export const CAMPUS = Object.freeze({
  weatherTtlMs: envInt('PYEXAM_CAMPUS_WEATHER_TTL_MS', 10 * MINUTE, { min: SECOND }),
  /** 校区数量上限。 */
  maxCampuses: envInt('PYEXAM_CAMPUS_MAX', 20, { min: 1, max: 100 }),
  /** 新增校区的默认允许范围、警告距离（0 表示同允许范围）与直接交卷距离（0 表示不启用），单位米。 */
  defaultRadiusM: envInt('PYEXAM_CAMPUS_RADIUS_M', 1000, { min: 10, max: 500000 }),
  defaultWarnM: envInt('PYEXAM_CAMPUS_WARN_M', 0, { min: 0, max: 1000000 }),
  defaultSubmitM: envInt('PYEXAM_CAMPUS_SUBMIT_M', 0, { min: 0, max: 2000000 }),
  /** 校区位置高清静态地图：尺寸、缩放与倍图（2 倍图在宽屏下更清晰）。 */
  mapSize: envString('PYEXAM_CAMPUS_MAP_SIZE', '800*450'),
  mapZoom: envInt('PYEXAM_CAMPUS_MAP_ZOOM', 16, { min: 4, max: 17 }),
  mapScale: envInt('PYEXAM_CAMPUS_MAP_SCALE', 2, { min: 1, max: 2 }),
  /** 多边形 / 建筑物边界的顶点数量上限与矩形 / 建筑物边长上限（米）。 */
  maxPolygonVertices: envInt('PYEXAM_CAMPUS_MAX_VERTICES', 64, { min: 3, max: 256 }),
  maxShapeSizeM: envInt('PYEXAM_CAMPUS_MAX_SHAPE_M', 50000, { min: 10, max: 500000 }),
});

/* ---------------- 建筑物边界自动标记 ---------------- */

export const OUTLINE = Object.freeze({
  /** 建筑物轮廓匹配：优先腾讯 AOI，未授权或无数据时回退 OpenStreetMap Overpass 镜像。 */
  overpassUrls: envString(
    'PYEXAM_OUTLINE_OVERPASS_URLS',
    'https://overpass-api.de/api/interpreter,https://overpass.private.coffee/api/interpreter,https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  ).split(',').map(item => item.trim()).filter(Boolean),
  timeoutMs: envInt('PYEXAM_OUTLINE_TIMEOUT_MS', 6000, { min: 1000, max: 30000 }),
  searchRadiusM: envInt('PYEXAM_OUTLINE_SEARCH_RADIUS_M', 300, { min: 20, max: 2000 }),
  matchRadiusM: envInt('PYEXAM_OUTLINE_MATCH_RADIUS_M', 60, { min: 5, max: 500 }),
  maxVertices: envInt('PYEXAM_OUTLINE_MAX_VERTICES', 64, { min: 3, max: 200 }),
  /** 无官方 / OSM 轮廓时按地图同名地点范围估算：外扩边距与单点默认矩形宽深（米）。 */
  estimatePaddingM: envInt('PYEXAM_OUTLINE_ESTIMATE_PADDING_M', 15, { min: 0, max: 500 }),
  estimateWidthM: envInt('PYEXAM_OUTLINE_ESTIMATE_WIDTH_M', 60, { min: 5, max: 2000 }),
  estimateDepthM: envInt('PYEXAM_OUTLINE_ESTIMATE_DEPTH_M', 40, { min: 5, max: 2000 }),
});

/* ---------------- 离线建筑轮廓库与区县对应表 ---------------- */

export const BUILDING_INDEX = Object.freeze({
  /** 是否启用全国离线建筑库（OpenStreetMap 离线瓦片索引 + 离线区县归属）。 */
  enabled: envBool('PYEXAM_BUILDING_INDEX_ENABLED', true),
  /** 索引目录（默认 <DATA_DIR>/building-index，包含 manifest.json、tiles/、districts/）。 */
  dir: path.resolve(envString('PYEXAM_BUILDING_INDEX_DIR', path.join(DATA_DIR, 'building-index'))),
  /** 运行时瓦片 LRU 缓存数量（每个瓦片为 gzip JSON）。 */
  cacheTiles: envInt('PYEXAM_BUILDING_INDEX_CACHE_TILES', 24, { min: 2, max: 200 }),
});

/* ---------------- 文件输入与离线同步 ---------------- */

export const FILE_LIMITS = Object.freeze({
  count: envInt('PYEXAM_FILE_COUNT', 3, { min: 1, max: 50 }),
  base64: envInt('PYEXAM_FILE_BASE64_BYTES', 8 * MiB, { min: KiB }),
  bytes: envInt('PYEXAM_FILE_BYTES', 6 * MiB, { min: KiB }),
  stored: envInt('PYEXAM_FILE_STORED_CHARS', 6000, { min: 100 }),
  material: envInt('PYEXAM_FILE_MATERIAL_CHARS', 2600, { min: 100 }),
  zipMaxEntries: envInt('PYEXAM_ZIP_MAX_ENTRIES', 4000, { min: 1, max: 1000000 }),
  zipMaxOutputBytes: envInt('PYEXAM_ZIP_MAX_OUTPUT_BYTES', 8 * MiB, { min: KiB }),
});

export const OFFLINE = Object.freeze({
  maxSnapshotChars: envInt('PYEXAM_OFFLINE_MAX_CHARS', 3_000_000, { min: 1000 }),
});

/* ---------------- 后台任务与静态托管 ---------------- */

export const RUNTIME = Object.freeze({
  resourceSampleMs: envInt('PYEXAM_RESOURCE_SAMPLE_MS', 15 * SECOND, { min: 500 }),
  resourceHistoryLimit: envInt('PYEXAM_RESOURCE_HISTORY', 120, { min: 1, max: 10000 }),
  workspaceTickMs: envInt('PYEXAM_WORKSPACE_TICK_MS', MINUTE, { min: 1000 }),
  networkMonitorMs: envInt('PYEXAM_NETWORK_MONITOR_MS', 5 * SECOND, { min: 500 }),
  networkRetryMs: envInt('PYEXAM_NETWORK_RETRY_MS', 30 * SECOND, { min: 1000 }),
  networkRefreshDebounceMs: envInt('PYEXAM_NETWORK_REFRESH_DEBOUNCE_MS', SECOND, { min: 0 }),
  dnsProbeTimeoutMs: envInt('PYEXAM_DNS_PROBE_TIMEOUT_MS', 2 * SECOND, { min: 100 }),
  staticGzipMinBytes: envInt('PYEXAM_STATIC_GZIP_MIN_BYTES', 512, { min: 0 }),
  staticGzipLevel: envInt('PYEXAM_STATIC_GZIP_LEVEL', 5, { min: 0, max: 9 }),
  staticCacheEntries: envInt('PYEXAM_STATIC_CACHE_ENTRIES', 256, { min: 1, max: 10000 }),
  downloadPort: envInt('PYEXAM_DOWNLOAD_PORT', 8080, { min: 1, max: 65535 }),
  shutdownGraceMs: envInt('PYEXAM_SHUTDOWN_GRACE_MS', 10 * SECOND, { min: 500, max: 5 * MINUTE }),
  responseGzipMinBytes: envInt('PYEXAM_RESPONSE_GZIP_MIN_BYTES', KiB, { min: 0 }),
  wsPingMs: envInt('PYEXAM_WS_PING_MS', 30 * SECOND, { min: 1000 }),
});

export const REMINDER = Object.freeze({
  tickMs: envInt('PYEXAM_REMINDER_TICK_MS', MINUTE, { min: 1000 }),
  keepMs: envInt('PYEXAM_REMINDER_KEEP_MS', 30 * DAY, { min: HOUR }),
});

/* ---------------- AI 运行时 ---------------- */

export const AI = Object.freeze({
  /** 模型/子任务失败后的冷却时间，避免连续重试拖垮本机推理。 */
  failureCooldownMs: envInt('PYEXAM_AI_FAILURE_COOLDOWN_MS', 5 * MINUTE, { min: SECOND }),
  retrievalCacheTtlMs: envInt('PYEXAM_AI_CACHE_TTL_MS', 2 * MINUTE, { min: SECOND }),
  retrievalCacheEntries: envInt('PYEXAM_AI_CACHE_ENTRIES', 24, { min: 1, max: 10000 }),
  externalChatTimeoutMs: envInt('PYEXAM_AI_CHAT_TIMEOUT_MS', 90 * SECOND, { min: SECOND, max: 30 * MINUTE }),
  externalStreamTimeoutMs: envInt('PYEXAM_AI_STREAM_TIMEOUT_MS', 145 * SECOND, { min: SECOND, max: 30 * MINUTE }),
  probeTimeoutMs: envInt('PYEXAM_AI_PROBE_TIMEOUT_MS', 30 * SECOND, { min: SECOND, max: 10 * MINUTE }),
});

/* ---------------- 本地 HTTPS 证书 ---------------- */

export const CERT = Object.freeze({
  caYears: envInt('PYEXAM_CA_YEARS', 10, { min: 1, max: 50 }),
  serverDays: envInt('PYEXAM_SERVER_CERT_DAYS', 730, { min: 7, max: 3650 }),
  renewBeforeDays: envInt('PYEXAM_SERVER_CERT_RENEW_BEFORE_DAYS', 7, { min: 0, max: 365 }),
  maxSanHosts: envInt('PYEXAM_MAX_SAN_HOSTS', 40, { min: 1, max: 200 }),
  commandTimeoutMs: envInt('PYEXAM_CERT_COMMAND_TIMEOUT_MS', 30 * SECOND, { min: SECOND }),
  /** 本地 CA / 服务器 PFX 的保护口令；默认值仅用于兼容既有证书，建议新部署用环境变量覆盖。 */
  pfxPassphrase: envString('PYEXAM_CERT_PASSPHRASE', 'pyexam-local'),
});

/* ---------------- 后台告警与自动备份 ---------------- */

export const ADMIN_ALERTS = Object.freeze({
  /** 管理端事件 Webhook 地址；留空只记录到事件中心，不发外部请求。 */
  webhookUrl: envString('PYEXAM_ADMIN_WEBHOOK_URL', ''),
  /** 请求体格式：json（通用）/ wecom / feishu / dingtalk（机器人文本消息）。 */
  webhookFormat: envEnum('PYEXAM_ADMIN_WEBHOOK_FORMAT', 'json', ['json', 'wecom', 'feishu', 'dingtalk']),
  /** 达到该级别才推送 Webhook：info / warn / critical。 */
  webhookMinLevel: envEnum('PYEXAM_ADMIN_WEBHOOK_MIN_LEVEL', 'warn', ['info', 'warn', 'critical']),
  webhookTimeoutMs: envInt('PYEXAM_ADMIN_WEBHOOK_TIMEOUT_MS', 4 * SECOND, { min: 500, max: 30 * SECOND }),
  /** 事件中心保留条数（内存与落盘同为这个上限）。 */
  maxEvents: envInt('PYEXAM_ADMIN_EVENT_KEEP', 500, { min: 20, max: 5000 }),
  /** 定时备份间隔与保留份数（自动备份到 data/backups/auto/）。 */
  autoBackupIntervalMs: envInt('PYEXAM_AUTO_BACKUP_INTERVAL_MS', DAY, { min: HOUR }),
  autoBackupKeep: envInt('PYEXAM_AUTO_BACKUP_KEEP', 7, { min: 1, max: 60 }),
  /** 异地备份目录（可选，如挂载的移动硬盘/NAS 路径）：自动备份完成后同步一份加密副本并同样轮转。 */
  offsiteDir: envString('PYEXAM_BACKUP_OFFSITE_DIR', ''),
});

/* ---------------- 考试模板与定时任务 ---------------- */

export const SCHEDULER = Object.freeze({
  /** 是否启用后台定时任务调度（定时发布 / 定时收卷）。 */
  enabled: envBool('PYEXAM_SCHEDULER_ENABLED', true),
  /** 调度轮询间隔（毫秒）。 */
  tickMs: envInt('PYEXAM_SCHEDULER_TICK_MS', 15 * SECOND, { min: 250, max: 10 * MINUTE }),
  /** 任务历史保留条数（含待执行任务）。 */
  keepHistory: envInt('PYEXAM_SCHEDULER_KEEP', 200, { min: 10, max: 2000 }),
  /** 考试模板数量上限。 */
  maxTemplates: envInt('PYEXAM_EXAM_TEMPLATE_MAX', 100, { min: 1, max: 500 }),
});

/* ---------------- 前端运行时参数 ---------------- */

/**
 * 下发到前端的非敏感运行时参数（通过页面注入与 GET /api/config）。
 * 前端 public/js/config.js 读取 globalThis.__CODEJUDGE_CONFIG__，未注入时用同默认值。
 */
export const CLIENT = Object.freeze({
  timeoutMs: envInt('PYEXAM_CLIENT_RUN_TIMEOUT_MS', 4 * SECOND, { min: 100, max: 120 * SECOND }),
  autosaveMs: envInt('PYEXAM_CLIENT_AUTOSAVE_MS', 600, { min: 50, max: 60000 }),
  examHeartbeatMs: envInt('PYEXAM_CLIENT_EXAM_HEARTBEAT_MS', 10 * SECOND, { min: 1000, max: 5 * MINUTE }),
  screenIntervalMs: envInt('PYEXAM_CLIENT_SCREEN_INTERVAL_MS', 2200, { min: 500, max: MINUTE }),
  screenMaxWidth: envInt('PYEXAM_CLIENT_SCREEN_MAX_WIDTH', 480, { min: 160, max: 1920 }),
  screenJpegQuality: envNumber('PYEXAM_CLIENT_SCREEN_JPEG_QUALITY', 0.6, { min: 0.1, max: 1 }),
  monitorRefreshMs: envInt('PYEXAM_CLIENT_MONITOR_REFRESH_MS', 5 * SECOND, { min: 1000, max: 5 * MINUTE }),
  monitorScreenFreshMs: envInt('PYEXAM_CLIENT_MONITOR_SCREEN_FRESH_MS', 12 * SECOND, { min: 1000, max: 10 * MINUTE }),
  /** 监考面板位置地图的最短刷新间隔（毫秒）。 */
  monitorGeoMapMs: envInt('PYEXAM_CLIENT_MONITOR_GEO_MAP_MS', 30 * SECOND, { min: 1000, max: 10 * MINUTE }),
  finishRetryMs: envInt('PYEXAM_CLIENT_FINISH_RETRY_MS', 5 * SECOND, { min: 1000, max: 5 * MINUTE }),
  modePollMs: envInt('PYEXAM_CLIENT_MODE_POLL_MS', 15 * SECOND, { min: 1000, max: 10 * MINUTE }),
  fullscreenRetryArmMs: envInt('PYEXAM_CLIENT_FULLSCREEN_RETRY_ARM_MS', 3 * SECOND, { min: 0, max: MINUTE }),
  draftPushDebounceMs: envInt('PYEXAM_CLIENT_DRAFT_PUSH_DEBOUNCE_MS', 3 * SECOND, { min: 0, max: 6 * MINUTE }),
  hintToastMs: envInt('PYEXAM_CLIENT_HINT_TOAST_MS', 2 * SECOND, { min: 0, max: 6 * MINUTE }),
});

/** 返回下发给前端的配置快照（仅非敏感项）。 */
export function clientConfig() {
  return {
    ...CLIENT,
    limits: { ...LIMITS },
    server: { judgeConcurrency: JUDGE.slots || null },
  };
}
