/**
 * 账号与会话。
 *
 * 存密码用 scrypt（Node 内置，抗 GPU 暴力破解），不存明文、不用裸 sha256。
 * 会话令牌以 HMAC 签名。账号文件保存活动会话，支持撤销。
 */
import { createGate } from './gate.js';
import { checkIpBlock, accountLock, recordFailure, assessLogin, noteLoginSuccess, createChallenge, verifyChallenge, registerGuard, noteRegister, ipScope, maskIp } from './security.js';
import { scrypt, randomBytes, randomInt, timingSafeEqual, createHmac } from 'node:crypto';
import { generateUserKeyPair, sealPrivateKey } from './signing.js';
import { onReload } from './recovery.js';
import { promisify } from 'node:util';
import { readFile, writeFile, mkdir, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scryptAsync = promisify(scrypt);

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** 与 store.js 一致：测试用 PYEXAM_DATA_DIR 指向临时目录，避免误删真实账号。 */
import { AUTH, DATA_DIR, envString, VAULT } from './config.js';
import { restrictKeyFile, sealText, openText } from './vault.js';
import {
  generateTotpSecret, otpauthUri, verifyTotp, generateRecoveryCodes, hashRecoveryCode, normalizeTotpCode, normalizeRecoveryCode,
} from './totp.js';
import { ASSIGNABLE_ROLES } from './admin-permissions.js';
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const SECRET_FILE = path.join(DATA_DIR, 'session.key');
const PEPPER_FILE = path.join(DATA_DIR, 'pepper.key');
const PEPPER_KEYRING_FILE = path.join(DATA_DIR, 'pepper.keyring.json');

/** 普通会话有效期与「记住我」持久会话有效期（见 config.js AUTH）。 */
const SESSION_TTL_MS = AUTH.sessionTtlMs;
const REMEMBER_TTL_MS = AUTH.rememberTtlMs;

/* ---------------- 密码学参数 ----------------
 * 不用 scrypt 的默认值（N=16384），显式调到 2^15 = 32768：
 *   内存需求 ≈ 128 · N · r = 128 × 32768 × 8 ≈ 32 MiB，单次耗时约 50–100 ms。
 * 这是「登录慢一点、暴力破解慢很多」的取舍；再往上会让登录明显迟滞。
 *
 * 另外加一层 pepper（服务端密钥，与 users.json 分开存放）：
 * 即使数据库泄露，没有 pepper 也无法离线跑字典。代价是换机器需要一并迁移，
 * 否则所有密码都会失效 —— 这是刻意的安全性提升，不是缺陷。
 */
const SCRYPT_KEYLEN = 64;
const SCRYPT_OPTIONS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const SALT_BYTES = 32;

/* ---------------- 登录失败限制 ---------------- */
const MAX_FAILS = AUTH.loginMaxFails;
const LOCK_MS = AUTH.loginLockMs;

const USERNAME_RE = /^[A-Za-z0-9_-]{3,20}$/;
const MIN_PASSWORD = AUTH.minPassword;

/**
 * 昵称：展示名，2–16 个字符。
 *
 * 比用户名宽松得多 —— 允许中文、空格、常见符号，
 * 因为它是给人看的，不是登录凭据。
 *
 * 禁止换行和控制字符：昵称会出现在排行榜的一行里、
 * 也会进 title 属性，带换行会把排版撑坏。
 */
const NICKNAME_RE = /^[^\u0000-\u001f\u007f]{2,16}$/;

/** 昵称修改间隔与密码重置令牌有效期（见 config.js AUTH）。 */
const NICKNAME_COOLDOWN_MS = AUTH.nicknameCooldownMs;

const RESET_TTL_MS = AUTH.resetTtlMs;
/**
 * 同一账号最多几个会话同时在线。
 *
 * 原来给 32，等于不限制 —— 「一个号发给全班同学一起用」根本拦不住。
 * 3 是「手机 + 电脑 + 平板」的正常上限；超了踢掉最早的那一个，
 * 被踢的人下次请求收到 401，重新登录。
 *
 * 不设成 1：同一个人的两台设备互相踢来踢去，体验很差，
 * 而且浏览器多开标签页（每个标签页一份 sessionStorage）会被误伤。
 */
const MAX_SESSIONS = AUTH.maxSessions;
const userWrites = createGate(1);

/**
 * 昵称是否已被别人占用。
 *
 * 为什么要唯一：昵称是**公开身份**。排行榜上两行都叫「小明」、
 * 成绩单上两个人同名，老师点分数、同学认人都会出错。
 * 用户名不公开（它是登录凭据），所以昵称必须承担「区分人」的作用。
 *
 * 比较时不区分大小写，也不做 trim 之外的归一化 ——
 * 「小明」和「小 明」算两个昵称，这是用户自己的选择。
 *
 * 老数据不会撞车：昵称是从用户名回填的，而用户名本身唯一。
 *
 * @param {Array} list 全部用户
 * @param {string} nick 待检查的昵称
 * @param {string} [exceptId] 排除这个用户（改昵称时把自己排除掉）
 * @returns {string|null} 撞上的那个用户的 id，没撞返回 null
 */
function findNicknameOwner(list, nick, exceptId = '') {
  const target = nick.toLowerCase();

  for (const u of list) {
    if (u.id && u.id === exceptId) continue;
    /* 没设过昵称的人，展示名就是用户名 */
    const current = String(u.nickname || u.username || '').toLowerCase();
    if (current === target) return u.id;
  }
  return null;
}

/**
 * 默认昵称：用户名截到 16 位（昵称上限），撞名时补序号。
 * 用户名本身最多 20 位，直接当昵称会被昵称规则拒绝。
 */
function defaultNickname(list, username) {
  const base = username.slice(0, 16);
  let candidate = base;
  let n = 2;
  while (findNicknameOwner(list, candidate)) {
    const suffix = String(n++);
    candidate = base.slice(0, 16 - suffix.length) + suffix;
  }
  return candidate;
}

/**
 * 内置管理员账号。
 *
 * 用户名默认 administrator，可用 ADMIN_USER 覆盖；
 * 密码优先取 ADMIN_PASSWORD，**没设就生成一次性随机强密码**并在首次启动时打印一次。
 * 不再有写死的弱口令 —— 那种做法等于把后台口令印在登录页上。
 */
const ADMIN_USER = envString('ADMIN_USER', 'administrator');
const ADMIN_PASSWORD = String(process.env.ADMIN_PASSWORD || '');

let secretCache = null;
let pepperCache = null;
let pepperOldCache = null;
let usersCache = null;

/*
 * 在线恢复后清空用户缓存。
 *
 * 不清的话，恢复完的账号表要等进程重启才生效 —— 被恢复删掉的账号
 * 仍能登录，新恢复进来的账号登不上，而日志里一切正常。
 *
 * 只清 usersCache：secretCache / pepperCache 是密钥文件的内容，
 * 不在恢复范围内（备份不含密钥），清掉反而会让所有会话失效。
 */
onReload(() => {
  usersCache = null;
}, 'auth');

/* ---------------- 基础设施 ---------------- */

/**
 * 读 JSON。
 *
 * 必须区分「文件不存在」和「文件解析失败」：
 *
 *   · 不存在   → 首次启动，用 fallback 正常
 *   · 解析失败 → 文件损坏（写到一半被杀、磁盘满、编码错）
 *
 * 原来两种都返回 fallback，后果是**灾难性**的：
 * users.json 损坏 → 读到空数组 → 用户登录失败 → 重新注册 →
 * 写入时把空数组 + 新用户写回磁盘 → 原有账号全部被覆盖，
 * 而日志里一个字都没有。
 *
 * 现在解析失败时把损坏的文件改名留档（`.corrupt-<时间戳>`），
 * 然后**抛错**而不是静默返回空 —— 启动日志里能看见，
 * 原文件也还在，可以人工修复。
 */
async function readJson(file, fallback) {
  let raw;
  try {
    raw = await readFile(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return fallback;   // 首次启动
    throw err;                                    // 权限、磁盘错误：别装没事
  }

  try {
    return JSON.parse(raw);
  } catch (err) {
    await backupCorrupt(file, raw, err);
    throw new Error(`${file} 损坏（${err.message}）`);
  }
}

/**
 * 把损坏的文件留一份档，同名只留一次。
 *
 * 不加「已存在就跳过」的话，每个走到读盘的请求都会复制一份 ——
 * 一条坏文件能在几秒内攒出上百个副本，把目录撑满。
 */
async function backupCorrupt(file, raw, err) {
  const backup = `${file}.corrupt`;
  try {
    await writeFile(backup, raw, { encoding: 'utf8', flag: 'wx' });
    console.error(
      `[data] ${path.basename(file)} 解析失败（${err.message}），`
      + `原内容已备份为 ${path.basename(backup)}；本次不写入，避免覆盖。`,
    );
  } catch (e) {
    if (e.code === 'EEXIST') return;   // 已经有备份了，不必再存
    console.error(`[data] ${path.basename(file)} 解析失败，且备份失败：${e.message}`);
  }
}

/**
 * 写 JSON：先写临时文件再改名。
 *
 * 改名的原子性在 Windows 上不如 Linux 稳（目标被占用时会 EPERM），
 * 所以这里做一次重试，并保证失败时**不留下半截的正式文件**。
 */
async function writeJson(file, value) {
  await mkdir(DATA_DIR, { recursive: true });
  const tmp = file + '.' + randomBytes(8).toString('hex') + '.tmp';
  await writeFile(tmp, JSON.stringify(value, null, 2), { encoding: 'utf8', mode: 0o600 });

  try {
    await rename(tmp, file);
    return;
  } catch (err) {
    /* Windows 上目标被另一个句柄占用时会失败，稍等再试一次 */
    await new Promise(r => setTimeout(r, 40));
    try {
      await rename(tmp, file);
      return;
    } catch (err2) {
      /* 两次都失败：清掉临时文件，把错误抛出去，让调用方知道没存上 */
      try { await unlink(tmp); } catch { /* 忽略 */ }
      throw new Error(`写入 ${path.basename(file)} 失败：${err2.message}`);
    }
  }
}

/**
 * 会话密钥：首次启动生成并落盘，之后一直复用。
 * 严格模式下文件损坏或写入失败直接抛错，避免进程内临时密钥导致重启后全部会话/令牌不可验。
 */
async function getSecret() {
  if (secretCache) return secretCache;
  try {
    const text = (await readFile(SECRET_FILE, 'utf8')).trim();
    if (!/^[0-9a-fA-F]{64}$/.test(text)) {
      if (VAULT.strict) throw new Error('session.key 格式无效，拒绝继续使用不安全的签名密钥');
    } else {
      secretCache = text;
      await restrictKeyFile(SECRET_FILE);
      return secretCache;
    }
  } catch (err) {
    if (err.code !== 'ENOENT' && VAULT.strict) throw err;
  }
  secretCache = randomBytes(32).toString('hex');
  try {
    await mkdir(DATA_DIR, { recursive: true });
    await writeFile(SECRET_FILE, secretCache, { encoding: 'utf8', mode: 0o600 });
    await restrictKeyFile(SECRET_FILE);
  } catch (err) {
    if (VAULT.strict) throw new Error('无法写入 session.key：' + err.message);
  }
  return secretCache;
}

/* ---------------- 密码 ---------------- */

/**
 * pepper：与 users.json 分开存放的服务端密钥，首次启动生成。
 *
 * 失败闭合（fail-closed）：文件存在但损坏、或已有账号却缺失 pepper 时拒绝
 * 静默生成新值 —— 新 pepper 会让所有既有口令校验失败，而旧的离线暴力破解
 * 保护也随之失效。确需重置必须显式设置 PYEXAM_ALLOW_PEPPER_RESET=1。
 */
async function getPepper() {
  if (pepperCache) return pepperCache;
  let problem = '';
  try {
    const text = (await readFile(PEPPER_FILE, 'utf8')).trim();
    if (/^[0-9a-fA-F]{64}$/.test(text)) {
      pepperCache = text;
      await restrictKeyFile(PEPPER_FILE);
      return pepperCache;
    }
    problem = 'pepper.key 格式无效';
  } catch (err) {
    if (err.code !== 'ENOENT') problem = '无法读取 pepper.key：' + err.message;
  }

  if (problem) {
    if (VAULT.strict) throw new Error(problem + '，拒绝重建（避免既有账号口令全部失效）');
  } else {
    let hasAccounts = false;
    try {
      const raw = JSON.parse(await readFile(USERS_FILE, 'utf8'));
      hasAccounts = Array.isArray(raw) && raw.some(u => u?.password?.hash || u?.hash);
    } catch { hasAccounts = false; }
    if (hasAccounts && !VAULT.allowPepperReset) {
      throw new Error('pepper.key 缺失但已有账号口令依赖它，拒绝重建（确需重置请设置 PYEXAM_ALLOW_PEPPER_RESET=1）');
    }
  }

  pepperCache = randomBytes(32).toString('hex');
  try {
    await mkdir(DATA_DIR, { recursive: true });
    await writeFile(PEPPER_FILE, pepperCache, { encoding: 'utf8', mode: 0o600 });
    await restrictKeyFile(PEPPER_FILE);
  } catch (err) {
    if (VAULT.strict) throw new Error('无法写入 pepper.key：' + err.message);
  }
  return pepperCache;
}

/** 读取 pepper 轮换保留的旧密钥列表（仅用于校验历史口令并在登录成功后自动重哈希）。 */
async function loadPepperCandidates() {
  const active = await getPepper();
  if (pepperOldCache === null) {
    try {
      const raw = JSON.parse(await readFile(PEPPER_KEYRING_FILE, 'utf8'));
      const list = Array.isArray(raw) ? raw : (Array.isArray(raw?.keys) ? raw.keys : []);
      pepperOldCache = list.map(x => String(x || '').trim()).filter(x => /^[0-9a-fA-F]{64}$/.test(x));
    } catch { pepperOldCache = []; }
  }
  return [...new Set([active, ...pepperOldCache])];
}

/** 密码先过一遍 HMAC(pepper)，再交给 scrypt 加盐拉伸。 */
// CodeQL 的 js/insufficient-password-hash 只看到 HMAC，未识别后续的 scrypt；
// 实际落库的是 scrypt(N=32768, r=8, p=1) 的派生结果，并非裸 HMAC。
async function stretchWith(password, pepper) {
  return createHmac('sha256', pepper).update(String(password), 'utf8').digest();
}

async function stretch(password) {
  return stretchWith(password, await getPepper());
}

async function hashPassword(password) {
  const salt = randomBytes(SALT_BYTES).toString('hex');
  const derived = await scryptAsync(await stretch(password), salt, SCRYPT_KEYLEN, SCRYPT_OPTIONS);
  return { salt, hash: derived.toString('hex'), alg: 'scrypt-32768-pepper' };
}

/** 校验口令，同时返回命中的 pepper 序号（0=当前，>0=轮换前旧 pepper 需重哈希）。 */
async function verifyPasswordDetail(password, salt, hash) {
  const stored = Buffer.from(String(hash || ''), 'hex');
  const peppers = await loadPepperCandidates();
  for (let index = 0; index < peppers.length; index += 1) {
    const derived = await scryptAsync(await stretchWith(password, peppers[index]), salt, SCRYPT_KEYLEN, SCRYPT_OPTIONS);
    if (derived.length === stored.length && timingSafeEqual(stored, derived)) {
      return { ok: true, index };
    }
  }
  return { ok: false, index: -1 };
}

async function verifyPassword(password, salt, hash) {
  return (await verifyPasswordDetail(password, salt, hash)).ok;
}

/* ---------------- 用户 ---------------- */

async function loadUsers() {
  if (usersCache) return usersCache;
  usersCache = await readJson(USERS_FILE, []);
  if (!Array.isArray(usersCache)) usersCache = [];
  return usersCache;
}

/**
 * 写盘 + 同步缓存。
 *
 * 先写文件、成功了再更新 usersCache。反过来写的话，
 * 写盘失败时内存里已经是新用户，注册接口会返回成功，
 * 但重启后这个账号不存在 —— 用户看到「注册成功却登录不上」。
 */
async function saveUsers(list) {
  await writeJson(USERS_FILE, list);
  usersCache = list;
}

/** 对外暴露的用户信息：永不包含 salt / hash。 */
function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    username: u.username,
    /*
     * 昵称缺失时回退到用户名。
     *
     * 这个字段是后加的，老用户的数据里没有 —— 回退让它们
     * 「显示成用户名」，和迁移脚本的目标一致，但不需要真的改盘。
     */
    nickname: u.nickname || u.username,
    role: u.role,
    anonymized: !!u.anonymized,
    /** 是否已开启 TOTP 双因子（仅超级管理员可用） */
    totpEnabled: !!u.totp?.enabled,
    /*
     * 超级管理员。
     *
     * role 仍是 admin（所有 admin 判断不用改），super 只是「等级更高」的标记：
     * 不可降级、不可删除、不可重置密码，别人对它做不了任何操作。
     * 内置账号自动是超管 —— 老数据里没有 super 字段，用 builtin 判。
     */
    super: isSuperRaw(u),
    createdAt: u.createdAt,
    lastLoginAt: u.lastLoginAt || null,
    /* 上次改昵称的时间，前端据此显示「下次可改」 */
    nicknameChangedAt: u.nicknameChangedAt || null,
  };
}

