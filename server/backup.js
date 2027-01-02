/**
 * 数据备份与整站恢复。
 *
 * 区分两种产物：
 *
 *   日常导出（daily） 仅用户数据。文件小，用于「换机器时把学生数据带走」，
 *                     不含题库、参考解与任何密钥。
 *   整站快照（full）  含题库、参考解、提交、考试、班级、作业与全部用户数据，
 *                     足以在空目录重建一台等价的服务。
 *
 * 两种产物都不包含密钥文件本身。快照里只记录各密钥的**指纹**
 * （sha256 前 16 位），恢复时用来判断「当前目录里的密钥是否就是备份时的那套」。
 * 密钥需要单独保管，随备份一起传输等同于把它挪到更难控制的位置。
 *
 * 恢复必须停服执行：内存缓存、SQLite 连接、审计写锁都假定数据目录只被一个进程持有。
 * 停服检查由调用方（tools/restore-backup.js）负责。
 */
import {
  readFile, writeFile, mkdir, rename, readdir, stat, copyFile, rm,
} from 'node:fs/promises';
import {
  createHash, createHmac, createCipheriv, createDecipheriv, randomBytes, timingSafeEqual,
} from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exportNotesSealed } from './notes.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
import { BACKUP, DATA_DIR } from './config.js';
import { deriveKey, deriveKeyCandidates } from './vault.js';

/** 备份加密容器格式标识（静态备份加密：AES-256-GCM，密钥由 vault 主密钥 HKDF 派生）。 */
export const ENCRYPTED_FORMAT = 'code-judge-backup-enc-v1';

/**
 * 格式标识。
 *
 * 前缀与项目名一致（`code-judge`）。旧前缀 `pyexam-` 是早期单文件版本
 * 留下的名字，与现在的项目名和包名都不再对应，导出文件打开后一眼看不出
 * 是哪个系统产生的。
 *
 * 版本号保留：格式变更时递增，恢复端据此判断能否读取本文件。
 */
export const SNAPSHOT_FORMAT = 'code-judge-snapshot-v2';

export const DAILY_FORMAT = 'code-judge-daily-v1';

/**
 * 可读取的格式白名单。
 *
 * 含旧前缀的两个标识 —— 用 `pyexam-` 导出的备份必须仍能恢复。
 * 改前缀只是命名规范化，数据结构和语义都没有变化，没有理由让
 * 升级前导出的文件作废。
 */
const KNOWN_FORMATS = new Set([
  SNAPSHOT_FORMAT,
  DAILY_FORMAT,
  'pyexam-snapshot-v2',
  'pyexam-backup-v1',
]);

/**
 * 整站快照纳入的数据文件。
 *
 * 顺序即恢复时的写入顺序：账号与题库先落地，其余引用它们的记录随后。
 */
const FULL_FILES = [
  'users.json',
  'questions.json',
  'solutions.json',
  'classes.json',
  'assignments.json',
  'exams.json',
  'papers.json',
  'drafts.json',
  'notes.json',
  'knowledge.json',
  'knowledge-seeds.json',
  'ai-chats.json',
  'ai-workspace.json',
  'ai-memory.json',
  'offline-sync.json',
  'ai-usage.json',
  'ai-activity.json',
  'ai-eval-batches.json',
  'favorites.json',
  'notify-prefs.json',
  'user-settings.json',
  'campus-location.json',
  'reviews.json',
  'ai-config.json',
  'ai-user-keys.json',
  'audit.json',
  'access.json',
  'reminders.json',
  'perf.json',
  'difficulty-calibration.json',
  'manifest.json',
];

/** 日常导出纳入的文件：用户数据，不含基准数据。 */
const DAILY_FILES = [
  'users.json',
  'classes.json',
  'assignments.json',
  'exams.json',
  'papers.json',
  'drafts.json',
  'notes.json',
  'knowledge.json',
  'ai-chats.json',
  'ai-workspace.json',
  'ai-memory.json',
  'offline-sync.json',
  'ai-usage.json',
  'ai-activity.json',
  'ai-eval-batches.json',
  'favorites.json',
  'notify-prefs.json',
  'user-settings.json',
  'campus-location.json',
  'reviews.json',
  'ai-user-keys.json',
  'audit.json',
  'access.json',
  'reminders.json',
];

