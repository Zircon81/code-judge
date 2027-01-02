import qrcode from './vendor/qrcode.js';

const invoke = window.__TAURI__.core.invoke;
const $ = id => document.getElementById(id);
const form = $('pairForm');
const statusBar = $('status');
const DRAFT_KEY = 'cj:desktop:draft';

const state = {
  config: null,
  history: [],
  status: null,
  pairCode: '',
  busy: false,
  polling: null,
  diagText: '',
  fullscreen: true,
  autostart: null,
  prefs: { auto_connect: true },
  signature: null,
  health: null,
  tests: {},
  query: '',
  editingId: '',
  qrMode: 'link',
  pairUrl: '',
  qrData: '',
  autoHealTried: false,
};

/* ---------------- 基础 UI ---------------- */
function message(text, tone = '') {
  statusBar.textContent = text;
  statusBar.dataset.state = tone;
}
function setActionState(id, disabled, title) {
  const el = $(id);
  if (!el) return;
  el.disabled = !!disabled;
  if (title !== undefined) el.title = title;
}
function syncActionButtons() {
  const busy = !!state.busy;
  const hasServers = state.history.length > 0;
  const host = !!state.config?.host;
  const local = state.config?.local || null;
  const localId = local?.id || '';
  const service = !!state.status?.service;
  const platformOpen = !!state.status?.platform;
  const identity = ($('identity')?.value || '').trim();
  const address = ($('address')?.value || '').trim();
  const localFilled = !!local && identity.toLowerCase() === String(local.id || '').toLowerCase()
    && address === String(local.ip || '').trim();
  const hostHint = '仅服务器端可托管本机服务';
  const platformBusyHint = '判题平台窗口已打开，请先关闭后再操作';

  // 服务器档案与导出类
  setActionState('testAll', busy || !hasServers, hasServers ? '并行检测全部已保存服务器的连通性与证书' : '还没有保存的服务器');
  setActionState('exportServers', busy || !hasServers, hasServers ? '导出服务器档案 JSON 到下载目录' : '还没有保存的服务器');
  setActionState('clearHistory', busy || !hasServers, hasServers ? '清空服务器档案（不影响当前连接）' : '还没有保存的服务器');

  // 二维码与复制类
  setActionState('saveQr', busy || !state.pairCode, state.pairCode ? '保存二维码 PNG' : '尚未生成配对二维码');
  setActionState('copy', busy || !state.pairCode, state.pairCode ? '复制配对码' : '尚未生成配对码');
  setActionState('copyId', busy || !localId, localId ? '复制本机服务器标识' : '当前设备没有本机服务器标识');
  setActionState('copyLink', busy || !state.pairUrl, state.pairUrl ? '复制手机扫码链接' : '未启用手机扫码下载链接');

  // 连接表单
  setActionState('local', busy || !host || !local || platformOpen || localFilled,
    !host ? hostHint : !local ? '当前设备没有可用的本机服务器标识' : platformOpen ? platformBusyHint : localFilled ? '当前已是本机服务器' : '切换到本机服务器并连接');
  $('local').hidden = !host || !local;
  setActionState('connect', busy || platformOpen, platformOpen ? '判题平台窗口已打开，请先关闭后再切换服务器' : '连接并打开判题平台');
  setActionState('clearForm', busy || (!identity && !address), (!identity && !address) ? '输入框已为空' : '清空服务器标识与地址');
  setActionState('import', busy || platformOpen, platformOpen ? '请先关闭判题平台窗口，再导入新的二维码' : '导入二维码图片');
  setActionState('probe', busy, '测试服务器连通性与证书');

  // 本机服务控制
  setActionState('quickStart', busy || !host || !local || platformOpen,
    !host ? hostHint : !local ? '当前设备没有可用的本机服务器标识' : platformOpen ? platformBusyHint : '启动（或复用）本机服务、启用手机扫码下载并打开判题平台');
  setActionState('topQuickStart', busy || !host || !local || platformOpen,
    !host ? hostHint : !local ? '当前设备没有可用的本机服务器标识' : platformOpen ? platformBusyHint : '启动（或复用）本机服务、启用手机扫码下载并打开判题平台');
  setActionState('start', busy || !host || service, !host ? hostHint : service ? '本机服务已在运行' : '启动本机服务');
  setActionState('restart', busy || !host || !service || platformOpen,
    !host ? hostHint : !service ? '本机服务未启动，无需重启' : platformOpen ? '请先关闭判题平台窗口，保存工作后再重启服务' : '重启本机服务');
  setActionState('stop', busy || !host || !service || platformOpen,
    !host ? hostHint : !service ? '本机服务未运行，无需停止' : platformOpen ? '请先关闭判题平台窗口，保存工作后再停止服务' : '停止本机服务');
  setActionState('refreshStatus', busy, '刷新本机服务状态');

  // 账号、偏好与发布者信任
  setActionState('autostartToggle', busy, '登录 Windows 后自动在托盘运行');
  setActionState('signaturePill', busy, '查看发布者签名与信任状态');
  setActionState('recheckSignature', busy, '重新检测程序签名');
  setActionState('trustPublisherBtn', busy || !state.signature?.cert_bundled || state.signature?.state === 'trusted',
    state.signature?.state === 'trusted' ? '发布者证书已受本机信任' : !state.signature?.cert_bundled ? '当前构建未内置发布者证书' : '把内嵌的发布者证书导入本机受信任存储');
  setActionState('savePublisher', busy || !state.signature?.cert_bundled,
    state.signature?.cert_bundled ? '导出发布者证书' : '当前构建未内置发布者证书');

  // 平台窗口与其他入口
  setActionState('switchPlatform', busy || !platformOpen, platformOpen ? '切换到判题平台窗口' : '当前没有打开的平台窗口');
  setActionState('closePlatform', busy || !platformOpen, platformOpen ? '关闭判题平台窗口（连接器保持打开）' : '当前没有打开的平台窗口');
  setActionState('clearWebview', busy || platformOpen, platformOpen ? platformBusyHint : '清理网页缓存（各服务器登录状态与页面缓存）');
  setActionState('revealData', busy, '打开应用数据目录');
  setActionState('revealInstall', busy, '打开客户端程序目录');
  setActionState('saveCa', busy, '导出 CA 证书到下载目录');
  setActionState('forgetPair', busy, '清除当前连接记录');
  setActionState('offline', busy, '打开离线工作台');
  setActionState('pastePair', busy, '从剪贴板读取配对码或服务器标识');

  // 二维码模式
  setActionState('qrModeLink', busy || !host || (platformOpen && !state.pairUrl),
    !host ? hostHint : (platformOpen && !state.pairUrl) ? platformBusyHint : '扫码下载并配对（手机相机扫码打开下载页）');
  setActionState('qrModeCode', busy, '仅配对码二维码');

  // 服务器列表条目：平台窗口打开时不允许直接连接切换服务器
  for (const el of document.querySelectorAll('.history-main')) {
    el.disabled = busy || platformOpen;
    el.title = platformOpen ? platformBusyHint : '点击连接此服务器';
  }
}
function setBusy(value, label = '') {
  state.busy = value;
  for (const el of document.querySelectorAll('button, select, input[type="checkbox"]')) {
    el.disabled = value;
  }
  if (value && label) message(label, 'busy');
  if (!value) syncActionButtons();
}
async function run(action, label = '') {
  if (state.busy) return;
  setBusy(true, label);
  try { await action(); }
  catch (error) { message(String(error?.message || error), 'error'); }
  finally { setBusy(false); }
}
function parseCode(value) {
  const match = /^CJ1:([0-9a-f]{24})@((?:\d{1,3}\.){3}\d{1,3})$/i.exec(String(value || '').trim());
  if (!match) return false;
  $('identity').value = match[1].toLowerCase();
  $('address').value = match[2];
  return true;
}
/** 解析命令行 --connect 参数：支持配对码、id@ip、24 位标识或下载链接中的配对码。 */
function parseConnectArg(input) {
  let value = String(input ?? '').trim();
  if (!value) return false;
  try { value = decodeURIComponent(value); } catch { /* 保留原文继续解析 */ }
  const full = /CJ1:([0-9a-f]{24})@((?:\d{1,3}\.){3}\d{1,3})/i.exec(value);
  if (full) {
    $('identity').value = full[1].toLowerCase();
    $('address').value = full[2];
    return true;
  }
  const idIp = /^([0-9a-f]{24})@((?:\d{1,3}\.){3}\d{1,3})$/i.exec(value);
  if (idIp) {
    $('identity').value = idIp[1].toLowerCase();
    $('address').value = idIp[2];
    return true;
  }
  const id = /^([0-9a-f]{24})$/i.exec(value);
  if (id) {
    $('identity').value = id[1].toLowerCase();
    $('address').value = '';
    return true;
  }
  return false;
}
function fill(pair) {
  if (!pair) return;
  $('identity').value = pair.id || '';
  $('address').value = pair.ip || '';
  if (!state.busy) syncActionButtons();
}
function rememberDraft() {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({
      identity: $('identity').value.trim(),
      address: $('address').value.trim(),
    }));
  } catch { /* 忽略存储失败 */ }
}
function restoreDraft() {
  try {
    const draft = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
    if (!draft || (!draft.identity && !draft.address)) return false;
    $('identity').value = draft.identity || '';
    $('address').value = draft.address || '';
    return true;
  } catch { return false; }
}