/** 超管判定：内置账号天然是超管。 */
function isSuperRaw(u) {
  return !!u && (u.super === true || u.builtin === true);
}

/** 对外导出，管理端接口用它做保护。 */
export function isSuper(u) {
  return isSuperRaw(u);
}

export async function listUsers() {
  const list = await loadUsers();
  return list.map(publicUser);
}

export async function findUserById(id) {
  const list = await loadUsers();
  return list.find(u => u.id === id) || null;
}

/**
 * 确保内置管理员存在。没有用户时按 ADMIN_USER / ADMIN_PASSWORD 创建；
 * 没给密码就生成一次性随机密码。
 * @returns {Promise<null|{user:object, password:string|null}>} 已存在则返回 null，
 *          password 仅当本次随机生成时非空（供启动时打印一次）。
 */
/** 生成一次性随机密码：去掉 0/O/1/l/I 这些容易抄错的字符。 */
function randomPassword(len = 18) {
  const alphabet = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < len; i++) out += alphabet[randomInt(0, alphabet.length)];
  return out;
}

async function ensureBuiltinAdminUnlocked() {
  const list = structuredClone(await loadUsers());

  /*
   * 超级管理员有且仅有一个。
   *
   * super 的唯一来源是 builtin（注册接口创建不了 super，setRole 只能在
   * admin/student 之间切换），正常操作不可能出现第二个 ——
   * 但手动编辑 users.json、或把别的账号复制成 builtin 的话就可能。
   * 超管有两个的话「谁都不能动谁」，保护会互相抵消。
   *
   * 规则：保留内置账号（ADMIN_USER）这一个；其余标了 builtin 的
   * 一律摘掉标记（降为普通管理员，账号本身不删）。
   */
  const supers = list.filter(u => isSuperRaw(u));
  const builtin = list.find(u => u.username.toLowerCase() === ADMIN_USER.toLowerCase());
  const keep = builtin || supers[0];

  let dirty = false;

  for (const u of supers) {
    if (u === keep) continue;
    u.builtin = false;
    u.super = false;
    dirty = true;
  }

  /* 内置账号必须带上标记 —— 手动改过数据的话可能丢了 */
  if (keep && keep.builtin !== true) {
    keep.builtin = true;
    dirty = true;
  }

  const exists = !!keep;

  if (dirty) await saveUsers(list);

  if (exists) return null;

  // 有 ADMIN_PASSWORD 就用它；没有就生成随机强密码，只在创建时返回一次供打印
  const generated = !ADMIN_PASSWORD;
  const password = generated ? randomPassword() : ADMIN_PASSWORD;

  const { salt, hash } = await hashPassword(password);
  const keyPair = generateUserKeyPair();
  const user = {
    id: 'u' + Date.now().toString(36) + randomBytes(3).toString('hex'),
    username: ADMIN_USER,
    salt,
    hash,
    role: 'admin',
    createdAt: Date.now(),
    lastLoginAt: null,
    builtin: true,
    signKey: {
      public: keyPair.publicKey,
      private: sealPrivateKey(keyPair.privateKey),
    },
  };

  list.push(user);
  await saveUsers(list);
  return { user: publicUser(user), password: generated ? password : null };
}

