/**
 * 后台 · 教学质量与运维洞察。
 *
 *   GET  /api/admin/quality              题库质量分析（每题提交/通过率/难度标记）
 *   GET  /api/admin/dashboard?days=14    数据驾驶舱（按日趋势聚合）
 *   GET  /api/admin/backups              自动备份列表与配置
 *   POST /api/admin/backups/run          立即生成一份自动备份
 *   GET  /api/admin/backups/file?name=   下载某份自动备份
 */
import { readFile } from 'node:fs/promises';
import { buildQuestionQuality } from '../../question-quality.js';
import { buildAdminDashboard } from '../../admin-dashboard.js';
import { listAutoBackups, runAutoBackup, autoBackupPath } from '../../auto-backup.js';
import { ADMIN_ALERTS } from '../../config.js';

export function createAdminInsightsRoutes($ctx) {
  const { loadQuestions, listUsers, listExams, sendJson, sendDownload, audit } = $ctx;

  return async function adminInsightsRoutes(req, res, url, parts, route, method, action) {
    if (action === 'quality' && method === 'GET') {
      const questions = await loadQuestions();
      return sendJson(res, 200, await buildQuestionQuality({ questions }));
    }

    if (action === 'dashboard' && method === 'GET') {
      const days = Number(url.searchParams.get('days') || 14);
      const [users, exams] = await Promise.all([
        listUsers(),
        Promise.resolve(listExams()).catch(() => []),
      ]);
      return sendJson(res, 200, await buildAdminDashboard({ users, exams, days }));
    }

    if (action === 'backups' && method === 'GET' && !parts[2]) {
      return sendJson(res, 200, {
        items: await listAutoBackups(),
        keep: ADMIN_ALERTS.autoBackupKeep,
        intervalMs: ADMIN_ALERTS.autoBackupIntervalMs,
      });
    }

    if (action === 'backups' && parts[2] === 'run' && method === 'POST') {
      try {
        const result = await runAutoBackup('manual');
        audit(req, 'data.backup.auto', result.name, `${Math.round(result.size / 1024)} KiB`);
        return sendJson(res, 200, { ok: true, result, items: await listAutoBackups() });
      } catch (err) {
        return sendJson(res, 500, { error: '自动备份失败：' + (err.message || err) });
      }
    }

    if (action === 'backups' && parts[2] === 'file' && method === 'GET') {
      const name = String(url.searchParams.get('name') || '');
      const file = autoBackupPath(name);
      if (!file) return sendJson(res, 400, { error: '备份文件名不合法' });
      try {
        const buf = await readFile(file);
        /*
         * 自动备份静态落盘为加密容器；默认原样下载密文容器（恢复接口/工具会自动解包，
         * 避免完整明文数据被另存到不安全位置）。`?decrypted=1` 才还原为明文快照。
         */
        if (url.searchParams.get('decrypted') === '1') {
          try {
            const parsed = JSON.parse(buf.toString('utf8'));
            if (parsed?._meta?.format === 'code-judge-backup-enc-v1') {
              const { unwrapSnapshot } = await import('../../backup.js');
              const plain = JSON.stringify(unwrapSnapshot(parsed), null, 2);
              return sendDownload(res, name, Buffer.from(plain, 'utf8'), 'application/json; charset=utf-8');
            }
          } catch { /* 非加密容器或解密失败：按原始内容返回，由调用方处理 */ }
        }
        return sendDownload(res, name, buf, 'application/json; charset=utf-8');
      } catch {
        return sendJson(res, 404, { error: '备份文件不存在' });
      }
    }
  };
}