/**
 * 需要单独保管的密钥文件。
 *
 * `required` 表示「缺失后已加密数据不可恢复」：vault.key 保护源码与签名私钥，
 * pepper.key 保护口令校验。RSA 与会话密钥只影响当前登录态，重签即可。
 */
const SECRETS = [
  { file: 'vault.key', label: 'vault 主密钥（源码与签名私钥）', required: true },
  { file: 'pepper.key', label: '口令 pepper', required: true },
  { file: 'seal-key.json', label: '信封加密 RSA 密钥对', required: false },
  { file: 'session.key', label: '会话令牌签名密钥', required: false },
];

/** 单个文件的 sha256（完整 64 位，用于完整性校验）。 */
function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

/* ---------------- 备份签名与静态加密 ---------------- */

/** 签名覆盖的规范内容：格式、模式、导出时间、逐文件校验和与密钥指纹。 */
function signPayload(meta = {}) {
  const pairs = obj => Object.keys(obj || {}).sort().map(k => [k, obj[k]]);
  return JSON.stringify({
    format: meta.format || '',
    mode: meta.mode || '',
    exportedAt: meta.exportedAt || 0,
    checksums: pairs(meta.checksums),
    keyFingerprints: pairs(meta.keyFingerprints),
  });
}

/** 用 vault 派生的备份签名密钥给快照加 HMAC-SHA256（幂等：重复调用会重算）。 */
export function signSnapshot(snapshot) {
  const key = deriveKey('backup-sig');
  if (!key || !snapshot?._meta) return snapshot;
  snapshot._meta.signature = {
    alg: 'HMAC-SHA256',
    scope: 'backup-sig',
    value: createHmac('sha256', key).update(signPayload(snapshot._meta)).digest('hex'),
  };
  return snapshot;
}

/** 校验快照签名。返回值：true 通过 / false 不匹配 / null 无签名或缺少密钥。 */
export function verifySnapshotSignature(snapshot) {
  const sig = snapshot?._meta?.signature;
  const keys = deriveKeyCandidates('backup-sig');
  if (!sig?.value || !keys.length) return null;
  const payload = signPayload(snapshot._meta);
  const a = Buffer.from(String(sig.value), 'hex');
  for (const key of keys) {
    const expect = createHmac('sha256', key).update(payload).digest('hex');
    const b = Buffer.from(expect, 'hex');
    if (a.length === b.length && timingSafeEqual(a, b)) return true;
  }
  return false;
}

/**
 * 把快照整体加密成可落盘/传输的容器。
 *
 * 明文备份里包含全部用户数据、提交与考试答案，落到磁盘或云盘就等于裸奔。
 * 这里用 AES-256-GCM 整包加密，密钥由 vault.key 经 HKDF 派生（scope 隔离），
 * 丢失 vault.key 将无法解密 —— 与源码加密同一套密钥托管边界。
 * 缺少 vault 密钥时原样返回（仅非严格降级模式）。
 */
export function encryptSnapshot(snapshot) {
  const key = deriveKey('backup-enc');
  if (!key) return snapshot;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(ENCRYPTED_FORMAT));
  const ct = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(snapshot), 'utf8')), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    _meta: {
      format: ENCRYPTED_FORMAT,
      alg: 'AES-256-GCM',
      kdf: 'HKDF-SHA256',
      encryptedAt: Date.now(),
      note: '整包加密的备份，恢复时需本机 data/vault.key 与备份时一致。',
    },
    sealed: {
      iv: iv.toString('base64'),
      ct: Buffer.concat([ct, tag]).toString('base64'),
    },
  };
}

/** 解开加密备份容器；传入普通快照则原样返回。密钥缺失/不匹配时抛错。 */
export function unwrapSnapshot(value) {
  if (!value || typeof value !== 'object') return value;
  if (value._meta?.format !== ENCRYPTED_FORMAT) return value;
  if (!value.sealed?.iv || !value.sealed?.ct) {
    throw new Error('加密备份容器缺少密文字段');
  }
  const keys = deriveKeyCandidates('backup-enc');
  if (!keys.length) throw new Error('这是加密备份，需要与备份时一致的 vault.key 才能解开');
  const raw = Buffer.from(String(value.sealed.ct), 'base64');
  if (raw.length <= 16) throw new Error('加密备份密文长度异常');
  for (const key of keys) {
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(String(value.sealed.iv), 'base64'));
      decipher.setAAD(Buffer.from(ENCRYPTED_FORMAT));
      decipher.setAuthTag(raw.subarray(raw.length - 16));
      const text = Buffer.concat([decipher.update(raw.subarray(0, raw.length - 16)), decipher.final()]).toString('utf8');
      return JSON.parse(text);
    } catch { /* 尝试上一把密钥 */ }
  }
  throw new Error('无法解开加密备份：密钥不匹配或密文已损坏');
}