/** 注册。所有人都注册为学生，管理员固定为内置账号或被后台提升的人。 */
async function registerUnlocked({ username, password, nickname, device = {}, remember = false, ip = '', ua = '', headers = {}, signals = null }) {
  const name = String(username || '').trim();
  const pass = String(password || '');
  const guardIp = ip || device.ip || '';
  const guardUa = ua || device.ua || '';
  /* 同一 IP 注册限流与封禁检查：放在最前面，避免为滥用请求做 scrypt 计算 */
  await registerGuard({ ip: guardIp, ua: guardUa, signals });

  /*
   * 昵称留空就用用户名。
   *
   * 但用户名允许 3–20 位，昵称只允许 2–16 位 —— 直接拿 17–20 位的用户名
   * 当昵称会被昵称规则拒绝，用户明明没填昵称却看到「昵称需为 2–16 个字符」。
   * 这里把默认昵称截到 16 位，并在撞名时补序号。
   */
  const rawNick = String(nickname || '').trim();

  if (!USERNAME_RE.test(name)) {
    throw Object.assign(new Error('用户名需为 3–20 位的字母、数字、下划线或连字符'), { status: 400 });
  }
  if (rawNick && !NICKNAME_RE.test(rawNick)) {
    throw Object.assign(new Error('昵称需为 2–16 个字符，不能含换行或控制字符'), { status: 400 });
  }
  if (pass.length < MIN_PASSWORD) {
    throw Object.assign(new Error(`密码至少 ${MIN_PASSWORD} 位`), { status: 400 });
  }

  const list = structuredClone(await loadUsers());
  if (list.some(u => u.username.toLowerCase() === name.toLowerCase())) {
    throw Object.assign(new Error('用户名已被占用'), { status: 409 });
  }

  const nick = rawNick || defaultNickname(list, name);

  /*
   * 昵称也要唯一。
   *
   * 默认昵称已在 defaultNickname 里避开重名；显式填写的昵称在这里查。
   */
  if (rawNick && findNicknameOwner(list, nick)) {
    throw Object.assign(
      new Error('这个昵称已经有人在用了，换一个或加个后缀'),
      { status: 409 },
    );
  }

  const { salt, hash } = await hashPassword(pass);

  /*
   * 注册时给用户发一对签名密钥。
   *
   * 公钥明文存（验证时要用），私钥加密存 —— 即使 users.json 被拷走，
   * 没有 vault.key 也解不出私钥、伪造不了这个人的签名。
   */
  const keyPair = generateUserKeyPair();
  const signKey = {
    public: keyPair.publicKey,
    private: sealPrivateKey(keyPair.privateKey),
  };

  const user = {
    id: 'u' + Date.now().toString(36) + randomBytes(3).toString('hex'),
    username: name,
    /* 用户名注册后不可改：它是登录凭据，改了会连历史记录一起失联 */
    nickname: nick,
    /* 注册时填的昵称不算「修改」，从没改过就是 null */
    nicknameChangedAt: null,
    salt,
    hash,
    // 注册一律是学生；管理员来自内置账号或后台提升
    role: 'student',
    createdAt: Date.now(),
    lastLoginAt: null,
    /* 提交签名的密钥对 */
    signKey,
  };

  const issued = await issueToken(user, { ip: guardIp, ua: guardUa }, remember ? REMEMBER_TTL_MS : SESSION_TTL_MS);
  list.push(user);
  await saveUsers(list);
  await noteRegister({ ip: guardIp, user });
  return { user: publicUser(user), token: issued.token, evicted: issued.evicted };
}