/* ---------------- 全屏与开机自启 ---------------- */
function fullscreenIcon(fullscreen) {
  const paths = fullscreen
    ? '<path d="M9 4v5H4"/><path d="M15 4v5h5"/><path d="M15 20v-5h5"/><path d="M9 20v-5H4"/>'
    : '<path d="M4 9h5V4"/><path d="M20 9h-5V4"/><path d="M20 15h-5v5"/><path d="M4 15h5v5"/>';
  return '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths + '</svg>';
}
function updateFullscreenLabel() {
  const button = $('fullscreenToggle');
  if (!button) return;
  button.innerHTML = fullscreenIcon(state.fullscreen);
  button.title = (state.fullscreen ? '退出全屏' : '进入全屏') + '（F11）';
  button.setAttribute('aria-label', button.title);
  button.setAttribute('aria-pressed', state.fullscreen ? 'true' : 'false');
}
async function refreshWindowState() {
  try {
    const info = await invoke('window_state');
    state.fullscreen = !!info?.fullscreen;
    updateFullscreenLabel();
  } catch { /* 读取窗口状态失败不打断主流程 */ }
}
async function toggleFullscreen() {
  state.fullscreen = await invoke('toggle_fullscreen');
  updateFullscreenLabel();
  message(state.fullscreen ? '已切换为全屏显示（F11 可切换）。' : '已退出全屏，可按 F11 或点击右上角按钮重新全屏。', 'ok');
}
function paintAutostart() {
  const button = $('autostartToggle');
  if (!button) return;
  const enabled = !!state.autostart?.enabled;
  button.textContent = '开机自启 · ' + (enabled ? '开' : '关');
  button.classList.toggle('is-on', enabled);
  button.setAttribute('aria-pressed', enabled ? 'true' : 'false');
  const hint = enabled
    ? '已开启：登录 Windows 后自动在托盘后台运行，点击关闭'
    : '未开启：点击后登录 Windows 自动在托盘启动';
  button.title = hint + (state.autostart?.command ? '\n命令：' + state.autostart.command : '');
}
async function refreshAutostart() {
  try {
    state.autostart = await invoke('autostart_status');
    paintAutostart();
  } catch { /* 自启状态读取失败不影响连接 */ }
}
/* ---------------- 签名与信任 ---------------- */
function signatureView(info) {
  switch (info?.state) {
    case 'trusted':
      return { text: '发布者签名有效', tone: 'trusted', detail: info.detail || '程序已签名且发布者证书受本机信任。', badge: 'ok' };
    case 'untrusted':
      return { text: '已签名 · 尚未受信任', tone: 'untrusted', detail: info.detail || '程序已使用发布者证书签名，但本机尚未信任该证书。', badge: 'warn' };
    case 'unsigned':
      return { text: '程序未签名', tone: 'unsigned', detail: info.detail || '当前程序未包含 Authenticode 代码签名。', badge: 'warn' };
    case 'invalid':
      return { text: '签名校验失败', tone: 'invalid', detail: info.detail || '程序签名无效，文件可能已被修改。', badge: 'bad' };
    default:
      return { text: '签名状态未知', tone: 'unsigned', detail: info?.detail || '未能读取程序签名状态。', badge: 'warn' };
  }
}
function paintSignature(info) {
  state.signature = info;
  const view = signatureView(info);
  const pill = $('signaturePill');
  pill.textContent = view.text;
  pill.classList.remove('is-trusted', 'is-untrusted', 'is-unsigned', 'is-invalid');
  pill.classList.add('is-' + view.tone);
  pill.title = view.detail + '（点击查看发布者签名与信任中心）';

  $('trustSummary').textContent = view.text;
  const badge = $('trustBadge');
  badge.classList.remove('is-ok', 'is-bad', 'is-warn');
  badge.classList.add('is-' + view.badge);
  $('trustBadgeText').textContent = view.text;
  $('trustDetail').textContent = view.detail;
  $('trustIssuer').textContent = info?.publisher || 'Zircon81 Code Judge';
  $('trustPublisherBtn').hidden = info?.state === 'trusted';
  const bundled = !!info?.cert_bundled;
  $('trustPublisherBtn').title = bundled ? '把内嵌的发布者证书导入当前用户的受信任根与受信任发布者' : '当前构建未内置发布者证书';
  $('savePublisher').title = bundled ? '导出 CodeJudge-Publisher.cer 到下载目录' : '当前构建未内置发布者证书';
  if (!state.busy) syncActionButtons();
}
async function refreshSignature() {
  try {
    paintSignature(await invoke('signature_status'));
  } catch (error) {
    paintSignature({ state: 'unknown', detail: String(error?.message || error), cert_bundled: false });
  }
}
/* ---------------- 本机服务健康信息 ---------------- */
function paintServiceInfo() {
  const info = state.health;
  const el = $('serviceInfo');
  if (!info?.ok) {
    el.hidden = true;
    el.textContent = '';
    return;
  }
  const parts = ['本机服务就绪'];
  if (info.questions != null) parts.push(`题库 ${info.questions} 题`);
  if (info.python) parts.push(`Python ${info.python}`);
  if (info.node) parts.push(`Node ${info.node}`);
  if (info.isolation) parts.push(`隔离方式 ${info.isolation}`);
  el.textContent = parts.join(' · ');
  el.hidden = false;
}
async function refreshServiceInfo() {
  const local = state.config?.local;
  if (!state.status?.host || !state.status?.service || !local?.id) {
    state.health = null;
    paintServiceInfo();
    return;
  }
  try {
    const result = await invoke('probe_server', { id: local.id, ip: '127.0.0.1' });
    state.health = result?.reachable ? result.health : null;
  } catch {
    state.health = null;
  }
  paintServiceInfo();
}
function formatTime(ms) {
  if (!ms) return '未知时间';
  const diff = Date.now() - Number(ms);
  if (diff >= 0 && diff < 60_000) return '刚刚';
  if (diff >= 0 && diff < 3_600_000) return Math.floor(diff / 60_000) + ' 分钟前';
  if (diff >= 0 && diff < 86_400_000) return Math.floor(diff / 3_600_000) + ' 小时前';
  try { return new Date(Number(ms)).toLocaleString('zh-CN', { hour12: false }); }
  catch { return new Date(Number(ms)).toLocaleString(); }
}
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { /* ignore */ }
    area.remove();
    return ok;
  }
}
async function flash(button, text = '已复制') {
  const prior = button.textContent;
  button.textContent = text;
  setTimeout(() => { if (button.isConnected) button.textContent = prior; }, 1500);
}

