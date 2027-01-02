/**
 * 离线工作台「数据与同步」：本机备份导出 / 导入、清除本机数据、
 * 以及与 /api/offline-sync 的云同步（登录令牌 + 设备标识 + 乐观并发 + 冲突合并）。
 *
 * 令牌取自 sessionStorage 的 pyexam_token（与主站 api.js 一致，仅当前标签页持有）；
 * 未登录时所有本机功能仍可用，仅禁用云同步并给出提示。
 */
import {
  KEYS, OFFLINE_DATA_KEYS, readJson, writeJson, removeKey, readStorage, writeStorage,
  readSettings, writeSettings,
  normalizeDraftStore, normalizeQuizStore, normalizeCardsStore, normalizeSnapshot,
  captureLocalSnapshot, applySnapshot, mergeSnapshots, snapshotFingerprint,
  readSyncMeta, writeSyncMeta, ensureDeviceId, normalizeConflicts, appendConflicts, clearConflicts,
} from './offline-store.js';

(() => {
  const $ = id => document.getElementById(id);
  const container = $('offlineSync');
  if (!container) return;
  const TOKEN_KEY = 'pyexam_token';
  const POLICY_LABELS = { both: '保留两份（推荐）', local: '以本地为准', remote: '以云端为准' };
  let syncing = false;
  let status = { text: '', tone: '' };
  let autoTimer = 0;
  let lastSummaryText = '';

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  function token() {
    try { return sessionStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; }
  }
  function formatTime(value) {
    const time = Number(value);
    if (!Number.isFinite(time) || time <= 0) return '';
    const date = new Date(time);
    const pad = number => String(number).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
  function formatBytes(bytes) {
    const value = Math.max(0, Number(bytes) || 0);
    if (value < 1024) return `${value} B`;
    if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
    return `${(value / 1024 / 1024).toFixed(2)} MB`;
  }
  function setStatus(text, tone = '') { status = { text, tone }; }
  function storageBytes() {
    let total = 0;
    try {
      for (const key of OFFLINE_DATA_KEYS) {
        const raw = readStorage(key);
        if (raw) total += raw.length + key.length;
      }
    } catch { /* 忽略 */ }
    return total;
  }
  function readLocalState() {
    const drafts = normalizeDraftStore(readJson(KEYS.drafts, null)) || normalizeDraftStore({ drafts: [] });
    const quiz = normalizeQuizStore(readJson(KEYS.quiz, null));
    const cards = normalizeCardsStore(readJson(KEYS.cards, null));
    const settings = readSettings();
    const conflicts = normalizeConflicts(readJson(KEYS.conflicts, []));
    const meta = readSyncMeta();
    const meaningfulDrafts = drafts.drafts.filter(item => item.code.trim() || item.title.trim());
    const snapshot = captureLocalSnapshot();
    const fingerprint = snapshotFingerprint(snapshot);
    const hasLocalData = meaningfulDrafts.length > 0 || Boolean(quiz.history.length) || quiz.stats.answered > 0
      || Object.keys(cards.progress).length > 0 || drafts.deleted.length > 0;
    const unsynced = meta.lastSyncedAt > 0 ? fingerprint !== meta.fingerprint : hasLocalData;
    return { drafts, quiz, cards, settings, conflicts, meta, snapshot, fingerprint, unsynced, meaningfulDrafts, hasLocalData };
  }

  /* ---------------- 网络请求（仅云同步用） ---------------- */
  async function api(pathname, { method = 'GET', body, timeoutMs = 15000 } = {}) {
    const auth = token();
    if (!auth) throw Object.assign(Error('未登录'), { code: 'NO_TOKEN' });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      let response;
      try {
        response = await fetch(pathname, {
          method,
          cache: 'no-store',
          headers: {
            Authorization: 'Bearer ' + auth,
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: controller.signal,
        });
      } catch (error) {
        if (error?.name === 'AbortError') throw Object.assign(Error('请求超时，请检查网络后重试'), { code: 'NETWORK' });
        throw Object.assign(Error('无法连接服务器'), { code: 'NETWORK' });
      }
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        const error = Object.assign(Error(String(data?.error || `HTTP ${response.status}`)), { status: response.status, data });
        throw error;
      }
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  function summaryText(summary) {
    if (!summary) return '';
    const parts = [];
    if (summary.draftsAdded) parts.push(`接收 ${summary.draftsAdded} 份草稿`);
    if (summary.draftsUpdated) parts.push(`更新 ${summary.draftsUpdated} 份草稿`);
    if (summary.draftsRemoved) parts.push(`应用 ${summary.draftsRemoved} 项删除`);
    if (summary.quizHistoryAdded) parts.push(`合并 ${summary.quizHistoryAdded} 条成绩`);
    if (summary.cardsUpdated) parts.push(`合并 ${summary.cardsUpdated} 张记忆卡进度`);
    if (summary.conflicts) parts.push(`处理 ${summary.conflicts} 项冲突`);
    return parts.join('，');
  }

  async function syncNow({ manual = false } = {}) {
    if (syncing) return;
    if (!navigator.onLine) {
      setStatus('当前离线：本机修改已保存，恢复联网后会自动同步。', 'warn');
      render();
      return;
    }
    if (!token()) {
      setStatus('未检测到登录状态：请先在主站联网登录，再回到此页面同步。', 'warn');
      render();
      return;
    }
    syncing = true;
    setStatus('正在同步本机与云端数据…', '');
    render();
    try {
      window.dispatchEvent(new Event('offline:sync-before'));
      const baseRaw = readJson(KEYS.syncBase, null);
      const baseSnap = baseRaw ? normalizeSnapshot(baseRaw) : null;
      let applied = false;
      let finalRevision = 0;
      let conflictsCount = 0;
      let summary = null;
      let round = 0;
      while (round < 3) {
        round += 1;
        const remote = await api('/api/offline-sync', { method: 'GET' });
        const remoteSnap = remote?.exists && remote.snapshot ? normalizeSnapshot(remote.snapshot) : null;
        const localSnap = captureLocalSnapshot();
        const settings = readSettings();
        const merge = mergeSnapshots(localSnap, remoteSnap, {
          baseSnap: baseSnap || null,
          policy: settings.conflictPolicy,
          now: Date.now(),
        });
        try {
          const pushed = await api('/api/offline-sync', {
            method: 'POST',
            body: {
              action: 'push',
              baseRevision: Number(remote?.revision) || 0,
              deviceId: ensureDeviceId(),
              snapshot: merge.snapshot,
            },
          });
          applySnapshot(merge.snapshot);
          writeJson(KEYS.syncBase, merge.snapshot);
          writeSyncMeta({
            revision: Number(pushed?.revision) || 0,
            lastSyncedAt: Number(pushed?.updatedAt) || Date.now(),
            fingerprint: snapshotFingerprint(merge.snapshot),
          });
          if (merge.conflicts.length) appendConflicts(merge.conflicts);
          conflictsCount = merge.conflicts.length;
          summary = merge.summary;
          finalRevision = Number(pushed?.revision) || 0;
          applied = true;
          window.dispatchEvent(new Event('offline:data-changed'));
          break;
        } catch (error) {
          /* 云端版本在读取与推送之间被其他设备更新：重新拉取并以同一基线再次合并 */
          if (error?.status === 409 && error?.data?.conflict) continue;
          throw error;
        }
      }
      if (!applied) throw Error('云端数据持续更新，请稍后重试同步');
      const detail = summaryText(summary);
      lastSummaryText = detail;
      setStatus(`同步完成（云端版本 ${finalRevision}）${detail ? '：' + detail : '，数据已是最新。'}`, 'ok');
      if (!manual && conflictsCount) setStatus(`同步完成（云端版本 ${finalRevision}）处理了 ${conflictsCount} 项冲突，请到冲突记录查看。`, 'warn');
    } catch (error) {
      if (error?.status === 401) setStatus('登录状态已失效或已退出，请重新登录主站后再同步；本机数据未受影响。', 'bad');
      else if (error?.code === 'NO_TOKEN') setStatus('未检测到登录状态：请先在主站联网登录，再回到此页面同步。', 'warn');
      else if (error?.code === 'NETWORK' || !navigator.onLine) setStatus('无法连接服务器：本机数据未受影响，恢复联网后会自动重试。', 'warn');
      else setStatus('同步失败：' + (error?.message || '未知错误') + '（本机数据未受影响）', 'bad');
    } finally {
      syncing = false;
      render();
    }
  }
  function scheduleAutoSync(delay = 1200) {
    clearTimeout(autoTimer);
    autoTimer = setTimeout(() => {
      const settings = readSettings();
      if (!settings.autoSync || syncing || !navigator.onLine || !token()) return;
      void syncNow();
    }, delay);
  }

  /* ---------------- 备份 / 导入 / 清除 ---------------- */
  function exportBackup() {
    try {
      window.dispatchEvent(new Event('offline:sync-before'));
      const snapshot = captureLocalSnapshot();
      const text = JSON.stringify(snapshot, null, 2);
      const url = URL.createObjectURL(new Blob([text], { type: 'application/json;charset=utf-8' }));
      const date = new Date();
      const pad = value => String(value).padStart(2, '0');
      const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`;
      const link = document.createElement('a');
      link.href = url;
      link.download = `offline-backup-${stamp}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      setStatus(`已导出本机备份（草稿 ${snapshot.drafts.drafts.length} 份 · 自测记录 ${snapshot.quiz.history.length} 条 · 记忆卡进度 ${Object.keys(snapshot.cards.progress).length} 张）。`, 'ok');
    } catch (error) {
      setStatus('导出备份失败：' + (error?.message || '请检查浏览器下载权限'), 'bad');
    }
    render();
  }
  async function importBackupFile(file) {
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) { setStatus('备份文件超过 4 MB，未导入。', 'bad'); render(); return; }
    let incoming = null;
    try {
      const text = await file.text();
      incoming = normalizeSnapshot(JSON.parse(text));
    } catch { incoming = null; }
    if (!incoming) { setStatus('备份文件格式无效或版本不受支持，未导入。', 'bad'); render(); return; }
    try {
      window.dispatchEvent(new Event('offline:sync-before'));
      const local = captureLocalSnapshot();
      const policy = readSettings().conflictPolicy;
      const merge = mergeSnapshots(local, incoming, { baseSnap: null, policy, now: Date.now() });
      applySnapshot(merge.snapshot);
      if (merge.conflicts.length) appendConflicts(merge.conflicts);
      window.dispatchEvent(new Event('offline:data-changed'));
      const detail = summaryText(merge.summary);
      setStatus(`已导入备份并合并${detail ? '：' + detail : ''}。导入的数据尚未同步到云端。`, 'ok');
    } catch (error) {
      setStatus('导入备份失败：' + (error?.message || '未知错误'), 'bad');
    }
    render();
  }
  function resetLocalData() {
    if (!confirm('确定清除本机全部离线数据？将删除本机草稿、自测成绩与错题本、记忆卡进度、同步记录与冲突记录，云端数据不受影响。此操作无法恢复。')) return;
    try {
      for (const key of [...OFFLINE_DATA_KEYS, KEYS.drafts + ':corrupt']) removeKey(key);
    } catch { /* 忽略 */ }
    try { history.replaceState(null, '', '#drafts'); } catch { /* 忽略 */ }
    location.reload();
  }

  function conflictRow(conflict) {
    const row = el('div', 'pwa-conflict-row');
    const info = el('div', 'pwa-conflict-info');
    const title = el('strong', '', conflict.title || (conflict.type === 'draft' ? '草稿冲突' : '数据冲突'));
    info.append(title);
    const meta = el('small', '', `${POLICY_LABELS[conflict.resolution] || conflict.resolution} · ${formatTime(conflict.at) || '时间未知'}${conflict.note ? ' · ' + conflict.note : ''}`);
    info.append(meta);
    const dismiss = el('button', 'pwa-btn', '移除');
    dismiss.type = 'button';
    dismiss.setAttribute('aria-label', `移除冲突记录：${conflict.title || '草稿'}`);
    dismiss.addEventListener('click', () => {
      const next = normalizeConflicts(readJson(KEYS.conflicts, [])).filter(item => item.id !== conflict.id || item.at !== conflict.at);
      writeJson(KEYS.conflicts, next);
      render();
    });
    row.append(info, dismiss);
    return row;
  }

  function render() {
    const local = readLocalState();
    const { drafts, quiz, cards, settings, conflicts, meta, unsynced } = local;
    const hasToken = !!token();
    const online = navigator.onLine;
    container.replaceChildren();

    /* 同步指示点 */
    const dot = $('offlineTabSyncDot');
    if (dot) dot.hidden = !unsynced && !syncing;
    const syncTab = $('offlineTabSync');
    if (syncTab) syncTab.title = unsynced ? '有本机变更待同步' : (meta.lastSyncedAt ? '已同步' : '离线数据与同步');

    const head = el('div', 'pwa-sync-head');
    head.append(el('h3', 'pwa-quiz-title', '数据与同步'));
    head.append(el('p', 'pwa-quiz-lead', '草稿、自测成绩与错题本、记忆卡进度保存在本机浏览器。可导出 JSON 备份、导入合并，或在联网登录后同步到你本人的账号；同步内容整体加密，只包含离线学习数据。'));
    container.append(head);

    if (status.text) {
      const notice = el('p', 'pwa-notice', status.text);
      notice.id = 'offlineSyncStatus';
      notice.setAttribute('role', 'status');
      notice.setAttribute('aria-live', 'polite');
      if (status.tone) notice.dataset.tone = status.tone;
      container.append(notice);
    }

    /* 本机数据概览 */
    const statsCard = el('section', 'pwa-sync-card');
    statsCard.append(el('h4', 'pwa-quiz-subtitle', '本机数据'));
    const stats = el('div', 'pwa-sync-stats');
    const wrongCount = Object.values(quiz.stats.wrongBook).filter(entry => !entry.mastered).length;
    const learnedCards = Object.values(cards.progress).filter(entry => entry.reviews > 0).length;
    const items = [
      ['草稿', `${local.meaningfulDrafts.length} 份`],
      ['自测记录', `${quiz.history.length} 条`],
      ['累计作答', `${quiz.stats.answered} 题`],
      ['错题本', `${wrongCount} 题`],
      ['记忆卡已复习', `${learnedCards} 张`],
      ['本机占用', formatBytes(storageBytes())],
    ];
    for (const [label, value] of items) {
      const cell = el('div', 'pwa-sync-stat');
      cell.append(el('strong', '', value), el('span', '', label));
      stats.append(cell);
    }
    statsCard.append(stats);
    container.append(statsCard);

    /* 云同步 */
    const cloud = el('section', 'pwa-sync-card');
    const cloudHead = el('div', 'pwa-sync-card-head');
    cloudHead.append(el('h4', 'pwa-quiz-subtitle', '账号云同步'));
    const cloudState = !online ? '当前离线' : (!hasToken ? '未登录' : (syncing ? '正在同步…' : (unsynced ? '有本机变更待同步' : (meta.lastSyncedAt ? '已同步' : '尚未同步'))));
    const stateChip = el('span', 'pwa-chip' + (unsynced ? ' pwa-chip-warn' : ''), cloudState);
    cloudHead.append(stateChip);
    cloud.append(cloudHead);
    const metaText = el('p', 'pwa-sync-meta');
    metaText.textContent = meta.lastSyncedAt
      ? `上次同步 ${formatTime(meta.lastSyncedAt)} · 云端版本 ${meta.revision || 0} · 设备 ${ensureDeviceId()}`
      : `尚未同步过 · 设备 ${ensureDeviceId()}`;
    cloud.append(metaText);
    if (lastSummaryText) cloud.append(el('p', 'pwa-sync-note', '最近一次同步：' + lastSummaryText));
    if (!hasToken) {
      cloud.append(el('p', 'pwa-sync-note', '云同步需要登录状态：请先在联网的主站登录（同一浏览器标签页或应用内），再返回本页点击「立即同步」或等待自动同步。未登录时本机功能不受影响。'));
    } else if (!online) {
      cloud.append(el('p', 'pwa-sync-note', '恢复联网后会自动检查云端版本并合并；修改已实时保存在本机，不会丢失。'));
    }
    const cloudActions = el('div', 'pwa-cards-actions');
    const nowButton = el('button', 'pwa-btn is-primary', syncing ? '正在同步…' : '立即同步');
    nowButton.type = 'button';
    nowButton.id = 'offlineSyncNow';
    nowButton.disabled = syncing;
    nowButton.addEventListener('click', () => { void syncNow({ manual: true }); });
    cloudActions.append(nowButton);
    cloud.append(cloudActions);

    const options = el('div', 'pwa-sync-options');
    const policyField = el('label', 'pwa-quiz-field', '冲突处理策略');
    const policySelect = el('select', '');
    policySelect.id = 'offlineSyncPolicy';
    for (const [value, label] of Object.entries(POLICY_LABELS)) policySelect.append(new Option(label, value));
    policySelect.value = settings.conflictPolicy;
    policySelect.addEventListener('change', () => {
      writeSettings({ conflictPolicy: policySelect.value });
      setStatus(`冲突处理策略已设为「${POLICY_LABELS[policySelect.value]}」，将在下次合并冲突时生效。`, 'ok');
      render();
      $('offlineSyncPolicy')?.focus();
    });
    policyField.append(policySelect);
    const autoLabel = el('label', 'pwa-sync-check');
    const autoBox = el('input', '');
    autoBox.type = 'checkbox';
    autoBox.id = 'offlineSyncAuto';
    autoBox.checked = settings.autoSync;
    autoBox.addEventListener('change', () => {
      writeSettings({ autoSync: autoBox.checked });
      setStatus(autoBox.checked ? '已开启恢复联网后自动同步。' : '已关闭自动同步，可随时点击「立即同步」。', 'ok');
      if (autoBox.checked && navigator.onLine && token()) scheduleAutoSync(800);
      render();
      $('offlineSyncAuto')?.focus();
    });
    autoLabel.append(autoBox, document.createTextNode(' 恢复联网后自动同步'));
    options.append(policyField, autoLabel);
    cloud.append(options);
    container.append(cloud);

    /* 冲突记录 */
    if (conflicts.length) {
      const conflictCard = el('section', 'pwa-sync-card');
      const conflictHead = el('div', 'pwa-sync-card-head');
      conflictHead.append(el('h4', 'pwa-quiz-subtitle', `冲突记录（${conflicts.length}）`));
      const clear = el('button', 'pwa-link-btn', '清空记录');
      clear.type = 'button';
      clear.addEventListener('click', () => {
        if (!confirm('清空本机冲突记录？不会影响草稿与成绩。')) return;
        clearConflicts();
        setStatus('已清空冲突记录。', '');
        render();
      });
      conflictHead.append(clear);
      conflictCard.append(conflictHead);
      const list = el('div', 'pwa-conflict-list');
      for (const conflict of conflicts.slice(0, 8)) list.append(conflictRow(conflict));
      if (conflicts.length > 8) conflictCard.append(el('p', 'pwa-sync-note', `还有 ${conflicts.length - 8} 条更早记录未显示。`));
      conflictCard.append(list);
      container.append(conflictCard);
    }

    /* 备份与导入 */
    const backup = el('section', 'pwa-sync-card');
    backup.append(el('h4', 'pwa-quiz-subtitle', '本机备份与导入'));
    backup.append(el('p', 'pwa-sync-note', '导出文件包含全部草稿、自测成绩与错题本、记忆卡进度，可在另一台设备或重装浏览器后导入合并；导入不会覆盖本机已有数据，同一草稿内容不同时按上方冲突策略处理。'));
    const backupActions = el('div', 'pwa-cards-actions');
    const exportButton = el('button', 'pwa-btn is-primary', '导出本机备份');
    exportButton.type = 'button';
    exportButton.id = 'offlineSyncExport';
    exportButton.addEventListener('click', exportBackup);
    const importButton = el('button', 'pwa-btn', '导入备份文件');
    importButton.type = 'button';
    importButton.id = 'offlineSyncImport';
    const importInput = el('input', '');
    importInput.type = 'file';
    importInput.id = 'offlineSyncImportFile';
    importInput.accept = '.json,application/json';
    importInput.hidden = true;
    importButton.addEventListener('click', () => importInput.click());
    importInput.addEventListener('change', async () => {
      const file = importInput.files?.[0];
      await importBackupFile(file);
      importInput.value = '';
    });
    backupActions.append(exportButton, importButton, importInput);
    backup.append(backupActions);
    container.append(backup);

    /* 本机数据清理 */
    const danger = el('section', 'pwa-sync-card pwa-sync-danger');
    danger.append(el('h4', 'pwa-quiz-subtitle', '清除本机离线数据'));
    danger.append(el('p', 'pwa-sync-note', '仅清除当前浏览器里的离线草稿、自测与记忆卡记录及同步标记，不会删除账号云端数据或主站数据。'));
    const reset = el('button', 'pwa-btn is-danger', '清除本机离线数据');
    reset.type = 'button';
    reset.id = 'offlineSyncReset';
    reset.addEventListener('click', resetLocalData);
    danger.append(reset);
    container.append(danger);
  }

  /* ---------------- 事件与启动 ---------------- */
  window.addEventListener('online', () => {
    setStatus('网络已恢复，准备检查并同步本机数据…', '');
    render();
    scheduleAutoSync(800);
  });
  window.addEventListener('offline', () => {
    setStatus('当前处于离线状态：修改会先保存在本机，联网后自动同步。', 'warn');
    render();
  });
  window.addEventListener('storage', event => {
    if (!event.key || !['offline-sync', 'offline-drafts', 'offline-quiz', 'offline-cards', 'offline-conflicts', 'offline-settings'].some(part => event.key.includes(part))) return;
    if (syncing) return;
    render();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && navigator.onLine && token() && readSettings().autoSync && !syncing) scheduleAutoSync(600);
  });

  render();
  if (navigator.onLine && token() && readSettings().autoSync) scheduleAutoSync(1500);
})();