/**
 * 改昵称。
 *
 * 用户名不可改（它是登录凭据，也是历史记录的关联键），
 * 所以「想换个显示名」的需求只能由昵称承担 —— 但也不能随便改：
 * 排行榜上天天变名字，同学根本认不出谁是谁。
 *
 * 因此限制一个月一次。注册时填的不算修改，`nicknameChangedAt`
 * 从 null 开始，第一次真正改的时候才计时。
 *
 * @param {{userId:string, nickname:string, now?:number}} opts
 * @returns {Promise<object>} 更新后的 publicUser
 */
async function updateNicknameUnlocked({ userId, nickname, now = Date.now() }) {
  const nick = String(nickname || '').trim();

  if (!NICKNAME_RE.test(nick)) {
    throw Object.assign(new Error('昵称需为 2–16 个字符，不能含换行或控制字符'), { status: 400 });
  }

  const list = structuredClone(await loadUsers());
  const idx = list.findIndex(u => u.id === userId);
  if (idx < 0) {
    throw Object.assign(new Error('用户不存在'), { status: 404 });
  }

  const user = list[idx];
  const current = user.nickname || user.username;

  /* 改成一样的：直接返回，不消耗这次机会 */
  if (nick === current) {
    return publicUser(user);
  }

  /*
   * 昵称唯一。
   *
   * 把自己排除在外 —— 否则「改个大小写」会被自己挡住。
   */
  if (findNicknameOwner(list, nick, user.id)) {
    throw Object.assign(
      new Error('这个昵称已经有人在用了，换一个或加个后缀'),
      { status: 409 },
    );
  }

  const last = Number(user.nicknameChangedAt) || 0;
  const wait = NICKNAME_COOLDOWN_MS - (now - last);
  if (last && wait > 0) {
    const days = Math.ceil(wait / 86400000);
    throw Object.assign(
      new Error(`昵称每月只能改一次，还需 ${days} 天`),
      { status: 429, days },
    );
  }

  user.nickname = nick;
  user.nicknameChangedAt = now;

  await saveUsers(list);
  return publicUser(user);
}

/**
 * 给老数据补昵称，并消解已有的重名（幂等）。
 *
 * 两件事：
 *
 * ① **补空昵称** —— 老记录里没有这个字段，补成和用户名一样，
 *    正是需求里说的「已有用户的昵称先统一与用户名一致」。
 *
 * ② **消解重名** —— 唯一性约束是后加的，之前可能已经有人
 *    手动改成了相同的昵称。重复的按时间顺序给后来者加序号
 *    （小明 / 小明(2)），先注册的那个保留原名。
 *
 * 为什么不做成「拒绝启动」或「报错让人工处理」：
 * 昵称重复不影响登录和数据完整性，只是展示上分不清。
 * 自动加序号能立刻恢复可用状态，用户想改自己改。
 *
 * @returns {Promise<{filled:number, deduped:number}>}
 */
async function backfillNicknamesUnlocked() {
  const list = structuredClone(await loadUsers());

  let filled = 0;
  let deduped = 0;

  /* ① 补空昵称 */
  for (const u of list) {
    if (!u.nickname && u.username) {
      u.nickname = u.username;
      filled += 1;
    }
  }

  /*
   * ② 消解重名。
   *
   * 按 createdAt 升序处理，先来的保留原名 —— 老用户不该因为
   * 新功能上线就被改名。没记 createdAt 的排最后。
   */
  const owners = new Set();

  const ordered = [...list].sort(
    (a, b) => (a.createdAt || Infinity) - (b.createdAt || Infinity),
  );

  for (const u of ordered) {
    const base = String(u.nickname || u.username || '');
    if (!base) continue;

    let candidate = base;
    let n = 2;

    /* 撞了就加序号，直到不撞为止 */
    while (owners.has(candidate.toLowerCase())) {
      candidate = `${base}(${n})`;
      n += 1;
      /* 极端情况下的兜底：避免死循环 */
      if (n > 999) { candidate = `${base}(${u.id.slice(-4)})`; break; }
    }

    if (candidate !== base) {
      u.nickname = candidate;
      deduped += 1;
    }
    owners.add(candidate.toLowerCase());
  }

  if (filled || deduped) await saveUsers(list);
  return { filled, deduped };
}

/* ---------------- 登录失败限制 ----------------
 * 按「IP + 用户名」计数：同一账号被同一个来源连续试错 5 次后锁 15 分钟。
 * 计数只存内存 —— 重启即清零。这是刻意的：持久化会带来「怎么解锁」的新问题，
 * 而本工具是局域网短时使用，重启清零反而是可接受的逃生口。
 */
const fails = new Map();

function lockRemainingMs(key) {
  const rec = fails.get(key);
  if (!rec) return 0;
  if (rec.until) {
    if (Date.now() < rec.until) return rec.until - Date.now();
    fails.delete(key);
  }
  return 0;
}

function recordFail(key) {
  const now = Date.now();
  const previous = fails.get(key);
  const rec = previous?.expires > now ? previous : { count: 0 };
  rec.count += 1;
  rec.expires = now + LOCK_MS;
  rec.until = rec.count >= MAX_FAILS ? rec.expires : 0;
  fails.delete(key);
  fails.set(key, rec);

  if (fails.size > 4096) {
    for (const [candidate, value] of fails) {
      if (value.expires <= now) fails.delete(candidate);
    }
    while (fails.size > 4096) fails.delete(fails.keys().next().value);
  }
}

/** 账号被锁定时清空已有会话：被锁的账号不应继续在线。 */
async function clearSessionsFor(uid) {
  if (!uid) return;
  try {
    await userWrites.run(async () => {
      const list = structuredClone(await loadUsers());
      const target = list.find(u => u.id === uid);
      if (!target || !Array.isArray(target.sessions) || !target.sessions.length) return;
      target.sessions = [];
      await saveUsers(list);
    });
  } catch { /* 清会话失败不阻断锁定流程 */ }
}

