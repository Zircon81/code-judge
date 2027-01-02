/**
 * 操作审计。
 *
 * 后台有一批不可逆的动作：删用户、删考试、改角色、重置密码、编辑题目。
 * 这些操作以前没有任何痕迹 —— 出了事只能靠回忆「谁在什么时候动过」，
 * 而多人共用一个管理员账号时连这个都做不到。
 *
 * 记什么、不记什么：
 *   ✓ 所有**写**操作（增删改），含失败的那次
 *   ✗ 读操作（看列表、看成绩）—— 记了会把文件填满，且没有追溯价值
 *
 * 失败也要记。「有人试图删掉最后一个管理员但被拦下」和
 * 「没人试过」是两件不同的事，前者值得看一眼。
 */
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGate } from './gate.js';
import { chainHash } from './seal.js';
import { mine, verifyPow, POW_BITS } from './pow.js';
import { redactText } from './redact.js';
import { sealText, openText } from './vault.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
import { DATA_DIR } from './config.js';

const AUDIT_FILE = path.join(DATA_DIR, 'audit.json');

/**
 * 哈希链的算法标记。
 *
 * 链从「纯 sha256」升级到「HMAC-SHA256（密钥参与）」后，
 * 老记录（没有 alg 字段）按旧算法算的哈希会对不上新算法。
 * 所以校验时只看带这个标记的新记录，老记录当作 legacy 跳过 ——
 * 不能因为历史记录用的旧算法就判定「被篡改」。
 */
const CHAIN_ALG = 'hmac-sha256-v1';

/**
 * 保留最近多少条。
 *
 * 一次期末考期间大概几十到几百条写操作，2000 条够看一学期；
 * 再多的话文件会到几百 KB，而超出这个时间跨度的记录基本不会有人翻。
 */
const KEEP = 2000;

/** 单条 detail 的字符上限：别人的报错文本可能很长，截断避免一条撑爆文件。 */
const MAX_DETAIL = 500;

/* 读-改-写必须串行，否则两个人同时操作会丢记录 */
const gate = createGate(1);

async function readAll() {
  try {
    const raw = await readFile(AUDIT_FILE, 'utf8');
    const data = JSON.parse(raw);
    if (!Array.isArray(data)) throw new Error('审计记录格式异常');
    return data;
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw new Error('无法读取审计记录，请检查日志文件', {cause:err});
  }
}

async function writeAll(list) {
  await mkdir(DATA_DIR, { recursive: true });
  const tmp = AUDIT_FILE + '.tmp';
  await writeFile(tmp, JSON.stringify(list, null, 2), 'utf8');
  await rename(tmp, AUDIT_FILE);
}

/**
 * 记一条。
 *
 * **不抛错**：审计写失败不该让业务操作失败。
 * 删用户成功了、但日志没写进去，用户已经被删了 ——
 * 这时抛错只会让前端显示「删除失败」，而后台其实已经删了，更混乱。
 * 所以吞掉异常，只在控制台留一行。
 *
 * @param {object} entry
 * @param {{id?:string,name?:string}} entry.actor 操作人
 * @param {string} entry.action 形如 `user.delete`
 * @param {string} [entry.target] 操作对象（用户名、题号、考试名）
 * @param {string} [entry.detail] 补充说明（改动前后的值）
 * @param {boolean} [entry.ok] 是否成功
 * @param {string} [entry.ip]
 */
export async function record({
  actor = {},
  action = '',
  target = '',
  detail = '',
  ok = true,
  ip = '',
} = {}) {
  if (!action) return null;

  const plainDetail = redactText(String(detail || '')).slice(0, MAX_DETAIL);
  const plainIp = String(ip || '').slice(0, 60);
  const entry = {
    id: 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    ts: Date.now(),
    actorId: String(actor.id || ''),
    actorName: String(actor.name || ''),
    action,
    target: redactText(String(target || '')).slice(0, 120),
    /*
     * 详情与来源 IP 属于敏感内容，落盘前用 vault 密钥加密（enc:v1:…）。
     * 读取时在 list() 里统一解密；哈希链不覆盖这两个字段，不影响链校验。
     */
    detail: plainDetail ? sealText(plainDetail) : '',
    ok: ok !== false,
    ip: plainIp ? sealText(plainIp) : '',
  };

  try {
    await gate.run(async () => {
      const list = await readAll();

      /*
       * 哈希链：本条记录带上一条的哈希，再对自己的内容取哈希。
       *
       * 这是区块链里真正对这个场景有用的那部分 —— 不是共识、不是分布式，
       * 而是「改了任意一条，它后面所有记录的哈希都对不上」。
       * 想掩盖一次删除操作，就得把之后几千条全部重算，
       * 而重算本身又要改文件 mtime、又要重新算整条链，成本高得多。
       *
       * 注意列表是「新的在前」（unshift），所以上一条是 list[0]。
       */
      entry.prev = list[0]?.hash || '';
      entry.alg = CHAIN_ALG;
      entry.hash = chainHash(entry.prev, entry);

      /*
       * 在内容哈希上挖工作量证明。
       *
       * HMAC 链挡「没密钥的人」，PoW 挡「有密钥的人重算整条链」——
       * 每条记录都要重新挖 nonce，几千条加起来是一笔算力开销。
       * 难度 16 位，正常写入只多几毫秒。
       */
      const pow = mine(entry.hash, POW_BITS);
      entry.powNonce = pow.nonce;
      entry.powBits = POW_BITS;

      list.unshift(entry);            // 新的在前，列表天然按时间倒序
      if (list.length > KEEP) list.length = KEEP;
      await writeAll(list);
    });
  } catch (err) {
    console.error('[audit] 写入失败：', err.message);
    return null;
  }

  /* 返回值保持明文语义（含脱敏后的详情），磁盘上是密文 */
  return { ...entry, detail: plainDetail, ip: plainIp };
}

