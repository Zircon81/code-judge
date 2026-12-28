import { savedNetwork, findServer, probeNetwork } from './pwa-network.js';
import { DRAFT_TEMPLATES } from './offline-data.js';
import { KEYS as OFFLINE_KEYS, normalizeDraftStore } from './offline-store.js';

(() => {
  const $ = id => document.getElementById(id);
  const LANGUAGE_LABELS = { python: 'Python', cpp: 'C++', c: 'C', text: '纯文本' };
  const EXTENSIONS = { python: 'py', cpp: 'cpp', c: 'c', text: 'txt' };
  const EXT_LANGUAGES = { py: 'python', cpp: 'cpp', cc: 'cpp', cxx: 'cpp', c: 'c', h: 'c', txt: 'text', md: 'text', json: 'text', log: 'text' };
  const STORE_KEY = OFFLINE_KEYS.drafts;
  const LEGACY_KEY = 'code-judge:offline-draft';
  const MAX_IMPORT_BYTES = 200 * 1024;
  const MAX_IMPORT_FILES = 12;

  /* ================= 工具函数 ================= */
  function formatTime(value) {
    const time = Number(value);
    if (!Number.isFinite(time) || time <= 0) return '';
    const date = new Date(time);
    const pad = number => String(number).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
  function shortTime(value) {
    const time = Number(value);
    if (!Number.isFinite(time) || time <= 0) return '';
    const date = new Date(time);
    const pad = number => String(number).padStart(2, '0');
    return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
  const newId = () => `draft-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

  /* ================= 本地草稿仓库 ================= */
  const code = $('offlineCode');
  const language = $('offlineLanguage');
  const titleInput = $('offlineTitle');
  const status = $('offlineStatus');
  const draftMeta = $('offlineDraftMeta');
  const lineNumbers = $('offlineLineNumbers');
  const draftList = $('offlineDraftList');
  const draftCount = $('offlineDraftCount');
  const draftSearch = $('offlineDraftSearch');
  const tabDraftCount = $('offlineTabDraftCount');

  let drafts = [];
  let deleted = [];
  let activeId = '';
  let dirty = false;
  let savedAt = 0;
  let saveTimer = 0;

  const current = () => drafts.find(item => item.id === activeId) || drafts[0];

  function setStatus(text, tone = '') {
    status.textContent = text;
    status.dataset.tone = tone;
  }
  function displayTitle(draft) {
    const explicit = String(draft?.title || '').trim();
    if (explicit) return explicit;
    const first = String(draft?.code || '').split('\n').map(line => line.trim()).find(Boolean);
    return first ? first.slice(0, 20) + (first.length > 20 ? '…' : '') : '未命名草稿';
  }
  function normalizeDraft(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const lang = Object.hasOwn(EXTENSIONS, raw.language) ? raw.language : 'python';
    const now = Date.now();
    const codeText = typeof raw.code === 'string' ? raw.code : '';
    return {
      id: typeof raw.id === 'string' && raw.id ? raw.id : newId(),
      title: String(raw.title || '').slice(0, 40),
      language: lang,
      code: codeText,
      createdAt: Number(raw.createdAt) || now,
      updatedAt: Number(raw.updatedAt) || now,
    };
  }
  function newDraftRecord({ title = '', language: lang = 'python', code: source = '' } = {}) {
    const now = Date.now();
    return {
      id: newId(),
      title: String(title || '').slice(0, 40),
      language: Object.hasOwn(EXTENSIONS, lang) ? lang : 'python',
      code: String(source ?? ''),
      createdAt: now,
      updatedAt: now,
    };
  }
  function persist() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ version: 3, activeId, drafts, deleted }));
      return true;
    } catch { return false; }
  }
  function bootDrafts() {
    let loaded = null;
    let restored = false;
    let recovered = false;
    let rawText = null;
    try { rawText = localStorage.getItem(STORE_KEY); } catch { rawText = null; }
    if (rawText) {
      try {
        const store = normalizeDraftStore(JSON.parse(rawText));
        if (store) {
          loaded = store;
          restored = store.drafts.some(item => item.code.trim().length > 0);
        } else recovered = true;
      } catch { recovered = true; }
      if (recovered) {
        /* 保留损坏原文，避免静默覆盖后无法人工恢复 */
        try { localStorage.setItem(STORE_KEY + ':corrupt', rawText.slice(0, 400000)); } catch { /* 忽略 */ }
      }
    }
    if (!loaded) {
      try {
        const legacy = JSON.parse(localStorage.getItem(LEGACY_KEY) || 'null');
        if (legacy && Object.hasOwn(EXTENSIONS, legacy.language) && typeof legacy.code === 'string') {
          const at = Number(legacy.savedAt) || Date.now();
          const draft = newDraftRecord({ title: '', language: legacy.language, code: legacy.code });
          draft.createdAt = draft.updatedAt = at;
          loaded = { version: 3, drafts: [draft], deleted: [], activeId: draft.id };
          restored = draft.code.trim().length > 0;
        }
      } catch { /* 忽略旧草稿 */ }
    }
    if (!loaded || !loaded.drafts.length) {
      const draft = newDraftRecord({});
      const list = loaded ? [...loaded.drafts, draft] : [draft];
      loaded = { version: 3, drafts: list, deleted: loaded?.deleted || [], activeId: activeId || draft.id };
    }
    drafts = loaded.drafts;
    deleted = Array.isArray(loaded.deleted) ? loaded.deleted : [];
    activeId = drafts.some(item => item.id === loaded.activeId) ? loaded.activeId : drafts[0].id;
    try { if (localStorage.getItem(LEGACY_KEY) !== null) localStorage.removeItem(LEGACY_KEY); } catch { /* 忽略 */ }
    savedAt = current().updatedAt;
    persist();
    return { restored, recovered };
  }

  /* ================= 编辑器与状态 ================= */
  function updateLineNumbers() {
    if (!lineNumbers) return;
    const count = Math.max(1, code.value.split('\n').length);
    lineNumbers.textContent = Array.from({ length: count }, (_, index) => index + 1).join('\n');
    lineNumbers.scrollTop = code.scrollTop;
  }
  function syncMeta() {
    if (!draftMeta) return;
    const chars = code.value.length;
    const lines = Math.max(1, code.value.split('\n').length);
    const state = dirty ? '有未保存的修改' : (savedAt ? `已保存 ${formatTime(savedAt)}` : '尚未保存到本机');
    draftMeta.textContent = `${chars} 字 · ${lines} 行 · ${state}`;
  }
  function renderEditor() {
    const draft = current();
    titleInput.value = draft.title;
    language.value = draft.language;
    code.value = draft.code;
    updateLineNumbers();
    syncMeta();
  }
  function renderList() {
    if (!draftList) return;
    const query = draftSearch.value.trim().toLowerCase();
    const visible = drafts.filter(draft => {
      if (!query) return true;
      return [draft.title, LANGUAGE_LABELS[draft.language], draft.code].join(' ').toLowerCase().includes(query);
    });
    draftCount.textContent = query ? `${visible.length} / ${drafts.length} 份` : `${drafts.length} 份`;
    if (tabDraftCount) tabDraftCount.textContent = String(drafts.length);
    draftList.replaceChildren();
    if (!visible.length) {
      const empty = document.createElement('p');
      empty.className = 'pwa-draft-empty';
      empty.textContent = '没有匹配的草稿';
      draftList.append(empty);
      return;
    }
    for (const draft of visible) {
      const item = document.createElement('div');
      item.className = 'pwa-draft-item' + (draft.id === activeId ? ' is-active' : '');
      item.setAttribute('role', 'listitem');
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'pwa-draft-open';
      open.setAttribute('aria-current', draft.id === activeId ? 'true' : 'false');
      const name = document.createElement('strong');
      name.textContent = displayTitle(draft);
      const meta = document.createElement('span');
      meta.className = 'pwa-draft-meta';
      const langMeta = document.createElement('span');
      langMeta.className = 'pwa-draft-lang';
      langMeta.textContent = `${LANGUAGE_LABELS[draft.language]} · ${draft.code.length} 字`;
      const timeMeta = document.createElement('span');
      timeMeta.className = 'pwa-draft-time';
      timeMeta.textContent = '· ' + shortTime(draft.updatedAt);
      meta.append(langMeta, timeMeta);
      open.append(name, meta);
      open.addEventListener('click', () => selectDraft(draft.id));
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'pwa-draft-remove';
      remove.textContent = '×';
      remove.title = '删除草稿';
      remove.setAttribute('aria-label', `删除草稿 ${displayTitle(draft)}`);
      remove.addEventListener('click', event => { event.stopPropagation(); deleteDraft(draft.id); });
      item.append(open, remove);
      draftList.append(item);
    }
  }
  function renderAll() {
    renderEditor();
    renderList();
  }

  function saveDraft({ silent = false } = {}) {
    const draft = current();
    if (!draft) return false;
    clearTimeout(saveTimer);
    saveTimer = 0;
    draft.title = String(titleInput.value || '').trim().slice(0, 40);
    draft.language = language.value;
    draft.code = code.value;
    draft.updatedAt = Date.now();
    const ok = persist();
    if (ok) {
      savedAt = draft.updatedAt;
      dirty = false;
      if (!silent) setStatus('已保存在当前设备。', 'ok');
    } else {
      dirty = true;
      setStatus('本机存储不可用，请下载草稿。', 'bad');
    }
    syncMeta();
    renderList();
    return ok;
  }
  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { if (dirty) saveDraft({ silent: true }); }, 650);
  }
  function flushDrafts() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = 0; }
    if (dirty) saveDraft({ silent: true });
  }

  function selectDraft(id) {
    if (id === activeId) return;
    flushDrafts();
    const next = drafts.find(item => item.id === id);
    if (!next) return;
    activeId = id;
    dirty = false;
    savedAt = next.updatedAt;
    persist();
    renderAll();
    setStatus(`已切换到草稿「${displayTitle(next)}」。`, '');
  }
  function createDraft(options = {}) {
    flushDrafts();
    const draft = newDraftRecord(options);
    drafts.unshift(draft);
    activeId = draft.id;
    dirty = false;
    savedAt = draft.updatedAt;
    persist();
    if (draftSearch.value) draftSearch.value = '';
    renderAll();
    code.focus();
    return draft;
  }
  function deleteDraft(id) {
    const target = drafts.find(item => item.id === id);
    if (!target) return;
    if (!confirm(`确定删除草稿「${displayTitle(target)}」？删除后无法恢复。`)) return;
    flushDrafts();
    const now = Date.now();
    deleted = [{ id: target.id, at: now }, ...deleted.filter(item => item.id !== target.id)].slice(0, 100);
    drafts = drafts.filter(item => item.id !== id);
    if (!drafts.length) drafts = [newDraftRecord({})];
    if (!drafts.some(item => item.id === activeId)) activeId = drafts[0].id;
    dirty = false;
    savedAt = current().updatedAt;
    persist();
    renderAll();
    setStatus(`已删除草稿「${displayTitle(target)}」。`, '');
  }
  function clearCurrent() {
    const draft = current();
    if (!code.value) { setStatus('当前草稿已是空白，无需清空。'); return; }
    if (!confirm(`确定清空草稿「${displayTitle(draft)}」的全部内容？`)) return;
    code.value = '';
    draft.code = '';
    dirty = true;
    updateLineNumbers();
    saveDraft({ silent: true });
    setStatus('草稿内容已清空，原内容未保留。', '');
    code.focus();
  }
  function downloadCurrent() {
    const draft = current();
    const ext = EXTENSIONS[language.value] || 'txt';
    const base = String(titleInput.value || '').trim().replace(/[\\/:*?"<>|]/g, '_').slice(0, 40) || 'offline-draft';
    const url = URL.createObjectURL(new Blob([code.value], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${base}.${ext}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus(`已发起文件下载（${base}.${ext}）。`, 'ok');
  }
  async function importFiles(fileList) {
    const files = [...(fileList || [])];
    if (!files.length) return;
    const budget = files.slice(0, MAX_IMPORT_FILES);
    let added = 0, skipped = 0, failed = 0;
    for (const file of budget) {
      if (file.size > MAX_IMPORT_BYTES) { skipped += 1; continue; }
      try {
        const text = await file.text();
        const extension = (file.name.split('.').pop() || '').toLowerCase();
        const lang = EXT_LANGUAGES[extension] || 'text';
        const title = file.name.replace(/\.[^.]+$/, '').slice(0, 40) || file.name.slice(0, 40);
        createDraft({ title, language: lang, code: text });
        added += 1;
      } catch { failed += 1; }
    }
    skipped += Math.max(0, files.length - budget.length);
    if (added) {
      setStatus(`已导入 ${added} 个文件为草稿${skipped ? `，${skipped} 个因体积或数量限制已跳过` : ''}${failed ? `，${failed} 个读取失败` : ''}。`, 'ok');
    } else {
      setStatus(skipped ? '所选文件超过 200 KB 或数量限制，未导入。' : '未能读取所选文件。', 'bad');
    }
  }

  /* ================= 编辑器交互 ================= */
  function markChanged() {
    dirty = true;
    syncMeta();
    scheduleSave();
  }
  function insertAtCursor(text) {
    const start = code.selectionStart ?? code.value.length;
    const end = code.selectionEnd ?? start;
    code.setRangeText(text, start, end, 'end');
    code.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function outdentLine() {
    const start = code.selectionStart ?? 0;
    const value = code.value;
    const lineStart = value.lastIndexOf('\n', start - 1) + 1;
    const match = value.slice(lineStart).match(/^ {1,4}/);
    if (!match) return;
    const removed = match[0].length;
    code.setRangeText('', lineStart, lineStart + removed, 'preserve');
    code.selectionStart = code.selectionEnd = Math.max(lineStart, start - removed);
    code.dispatchEvent(new Event('input', { bubbles: true }));
  }

  code.addEventListener('input', () => {
    current().code = code.value;
    updateLineNumbers();
    markChanged();
    renderList();
  });
  code.addEventListener('scroll', () => { if (lineNumbers) lineNumbers.scrollTop = code.scrollTop; });
  code.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Tab' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      if (event.shiftKey) outdentLine();
      else insertAtCursor('    ');
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const start = code.selectionStart;
      if (start !== code.selectionEnd) return;
      const before = code.value.slice(0, start);
      const line = before.slice(before.lastIndexOf('\n') + 1);
      const indent = (line.match(/^[ \t]*/) || [''])[0];
      const extra = /[{:\[(]$/.test(line.trimEnd()) ? '    ' : '';
      if (!indent && !extra) return;
      event.preventDefault();
      insertAtCursor('\n' + indent + extra);
    }
  });
  titleInput.addEventListener('input', () => {
    current().title = titleInput.value.trim().slice(0, 40);
    markChanged();
    renderList();
  });
  titleInput.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); code.focus(); }
  });
  language.addEventListener('change', () => {
    current().language = language.value;
    markChanged();
    renderList();
  });
  draftSearch.addEventListener('input', renderList);

  $('offlineCopy').addEventListener('click', () => {
    flushDrafts();
    const source = current();
    const baseTitle = (source.title.trim() || displayTitle(source)).slice(0, 34);
    const copy = newDraftRecord({ title: `${baseTitle} 副本`, language: source.language, code: source.code });
    drafts.unshift(copy);
    activeId = copy.id;
    dirty = false;
    savedAt = copy.updatedAt;
    persist();
    if (draftSearch.value) draftSearch.value = '';
    renderAll();
    setStatus(`已复制当前草稿为「${displayTitle(copy)}」。`, 'ok');
    code.focus();
  });
  $('offlineNew').addEventListener('click', () => {
    const draft = createDraft({});
    setStatus('已新建草稿，编辑内容会自动保存在当前设备。', 'ok');
    titleInput.focus();
    return draft;
  });
  $('offlineTemplate').addEventListener('change', event => {
    const template = DRAFT_TEMPLATES.find(item => item.id === event.target.value);
    event.target.value = '';
    if (!template) return;
    createDraft({ title: template.title, language: template.language, code: template.code });
    setStatus(`已从模板新建草稿「${template.label}」。`, 'ok');
  });
  $('offlineSave').addEventListener('click', () => saveDraft({ silent: false }));
  $('offlineDownload').addEventListener('click', downloadCurrent);
  $('offlineClear').addEventListener('click', clearCurrent);
  $('offlineDelete').addEventListener('click', () => deleteDraft(activeId));

  const importInput = $('offlineImportFile');
  $('offlineImport').addEventListener('click', () => importInput.click());
  importInput.addEventListener('change', async () => {
    await importFiles(importInput.files);
    importInput.value = '';
  });

  /* 拖拽文件导入 */
  const desk = document.querySelector('.pwa-desk-drafts');
  if (desk) {
    const hasFiles = event => [...(event.dataTransfer?.types || [])].includes('Files');
    desk.addEventListener('dragenter', event => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      desk.classList.add('is-drop');
    });
    desk.addEventListener('dragover', event => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      desk.classList.add('is-drop');
    });
    desk.addEventListener('dragleave', event => {
      if (event.relatedTarget && desk.contains(event.relatedTarget)) return;
      desk.classList.remove('is-drop');
    });
    desk.addEventListener('drop', event => {
      if (!event.dataTransfer?.files?.length) return;
      event.preventDefault();
      desk.classList.remove('is-drop');
      importFiles(event.dataTransfer.files);
    });
  }

  document.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 's') {
      event.preventDefault();
      saveDraft({ silent: false });
    }
  });
  window.addEventListener('beforeunload', flushDrafts);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushDrafts(); });

  /* 其他模块（云同步 / 备份导入 / 其他标签页）更新草稿仓库后刷新界面 */
  function reloadDraftsFromStore() {
    const previous = activeId;
    bootDrafts();
    dirty = false;
    savedAt = current().updatedAt;
    renderAll();
    if (activeId !== previous) titleInput.value = current().title;
  }
  window.addEventListener('offline:sync-before', flushDrafts);
  window.addEventListener('offline:data-changed', () => {
    flushDrafts();
    reloadDraftsFromStore();
  });
  window.addEventListener('storage', event => {
    if (event.key !== STORE_KEY || dirty) return;
    reloadDraftsFromStore();
  });

  /* ================= 智能重连 ================= */
  const box = document.querySelector('.pwa-reconnect');
  const reconnectStatus = $('pwaReconnectStatus');
  const link = $('pwaReconnectLink');
  const address = $('pwaReconnectAddress');
  const checkButton = $('pwaReconnectCheck');
  let reconnecting = false;
  let network;

  function setReconnect(text, tone) {
    reconnectStatus.textContent = text;
    if (tone) box.dataset.tone = tone; else delete box.dataset.tone;
  }
  function setBusy(busy) {
    if (!checkButton) return;
    checkButton.disabled = busy;
    checkButton.textContent = busy ? '正在匹配…' : '匹配服务器';
  }
  function found(result, automatic) {
    const target = new URL(location.pathname === '/admin.html' ? '/admin.html' : '/', result.url);
    link.href = target.href;
    link.hidden = false;
    const moved = target.origin !== location.origin;
    setReconnect('已匹配原服务器：' + target.origin + (moved ? '。点击连接即可切换入口，可能需要重新登录。' : '。可以继续使用原应用。'), 'ok');
    if (automatic && !dirty && !drafts.some(item => item.code.trim()) && !moved && location.pathname !== '/offline.html') location.reload();
  }
  async function reconnect() {
    if (reconnecting) return;
    reconnecting = true;
    try {
      network = network || await savedNetwork();
      if (!network) { setReconnect('此应用尚未保存服务器身份；请在浏览器中核实并打开新的固定入口。', 'warn'); return; }
      address.placeholder = network.stableUrl;
      const result = await findServer(network);
      if (result) found(result, true);
      else setReconnect('固定入口暂不可用，应用会自动重试。也可手动核对备用地址。', 'warn');
    } finally { reconnecting = false; }
  }
  async function checkAddress() {
    if (reconnecting) return;
    reconnecting = true;
    setBusy(true);
    try {
      network = network || await savedNetwork();
      if (!network) { setReconnect('未保存服务器身份，无法自动核对地址。', 'warn'); return; }
      setReconnect('正在核对服务器身份…', '');
      let candidate = address.value.trim() || network.stableUrl;
      try {
        const url = new URL(candidate.includes('://') ? candidate : network.scheme + '://' + candidate);
        if (!url.port && network.port) url.port = String(network.port);
        candidate = url.href;
      } catch { /* 保留原输入，交给 probeNetwork 判定 */ }
      const result = await probeNetwork(candidate, network.id);
      if (result) found(result, false);
      else setReconnect('该地址无法访问或服务器身份不匹配。', 'bad');
    } finally {
      reconnecting = false;
      setBusy(false);
    }
  }
  checkButton.onclick = checkAddress;
  address.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); checkAddress(); } });
  window.addEventListener('online', reconnect);
  setInterval(reconnect, 8000);

  /* ================= 启动 ================= */
  const templateSelect = $('offlineTemplate');
  for (const template of DRAFT_TEMPLATES) {
    if ([...templateSelect.options].some(option => option.value === template.id)) continue;
    const option = document.createElement('option');
    option.value = template.id;
    option.textContent = template.label;
    templateSelect.append(option);
  }
  const boot = bootDrafts();
  renderAll();
  if (boot.recovered) setStatus('本机草稿记录格式异常，已保留原始备份并新建草稿。', 'warn');
  else if (boot.restored) setStatus(`已恢复本机草稿（保存于 ${formatTime(savedAt)}）。`, 'ok');
  else setStatus('草稿自动保存在当前设备，不会提交到服务器。', '');
  reconnect();
})();