export async function login({ username, password, newPassword, ip = '', ua = '', remember = false, challengeToken = '', challengeAnswer = '', headers = {}, signals = null, trustProxy = false, totpCode = '', recoveryCode = '' }) {
  const name = String(username || '').trim();
  const pass = String(password || '');
  const key = String(ip || 'unknown') + '|' + name.toLowerCase();
  /* 设备信息用于会话列表显示、异常登录检测与会话漂移校验 */
  const device = { ip, ua };

  /* IP 维度封禁：被临时限制的网络直接拒绝登录 */
  const blocked = await checkIpBlock(ip);
  if (blocked.blocked) {
    const minutes = Math.max(1, Math.ceil(blocked.retryAfterMs / 60000));
    throw Object.assign(
      new Error(`当前网络因异常行为已被临时限制，请 ${minutes} 分钟后重试`),
      { status: 429, code: 'IP_BLOCKED', retryAfterMs: blocked.retryAfterMs }
    );
  }

  const waitMs = lockRemainingMs(key);
  if (waitMs > 0) {
    const minutes = Math.ceil(waitMs / 60000);
    throw Object.assign(
      new Error(`该账号尝试次数过多，请 ${minutes} 分钟后再试`),
      { status: 429, retryAfterMs: waitMs }
    );
  }

  const list = await loadUsers();
  const user = list.find(u => u.username.toLowerCase() === name.toLowerCase());

  // 用户不存在时也走一次完整的哈希计算，避免用响应时间判断账号是否存在
  const salt = user ? user.salt : randomBytes(SALT_BYTES).toString('hex');
  const hash = user ? user.hash : '00'.repeat(SCRYPT_KEYLEN);
  const passwordCheck = await verifyPasswordDetail(pass, salt, hash);
  const ok = passwordCheck.ok;
  const usedOldPepper = passwordCheck.index > 0;

  if (!user || !ok || (user.passwordResetByAdmin && !(user.passwordResetExpires > Date.now()))) {
    recordFail(key);
    const outcome = await recordFailure({ ip, username: name, ua, userId: user?.id || '', role: user?.role || '' });
    if (outcome.accountLocked && user) await clearSessionsFor(user.id);
    if (outcome.ipBlocked) {
      const minutes = Math.max(1, Math.ceil(outcome.ipBlocked.durationMs / 60000));
      throw Object.assign(
        new Error(`尝试次数过多，当前网络已被临时限制 ${minutes} 分钟`),
        { status: 429, code: 'IP_BLOCKED', retryAfterMs: outcome.ipBlocked.durationMs }
      );
    }
    throw Object.assign(new Error('用户名或密码不正确'), { status: 401 });
  }

  /* 账号维度锁定：密码正确才提示锁定状态，避免暴露账号是否存在 */
  const lock = await accountLock(user.id);
  if (lock.locked) {
    const minutes = Math.max(1, Math.ceil(lock.retryAfterMs / 60000));
    throw Object.assign(
      new Error(`账号因异常登录已被临时锁定，请 ${minutes} 分钟后重试或联系管理员`),
      { status: 423, code: 'ACCOUNT_LOCKED', retryAfterMs: lock.retryAfterMs }
    );
  }

  const replacement = user.passwordResetByAdmin && typeof newPassword === 'string' ? newPassword : '';
  if (user.passwordResetByAdmin && !replacement) {
    throw Object.assign(new Error('请输入新的账号密码以完成重置'), { status: 409, code: 'PASSWORD_RESET_REQUIRED' });
  }
  if (replacement && (replacement.length < MIN_PASSWORD || replacement === pass)) {
    throw Object.assign(new Error('新密码至少 8 位，且必须与临时密码不同'), { status: 400 });
  }
  const credentials = replacement ? await hashPassword(replacement) : null;

  /*
   * 异常登录检测与反制：
   *   · 高风险（短时间内跨多个网络、自动化工具等）→ 自动锁定账号并清空已有会话；
   *   · 中风险（异地 + 新设备、该网络失败偏多等）→ 要求一次性安全验证；
   *   · 低风险 → 放行，并在返回里附带安全提醒。
   */
  const risk = await assessLogin({ ip, ua, user, headers, signals, trustProxy });
  if (risk.locked) {
    await clearSessionsFor(user.id);
    const minutes = Math.max(1, Math.ceil((risk.retryAfterMs || 0) / 60000));
    const automation = risk.hard === 'automation';
    throw Object.assign(
      new Error(automation
        ? `检测到自动化操控环境，账号已被临时锁定，请 ${minutes} 分钟后重试或联系管理员`
        : `账号因异常登录已被临时锁定，请 ${minutes} 分钟后重试或联系管理员`),
      { status: 423, code: automation ? 'AUTOMATION_DETECTED' : 'ACCOUNT_LOCKED', retryAfterMs: risk.retryAfterMs || 0, until: risk.until || 0, flags: risk.info?.signals || undefined }
    );
  }
  let challengePassed = false;
  if (risk.challenge) {
    if (challengeToken) {
      const verified = await verifyChallenge({ token: challengeToken, answer: challengeAnswer, ip, username: user.username });
      if (verified.ok) {
        challengePassed = true;
      } else {
        const outcome = await recordFailure({ ip, username: name, ua, userId: user.id, role: user.role });
        const fresh = await createChallenge({ ip, username: user.username });
        if (outcome.ipBlocked) {
          const minutes = Math.max(1, Math.ceil(outcome.ipBlocked.durationMs / 60000));
          throw Object.assign(
            new Error(`安全验证多次未通过，当前网络已被临时限制 ${minutes} 分钟`),
            { status: 429, code: 'IP_BLOCKED', retryAfterMs: outcome.ipBlocked.durationMs }
          );
        }
        throw Object.assign(
          new Error(verified.expired ? '安全验证已过期，请重新计算' : '安全验证答案不正确，请重新计算'),
          { status: 428, code: 'SECURITY_CHALLENGE', challenge: fresh, reasons: risk.reasons }
        );
      }
    } else {
      const fresh = await createChallenge({ ip, username: user.username });
      throw Object.assign(
        new Error('检测到异常登录风险，请完成安全验证'),
        { status: 428, code: 'SECURITY_CHALLENGE', challenge: fresh, reasons: risk.reasons }
      );
    }
  }

  return userWrites.run(async () => {
    const latest = structuredClone(await loadUsers());
    const current = latest.find(u => u.id === user.id);
    if (!current || current.hash !== hash || current.salt !== salt
      || (current.passwordResetByAdmin && !(current.passwordResetExpires > Date.now()))) {
      throw Object.assign(new Error('用户名或密码不正确'), { status: 401 });
    }
    /*
     * 超级管理员 TOTP 双因子：密码通过后再校验 6 位动态码或一次性恢复码。
     * 恢复码使用后立即从列表移除，登录成功响应不返回恢复码明文。
     */
    if (isSuperRaw(current) && current.totp?.enabled) {
      const secret = openText(current.totp.secret || '');
      const codeOk = verifyTotp(secret, totpCode);
      let recoveryOk = false;
      if (!codeOk && normalizeRecoveryCode(recoveryCode)) {
        const hashWant = hashRecoveryCode(recoveryCode);
        const list = Array.isArray(current.totp.recovery) ? current.totp.recovery : [];
        const index = list.indexOf(hashWant);
        if (index >= 0) {
          recoveryOk = true;
          list.splice(index, 1);
          current.totp.recovery = list;
        }
      }
      if (!codeOk && !recoveryOk) {
        const provided = normalizeTotpCode(totpCode) || normalizeRecoveryCode(recoveryCode);
        throw Object.assign(
          new Error(provided ? '两步验证码不正确或已失效' : '该账号已开启两步验证，请输入验证码或恢复码'),
          { status: 428, code: 'TOTP_REQUIRED' },
        );
      }
    }
    if (credentials) {
      applyPassword(current, credentials);
    } else if (usedOldPepper) {
      /* pepper 轮换平滑迁移：旧 pepper 校验通过后，顺手用当前 pepper 重哈希（不改动会话/密码修改时间） */
      const refreshed = await hashPassword(pass);
      current.salt = refreshed.salt;
      current.hash = refreshed.hash;
      current.alg = refreshed.alg;
    }
    current.lastLoginAt = Date.now();
    const issued = await issueToken(current, device, remember ? REMEMBER_TTL_MS : SESSION_TTL_MS);
    await saveUsers(latest);
    fails.delete(key);
    const outcome = await noteLoginSuccess({ ip, ua, user: current, risk, challengePassed });
    /*
     * `evicted` 是这次登录挤掉的旧会话数。
     * 前端据此提示「已从另一台设备下线」——否则被踢的人只会看到
     * 自己突然被登出，完全不知道发生了什么。
     */
    return {
      user: publicUser(current),
      token: issued.token,
      evicted: issued.evicted,
      security: {
        level: risk.level,
        score: risk.score || 0,
        reasons: risk.reasons || [],
        notice: outcome.notice || null,
        challengePassed,
        environment: risk.info ? {
          network: risk.info.network?.type || '',
          networkLabel: risk.info.network?.label || '',
          geo: risk.info.geo ? [risk.info.geo.country, risk.info.geo.region, risk.info.geo.city].filter(Boolean).join(' ') : '',
          isp: risk.info.geo?.isp || '',
          proxy: !!risk.info.proxy,
          remote: !!risk.info.remote,
          automation: !!risk.info.automation,
          manipulation: !!risk.info.manipulation,
          tags: risk.info.tags || [],
        } : null,
      },
    };
  });
}

