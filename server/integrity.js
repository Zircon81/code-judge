/**
 * 关键数据文件的完整性清单。
 *
 * 解决的问题：审计哈希链保护的是「审计日志本身」，而其它数据文件
 * （题库、考试、作业）被**绕过应用直接改盘**时没有任何检测 ——
 * 改一道题的答案、把一个学生的分数调高，系统照常读、照常显示，
 * 完全看不出被动过。
 *
 * 做法：给「最值得防篡改、且相对静态」的文件各记一个 sha256，
 * 存进 `data/manifest.json`，而 manifest 本身用 HMAC 签名。
 *
 *   - 有人改 questions.json  → sha256 对不上 manifest 记录
 *   - 有人连 manifest 一起改 → 签名对不上（没有签名密钥）
 *
 * 为什么只跟踪 questions.json 而不是所有数据文件：
 *   users/submissions/exams 这些**每秒都在变**（每次提交、每次登录），
 *   而「写入时同步更新清单」要挂到几十个写点上，侵入大、还容易漏；
 *   questions.json 只在加题/改题时才变，只有一个写点（store.writeQuestions），
 *   挂一处就齐了。其它高频文件的防篡改交给审计哈希链。
 *
 * 密钥：从 vault.key 派生（scope 'integrity'），不直接复用主密钥。
 */
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { createHmac, createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deriveMacKey } from './vault.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
import { DATA_DIR } from './config.js';

const MANIFEST_FILE = path.join(DATA_DIR, 'manifest.json');

/**
 * 被跟踪的文件（相对 data 目录）。
 *
 * questions.json 与 solutions.json 都是低频变更、防篡改价值最高的基准数据：
 * 前者决定判题，后者是参考答案。写入点各自同步刷新清单（store.writeQuestions /
 * store.saveSolution / deleteSolution），否则正常改动会被误报为篡改。
 */
const TRACKED = ['questions.json', 'solutions.json'];

/** 签名用的 scope，和审计链的子密钥隔离。 */
const SCOPE = 'integrity';

/** 稳定序列化 manifest 的 files 段，签名的原文。 */
function canonical(files) {
  const keys = Object.keys(files).sort();
  return JSON.stringify(
    keys.map(k => [k, files[k].sha256, files[k].at || 0]),
  );
}

/** 对 files 段签名。没有密钥时返回空串（降级，校验也跳过）。 */
function sign(files) {
  const macKey = deriveMacKey(SCOPE);
  if (!macKey) return '';
  return createHmac('sha256', macKey).update(canonical(files)).digest('hex');
}

async function readManifest() {
  try {
    const raw = JSON.parse(await readFile(MANIFEST_FILE, 'utf8'));
    if (raw && typeof raw.files === 'object') return raw;
  } catch { /* 不存在或损坏 */ }
  return null;
}

/**
 * 重新计算所有被跟踪文件的哈希并重签。
 *
 * 合法改动（加题/改题）之后由 store.writeQuestions 调一次；
 * 管理员也可以手动触发（resign）。
 */
export async function updateManifest() {
  const files = {};

  for (const name of TRACKED) {
    const full = path.join(DATA_DIR, name);
    let sha256 = '';
    let at = 0;

    try {
      const buf = await readFile(full);
      sha256 = createHash('sha256').update(buf).digest('hex');
      at = Date.now();
    } catch { /* 文件不存在就留空 —— 校验时提示「缺失」 */ }

    files[name] = { sha256, at };
  }

  const manifest = {
    files,
    at: Date.now(),
    sig: sign(files),
  };

  await mkdir(DATA_DIR, { recursive: true });
  const tmp = MANIFEST_FILE + '.tmp';
  await writeFile(tmp, JSON.stringify(manifest, null, 2), 'utf8');
  await rename(tmp, MANIFEST_FILE);

  return manifest;
}

/**
 * 校验。
 *
 * 返回逐文件的结论。首次运行（没有 manifest）时生成一份并标记 initialized，
 * 不告警 —— 那不是篡改，是「这个功能刚上线」。
 *
 * @returns {Promise<object>}
 */
export async function checkIntegrity() {
  const manifest = await readManifest();

  /* 首次：生成一份基线，不算异常 */
  if (!manifest) {
    await updateManifest();
    return { ok: true, initialized: true, sigValid: true, files: [] };
  }

  const files = [];
  let sigValid = true;

  /*
   * 有密钥时签名必须存在且匹配：清单被替换成一份不带 sig 的假清单，
   * 同样属于篡改，不能因为 sig 字段为空就跳过校验。
   */
  if (deriveMacKey(SCOPE)) {
    sigValid = !!manifest.sig && sign(manifest.files) === manifest.sig;
  }

  for (const name of TRACKED) {
    const rec = manifest.files[name] || {};
    const full = path.join(DATA_DIR, name);

    let current = '';
    try {
      current = createHash('sha256').update(await readFile(full)).digest('hex');
    } catch { current = ''; }

    const status = !current
      ? (rec.sha256 ? 'missing' : 'absent')
      : current === rec.sha256 ? 'ok'
        : 'changed';

    files.push({
      name,
      status,
      recordedAt: rec.at || 0,
      currentSha: current,
      recordedSha: rec.sha256 || '',
    });
  }

  const ok = sigValid && files.every(f => f.status !== 'changed' && f.status !== 'missing');

  return { ok, initialized: false, sigValid, files };
}