/**
 * 校验整条哈希链。
 *
 * 从最旧的一条（数组末尾）往回走，逐条重算哈希。
 * 老数据（加链之前写的）没有 hash 字段，跳过并计数 ——
 * 不能因为历史记录缺字段就判定「被篡改」。
 *
 * @returns {{ok:boolean, total:number, verified:number, legacy:number, brokenAt:object|null}}
 */
export async function verifyChain() {
  const all = await readAll();

  let verified = 0;
  let legacy = 0;
  /* 数组是新的在前，从末尾往前 = 从旧到新 */
  // 日志达到保留上限后，最旧条目的前驱可能已轮出。该条目自身仍须通过 HMAC 和 PoW 校验。
  const oldest = all.at(-1);
  const rotated = all.length > 0 && oldest.alg === CHAIN_ALG && !!oldest.prev;
  let prev = rotated ? oldest.prev : '';

  for (let i = all.length - 1; i >= 0; i--) {
    const e = all[i];

    /*
     * 没哈希的（加链之前写的）或没带当前算法标记的（旧算法写的），
     * 一律当 legacy 跳过 —— 旧记录对新算法永远「对不上」，
     * 把它们算成篡改会误报。
     */
    if (!e.hash || e.alg !== CHAIN_ALG) { legacy += 1; continue; }

    /* 这条记录声明的 prev 应该等于上一条真实算出来的 hash */
    if (String(e.prev || '') !== prev) {
      return { ok: false, total: all.length, verified, legacy, brokenAt: e };
    }

    const expect = chainHash(e.prev, e);
    if (expect !== e.hash) {
      return { ok: false, total: all.length, verified, legacy, brokenAt: e };
    }

    /*
     * 有 powNonce 的新记录，还要验工作量证明 ——
     * nonce 必须真的让 `sha256(hash + nonce)` 满足难度。
     * 没有 powNonce 的老记录跳过（它们写于 PoW 上线之前）。
     */
    if (e.powNonce != null && !verifyPow(e.hash, e.powNonce, e.powBits || POW_BITS)) {
      return { ok: false, total: all.length, verified, legacy, brokenAt: e };
    }

    prev = e.hash;
    verified += 1;
  }

  return { ok: true, total: all.length, verified, legacy, rotated, brokenAt: null };
}

/**
 * 读一批。
 *
 * @param {{limit?:number|null, offset?:number, action?:string, actor?:string, ok?:boolean, since?:number, until?:number}} [opts] 仅内部导出使用 null 读取全部匹配项。
 */
export async function list({ limit = 100, offset = 0, action = '', actor = '', ok = null, since, until } = {}) {
  const all = await readAll();

  let out = all;
  if (action) out = out.filter(e => e.action === action);
  if (actor) {
    const q = actor.toLowerCase();
    out = out.filter(e => (e.actorName || '').toLowerCase().includes(q)
      || (e.actorId || '').toLowerCase().includes(q)
      || (e.target || '').toLowerCase().includes(q));
  }
  if (since != null) out = out.filter(e => e.ts >= since);
  if (until != null) out = out.filter(e => e.ts < until);
  const failed = out.filter(e => !e.ok).length;
  const count = out.length;
  const start = Math.max(0, Math.trunc(Number(offset)) || 0);
  if (ok === true || ok === false) out = out.filter(e => e.ok === ok);

  /* 行数据输出前解密详情与 IP；老记录若仍是明文，openText 原样返回 */
  const rows = out.slice(start, start + Math.max(1, Math.min(500, Number(limit) || 100)));
  return {
    total: all.length,
    matched: out.length, count, failed,
    rows: limit === null
      ? out.map(item => ({ ...item, detail: item.detail ? openText(item.detail) : '', ip: item.ip ? openText(item.ip) : '' }))
      : rows.map(item => ({ ...item, detail: item.detail ? openText(item.detail) : '', ip: item.ip ? openText(item.ip) : '' })),
  };
}

/**
 * 密钥轮换后重算整条哈希链（使用当前 vault 派生密钥）并重新挖 PoW。
 * 只允许在停服维护脚本中调用；会保留记录顺序与内容。
 */
export async function rechain() {
  return gate.run(async () => {
    const list = await readAll();
    let prev = '';
    let count = 0;
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const e = list[i];
      if (!e || typeof e !== 'object') continue;
      e.prev = prev;
      e.alg = CHAIN_ALG;
      e.hash = chainHash(prev, e);
      const pow = mine(e.hash, POW_BITS);
      e.powNonce = pow.nonce;
      e.powBits = POW_BITS;
      prev = e.hash;
      count += 1;
    }
    await writeAll(list);
    return count;
  });
}

/**
 * 按留存天数裁剪过期审计（自动留存策略调用）。
 * 只移除数组尾部（较旧）的记录，保留记录的哈希链关系；
 * verifyChain 会把剩余最旧一条视为轮转锚点（其前驱已按策略移除）。
 */
export async function pruneOlderThan(cutoffTs) {
  const cut = Number(cutoffTs);
  if (!Number.isFinite(cut)) return 0;
  return gate.run(async () => {
    const all = await readAll();
    const kept = all.filter(e => (Number(e?.ts) || 0) >= cut);
    const removed = all.length - kept.length;
    if (removed > 0) await writeAll(kept);
    return removed;
  });
}

/** 用过的 action 列表，给前端做筛选项。 */
export async function actions() {
  const all = await readAll();
  return [...new Set(all.map(e => e.action))].sort();
}
