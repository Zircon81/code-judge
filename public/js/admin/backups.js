/**
 * 后台 · 自动备份面板（立即备份、列表与下载）。
 */
export function createBackups(ctx) {
  const { api, $, say, fmtTime, fmtBytes, renderTable } = ctx;

  /* ---------------- 自动备份 ---------------- */
  function fmtDuration(ms) {
  if (!ms) return '—';
  if (ms % 3600000 === 0) return ms / 3600000 + ' 小时';
  if (ms % 60000 === 0) return ms / 60000 + ' 分钟';
  return Math.round(ms / 1000) + ' 秒';
  }

  async function loadAutoBackups() {
  const list = $('autoBackupList');
  if (!list) return;
  const data = await api.adminBackups();
  const note = $('autoBackupNote');
  if (note) note.textContent = `每 ${fmtDuration(data.intervalMs)} 检查一次 · 保留最近 ${data.keep} 份 · 当前 ${data.items.length} 份`;
  const rows = (data.items || []).map(item => {
    const dl = document.createElement('button');
    dl.type = 'button';
    dl.className = 'tiny';
    dl.textContent = '下载';
    dl.addEventListener('click', () => api.adminDownloadBackup(item.name).catch(err => say(err.message || '下载失败', 'bad')));
    return [item.name, fmtTime(item.at), fmtBytes(item.size), dl];
  });
  list.replaceChildren();
  if (!rows.length) {
    const empty = document.createElement('p');
    empty.className = 'note';
    empty.textContent = '还没有自动备份，可点击「立即备份」生成第一份。';
    list.append(empty);
    return;
  }
  renderTable(list, ['文件', '生成时间', '大小', '操作'], rows);
  }

  function bindBackups() {
  $('autoBackupRun')?.addEventListener('click', async () => {
    const btn = $('autoBackupRun');
    if (!btn || btn.disabled) return;
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = '备份中…';
    try {
      const r = await api.adminRunBackup();
      say('已生成自动备份：' + (r.result?.name || ''), 'ok');
      await loadAutoBackups();
    } catch (err) {
      say(err.message || '备份失败', 'bad');
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  });
  }

  return { loadAutoBackups, bindBackups };
}