/* ---------------- 我的服务器 ---------------- */
function shortId(id) {
  return id.slice(0, 10) + '…' + id.slice(-6);
}
function visibleHistory() {
  const query = state.query.trim().toLowerCase();
  if (!query) return state.history;
  return state.history.filter(item =>
    (item.name || '').toLowerCase().includes(query)
    || item.id.includes(query)
    || (item.ip || '').includes(query));
}
function iconButton(glyph, title, label, className = '') {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'icon-btn ' + className;
  button.title = title;
  button.setAttribute('aria-label', label);
  button.textContent = glyph;
  return button;
}
function savedTest(item) {
  if (state.tests[item.id]) return state.tests[item.id];
  if (item.last_checked) return { reachable: !!item.online, latency_ms: item.latency_ms || 0, stale: true };
  return null;
}
function testCaption(test, item) {
  if (!test || test.state === 'testing') return { text: '检测中…', tone: 'testing' };
  if (test.stale) {
    const when = formatTime(item.last_checked);
    if (test.reachable) {
      return { text: `上次在线${test.latency_ms ? ' · ' + test.latency_ms + ' ms' : ''} · ${when}`, tone: 'online' };
    }
    return { text: `上次未连接 · ${when}`, tone: 'offline' };
  }
  if (test.reachable) {
    const extra = test.discovered ? ' · 自动发现' : '';
    const moved = test.resolved_ip && test.resolved_ip !== item.ip ? ` · 新地址 ${test.resolved_ip}` : '';
    return { text: `在线 · ${test.latency_ms} ms${extra}${moved}`, tone: 'online' };
  }
  return { text: `未连接 · ${test.latency_ms} ms`, tone: 'offline' };
}
function renderHistory(list) {
  state.history = Array.isArray(list) ? list : [];
  const ul = $('history');
  ul.replaceChildren();
  $('historyCount').textContent = state.history.length + ' 条';
  $('historyEmpty').hidden = state.history.length > 0;
  const rows = visibleHistory();
  $('historyNote').hidden = !(state.history.length > 0 && rows.length === 0);

  for (const item of rows) {
    const li = document.createElement('li');
    li.className = 'history-item';
    const test = savedTest(item);
    if (test) li.classList.add('is-' + testCaption(test, item).tone);
    li.dataset.id = item.id;

    const pin = iconButton(item.pinned ? '★' : '☆', item.pinned ? '取消置顶' : '置顶到顶部',
      (item.pinned ? '取消置顶 ' : '置顶 ') + item.id, 'pin-btn' + (item.pinned ? ' is-active' : ''));
    pin.addEventListener('click', event => {
      event.stopPropagation();
      run(async () => {
        renderHistory(await invoke('pin_server', { id: item.id, pinned: !item.pinned }));
        message(item.pinned ? '已取消置顶。' : '已置顶，优先显示在列表顶部。', 'ok');
      });
    });

    const body = document.createElement('div');
    body.className = 'history-body';
    if (state.editingId === item.id) {
      const row = document.createElement('div');
      row.className = 'rename-row';
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'rename-input';
      input.maxLength = 24;
      input.value = item.name || '';
      input.placeholder = '给服务器起个名字（最多 24 字）';
      input.setAttribute('aria-label', '服务器别名');
      const save = document.createElement('button');
      save.type = 'button';
      save.className = 'btn small primary';
      save.textContent = '保存';
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'btn small ghost';
      cancel.textContent = '取消';
      const commit = () => run(async () => {
        state.editingId = '';
        renderHistory(await invoke('rename_server', { id: item.id, name: input.value }));
        message(input.value.trim() ? '别名已保存。' : '已清除别名。', 'ok');
      });
      const abort = () => {
        state.editingId = '';
        renderHistory(state.history);
      };
      save.addEventListener('click', commit);
      cancel.addEventListener('click', abort);
      input.addEventListener('keydown', event => {
        if (event.key === 'Enter') { event.preventDefault(); commit(); }
        else if (event.key === 'Escape') { event.preventDefault(); abort(); }
      });
      row.append(input, save, cancel);
      body.append(row);
      queueMicrotask(() => { input.focus(); input.select(); });
    } else {
      const main = document.createElement('button');
      main.type = 'button';
      main.className = 'history-main';
      main.title = '点击连接此服务器';
      const dot = document.createElement('span');
      dot.className = 'history-dot';
      const info = document.createElement('span');
      info.className = 'history-info';
      const title = document.createElement('span');
      title.className = 'history-id';
      title.textContent = item.name ? item.name : shortId(item.id);
      const meta = document.createElement('span');
      meta.className = 'history-meta';
      const parts = [item.ip, `${item.count || 1} 次连接`, formatTime(item.last_ok || item.at)];
      if (item.questions) parts.push(`${item.questions} 题`);
      if (item.name) parts.push(shortId(item.id));
      meta.textContent = parts.join(' · ');
      info.append(title, meta);
      if (test) {
        const badge = document.createElement('span');
        badge.className = 'history-test';
        badge.textContent = testCaption(test, item).text;
        info.append(badge);
      }
      main.append(dot, info);
      main.addEventListener('click', () => {
        if (state.busy) return;
        $('identity').value = item.id;
        $('address').value = test?.resolved_ip || item.ip;
        rememberDraft();
        run(connect);
      });
      main.addEventListener('dblclick', event => {
        event.preventDefault();
        if (state.busy) return;
        state.editingId = item.id;
        renderHistory(state.history);
      });
      body.append(main);
    }

    const actions = document.createElement('div');
    actions.className = 'history-actions';
    const edit = iconButton('✎', '设置别名（也可双击条目）', '设置别名 ' + item.id, 'edit-btn');
    edit.addEventListener('click', event => {
      event.stopPropagation();
      if (state.busy) return;
      state.editingId = state.editingId === item.id ? '' : item.id;
      renderHistory(state.history);
    });
    const remove = iconButton('×', '从我的服务器移除', '移除 ' + item.id);
    remove.addEventListener('click', event => {
      event.stopPropagation();
      run(async () => {
        renderHistory(await invoke('forget_recent', { id: item.id }));
        delete state.tests[item.id];
        message('已从我的服务器中移除。', 'ok');
        refreshStatus().catch(() => {});
      });
    });
    actions.append(edit, remove);
    li.append(pin, body, actions);
    ul.append(li);
  }
  if (!state.busy) syncActionButtons();
}
async function testAllServers() {
  if (!state.history.length) {
    message('还没有保存的服务器，请先连接一次。', 'warn');
    return;
  }
  for (const item of state.history) state.tests[item.id] = { state: 'testing' };
  renderHistory(state.history);
  message(`正在并行检测 ${state.history.length} 台服务器的连通性与证书…`, 'busy');
  let results;
  try {
    results = await invoke('test_servers');
  } catch (error) {
    state.tests = {};
    renderHistory(await invoke('history').catch(() => state.history));
    throw error;
  }
  for (const result of results) state.tests[result.id] = { ...result, state: 'done' };
  renderHistory(await invoke('history').catch(() => state.history));
  const ok = results.filter(item => item.reachable).length;
  message(`检测完成：${ok}/${results.length} 台服务器可达。`, ok ? 'ok' : 'warn');
}
async function exportServers() {
  if (!state.history.length) {
    message('还没有保存的服务器，请先连接一次。', 'warn');
    return;
  }
  const saved = await invoke('export_servers');
  message('服务器档案已导出到：' + saved, 'ok');
}
async function importServersFile(file) {
  if (!file) return;
  if (file.size > 256 * 1024) throw new Error('服务器档案超过 256 KB，无法导入。');
  const text = await file.text();
  const result = await invoke('import_servers', { data: text });
  state.query = '';
  $('serverSearch').value = '';
  state.editingId = '';
  renderHistory(result.list);
  const changed = (result.added || 0) + (result.updated || 0) > 0;
  message(
    `导入完成：新增 ${result.added} 台，合并 ${result.updated} 台，跳过 ${result.skipped} 条无效记录。`,
    changed ? 'ok' : 'warn'
  );
}