/** 密钥指纹：sha256 前 16 位。足够判断是否为同一份密钥，又不泄露密钥本身。 */
function fingerprint(buf) {
  return createHash('sha256').update(buf).digest('hex').slice(0, 16);
}

/** 读密钥文件并算指纹；不存在时返回空串。 */
async function fingerprintFile(name) {
  try {
    return fingerprint(await readFile(path.join(DATA_DIR, name)));
  } catch {
    return '';
  }
}

/**
 * 统计各文件的记录条数，写入快照元信息。
 *
 * 恢复后据此核对「恢复出来的数据是否和备份时规模一致」。
 * 解析失败的文件按 -1 记，表示无法统计但不影响备份本身。
 */
function countRecords(name, raw) {
  try {
    const data = JSON.parse(raw);
    if (Array.isArray(data)) return data.length;
    if (data && typeof data === 'object') {
      /* 考试按场次、作业按份数统计；其余对象型文件按顶层键数 */
      if (name === 'exams.json') return Object.keys(data).length;
      return Object.keys(data).length;
    }
    return 0;
  } catch {
    return -1;
  }
}

/**
 * 生成快照。
 *
 * @param {'daily'|'full'} mode
 * @param {{ exportSubmissions?: () => Promise<string> }} deps
 *        提交记录的导出函数。提交可能存于 SQLite，需由调用方提供统一导出入口。
 * @returns {Promise<object>} 可直接 JSON 序列化的快照对象
 */
export async function buildSnapshot(mode = 'daily', deps = {}, opts = {}) {
  const full = mode === 'full';
  const format = full ? SNAPSHOT_FORMAT : DAILY_FORMAT;
  const wanted = full ? FULL_FILES : DAILY_FILES;
  /* 增量：传入上一次 full 快照，未变化的文件只记引用（不重复存内容） */
  const base = opts.base || null;

  const files = {};
  const checksums = {};
  const counts = {};

  for (const name of wanted) {
    try {
      const raw = name==='notes.json'?await exportNotesSealed():await readFile(path.join(DATA_DIR, name), 'utf8');
      const cs = sha256(Buffer.from(raw, 'utf8'));
      checksums[name] = cs;
      counts[name] = countRecords(name, raw);
      files[name] = (base && typeof base.files?.[name] === 'string'
        && sha256(Buffer.from(base.files[name], 'utf8')) === cs)
        ? { _ref: true }
        : raw;
    } catch (error) {
      if(name==='notes.json')throw error;
      /* 文件不存在是正常情况（例如从未建过班级）；不记为错误。
         只有『存在但读不了』才值得报错，而这种情形在备份阶段无法区分，
         留待恢复阶段的完整性校验暴露。 */
    }
  }

  /* 提交记录统一从导出入口取：可能来自 SQLite，也可能来自 JSON */
  if (typeof deps.exportSubmissions === 'function') {
    try {
      const raw = await deps.exportSubmissions();
      const cs = sha256(Buffer.from(raw, 'utf8'));
      checksums['submissions.json'] = cs;
      counts['submissions.json'] = countRecords('submissions.json', raw);
      files['submissions.json'] = (base && typeof base.files?.['submissions.json'] === 'string'
        && sha256(Buffer.from(base.files['submissions.json'], 'utf8')) === cs)
        ? { _ref: true }
        : raw;
    } catch { /* 导出失败不阻断其余文件 */ }
  }

  const keyFingerprints = {};
  const keyPresent = {};
  for (const s of SECRETS) {
    const fp = await fingerprintFile(s.file);
    keyFingerprints[s.file] = fp;
    keyPresent[s.file] = !!fp;
  }

  return signSnapshot({
    _meta: {
      format,
      mode: full ? 'full' : 'daily',
      exportedAt: Date.now(),
      exportedAtText: new Date().toLocaleString(),
      fileCount: Object.keys(files).length,
      counts,
      checksums,
      keyFingerprints,
      /**
       * 必须单独保管、不随快照传输的密钥。
       *
       * 恢复前的校验会比对指纹：当前目录里的密钥与备份记录不一致时，
       * 已加密的源码将无法解开，需要先补齐正确的密钥文件。
       */
      secrets: SECRETS.map(s => ({
        file: s.file,
        label: s.label,
        required: s.required,
        fingerprint: keyFingerprints[s.file],
        present: keyPresent[s.file],
      })),
      note: full
        ? '整站快照。恢复需停服，先补齐 vault.key 与 pepper.key，'
          + '再用 tools/restore-backup.js 执行；恢复前会自动备份现有数据。'
        : '日常导出，仅含用户数据，不含题库与参考解。'
          + '完整重建请使用「整站快照」。',
      /* 增量快照：未变化文件在 files 里是 { _ref: true }，恢复时必须连同 base 一起提供 */
      incremental: !!base,
      base: base ? { exportedAt: base._meta?.exportedAt, format: base._meta?.format } : null,
    },
    files,
  });
}