/**
 * 改密码。按用户名或 id 定位。
 * 之前没有这个能力，忘记密码只能删 users.json 重建，所有账号一起丢。
 */
async function setPasswordUnlocked(usernameOrId, newPassword) {
  const pass = String(newPassword || '');
  if (pass.length < MIN_PASSWORD) {
    throw Object.assign(new Error(`密码至少 ${MIN_PASSWORD} 位`), { status: 400 });
  }
  const key = String(usernameOrId || '').trim().toLowerCase();
  const list = structuredClone(await loadUsers());
  const user = list.find(u => u.id === usernameOrId || u.username.toLowerCase() === key);
  if (!user) throw Object.assign(new Error('用户不存在'), { status: 404 });

  applyPassword(user, await hashPassword(pass));
  await saveUsers(list);
  return publicUser(user);
}

function applyPassword(user, credentials) {
  Object.assign(user, credentials);
  user.passwordChangedAt = Date.now();
  user.sessions = [];
  delete user.passwordResetByAdmin;
  delete user.passwordResetExpires;
}

/** 临时口令仅能用于设置新密码。 */
async function resetPasswordUnlocked(userId) {
  const list = structuredClone(await loadUsers());
  const user = list.find(u => u.id === userId);
  if (!user) throw Object.assign(new Error('用户不存在'), { status: 404 });

  /* 超管不可重置 —— 谁能重置超管的密码，谁就是超管 */
  if (isSuperRaw(user)) {
    throw Object.assign(new Error('超级管理员的密码不可由他人重置'), { status: 403 });
  }

  const temporaryPassword = randomBytes(18).toString('base64url');
  applyPassword(user, await hashPassword(temporaryPassword));
  user.passwordResetByAdmin = true;
  user.passwordResetExpires = Date.now() + RESET_TTL_MS;
  await saveUsers(list);
  const suffix = '|' + user.username.toLowerCase();
  for (const key of fails.keys()) {
    if (key.endsWith(suffix)) fails.delete(key);
  }
  return { user: publicUser(user), temporaryPassword, expiresAt: user.passwordResetExpires };
}

/**
 * 用户自己改密码：必须先验旧密码。
 *
 * @param {{userId:string, oldPassword:string, newPassword:string}} opts
 */
async function changePasswordUnlocked({ userId, sessionId, oldPassword, newPassword, device = {} }) {
  const oldPass = String(oldPassword || '');
  const newPass = String(newPassword || '');

  if (newPass.length < MIN_PASSWORD) {
    throw Object.assign(new Error(`密码至少 ${MIN_PASSWORD} 位`), { status: 400 });
  }
  if (oldPass === newPass) {
    throw Object.assign(new Error('新密码不能和旧密码相同'), { status: 400 });
  }

  const list = structuredClone(await loadUsers());
  const user = list.find(u => u.id === userId);
  if (!user) throw Object.assign(new Error('用户不存在'), { status: 404 });
  if (!user.sessions?.some(session => session.id === sessionId && session.exp > Date.now())) {
    throw Object.assign(new Error('会话已失效，请重新登录'), { status: 401 });
  }

  /*
   * 验旧密码。
   *
   * 用本文件里 login 也在用的那个函数 —— 它要的是 (明文, salt, hash)，
   * 不是整个 user 对象。写错参数顺序的话会永远返回 false，
   * 表现成「密码明明对却提示旧密码不正确」。
   */
  const ok = await verifyPassword(oldPass, user.salt, user.hash);
  if (!ok) {
    throw Object.assign(new Error('旧密码不正确'), { status: 401 });
  }

  applyPassword(user, await hashPassword(newPass));
  /*
   * 重签的会话同样要带设备信息（与登录/注册一致）。
   * 之前忽略路由传入的 device，改密后当前会话的 ua/ip 为空：
   * 「在线设备」显示成未知设备，会话漂移校验也拿不到网络归属。
   */
  const issued = await issueToken(user, device);
  await saveUsers(list);
  return { user: publicUser(user), token: issued.token, evicted: issued.evicted };
}

async function setRoleUnlocked(userId, role) {
  if (!ASSIGNABLE_ROLES.includes(role)) {
    throw Object.assign(new Error('角色只能是 ' + ASSIGNABLE_ROLES.join(' / ')), { status: 400 });
  }
  const list = structuredClone(await loadUsers());
  const user = list.find(u => u.id === userId);
  if (!user) throw Object.assign(new Error('用户不存在'), { status: 404 });

  /*
   * 超级管理员的角色不可改。
   *
   * 放在「最后一个管理员」判断之前 —— 那条只拦降级最后一个，
   * 而超管是任何情况下都不能动，包括他自己也不能给自己降级
   * （否则一次手滑就把保护拆了）。
   */
  if (isSuperRaw(user)) {
    throw Object.assign(new Error('超级管理员的角色不可修改'), { status: 403 });
  }

  // 不允许把最后一个管理员降级，否则后台就没人能进了
  if (user.role === 'admin' && role !== 'admin') {
    const admins = list.filter(u => u.role === 'admin').length;
    if (admins <= 1) {
      throw Object.assign(new Error('至少要保留一个管理员'), { status: 409 });
    }
  }

  user.role = role;
  await saveUsers(list);
  return publicUser(user);
}

async function removeUserUnlocked(userId) {
  const list = structuredClone(await loadUsers());
  const user = list.find(u => u.id === userId);
  if (!user) throw Object.assign(new Error('用户不存在'), { status: 404 });

  /* 超管不可删 —— 它是保留账号，删了等于把最高权限的门拆了 */
  if (isSuperRaw(user)) {
    throw Object.assign(new Error('超级管理员不可删除'), { status: 403 });
  }

  if (user.role === 'admin' && list.filter(u => u.role === 'admin').length <= 1) {
    throw Object.assign(new Error('不能删除最后一个管理员'), { status: 409 });
  }
  await saveUsers(list.filter(u => u.id !== userId));
  return true;
}