/* ---------------- 运行状态 ---------------- */
function paintStatus(info) {
  state.status = info;
  const service = !!info?.service;
  const host = !!info?.host;
  $('role').textContent = host ? '服务器端 · 可托管本机服务' : '客户端';
  $('local').hidden = !host || !state.config?.local;
  $('host').hidden = !host;

  const pill = $('servicePill');
  pill.classList.toggle('is-ok', service);
  pill.classList.toggle('pill-muted', !service);
  $('servicePillText').textContent = service ? '本机服务运行中' : (host ? '本机服务未启动' : '未检测到本机服务');
  pill.hidden = !host && !service;
  $('closePlatform').hidden = !info?.platform;
  $('switchPlatform').hidden = !info?.platform;
  if (!service) {
    state.health = null;
    paintServiceInfo();
  }

  const stateEl = $('serviceState');
  stateEl.classList.toggle('is-ok', service);
  stateEl.classList.toggle('is-bad', !!host && !service);
  $('serviceStateText').textContent = service ? '运行中' : '未启动';
  if (!state.busy) syncActionButtons();
}
async function refreshStatus() {
  try { paintStatus(await invoke('runtime_status')); }
  catch { /* 轮询失败不打断界面 */ }
}

/* ---------------- 连接与配对 ---------------- */
async function refresh() {
  const [config, history, autostart, prefs, signature] = await Promise.all([
    invoke('settings'),
    invoke('history'),
    invoke('autostart_status').catch(() => null),
    invoke('get_prefs').catch(() => null),
    invoke('signature_status').catch(() => null),
  ]);
  state.config = config;
  if (autostart) {
    state.autostart = autostart;
    paintAutostart();
  }
  if (prefs) {
    state.prefs = prefs;
    $('autoConnect').checked = prefs.auto_connect !== false;
  }
  paintSignature(signature);
  $('auto').checked = !!config.auto;
  $('local').hidden = !config.host || !config.local;
  $('host').hidden = !config.host;
  $('topQuickStart').hidden = !config.host;

  const select = $('adapters');
  const prior = select.value;
  select.replaceChildren(...config.addresses.map(({ kind, ip }) => new Option(kind + ' · ' + ip, ip)));
  if (config.addresses.some(adapter => adapter.ip === prior)) select.value = prior;
  share();
  renderHistory(history);
  await refreshStatus();
  await refreshWindowState();
  syncActionButtons();
  if (config.host && state.status?.service) refreshServiceInfo().catch(() => {});
}

function paintQrModes() {
  const linkReady = !!state.pairUrl;
  const linkOn = state.qrMode === 'link' && linkReady;
  $('qrModeLink').classList.toggle('primary', linkOn);
  $('qrModeLink').classList.toggle('ghost', !linkOn);
  $('qrModeLink').setAttribute('aria-pressed', linkOn ? 'true' : 'false');
  $('qrModeCode').classList.toggle('primary', !linkOn);
  $('qrModeCode').classList.toggle('ghost', linkOn);
  $('qrModeCode').setAttribute('aria-pressed', !linkOn ? 'true' : 'false');
  $('qrModeLink').title = linkReady
    ? '手机相机扫码打开下载页：下载 Android / 鸿蒙客户端并附带配对码'
    : '点击自动重启本机服务并启用手机扫码下载（旧版服务缺少下载端口时）';
  $('qrModeLink').disabled = state.busy;
  $('qrModeCode').disabled = state.busy;
}
function share() {
  const value = $('adapters').value;
  const local = state.config?.local;
  const canvas = $('qr');
  if (!local || !value) {
    state.pairCode = '';
    state.pairUrl = '';
    state.qrData = '';
    $('code').textContent = '当前没有可用的接入网卡';
    $('qrLink').textContent = '—';
    $('qrCaption').textContent = '手机端扫码连接';
    paintQrModes();
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    syncActionButtons();
    return;
  }
  const rawCode = 'CJ1:' + local.id + '@' + value;
  const port = Number(state.config?.download_port || 0);
  const url = port > 0 ? `http://${value}:${port}/dl?c=${rawCode}` : '';
  state.pairCode = rawCode;
  state.pairUrl = url;
  state.qrData = (state.qrMode === 'link' && url) ? url : rawCode;
  $('code').textContent = rawCode;
  $('qrLink').textContent = url || '未启用手机下载服务（请启动本机服务并确认 8080 端口可用）';
  const linkOn = state.qrMode === 'link' && !!url;
  $('qrCaption').textContent = linkOn ? '手机扫码：下载客户端并连接' : '手机端扫码连接';
  paintQrModes();
  syncActionButtons();

  const qr = qrcode(0, 'M');
  qr.addData(state.qrData);
  qr.make();
  const count = qr.getModuleCount();
  const scale = 5;
  const pad = 4;
  canvas.width = canvas.height = (count + pad * 2) * scale;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#0b1220';
  for (let y = 0; y < count; y++) {
    for (let x = 0; x < count; x++) {
      if (qr.isDark(y, x)) ctx.fillRect((x + pad) * scale, (y + pad) * scale, scale, scale);
    }
  }
}

async function connect() {
  if (state.status?.platform) {
    await invoke('focus_platform');
    message('判题平台窗口已打开；连接器保持打开，可直接按 Alt+Tab 在两个窗口间切换。', 'ok');
    return;
  }
  const id = $('identity').value.trim().toLowerCase();
  const ip = $('address').value.trim();
  if (!/^[a-f0-9]{24}$/.test(id)) {
    message('服务器标识应为 24 位十六进制字符；也可以直接粘贴完整配对码。', 'warn');
    $('identity').focus();
    return;
  }
  if (ip && !/^(?:\d{1,3}\.){3}\d{1,3}$/.test(ip)) {
    message('请输入有效的局域网 IPv4 地址，或留空自动查找。', 'warn');
    $('address').focus();
    return;
  }
  message('正在验证 HTTPS 证书和服务器身份…', 'busy');
  await invoke('connect', { id, ip });
  rememberDraft();
  message('判题平台窗口已打开；连接器保持打开，可用 Alt+Tab 在两个窗口间切换。', 'ok');
  await refresh();
}