/**
 * 校验快照。
 *
 * 三项检查：
 *   1. 格式版本是否可读
 *   2. 每个文件的 sha256 是否与记录一致（检测传输损坏与手工修改）
 *   3. 当前目录的密钥指纹是否与备份记录一致（检测密钥不配套）
 *
 * 不写盘，可在服务运行期间调用。
 *
 * @param {object} snapshot
 * @returns {Promise<object>} 逐项检查结果
 */
export async function verifySnapshot(input) {
  let snapshot = input;
  try {
    snapshot = unwrapSnapshot(input);
  } catch (err) {
    return {
      ok: false, format: ENCRYPTED_FORMAT, formatOk: false, mode: 'encrypted', exportedAt: 0,
      fileCount: 0, counts: {}, fileChecks: [], keyChecks: [], missing: [],
      problems: [err.message], warnings: [], signature: { present: false, valid: false },
    };
  }
  const meta = snapshot?._meta || {};
  const files = snapshot?.files || {};

  const problems = [];
  const warnings = [];

  /* 1. 格式 */
  const format = String(meta.format || '');
  const formatOk = KNOWN_FORMATS.has(format);
  if (!formatOk) {
    problems.push(
      format
        ? `无法识别的备份格式：${format}`
        : '备份缺少格式标识，可能不是本系统导出的文件',
    );
  }

  /* 2. 完整性 */
  const checksums = meta.checksums || {};
  const fileChecks = [];
  let badFiles = 0;

  for (const [name, raw] of Object.entries(files)) {
    /* 增量快照里 _ref 文件的内容在基线（base）里，这里只确认有引用标记、不校验内容 */
    if (raw && typeof raw === 'object' && raw._ref) {
      fileChecks.push({ name, status: 'ref', bytes: 0 });
      continue;
    }
    const expect = checksums[name];
    /* 没有校验和记录的文件（旧版备份）只做存在性确认，不算失败 */
    if (!expect) {
      fileChecks.push({ name, status: 'unverified', bytes: Buffer.byteLength(raw || '', 'utf8') });
      warnings.push(`${name} 缺少校验和记录，按旧版备份处理`);
      continue;
    }
    const actual = sha256(Buffer.from(raw || '', 'utf8'));
    const ok = actual === expect;
    if (!ok) badFiles += 1;
    fileChecks.push({ name, status: ok ? 'ok' : 'corrupt', bytes: Buffer.byteLength(raw || '', 'utf8') });
  }

  if (badFiles) problems.push(`${badFiles} 个文件的校验和不匹配`);

  /* 记录里有、快照里缺失的文件 */
  const missing = Object.keys(checksums).filter(n => !(n in files));
  if (missing.length) problems.push(`快照缺少文件：${missing.join('、')}`);

  /* 3. 密钥匹配 */
  const keyChecks = [];
  const recorded = meta.keyFingerprints || {};

  for (const s of SECRETS) {
    const expectFp = recorded[s.file] || '';
    const actualFp = await fingerprintFile(s.file);

    let status;
    if (!expectFp && !actualFp) status = 'absent';
    else if (!expectFp) status = 'not-recorded';
    else if (!actualFp) status = s.required ? 'missing' : 'missing-optional';
    else if (expectFp === actualFp) status = 'match';
    else status = 'mismatch';

    if (status === 'missing' || status === 'mismatch') {
      if (s.required) {
        problems.push(`${s.label}（${s.file}）与备份不匹配，恢复后已加密数据将无法读取`);
      } else {
        /* 可选密钥（RSA 信封 / 会话签名）不匹配只影响当前登录态，重新登录即可，不阻断恢复 */
        warnings.push(`${s.label}（${s.file}）与备份不一致，恢复后需重新登录`);
      }
    }

    keyChecks.push({ file: s.file, label: s.label, required: s.required, status, expected: expectFp, actual: actualFp });
  }

  /* 4. 备份签名（HMAC-SHA256，防文件清单被改后重算校验和） */
  const sigPresent = !!meta.signature?.value;
  const sigCheck = sigPresent ? verifySnapshotSignature(snapshot) : null;
  if (sigPresent && sigCheck === false) {
    problems.push('备份签名无效：文件清单或校验和可能被改动，或签名密钥（vault.key）与备份不匹配');
  } else if (!sigPresent) {
    warnings.push('备份未携带 HMAC 签名（旧版或手工生成），已仅按文件 sha256 校验');
  } else if (sigCheck === null) {
    warnings.push('当前环境缺少 vault 密钥，无法验证备份签名');
  }

  return {
    ok: problems.length === 0,
    format,
    formatOk,
    mode: meta.mode || 'daily',
    exportedAt: meta.exportedAt || 0,
    fileCount: Object.keys(files).length,
    counts: meta.counts || {},
    fileChecks,
    keyChecks,
    missing,
    problems,
    warnings,
    signature: { present: sigPresent, valid: sigCheck === true },
  };
}