/**
 * 注销并匿名化用户（保留成绩与提交记录，对接匿名账号）。
 *
 * 不删除用户记录：提交、考试成绩等通过 userId 关联，直接删会丢失成绩归属。
 * 改为就地脱敏：替换为不可登录的匿名账号、移除口令/TOTP/会话/个人资料，
 * 个人内容（草稿/笔记/收藏/对话/记忆/密钥）由隐私模块统一清理。
 */
async function anonymizeUserUnlocked(userId) {
  const list = structuredClone(await loadUsers());
  const user = list.find(u => u.id === userId);
  if (!user) throw Object.assign(new Error('用户不存在'), { status: 404 });
  if (isSuperRaw(user)) throw Object.assign(new Error('超级管理员不可注销'), { status: 403 });
  if (user.role === 'admin' && list.filter(u => u.role === 'admin').length <= 1) {
    throw Object.assign(new Error('不能注销最后一个管理员'), { status: 409 });
  }
  if (user.anonymized) return { user: publicUser(user), already: true };

  const taken = new Set(list.map(u => String(u.username || '').toLowerCase()));
  let anonymous = `deleted-${user.id}`;
  while (taken.has(anonymous.toLowerCase())) anonymous += '-x';
  const keepSignPublic = user.signKey?.public || '';
  const now = Date.now();
  /* 白名单重建：除保留字段外，其余 PII（邮箱、设备、偏好等）一律不保留 */
  const cleaned = {
    id: user.id,
    username: anonymous,
    nickname: '已注销用户',
    role: 'student',
    createdAt: user.createdAt || now,
    anonymized: true,
    anonymizedAt: now,
    sessions: [],
  };
  if (keepSignPublic) cleaned.signKey = { public: keepSignPublic };
  const index = list.findIndex(u => u.id === userId);
  list[index] = cleaned;
  await saveUsers(list);
  return { user: publicUser(cleaned), already: false };
}

export async function countUsers() {
  return (await loadUsers()).length;
}

/* ---------------- 会话令牌 ---------------- */

/**
 * 签发会话。
 *
 * 超过 `MAX_SESSIONS` 时踢掉**最早**的那个，并把「踢了几个」回给调用方 ——
 * 前端要提示「已从另一台设备下线」，否则用户只会看到自己突然被登出。
 *
 * @param {object} user
 * @param {{ua?:string, ip?:string}} [device]
 * @returns {Promise<{token:string, evicted:number}>}
 */
async function issueToken(user, device = {}, ttlMs = SESSION_TTL_MS) {
  const secret = await getSecret();
  const now = Date.now();

  /*
   * 设备标识。
   *
   * UA 全文可能几百字符，截断到 120 够辨认（Chrome/Win、Safari/iOS…）。
   * IP 只存前两段 —— 完整 IP 是隐私数据，而「同城/不同城」这个判断
   * 用前两段就够。
   */
  const ua = String(device.ua || '').slice(0, 120);
  const rawIp = String(device.ip || '');
  const ip = maskIp(rawIp);
  const scope = ipScope(rawIp);

  const session = {
    id: randomBytes(24).toString('base64url'),
    exp: now + ttlMs,
    remember: ttlMs > SESSION_TTL_MS,
    at: now,
    ua,
    ip,
    scope,
  };

  const live = (user.sessions || []).filter(existing => existing.exp > now);
  /* 保留最近 MAX_SESSIONS-1 个，加上新的正好是上限 */
  const kept = live.slice(-(MAX_SESSIONS - 1));
  const evicted = Math.max(0, live.length - kept.length);

  user.sessions = [...kept, session];

  const payload = Buffer.from(JSON.stringify({ uid: user.id, sid: session.id, exp: session.exp }))
    .toString('base64url');
  const mac = createHmac('sha256', secret).update(payload).digest('base64url');

  return { token: payload + '.' + mac, evicted };
}

/**
 * 某人的在线会话列表。
 *
 * 给学生看「我有哪些设备在线」，也用来解释「为什么我被登出了」。
 *
 * 不给完整 sessionId：那等于把别人的会话令牌交出去。给前 8 位够辨认，
 * 踢人时用这个短标识去匹配完整 id。
 *
 * @param {string} userId
 * @param {string} [currentSessionId] 当前这次请求的会话，标记成「本机」
 */
export async function listSessions(userId, currentSessionId = '') {
  const list = await loadUsers();
  const user = list.find(u => u.id === userId);
  if (!user) return [];

  const now = Date.now();

  return (user.sessions || [])
    .filter(s => s.exp > now)
    .sort((a, b) => (b.at || 0) - (a.at || 0))
    .map(s => ({
      /* 短标识，踢人时按它匹配 */
      id: String(s.id).slice(0, 8),
      at: s.at || 0,
      exp: s.exp,
      ua: s.ua || '',
      ip: s.ip || '',
      current: s.id === currentSessionId,
    }));
}

/**
 * 按短标识踢掉一个会话。
 *
 * @param {string} userId
 * @param {string} shortId 前 8 位
 * @param {string} [keepSessionId] 不允许踢自己当前这次（否则等于直接登出）
 */
export async function kickSession(userId, shortId, keepSessionId = '') {
  return userWrites.run(async () => {
    const list = structuredClone(await loadUsers());
    const user = list.find(u => u.id === userId);
    if (!user) throw Object.assign(new Error('用户不存在'), { status: 404 });

    const target = (user.sessions || []).find(s => String(s.id).startsWith(String(shortId)));
    if (!target) throw Object.assign(new Error('这个会话已经失效'), { status: 404 });

    if (target.id === keepSessionId) {
      throw Object.assign(new Error('不能用这个功能把自己登出，请用「退出登录」'), { status: 400 });
    }

    user.sessions = (user.sessions || []).filter(s => s.id !== target.id);
    await saveUsers(list);
    return true;
  });
}

export async function revokeSession(userId, sessionId) {
  await userWrites.run(async () => {
    const list = structuredClone(await loadUsers());
    const user = list.find(u => u.id === userId);
    if (!user?.sessions?.some(session => session.id === sessionId)) return;
    user.sessions = user.sessions.filter(session => session.id !== sessionId);
    await saveUsers(list);
  });
}

/**
 * 校验令牌，返回用户对象或 null。
 * 签名不对、过期、用户已被删除，都返回 null——调用方只需判断"有没有登录"。
 */
export async function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const dot = token.lastIndexOf('.');
  if (dot <= 0) return null;

  const payload = token.slice(0, dot);
  const mac = token.slice(dot + 1);

  const secret = await getSecret();
  const expect = createHmac('sha256', secret).update(payload).digest('base64url');
  const a = Buffer.from(mac);
  const b = Buffer.from(expect);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  let data;
  try {
    data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!data?.uid || !data.sid || Date.now() >= data.exp) return null;

  const list = await loadUsers();
  const user = list.find(u => u.id === data.uid);
  if (user?.passwordResetByAdmin) return null;
  const session = user?.sessions?.find(item => item.id === data.sid && item.exp === data.exp);
  if (!session) return null;
  return { user: publicUser(user), sessionId: data.sid, session };
}

