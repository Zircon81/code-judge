/**
 * 整站恢复。
 *
 * 恢复必须在服务停止的状态下执行：内存缓存、SQLite 连接与审计写锁
 * 都假定数据目录只被一个进程持有。脚本会先探测端口，服务仍在运行时直接退出。
 *
 * 用法：
 *
 *   node tools/restore-backup.js <备份文件>              # 校验后恢复
 *   node tools/restore-backup.js <备份文件> --dry-run    # 只校验，不写盘
 *   node tools/restore-backup.js <备份文件> --force      # 校验不通过也写入
 *   node tools/restore-backup.js <备份文件> --port 4568  # 指定探测端口
 *
 * 恢复前会把现有 *.json 移到 data/.pre-restore-<时间戳>/，可手工退回。
 */
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);

/** 取 --key value 形式的参数 */
function argValue(name, fallback = '') {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
}

const file = argv.find(a => !a.startsWith('--') && a !== argValue('port') && a !== argValue('data-dir'));
const force = argv.includes('--force');
const dryRun = argv.includes('--dry-run');
const port = argValue('port', process.env.PORT || '4567');
const explicitDataDir = argValue('data-dir', '');
const baseFile = argValue('base', '');

if (!file) {
  console.error('用法：node tools/restore-backup.js <备份文件> [--base <基线文件>] [--dry-run] [--force] [--port 4567] [--data-dir <路径>]');
  process.exit(2);
}

/* 数据目录在 import 之前确定：backup.js 在模块加载时读取环境变量 */
if (explicitDataDir) process.env.PYEXAM_DATA_DIR = path.resolve(explicitDataDir);

const ROOT = process.cwd();
const DATA_DIR = process.env.PYEXAM_DATA_DIR
  ? path.resolve(process.env.PYEXAM_DATA_DIR)
  : path.join(ROOT, 'data');

const line = (s = '') => console.log(s);

/** 服务是否仍在运行：能连上健康端点即视为运行中。 */
async function serviceAlive() {
  const bases = [`http://127.0.0.1:${port}`, `https://127.0.0.1:${port}`];
  for (const base of bases) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 1200);
      const res = await fetch(base + '/api/health', { signal: ctrl.signal }).catch(() => null);
      clearTimeout(timer);
      if (res && res.ok) return base;
    } catch { /* 继续试下一个协议 */ }
  }
  return '';
}

async function main() {
  line('  数据目录  ' + DATA_DIR);

  if (!fs.existsSync(file)) {
    console.error('  备份文件不存在：' + file);
    process.exit(2);
  }

  let snapshot;
  try {
    snapshot = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    console.error('  备份文件不是合法 JSON：' + err.message);
    process.exit(2);
  }

  /* 备份若为加密容器（或需要验证 HMAC 签名），必须先加载目标目录已有的 vault.key（只读，不新建） */
  if (fs.existsSync(path.join(DATA_DIR, 'vault.key'))) {
    try {
      const { initVault } = await import('../server/vault.js');
      await initVault();
    } catch (err) {
      console.error('  无法加载 vault.key：' + err.message);
      process.exit(2);
    }
  }
  if (/^code-judge-backup-enc-/.test(String(snapshot?._meta?.format || ''))) {
    try {
      const { unwrapSnapshot } = await import('../server/backup.js');
      snapshot = unwrapSnapshot(snapshot);
    } catch (err) {
      console.error('  无法解密备份：' + err.message);
      process.exit(2);
    }
  }

  const meta = snapshot?._meta || {};
  line('  备份格式  ' + (meta.format || '(无)'));
  line('  导出时间  ' + (meta.exportedAtText || '(无)'));
  line('  文件数量  ' + Object.keys(snapshot?.files || {}).length);
  line('');

  /* 服务运行检查 */
  const alive = await serviceAlive();
  if (alive && !dryRun) {
    console.error('  服务仍在运行（' + alive + '），恢复必须停服。');
    console.error('  先停止服务，或改用 --dry-run 只做校验。');
    process.exit(3);
  }
  if (alive) line('  注意：服务仍在运行，本次仅校验不写盘。');

  /* 增量快照：未变化文件是引用，内容在基线里，恢复时必须一并提供 */
  let baseSnapshot = null;
  if (baseFile) {
    if (!fs.existsSync(baseFile)) {
      console.error('  基线文件不存在：' + baseFile);
      process.exit(2);
    }
    try {
      baseSnapshot = JSON.parse(fs.readFileSync(baseFile, 'utf8'));
      line('  增量基线  ' + baseFile + '（' + (baseSnapshot?._meta?.exportedAtText || '(无)') + '）');
      line('');
    } catch (err) {
      console.error('  基线文件不是合法 JSON：' + err.message);
      process.exit(2);
    }
  }

  const { verifySnapshot, restoreSnapshot } = await import('../server/backup.js');

  const report = dryRun
    ? await verifySnapshot(snapshot)
    : await restoreSnapshot(snapshot, { force }, baseSnapshot);

  line('  ── 完整性 ──');
  for (const f of report.fileChecks || []) {
    const mark = f.status === 'ok' ? 'OK  ' : f.status === 'corrupt' ? '损坏' : '未验';
    line(`    ${mark}  ${f.name}  ${(f.bytes / 1024).toFixed(1)} KB`);
  }

  line('');
  line('  ── 密钥 ──');
  const STATUS_TEXT = {
    match: '匹配',
    mismatch: '不匹配',
    missing: '缺失',
    'missing-optional': '缺失（可重建）',
    absent: '双方均无',
    'not-recorded': '备份未记录',
  };
  for (const k of report.keyChecks || []) {
    line(`    ${STATUS_TEXT[k.status] || k.status}  ${k.file}  ${k.label}`);
  }

  if ((report.warnings || []).length) {
    line('');
    line('  ── 提示 ──');
    for (const w of report.warnings) line('    ' + w);
  }

  if ((report.problems || []).length) {
    line('');
    line('  ── 问题 ──');
    for (const p of report.problems) line('    ' + p);
  }

  line('');
  if (report.restored) {
    line('  恢复完成：写入 ' + report.written.length + ' 个文件');
    if (report.archiveDir) {
      line('  原数据已归档至 ' + path.relative(ROOT, report.archiveDir));
      line('  如需回退，停服后把该目录下的文件移回数据目录即可。');
    }
    line('');
    line('  后续步骤：');
    line('    1. 确认 vault.key 与 pepper.key 已就位（否则源码与口令不可用）');
    line('    2. 若使用 SQLite 存储，先移走旧的 submissions.sqlite 及其 -wal / -shm 文件');
    line('    3. 启动服务，用原账号登录核验');
  } else if (report.dryRun) {
    line('  校验完成，未写盘。去掉 --dry-run 即可执行恢复。');
  } else {
    line('  未执行恢复：' + (report.reason || '校验未通过'));
    if (report.ok === false) line('  确认无误后可用 --force 强制写入。');
    process.exitCode = 1;
  }
}

main().catch(err => {
  console.error('  恢复失败：' + err.message);
  process.exit(1);
});