/**
 * 执行恢复。
 *
 * 先校验；校验不通过时除非显式 force，否则拒绝写入。
 * 写入前把现有数据文件整体移到 `.pre-restore-<时间戳>/`，
 * 使「恢复错了」可以退回去。
 *
 * 调用方必须保证服务已停止。
 *
 * @param {object} snapshot
 * @param {{ force?: boolean, dryRun?: boolean }} [opts]
 * @returns {Promise<object>}
 */
export async function restoreSnapshot(snapshot, opts = {}, base = null) {
  try { snapshot = unwrapSnapshot(snapshot); } catch (err) {
    return { ok: false, restored: false, problems: [err.message], reason: err.message };
  }
  const report = await verifySnapshot(snapshot);

  if (!report.ok && !opts.force) {
    return { ...report, restored: false, reason: '校验未通过，未写入任何文件' };
  }

  const files = snapshot?.files || {};
  if (!Object.keys(files).length) {
    return { ...report, restored: false, reason: '快照中没有文件' };
  }

  if (opts.dryRun) {
    return { ...report, restored: false, dryRun: true, wouldWrite: Object.keys(files) };
  }

  await mkdir(DATA_DIR, { recursive: true });

  /* 现有数据先归档 */
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupDir = path.join(DATA_DIR, `.pre-restore-${stamp}`);
  let archived = [];

  try {
    const existing = await readdir(DATA_DIR);
    const archivedNotes=existing.includes('notes.sqlite')&&Object.hasOwn(files,'notes.json')?await exportNotesSealed():null;
    const movable = existing.filter(n => n.endsWith('.json') && n !== 'seal-key.json');
    if (movable.length) {
      await mkdir(backupDir, { recursive: true });
      for (const name of movable) {
        try {
          await rename(path.join(DATA_DIR, name), path.join(backupDir, name));
          archived.push(name);
        } catch { /* 单个文件移动失败不影响其余 */ }
      }
    }
    if(archivedNotes!==null){
      await mkdir(backupDir,{recursive:true});
      await writeFile(path.join(backupDir,'notes.json'),archivedNotes,'utf8');
      if(!archived.includes('notes.json'))archived.push('notes.json');
    }
  } catch { /* 数据目录不可读时后续写入会显式失败 */ }

  /* 按固定顺序写入，账号与题库优先 */
  const order = [...FULL_FILES, 'submissions.json'];
  const written = [];
  /* _ref 文件的内容在基线里，恢复时从这里取；基线缺失则跳过该文件并留痕 */
  const resolveRaw = (raw, name) => {
    if (raw && typeof raw === 'object' && raw._ref) {
      const b = base?.files?.[name];
      return typeof b === 'string' ? b : undefined;
    }
    return typeof raw === 'string' ? raw : undefined;
  };
  for (const name of order) {
    const raw = resolveRaw(files[name], name);
    if (raw === undefined) continue;
    await writeFile(path.join(DATA_DIR, name), raw, 'utf8');
    written.push(name);
  }
  /* 快照里有但顺序表没列到的，补在最后 */
  for (const name of Object.keys(files)) {
    if (written.includes(name)) continue;
    const raw = resolveRaw(files[name], name);
    if (raw === undefined) continue;
    await writeFile(path.join(DATA_DIR, name), raw, 'utf8');
    written.push(name);
  }

  if(written.includes('notes.json'))await writeFile(path.join(DATA_DIR,'notes.restore'),'1','utf8');
  return {
    ...report,
    restored: true,
    written,
    archived,
    archiveDir: archived.length ? backupDir : '',
  };
}

