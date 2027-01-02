/**
 * 自动备份。
 *
 * 定时把整站快照写入 data/backups/auto/（data 下已被 .gitignore 忽略），
 * 保留最近 ADMIN_ALERTS.autoBackupKeep 份，超出后从旧到新删除。
 * 首次检查在启动 1 分钟后：已有比间隔更新的备份就跳过，避免频繁重启刷出多份。
 */
import { mkdir, readdir, stat, writeFile, rename, unlink, copyFile, chmod } from 'node:fs/promises';
import path from 'node:path';
import { ADMIN_ALERTS, BACKUP, DATA_DIR } from './config.js';
import { buildSnapshot, encryptSnapshot, verifySnapshot } from './backup.js';
import { exportSubmissionsSealed } from './store.js';
import { recordAdminEvent } from './admin-events.js';

const BACKUP_DIR = path.join(DATA_DIR, 'backups', 'auto');
const PREFIX = 'code-judge-auto-';
const CHECK_MS = Math.min(ADMIN_ALERTS.autoBackupIntervalMs, 60 * 60 * 1000);
const FIRST_CHECK_MS = 60 * 1000;

let timer = null;
let firstTimer = null;
let running = null;

export function autoBackupDir() { return BACKUP_DIR; }

/** 列出自动备份（新的在前）。文件按名字过滤，读取前校验前缀防止穿越。 */
export async function listAutoBackups() {
  let names = [];
  try {
    names = (await readdir(BACKUP_DIR)).filter(name => name.startsWith(PREFIX) && name.endsWith('.json'));
  } catch {
    return [];
  }
  const items = [];
  for (const name of names) {
    try {
      const info = await stat(path.join(BACKUP_DIR, name));
      items.push({ name, size: info.size, at: info.mtimeMs });
    } catch { /* 文件刚被清理掉，忽略 */ }
  }
  return items.sort((a, b) => b.at - a.at);
}

/** 只允许下载自动备份目录里的合法文件名。 */
export function isAutoBackupName(name) {
  return typeof name === 'string' && /^code-judge-auto-[0-9]{8}-[0-9]{6}\.json$/.test(name);
}

export function autoBackupPath(name) {
  if (!isAutoBackupName(name)) return null;
  return path.join(BACKUP_DIR, name);
}

async function pruneAutoBackups() {
  const items = await listAutoBackups();
  const keep = ADMIN_ALERTS.autoBackupKeep;
  let removed = 0;
  for (const item of items.slice(keep)) {
    try {
      await unlink(path.join(BACKUP_DIR, item.name));
      removed += 1;
    } catch { /* 被占用或已删除，忽略 */ }
  }
  return removed;
}

/**
 * 立即生成一份整站快照并保存到自动备份目录。
 * @param {'manual'|'schedule'} reason
 */
export async function runAutoBackup(reason = 'manual') {
  if (running) return running;
  running = (async () => {
    const snapshot = await buildSnapshot('full', { exportSubmissions: exportSubmissionsSealed });
    /* 自动备份默认整包加密落盘（密钥由 vault.key 派生），避免磁盘/云盘泄露直接暴露全部数据 */
    const payload = BACKUP.encryptAuto ? encryptSnapshot(snapshot) : snapshot;
    /* 写盘前自检：校验和、签名、密钥指纹任一不通过都不覆盖可用备份（失败会触发告警事件） */
    const check = await verifySnapshot(payload);
    if (!check.ok) {
      throw new Error('备份自检未通过：' + (check.problems || []).join('；'));
    }
    await mkdir(BACKUP_DIR, { recursive: true });
    const d = new Date();
    const p = n => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`
      + `-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
    const name = PREFIX + stamp + '.json';
    const target = path.join(BACKUP_DIR, name);
    const tmp = target + '.tmp';
    const body = JSON.stringify(payload);
    await writeFile(tmp, body, { encoding: 'utf8', mode: 0o600 });
    await rename(tmp, target);
    try { await chmod(target, 0o600); } catch { /* Windows 忽略 */ }
    const pruned = await pruneAutoBackups();

    /* 可选的异地副本：仅复制已加密容器文件，不额外解密；同一保留份数轮转 */
    let offsite = null;
    if (ADMIN_ALERTS.offsiteDir) {
      try {
        const offsiteDir = path.resolve(ADMIN_ALERTS.offsiteDir);
        await mkdir(offsiteDir, { recursive: true });
        await copyFile(target, path.join(offsiteDir, name));
        try { await chmod(path.join(offsiteDir, name), 0o600); } catch { /* 忽略 */ }
        const names = (await readdir(offsiteDir)).filter(n => n.startsWith(PREFIX) && n.endsWith('.json')).sort();
        for (const old of names.slice(0, Math.max(0, names.length - ADMIN_ALERTS.autoBackupKeep))) {
          await unlink(path.join(offsiteDir, old)).catch(() => null);
        }
        offsite = true;
      } catch (err) {
        console.error('[backup] 异地副本写入失败：', err.message);
        offsite = false;
      }
    }

    let at = Date.now();
    try { at = (await stat(target)).mtimeMs; } catch { /* 保留当前时间 */ }
    return { name, size: Buffer.byteLength(body, 'utf8'), at, pruned, verified: true, offsite };
  })();

  try {
    const result = await running;
    recordAdminEvent({
      type: 'backup.auto', level: 'info', title: '自动备份已生成',
      detail: `${result.name}（${reason === 'schedule' ? '定时' : '手动'}）· ${Math.round(result.size / 1024)} KiB${result.pruned ? ` · 清理 ${result.pruned} 份旧备份` : ''}`,
      scope: 'system', view: 'system',
    }).catch(() => null);
    return result;
  } catch (error) {
    recordAdminEvent({
      type: 'backup.failed', level: 'critical', title: '自动备份失败',
      detail: error.message || String(error), scope: 'system', view: 'system',
    }).catch(() => null);
    throw error;
  } finally {
    running = null;
  }
}

async function scheduledTick() {
  const [latest] = await listAutoBackups();
  if (latest && Date.now() - latest.at < ADMIN_ALERTS.autoBackupIntervalMs) return;
  await runAutoBackup('schedule');
}

/** 启动定时检查（幂等）。定时器 unref，不阻止进程/测试退出。 */
export function startAutoBackup() {
  if (timer) return;
  firstTimer = setTimeout(() => { scheduledTick().catch(() => null); }, FIRST_CHECK_MS);
  firstTimer.unref?.();
  timer = setInterval(() => { scheduledTick().catch(() => null); }, CHECK_MS);
  timer.unref?.();
}

export function stopAutoBackup() {
  if (firstTimer) { clearTimeout(firstTimer); firstTimer = null; }
  if (timer) { clearInterval(timer); timer = null; }
}
