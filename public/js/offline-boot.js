/**
 * 离线工作台启动引导：先通过离线口令解锁加密保险库，再按需加载各功能模块。
 *
 * 未解锁时不加载草稿/自测/记忆卡/同步模块，避免它们读取到尚未解密的数据；
 * 首次使用进入「设置离线口令」，已有凭据进入「输入离线口令」。
 * 忘记口令只能清空本地离线数据（受保护数据全部销毁）后重新设置。
 */
import {
  vaultState, setupOfflineVault, unlockOfflineVault, resetOfflineVault,
} from './offline-vault.js';

(async () => {
  const $ = id => document.getElementById(id);
  const gate = $('offlineGate');
  const main = $('offlineMain');
  const title = $('offlineGateTitle');
  const lead = $('offlineGateLead');
  const form = $('offlineGateForm');
  const pass = $('offlinePassphrase');
  const confirmLabel = $('offlineConfirmLabel');
  const confirmInput = $('offlinePassphraseConfirm');
  const errorBox = $('offlineGateError');
  const submit = $('offlineGateSubmit');
  const resetBtn = $('offlineGateReset');
  if (!gate || !main || !form || !pass) return;

  let mode = 'unlock';
  let loading = false;

  function announce(text) {
    try {
      if (window.__a11y?.announce) window.__a11y.announce(text);
    } catch { /* 忽略 */ }
  }

  function applyMode(next, message = '') {
    mode = next;
    const setup = mode === 'setup';
    title.textContent = setup ? '设置离线口令' : '解锁离线工作台';
    lead.textContent = setup
      ? '本机草稿、自测成绩与记忆卡将使用离线口令加密保存（PBKDF2 + AES-256-GCM）。请设置至少 8 位口令；口令只保存在内存中，忘记后无法恢复本地数据。'
      : '本机草稿、自测成绩与记忆卡已使用离线口令加密（PBKDF2 + AES-256-GCM）。请输入离线口令解锁。';
    submit.textContent = setup ? '加密并进入' : '解锁';
    confirmLabel.hidden = !setup;
    confirmInput.hidden = !setup;
    confirmInput.required = setup;
    resetBtn.hidden = setup;
    pass.value = '';
    confirmInput.value = '';
    pass.autocomplete = setup ? 'new-password' : 'current-password';
    errorBox.textContent = message;
    try { pass.focus(); } catch { /* 忽略 */ }
  }

  function showMain() {
    gate.hidden = true;
    main.hidden = false;
    try { main.focus({ preventScroll: true }); } catch { /* 忽略 */ }
  }

  async function loadModules() {
    await import('./offline-workspace.js');
    await import('./offline-study.js');
    await import('./offline-cards.js');
    await import('./offline-sync.js');
  }

  async function enter() {
    if (loading) return;
    loading = true;
    submit.disabled = true;
    errorBox.textContent = '';
    try {
      await loadModules();
      showMain();
    } catch (error) {
      errorBox.textContent = '离线模块加载失败：' + (error?.message || '未知错误');
      gate.hidden = false;
      main.hidden = true;
    } finally {
      loading = false;
      submit.disabled = false;
    }
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (loading) return;
    errorBox.textContent = '';
    const value = pass.value;
    if (mode === 'setup') {
      if (value.length < 8) { errorBox.textContent = '离线口令至少 8 位'; pass.focus(); return; }
      if (value !== confirmInput.value) { errorBox.textContent = '两次输入的离线口令不一致'; confirmInput.focus(); return; }
      submit.disabled = true;
      try {
        await setupOfflineVault(value);
        pass.value = '';
        confirmInput.value = '';
        announce('离线口令已设置，本地数据已加密');
        await enter();
      } catch (error) {
        errorBox.textContent = error?.message || '设置离线口令失败';
      } finally { submit.disabled = false; }
      return;
    }
    submit.disabled = true;
    try {
      await unlockOfflineVault(value);
      pass.value = '';
      announce('离线工作台已解锁');
      await enter();
    } catch (error) {
      errorBox.textContent = error?.message || '离线口令不正确';
      pass.select();
    } finally { submit.disabled = false; }
  });

  resetBtn.addEventListener('click', () => {
    const ok = window.confirm('忘记离线口令后无法恢复已加密的本地离线数据。确定清空本机草稿、自测成绩、记忆卡与同步记录，并重新设置离线口令？');
    if (!ok) return;
    resetOfflineVault();
    applyMode('setup', '已清空本地离线数据，请设置新的离线口令。');
    announce('已清空本地离线数据');
  });

  const state = vaultState();
  applyMode(state.initialized ? 'unlock' : 'setup');
  if (state.initialized && state.hasPlaintext) {
    lead.textContent = '检测到旧版明文离线数据：输入离线口令解锁后将自动迁移并加密。' + (state.hasCiphertext ? '' : '');
  }
})();