/**
 * 在线恢复：不重启进程，把数据文件整体替换掉。
 *
 * 与 `restoreSnapshot` 的区别（那个是停服版，脚本用）：
 *
 *   停服版  先把现有 JSON move 走，再 writeFile 逐个写。
 *           期间文件可能不存在，只适合「确认没有别的进程在读写」的场景。
 *
 *   在线版  先全部写进暂存目录，再 rename 逐个顶替。
 *           rename 是原子的，其他请求要么读到旧文件、要么读到新文件，
 *           不会撞上写了一半的中间态。
 *
 * 两个前提由调用方（recovery.js + index.js）保证：
 *
 *   1. 已经停止接受写请求，且进行中的写已经完成
 *   2. 文件替换完之后会执行清理钩子（关 SQLite、清缓存）
 *
 * @returns {Promise<object>} 校验报告 + `{ restored, written, archiveDir }`
 */
export async function restoreSnapshotOnline(snapshot, opts = {}) {
  try { snapshot = unwrapSnapshot(snapshot); } catch (err) {
    return { ok: false, restored: false, problems: [err.message], reason: err.message };
  }
  const report = await verifySnapshot(snapshot);

  if (!report.ok && !opts.force) {
    return { ...report, restored: false, reason: '校验未通过，未写入任何文件' };
  }

  const files = snapshot?.files || {};
  if (!Object.keys(files).length) {
    return { ...report, restored: false, reason: '快照中没有文件' };
  }

  const d = new Date();
  const p2 = n => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}`
    + `-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;

  const staging = path.join(DATA_DIR, `.restore-staging-${stamp}`);
  const archive = path.join(DATA_DIR, `.pre-restore-${stamp}`);

  await mkdir(DATA_DIR, { recursive: true });
  await mkdir(staging, { recursive: true });

  const names = Object.keys(files).filter(n => typeof files[n] === 'string' && n.endsWith('.json'));

  /* ① 全部落到暂存目录。任何一步失败都在动正式文件之前，可以整个丢弃。 */
  try {
    for (const name of names) {
      await writeFile(path.join(staging, name), files[name], 'utf8');
    }
  } catch (err) {
    await rm(staging, { recursive: true, force: true }).catch(() => null);
    return { ...report, restored: false, reason: '写入暂存失败：' + err.message };
  }

  /*
   * ② 归档现有文件。
   *
   * 复制而不是移动 —— 移动会在「已挪走、还没顶替」之间留下空档，
   * 此时进来的读请求会拿到「文件不存在」；复制则随时可退回。
   * 只归档将要被替换的那几个，密钥文件不在名单里，不碰。
   */
  await mkdir(archive, { recursive: true });
  for (const name of names) {
    try {
      if(name==='notes.json')await writeFile(path.join(archive,name),await exportNotesSealed(),'utf8');
      else await copyFile(path.join(DATA_DIR, name), path.join(archive, name));
    } catch { /* 原本不存在，没什么可归档 */ }
  }

  /* ③ 原子顶替 */
  const written = [];
  for (const name of names) {
    await rename(path.join(staging, name), path.join(DATA_DIR, name));
    written.push(name);
  }

  await rm(staging, { recursive: true, force: true }).catch(() => null);

  if(written.includes('notes.json'))await writeFile(path.join(DATA_DIR,'notes.restore'),'1','utf8');
  return {
    ...report,
    restored: true,
    written,
    archiveDir: archive,
    replacedAt: d.getTime(),
  };
}

/** 数据目录路径，供脚本与端点共用。 */
export function dataDirPath() {
  return DATA_DIR;
}