async function pastePairFromClipboard() {
  if (!navigator.clipboard?.readText) {
    throw new Error('当前环境不支持读取剪贴板，请在服务器标识输入框中按 Ctrl+V 粘贴。');
  }
  let text;
  try {
    text = await navigator.clipboard.readText();
  } catch {
    throw new Error('无法读取剪贴板（可能被系统禁止），请在服务器标识输入框中按 Ctrl+V 粘贴。');
  }
  const raw = String(text || '').trim();
  if (!raw) throw new Error('剪贴板为空，请先复制配对码或服务器标识。');
  const code = /CJ1:[0-9a-f]{24}@(?:\d{1,3}\.){3}\d{1,3}/i.exec(raw);
  if (code && parseCode(code[0])) {
    rememberDraft();
    message('已从剪贴板识别配对码并填入，点击「连接平台」开始。', 'ok');
    return;
  }
  const id = /[0-9a-f]{24}/i.exec(raw);
  if (id) {
    $('identity').value = id[0].toLowerCase();
    rememberDraft();
    message('已从剪贴板识别 24 位服务器标识，点击「连接平台」开始。', 'ok');
    return;
  }
  throw new Error('剪贴板中没有找到 CJ1 配对码或 24 位服务器标识。');
}

async function probeServer() {
  let raw = $('identity').value.trim();
  let ip = $('address').value.trim();
  const full = /^CJ1:([0-9a-f]{24})@((?:\d{1,3}\.){3}\d{1,3})$/i.exec(raw);
  if (full) {
    raw = full[1].toLowerCase();
    ip = full[2];
    $('identity').value = raw;
    $('address').value = ip;
  } else {
    raw = raw.toLowerCase();
  }
  if (!/^[a-f0-9]{24}$/.test(raw)) {
    message('服务器标识应为 24 位十六进制字符；也可以直接粘贴完整配对码。', 'warn');
    $('identity').focus();
    return;
  }
  if (ip && !/^(?:\d{1,3}\.){3}\d{1,3}$/.test(ip)) {
    message('请输入有效的局域网 IPv4 地址，或留空自动查找。', 'warn');
    $('address').focus();
    return;
  }
  message('正在测试服务器连通性与证书…', 'busy');
  const result = await invoke('probe_server', { id: raw, ip });
  if (result?.reachable) {
    if (result.ip && result.ip !== ip) {
      $('address').value = result.ip;
      rememberDraft();
    }
    const parts = ['服务器可达', result.ip, `耗时 ${result.latency_ms} ms${result.discovered ? '（自动发现）' : ''}`];
    const health = result.health;
    if (health?.ok) {
      if (health.questions != null) parts.push(`题库 ${health.questions} 题`);
      if (health.python) parts.push(`Python ${health.python}`);
      if (health.node) parts.push(`Node ${health.node}`);
    }
    message(parts.join(' · '), 'ok');
  } else {
    message(`未找到可验证的服务器（耗时 ${result?.latency_ms ?? 0} ms），请检查网络、服务器标识与 CA 证书。`, 'warn');
  }
}

async function startService() {
  message('正在启动本机服务，等待题库与判题环境就绪…', 'busy');
  const pair = await invoke('service', { start: true });
  fill(pair);
  await refresh();
  message(pair ? '本机服务已启动，可开始配对或连接。' : '本机服务已启动。', 'ok');
}
async function restartService() {
  if (!confirm('重启本机服务会短暂中断其他设备的访问。确认重启？')) return;
  message('正在重启本机服务，等待题库与判题环境就绪…', 'busy');
  const pair = await invoke('restart_service');
  fill(pair);
  await refresh();
  message('本机服务已重启完成，可继续配对或连接。', 'ok');
}
async function stopService() {
  if (!confirm('停止本机服务会中断其他设备的访问。确认停止？')) return;
  message('正在停止本机服务…', 'busy');
  await invoke('service', { start: false });
  await refresh();
  message('本机服务已停止。', 'ok');
}
/** 重启本机服务以加载最新服务端代码（启用 /dl 手机下载端口），返回下载端口是否就绪。 */
async function restartForDownload() {
  const pair = await invoke('restart_service');
  if (pair) fill(pair);
  await refresh();
  return Number(state.config?.download_port || 0) > 0;
}
/** 启动时检测：本机服务在运行但缺少 downloadPort（旧版服务），自动重启一次以启用扫码下载。 */
async function ensureDownloadCapability() {
  if (state.autoHealTried) return;
  if (!state.config?.host || !state.status?.service) return;
  if (Number(state.config?.download_port || 0) > 0) return;
  state.autoHealTried = true;
  message('检测到本机服务仍在运行旧版本，正在自动重启并启用手机扫码下载…', 'busy');
  try {
    const enabled = await restartForDownload();
    message(enabled
      ? `本机服务已更新，手机扫码下载已启用（端口 ${state.config.download_port}）。`
      : '本机服务已重启，但手机下载服务未启用：请检查 8080 端口占用或防火墙是否放行。', enabled ? 'ok' : 'warn');
  } catch (error) {
    message('自动重启本机服务失败：' + String(error?.message || error) + '；可在「本机服务」点击「重启服务」重试。', 'warn');
  }
}
/** 一键启动：启动/复用本机服务 → 确保扫码下载端口 → 打开判题平台。 */
async function quickStartPlatform() {
  if (!state.config?.local) throw new Error('当前设备没有可用的本机服务器标识。');
  if (!state.status?.service) {
    message('正在启动本机服务，等待题库与判题环境就绪…', 'busy');
    const started = await invoke('service', { start: true });
    if (started) fill(started);
    await refresh();
  }
  if (!Number(state.config?.download_port || 0)) {
    try { await restartForDownload(); } catch { /* 下载服务暂不可用不阻塞平台连接 */ }
  }
  fill(state.config.local);
  rememberDraft();
  await connect();
}

async function importImage(file) {
  if (!file) return;
  if (file.size > 12 * 1024 * 1024) throw new Error('请选择小于 12 MB 的二维码图片。');
  const img = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  img.close();
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  if (typeof window.jsQR !== 'function') throw new Error('二维码识别模块尚未就绪，请稍后重试。');
  const result = window.jsQR(pixels.data, canvas.width, canvas.height);
  if (!result || !parseCode(result.data)) throw new Error('未识别到有效的 Code Judge 配对码。');
  rememberDraft();
  await connect();
}