/** 从 Cookie 头里取 token。 */
export function tokenFromCookie(header) {
  if (!header) return null;
  for (const part of String(header).split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === 'pyexam_session') {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

/**
 * 从 Authorization 头取 token。
 *
 * 为什么还需要这条路：HTTPS + 自签证书时，若浏览器是通过「继续前往」跳过
 * 证书错误的，该页面会被视为非安全上下文，带 Secure 的 Cookie 会被直接丢弃 ——
 * 表现为登录接口 200、但下一次请求就是 401，界面反复退回登录页。
 * 令牌放在 sessionStorage 再走请求头，不受这条限制。
 */
export function tokenFromHeader(header) {
  const text = String(header || '').trim();
  // 手工切分而非正则，避免长空白串触发回溯。
  const sep = text.search(/[ \t]/);
  if (sep < 0 || text.slice(0, sep).toLowerCase() !== 'bearer') return null;
  const token = text.slice(sep).trim();
  return token || null;
}

/**
 * 校验指定用户的登录密码。
 *
 * 管理后台的危险操作（删用户、改安全策略、恢复备份等）要求管理员重输密码，
 * 这里复用登录时的 scrypt 校验；找不到用户、未设密码或密码为空都返回 false。
 */
export async function verifyUserPassword(userId, password) {
  if (typeof password !== 'string' || !password) return false;
  const list = await loadUsers();
  const user = list.find(u => u.id === userId);
  if (!user || !user.salt || !user.hash) return false;
  return verifyPassword(password, user.salt, user.hash);
}

/* ---------------- 超级管理员 TOTP 双因子 ---------------- */

/**
 * 查询当前账号 TOTP 状态（仅超级管理员可开启）。
 */
export async function getTotpStatus(userId) {
  const list = await loadUsers();
  const user = list.find(u => u.id === userId);
  if (!user) throw Object.assign(new Error('用户不存在'), { status: 404 });
  const superAdmin = isSuperRaw(user);
  const totp = user.totp || {};
  return {
    superAdmin,
    enabled: !!totp.enabled,
    pending: !!totp.pending && !totp.enabled,
    recoveryRemaining: Array.isArray(totp.recovery) ? totp.recovery.length : 0,
    enabledAt: totp.enabledAt || 0,
  };
}

/** 生成新的待绑定 TOTP 密钥（返回密钥与 otpauth 链接，供二维码/手动录入）。 */
export async function beginTotpSetup(userId) {
  return userWrites.run(async () => {
    const list = structuredClone(await loadUsers());
    const user = list.find(u => u.id === userId);
    if (!user) throw Object.assign(new Error('用户不存在'), { status: 404 });
    if (!isSuperRaw(user)) throw Object.assign(new Error('两步验证仅对超级管理员开放'), { status: 403 });
    if (user.totp?.enabled) throw Object.assign(new Error('已开启两步验证，请先关闭后再重新绑定'), { status: 409 });
    const secret = generateTotpSecret();
    user.totp = { ...(user.totp || {}), pending: sealText(secret), pendingAt: Date.now() };
    await saveUsers(list);
    return {
      secret,
      uri: otpauthUri(secret, user.username),
      issuer: 'Code Judge',
      account: user.username,
      digits: 6,
      period: 30,
    };
  });
}

/** 用待绑定密钥验证一次动态码后正式启用，返回一次性恢复码明文（仅此一次）。 */
export async function enableTotp(userId, code) {
  return userWrites.run(async () => {
    const list = structuredClone(await loadUsers());
    const user = list.find(u => u.id === userId);
    if (!user) throw Object.assign(new Error('用户不存在'), { status: 404 });
    if (!isSuperRaw(user)) throw Object.assign(new Error('两步验证仅对超级管理员开放'), { status: 403 });
    if (user.totp?.enabled) throw Object.assign(new Error('两步验证已开启'), { status: 409 });
    const pending = user.totp?.pending ? openText(user.totp.pending) : '';
    if (!pending) throw Object.assign(new Error('请先生成绑定密钥'), { status: 400 });
    if (!verifyTotp(pending, code)) {
      throw Object.assign(new Error('验证码不正确，请检查手机时间后重试'), { status: 400, code: 'TOTP_INVALID' });
    }
    const recoveryCodes = generateRecoveryCodes(8);
    user.totp = {
      enabled: true,
      secret: sealText(pending),
      recovery: recoveryCodes.map(hashRecoveryCode),
      enabledAt: Date.now(),
      updatedAt: Date.now(),
    };
    await saveUsers(list);
    return { enabled: true, recoveryCodes, recoveryRemaining: recoveryCodes.length };
  });
}

/** 关闭两步验证：必须提供当前动态码或一次性恢复码（允许超级管理员自助关闭）。 */
export async function disableTotp(userId, { code = '', recoveryCode = '' } = {}) {
  return userWrites.run(async () => {
    const list = structuredClone(await loadUsers());
    const user = list.find(u => u.id === userId);
    if (!user) throw Object.assign(new Error('用户不存在'), { status: 404 });
    if (!isSuperRaw(user)) throw Object.assign(new Error('两步验证仅对超级管理员开放'), { status: 403 });
    if (!user.totp?.enabled) return { enabled: false };
    const secret = openText(user.totp.secret || '');
    let ok = verifyTotp(secret, code);
    if (!ok && normalizeRecoveryCode(recoveryCode)) {
      const h = hashRecoveryCode(recoveryCode);
      const listCodes = Array.isArray(user.totp.recovery) ? user.totp.recovery : [];
      const idx = listCodes.indexOf(h);
      if (idx >= 0) {
        ok = true;
        listCodes.splice(idx, 1);
        user.totp.recovery = listCodes;
      }
    }
    if (!ok) throw Object.assign(new Error('验证码或恢复码不正确，无法关闭两步验证'), { status: 400, code: 'TOTP_INVALID' });
    delete user.totp;
    await saveUsers(list);
    return { enabled: false };
  });
}

export { SESSION_TTL_MS, REMEMBER_TTL_MS, MIN_PASSWORD };
export const COOKIE_NAME = 'pyexam_session';

// 账号写入串行执行，调用方无需自行加锁。
export const ensureBuiltinAdmin = (...args) => userWrites.run(() => ensureBuiltinAdminUnlocked(...args));
export const register = (...args) => userWrites.run(() => registerUnlocked(...args));
export const updateNickname = (...args) => userWrites.run(() => updateNicknameUnlocked(...args));
export const backfillNicknames = (...args) => userWrites.run(() => backfillNicknamesUnlocked(...args));
export const setPassword = (...args) => userWrites.run(() => setPasswordUnlocked(...args));
export const resetPassword = (...args) => userWrites.run(() => resetPasswordUnlocked(...args));
export const changePassword = (...args) => userWrites.run(() => changePasswordUnlocked(...args));
export const setRole = (...args) => userWrites.run(() => setRoleUnlocked(...args));
export const removeUser = (...args) => userWrites.run(() => removeUserUnlocked(...args));
export const anonymizeUser = (...args) => userWrites.run(() => anonymizeUserUnlocked(...args));

/**
 * 给没有签名密钥的用户补一对。
 *
 * 老数据升级：这个功能上线之前注册的用户没有 `signKey` 字段。
 * 启动时跑一次，缺失的补上（公钥明文 + 私钥加密存盘）——
 * 不补的话这些人的提交永远签不了名、也验不了。
 */
async function ensureUserKeysUnlocked() {
  const list = structuredClone(await loadUsers());
  let dirty = false;

  for (const u of list) {
    if (u.signKey?.public && u.signKey?.private) continue;

    const keyPair = generateUserKeyPair();
    u.signKey = {
      public: keyPair.publicKey,
      private: sealPrivateKey(keyPair.privateKey),
    };
    dirty = true;
  }

  if (dirty) await saveUsers(list);
  return list.length;
}

export const ensureUserKeys = (...args) => userWrites.run(() => ensureUserKeysUnlocked(...args));