/* ---------------- 诊断 ---------------- */
function renderDiagnostics(info) {
  const grid = $('diagGrid');
  grid.replaceChildren();
  const now = new Date().toLocaleString('zh-CN', { hour12: false });
  const rows = [
    ['客户端版本', 'v' + info.version],
    ['启动方式', info.launch_mode || '标准全屏启动'],
    ['操作系统', info.windows || info.os],
    ['运行架构', info.os + ' · ' + info.arch],
    ['WebView2 运行时', info.webview2 || '未检测到'],
    ['代码签名', info.signature || '未知'],
    ['发布者证书', info.publisher_cert ? '已内置（可导出 / 本机信任）' : '未内置'],
    ['系统代理', info.proxy || '未知'],
    ['窗口模式', state.fullscreen ? '全屏' : '窗口'],
    ['本机服务', info.service ? '运行中（端口 443 可连接）' : '未启动'],
    ['手机客户端下载', info.download_port ? '已启用（端口 ' + info.download_port + ' · /dl）' : '未启用'],
    ['当前角色', info.host ? '服务器端' : '客户端'],
    ['平台窗口', info.platform_open ? '已打开' : '未打开'],
    ['随客户端启动', info.auto ? '已开启' : '已关闭（手动启动）'],
    ['开机自启', info.autostart ? '已开启（登录后托盘运行）' : '未开启'],
    ['本地服务目录', info.launcher ? '已就绪（tools/launcher.mjs）' : '未找到'],
    ['本机服务器标识', info.local_id || '未检测到本地服务目录'],
    ['本机局域网地址', (info.local_addresses || []).join('、') || '未检测到'],
    ['服务器档案', String((info.recent || []).length) + ' 条'],
    ['内置离线工作台', info.offline_ready ? '已内嵌（offline/index.html）' : '不可用'],
    ['内置 CA 证书', '已内嵌（可导出安装）'],
    ['诊断时间', now],
  ];
  for (const [label, value] of rows) {
    const item = document.createElement('dl');
    item.className = 'diag-item';
    const dt = document.createElement('dt');
    dt.textContent = label;
    const dd = document.createElement('dd');
    dd.textContent = value;
    item.append(dt, dd);
    grid.append(item);
  }
  const wide = [
    ['程序路径', info.exe_path],
    ['导出目录', info.download_dir],
    ['连接信息文件', info.pair_file],
  ];
  for (const [label, value] of wide) {
    if (!value) continue;
    const item = document.createElement('dl');
    item.className = 'diag-item wide';
    const dt = document.createElement('dt');
    dt.textContent = label;
    const dd = document.createElement('dd');
    dd.textContent = value;
    item.append(dt, dd);
    grid.append(item);
  }
  const lines = [
    'Code Judge Desktop ' + info.version,
    '诊断时间: ' + now,
    '启动方式: ' + (info.launch_mode || '标准全屏启动'),
    '操作系统: ' + (info.windows || info.os),
    '运行平台: ' + info.os + ' / ' + info.arch,
    'WebView2 运行时: ' + (info.webview2 || '未检测到'),
    '代码签名: ' + (info.signature || '未知'),
    '发布者证书: ' + (info.publisher_cert ? '已内置' : '未内置'),
    '系统代理: ' + (info.proxy || '未知'),
    '系统原始标识: ' + info.os,
    '窗口模式: ' + (state.fullscreen ? '全屏' : '窗口'),
    '内置离线工作台: 已内嵌（offline/index.html）',
    '内置 CA 证书: 已内嵌（可导出安装）',
    '角色: ' + (info.host ? '服务器端' : '客户端'),
    '本机服务: ' + (info.service ? '运行中' : '未启动'),
    '手机客户端下载: ' + (info.download_port ? '端口 ' + info.download_port + '（/dl）' : '未启用'),
    '平台窗口: ' + (info.platform_open ? '已打开' : '未打开'),
    '自动启动服务: ' + (info.auto ? '开启' : '关闭'),
    '开机自启: ' + (info.autostart ? '开启' : '关闭'),
    '本地服务目录: ' + (info.launcher ? '已就绪' : '未找到'),
    '本机标识: ' + (info.local_id || '无'),
    '本机地址: ' + ((info.local_addresses || []).join(', ') || '无'),
    '服务器档案: ' + ((info.recent || []).map(r => (r.name ? r.name + '=' : '') + r.id + '@' + r.ip + (r.pinned ? '*' : '')).join(' ; ') || '无'),
    '程序路径: ' + (info.exe_path || '无'),
    '导出目录: ' + (info.download_dir || '无'),
    '连接文件: ' + (info.pair_file || '无'),
    '最近记录文件: ' + (info.recent_file || '无'),
    '应用数据目录: ' + (info.data_dir || '无'),
  ];
  state.diagText = lines.join('\n');
  $('diagCopy').disabled = false;
}

async function refreshDiagnostics() {
  const info = await invoke('diagnostics');
  renderDiagnostics(info);
}

/* ---------------- 绑定事件 ---------------- */
function bind() {
  if ($('diag')) $('diag').open = false;

  form.addEventListener('submit', event => {
    event.preventDefault();
    run(connect);
  });
  $('identity').addEventListener('input', event => {
    parseCode(event.target.value);
    rememberDraft();
    if (!state.busy) syncActionButtons();
  });
  $('address').addEventListener('input', () => {
    rememberDraft();
    if (!state.busy) syncActionButtons();
  });
  $('clearForm').addEventListener('click', () => {
    $('identity').value = '';
    $('address').value = '';
    try { localStorage.removeItem(DRAFT_KEY); } catch { /* ignore */ }
    $('identity').focus();
    message('已清空输入内容。');
    if (!state.busy) syncActionButtons();
  });
  $('local').addEventListener('click', () => {
    if (!state.config?.local) return;
    fill(state.config.local);
    rememberDraft();
    run(connect);
  });
  $('probe').addEventListener('click', () => run(probeServer));
  $('fullscreenToggle').addEventListener('click', () => run(toggleFullscreen));
  $('signaturePill').addEventListener('click', () => {
    $('trustCard').open = true;
    $('trustCard').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    if (!state.busy) run(async () => {
      paintSignature(await invoke('signature_status'));
      message(state.signature?.state === 'trusted' ? '发布者签名有效，且证书已受本机信任。' : '请查看「发布者签名与信任中心」中的说明。', state.signature?.state === 'trusted' ? 'ok' : 'warn');
    });
  });
  $('trustCard').addEventListener('toggle', () => {
    if ($('trustCard').open && !state.busy) run(async () => {
      paintSignature(await invoke('signature_status'));
    });
  });
  $('recheckSignature').addEventListener('click', () => run(async () => {
    paintSignature(await invoke('signature_status'));
    message('已重新检测程序签名：' + signatureView(state.signature).text, state.signature?.state === 'trusted' ? 'ok' : 'warn');
  }));
  $('trustPublisherBtn').addEventListener('click', () => run(async () => {
    if (!confirm('将把 Zircon81 Code Judge 发布者证书导入当前用户的「受信任的根证书颁发机构」与「受信任的发布者」，使 Windows 信任本程序的代码签名。继续？')) return;
    paintSignature(await invoke('trust_publisher_cert'));
    const trusted = state.signature?.state === 'trusted';
    message(trusted ? '已在本机信任发布者证书，程序签名现已有效。' : '已导入发布者证书，但签名尚未通过验证，请查看详情。', trusted ? 'ok' : 'warn');
  }));
  $('savePublisher').addEventListener('click', () => run(async () => {
    const saved = await invoke('save_publisher_cert');
    message('发布者证书已导出到：' + saved + '，双击安装或导入受信任存储即可。', 'ok');
  }));
  $('autoConnect').addEventListener('change', event => {
    run(async () => {
      try { state.prefs = await invoke('set_prefs', { autoConnect: event.target.checked }); }
      catch (error) {
        event.target.checked = !event.target.checked;
        throw error;
      }
      message(event.target.checked ? '已开启：打开客户端后自动连接上次的服务器。' : '已关闭自动连接：启动后仅载入上次的服务器信息。', 'ok');
    });
  });
  $('switchPlatform').addEventListener('click', () => run(async () => {
    const focused = await invoke('focus_platform');
    message(focused
      ? '已切换到判题平台窗口；按 Alt+Tab 可返回连接器。'
      : '当前没有打开的平台窗口，请先连接服务器或点击「一键启动平台」。', focused ? 'ok' : 'warn');
  }));
  $('closePlatform').addEventListener('click', () => run(async () => {
    const closed = await invoke('disconnect_platform');
    message(closed ? '已关闭判题平台窗口；连接器保持打开。' : '当前没有打开的平台窗口。', 'ok');
  }));
  $('clearWebview').addEventListener('click', () => run(async () => {
    if (!confirm('清理全部已保存的网页缓存（各服务器的登录状态与页面缓存）？不会影响服务器档案、本机服务和题库数据。')) return;
    const result = await invoke('clear_webview_cache');
    message(result, 'ok');
  }));
  $('autostartToggle').addEventListener('click', () => run(async () => {
    const next = !state.autostart?.enabled;
    state.autostart = await invoke('set_autostart', { enabled: next });
    paintAutostart();
    message(next ? '已开启开机自启：登录 Windows 后自动在托盘后台运行。' : '已关闭开机自启。', 'ok');
  }));
  $('clearHistory').addEventListener('click', () => run(async () => {
    if (!state.history.length) {
      message('没有可清空的服务器记录。');
      return;
    }
    if (!confirm('清空全部服务器档案（别名、置顶与连接次数）？当前保存的连接信息不受影响。')) return;
    state.tests = {};
    state.query = '';
    $('serverSearch').value = '';
    state.editingId = '';
    renderHistory(await invoke('clear_recent'));
    message('已清空服务器档案。', 'ok');
    await refreshStatus();
  }));
  $('serverSearch').addEventListener('input', event => {
    state.query = event.target.value;
    state.editingId = '';
    renderHistory(state.history);
  });
  $('testAll').addEventListener('click', () => run(testAllServers));
  $('exportServers').addEventListener('click', () => run(exportServers));
  $('importServers').addEventListener('click', () => $('serverFile').click());
  $('serverFile').addEventListener('change', event => {
    const file = event.target.files[0];
    event.target.value = '';
    run(() => importServersFile(file));
  });

  $('pastePair').addEventListener('click', () => run(pastePairFromClipboard));

  $('saveDiag').addEventListener('click', () => run(async () => {
    await refreshDiagnostics();
    const saved = await invoke('save_diagnostics', { content: state.diagText });
    message('诊断报告已保存到：' + saved, 'ok');
  }));
  $('auto').addEventListener('change', event => {
    run(async () => {
      try { await invoke('set_auto', { enabled: event.target.checked }); }
      catch (error) {
        event.target.checked = !event.target.checked;
        throw error;
      }
      message(event.target.checked ? '已开启随客户端自动启动本机服务。' : '已关闭自动启动，可在需要时手动启动。', 'ok');
      await refreshStatus();
    });
  });
  $('topQuickStart').addEventListener('click', () => run(quickStartPlatform));
  $('quickStart').addEventListener('click', () => run(quickStartPlatform));
  $('start').addEventListener('click', () => run(startService));
  $('restart').addEventListener('click', () => run(restartService));
  $('stop').addEventListener('click', () => run(stopService));
  $('refreshStatus').addEventListener('click', () => run(async () => {
    message('正在刷新本机服务状态…', 'busy');
    await refreshStatus();
    await refresh();
    message(state.status?.service ? '本机服务运行正常。' : '当前未检测到运行中的本机服务。', state.status?.service ? 'ok' : 'warn');
  }));
  $('adapters').addEventListener('change', share);
  $('qrModeLink').addEventListener('click', () => {
    if (!state.pairUrl) {
      if (!state.config?.host) {
        message('只有运行本机服务的服务器端才能生成手机扫码下载链接。', 'warn');
        return;
      }
      run(async () => {
        message('正在重启本机服务以启用手机扫码下载…', 'busy');
        const enabled = await restartForDownload();
        if (!enabled) {
          state.qrMode = 'code';
          share();
          message('本机服务已重启，但手机下载服务仍未启用：请确认 8080 端口未被占用，并放行防火墙（tools\\configure-local-dns.ps1 -LanFirewall）。', 'warn');
          return;
        }
        state.qrMode = 'link';
        share();
        message(`已启用「扫码下载并配对」（端口 ${state.config.download_port}），手机相机扫码即可下载客户端。`, 'ok');
      });
      return;
    }
    state.qrMode = 'link';
    share();
    message('二维码已切换为「扫码下载并配对」：手机相机扫码可下载客户端并获取配对码。', 'ok');
  });
  $('qrModeCode').addEventListener('click', () => {
    state.qrMode = 'code';
    share();
    message('二维码已切换为「仅配对码」：适合已安装客户端的手机在 App 内扫码连接。', 'ok');
  });
  $('copyLink').addEventListener('click', () => run(async () => {
    if (!state.pairUrl) return;
    message(await copyText(state.pairUrl) ? '手机扫码链接已复制。' : '复制失败，请手动选择链接复制。', 'ok');
    flash($('copyLink'), '已复制链接');
  }));

  $('copy').addEventListener('click', () => run(async () => {
    if (!state.pairCode) return;
    message(await copyText(state.pairCode) ? '配对码已复制。' : '复制失败，请手动选择配对码复制。', 'ok');
    flash($('copy'));
  }));
  $('copyId').addEventListener('click', () => run(async () => {
    const id = state.config?.local?.id;
    if (!id) return;
    message(await copyText(id) ? '服务器标识已复制。' : '复制失败，请手动复制标识。', 'ok');
    flash($('copyId'), '已复制标识');
  }));
  $('saveQr').addEventListener('click', () => run(async () => {
    if (!state.pairCode) return;
    const canvas = $('qr');
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('无法生成二维码图片。');
    const bytes = Array.from(new Uint8Array(await blob.arrayBuffer()));
    const saved = await invoke('save_qr', { bytes });
    message('二维码已保存到：' + saved, 'ok');
  }));
  $('share').addEventListener('toggle', () => {
    if ($('share').open) share();
  });

  $('offline').addEventListener('click', () => run(async () => {
    await invoke('open_offline');
    message('已打开内置离线工作台，可离线使用草稿、速查、自测与记忆卡。', 'ok');
  }));
  $('saveCa').addEventListener('click', () => run(async () => {
    const saved = await invoke('save_ca');
    message('CA 证书已导出到：' + saved + '，双击并安装到受信任的根证书颁发机构即可。', 'ok');
  }));

  $('import').addEventListener('click', () => $('image').click());
  $('image').addEventListener('change', event => {
    const file = event.target.files[0];
    event.target.value = '';
    run(() => importImage(file));
  });

  $('diag').addEventListener('toggle', () => {
    if ($('diag').open) run(async () => {
      await refreshDiagnostics();
      message('运行诊断已更新。', 'ok');
    }, '正在读取运行诊断…');
  });
  $('diagRefresh').addEventListener('click', () => run(async () => {
    await refreshDiagnostics();
    message('运行诊断已更新。', 'ok');
  }));
  $('diagCopy').addEventListener('click', () => run(async () => {
    if (!state.diagText) {
      await refreshDiagnostics();
    }
    message(await copyText(state.diagText) ? '诊断信息已复制。' : '复制失败，请手动选择文本复制。', 'ok');
    flash($('diagCopy'));
  }));
  $('revealData').addEventListener('click', () => run(async () => {
    await invoke('reveal_data');
  }));
  $('revealInstall').addEventListener('click', () => run(async () => {
    await invoke('open_install_dir');
    message('已打开客户端程序目录（含校验说明与许可协议）。', 'ok');
  }));
  $('forgetPair').addEventListener('click', () => run(async () => {
    if (!confirm('将清除当前保存的服务器连接记录（不影响服务器档案和平台数据）。继续？')) return;
    await invoke('forget_pair');
    $('identity').value = '';
    $('address').value = '';
    try { localStorage.removeItem(DRAFT_KEY); } catch { /* ignore */ }
    message('已清除当前连接记录。', 'ok');
    await refresh();
  }));

  document.addEventListener('paste', event => {
    const file = [...event.clipboardData.files].find(item => item.type.startsWith('image/'));
    if (file) {
      event.preventDefault();
      run(() => importImage(file));
    }
  });
  document.addEventListener('dragover', event => event.preventDefault());
  document.addEventListener('drop', event => {
    event.preventDefault();
    const file = [...event.dataTransfer.files].find(item => item.type.startsWith('image/'));
    if (file) run(() => importImage(file));
  });

  window.addEventListener('platform-closed', () => run(async () => {
    const previous = state.status?.connected;
    fill(await invoke('initial'));
    await refresh();
    message('已关闭判题平台窗口，连接器保持打开。' + (previous ? '上次连接：' + previous + '。' : '可重新连接或切换服务器。'));
  }));
  window.addEventListener('show-diagnostics', () => run(async () => {
    $('diag').open = true;
    await refreshDiagnostics();
    $('diag').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }));
  window.addEventListener('autostart-changed', () => run(async () => {
    await refreshAutostart();
    syncActionButtons();
    message(state.autostart?.enabled ? '已在托盘菜单开启开机自启。' : '已在托盘菜单关闭开机自启。', 'ok');
  }));
  window.addEventListener('service-changed', event => run(async () => {
    await refresh();
    const started = event?.detail === 'started';
    message(started ? '托盘已启动本机服务。' : '本机服务状态已更新。', 'ok');
  }));
  window.addEventListener('tray-resume', () => run(async () => {
    await refresh();
    const pair = await invoke('initial');
    if (pair) fill(pair);
    message('已打开连接控制台。' + (state.prefs?.auto_connect === false ? '自动连接已关闭，可手动连接或重新开启。' : '点击「连接平台」或已保存的服务器即可连接。'));
  }));
  window.addEventListener('cli-connect', event => run(async () => {
    await refresh();
    if (!parseConnectArg(event.detail)) {
      message('命令行连接参数无法识别：请使用 CJ1:<服务器标识>@<IP> 或 24 位服务器标识。', 'warn');
      return;
    }
    rememberDraft();
    await connect();
  }));
  window.addEventListener('tray-open', () => run(async () => {
    await refresh();
    if (state.status?.platform) return;
    const saved = await invoke('initial');
    const pair = saved || state.config?.local;
    if (!pair?.id) {
      message('尚未保存服务器，请先填写服务器标识或导入二维码连接。');
      $('identity').focus();
      return;
    }
    fill(pair);
    if (state.prefs?.auto_connect === false) {
      message('已载入上次的服务器信息；自动连接已关闭，点击「连接平台」开始。');
      return;
    }
    await connect();
  }));

  document.addEventListener('keydown', event => {
    const key = event.key;
    if (key === 'F11') {
      event.preventDefault();
      if (!state.busy) run(toggleFullscreen);
      return;
    }
    if (key === 'Escape' && state.fullscreen) {
      event.preventDefault();
      if (!state.busy) run(async () => {
        await invoke('toggle_fullscreen');
        await refreshWindowState();
        message('已退出全屏。', 'ok');
      });
      return;
    }
    if (key === 'F5') {
      event.preventDefault();
      if (!state.busy) run(async () => {
        await refresh();
        if ($('diag').open) await refreshDiagnostics();
        message('状态与诊断已刷新。', 'ok');
      });
      return;
    }
    if ((event.ctrlKey || event.metaKey) && !event.altKey) {
      const letter = key.toLowerCase();
      if (letter === 'o' && event.shiftKey) {
        event.preventDefault();
        if (!state.busy) $('offline').click();
      } else if (letter === 'o') {
        event.preventDefault();
        if (!state.busy) $('import').click();
      } else if (letter === 'd') {
        event.preventDefault();
        $('diag').open = true;
        if (!state.busy) run(async () => {
          await refreshDiagnostics();
          message('运行诊断已更新。', 'ok');
        });
      } else if (letter === 'f') {
        event.preventDefault();
        $('serverSearch').focus();
        $('serverSearch').select();
      } else if (letter === 'l') {
        event.preventDefault();
        $('identity').focus();
        $('identity').select();
      }
    }
  });
}

/* ---------------- 启动 ---------------- */
bind();
// 首屏 DOM 与样式已就绪：通知桌面端显示主窗口，避免启动阶段露出白屏。
invoke('ui_ready').catch(() => {});
run(async () => {
  await refresh();
  const pair = await invoke('initial');
  if (pair) fill(pair);
  else if (!restoreDraft() && state.config?.local) fill(state.config.local);

  const intent = await invoke('launch_intent').catch(() => null);
  if (intent?.offline) {
    // --offline：Rust 已打开离线工作台并隐藏主窗口，这里跳过服务与连接流程。
    message('离线工作台已打开；可按 Alt+Tab 切换或点击托盘图标打开连接控制台。');
    return;
  }
  if (intent?.diagnostics) {
    $('diag').open = true;
    await refreshDiagnostics();
    $('diag').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    message('已以诊断模式启动；运行环境与服务状态已刷新。', 'ok');
    if (!intent.connect) return;
  }
  if (intent?.connect) {
    if (!parseConnectArg(intent.connect)) {
      message('命令行 --connect 参数无法识别：请使用 CJ1:<服务器标识>@<IP>、id@ip 或 24 位服务器标识。', 'warn');
      $('identity').focus();
      return;
    }
    rememberDraft();
    await connect();
    return;
  }

  if (state.config?.silent) {
    // 开机自启（--minimized）：仅驻留托盘；开启随客户端启动时静默拉起本机服务，不打开平台窗口。
    if (state.config?.host && state.config?.auto && !state.status?.service) {
      try {
        const local = await invoke('service', { start: true });
        if (local) fill(local);
        await refresh();
      } catch { /* 后台启动失败留待用户打开控制台后手动处理 */ }
    }
    message('已随系统开机自启并在托盘后台运行；点击托盘图标即可打开连接控制台。');
    return;
  }
  // 若本机服务仍是旧版本（缺少手机下载端口），自动重启一次以启用扫码下载并加载最新服务端功能。
  await ensureDownloadCapability();
  if (state.prefs?.auto_connect === false) {
    message(pair ? '已载入上次的服务器信息，点击「连接平台」开始。' : '粘贴配对码、导入二维码，或输入 24 位服务器标识后连接；已保存的服务器可在右侧一键重连。');
    $('identity').focus();
    return;
  }
  const pairIsLocal = state.config?.local && pair && state.config.local.id === pair.id;
  if (state.config?.host && state.config?.auto && (!pair || pairIsLocal)) {
    await startService();
    await connect();
    return;
  }
  if (pair && pair.id) return connect();
  message('粘贴配对码、导入二维码，或输入 24 位服务器标识后连接；已保存的服务器可在右侧一键重连。');
  $('identity').focus();
});

state.polling = setInterval(() => {
  if (document.visibilityState === 'visible' && !state.busy) refreshStatus();
}, 4000);
window.addEventListener('beforeunload', () => clearInterval(state.polling));
