/**
 * 超级管理员两步验证（TOTP）自助面板。
 * 独立模块：仅在后台页面加载，调用 /api/auth/totp 状态与 setup/enable/disable 接口。
 */
import * as api from './api.js';

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'html') node.innerHTML = value;
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else if (value !== undefined && value !== null) node.setAttribute(key, value);
  }
  for (const child of [].concat(children)) if (child) node.appendChild(child);
  return node;
}

async function boot() {
  const host = document.querySelector('section[data-view="security"]') || document.getElementById('adminMain');
  if (!host || document.getElementById('superTotpCard')) return;
  let status;
  try { status = await api.authTotpStatus(); } catch { return; }
  if (!status?.superAdmin) return;

  const card = el('section', { id: 'superTotpCard', class: 'card records', style: 'margin-bottom:16px' });
  const head = el('div', { class: 'card-head' }, [
    el('div', {}, [
      el('strong', { text: '超级管理员两步验证（TOTP）' }),
      el('p', { class: 'note', text: '仅对超级管理员账号生效；密码通过后还需输入身份验证器 6 位动态码或一次性恢复码。开启后请妥善保存恢复码，丢失设备时可用它登录或关闭。' }),
    ]),
  ]);
  card.appendChild(head);
  const body = el('div', { class: 'totp-body', style: 'display:grid;gap:10px' });
  const statusLine = el('p', { class: 'note', role: 'status', 'aria-live': 'polite' });
  const actionRow = el('div', { class: 'filter-bar', style: 'display:flex;gap:8px;flex-wrap:wrap;align-items:center' });
  const input = el('input', { class: 'filter-input', type: 'text', inputmode: 'text', autocomplete: 'one-time-code', placeholder: '6 位动态码或 xxxxx-xxxxx 恢复码', 'aria-label': '两步验证码或恢复码' });
  const msg = (text, bad = false) => {
    statusLine.textContent = text || '';
    statusLine.style.color = bad ? 'var(--bad, #dc2626)' : '';
  };

  function render(state) {
    actionRow.replaceChildren();
    card.querySelector('.totp-recovery')?.remove();
    if (!state?.enabled) {
      statusLine.textContent = state?.pending ? '已生成绑定密钥，请完成验证后生效。' : '当前未开启两步验证。';
      if (!state?.pending) {
        actionRow.appendChild(el('button', {
          class: 'btn small', type: 'button', id: 'totpSetupBtn', text: '开启两步验证',
          onclick: async () => {
            try {
              const setup = await api.authTotpAction({ action: 'setup' });
              render({ ...state, pending: true, setup });
            } catch (err) { msg(err.message || '生成绑定密钥失败', true); }
          },
        }));
      } else {
        const setup = state.setup;
        const info = el('div', { class: 'totp-setup' });
        info.appendChild(el('p', { class: 'note', text: '在身份验证器 App（如 Microsoft Authenticator / Google Authenticator）中手动添加以下密钥，或复制 otpauth 链接生成二维码：' }));
        info.appendChild(el('p', {}, [el('strong', { text: '密钥：' }), el('code', { text: setup?.secret || '' })]));
        if (setup?.uri) info.appendChild(el('p', { style: 'word-break:break-all' }, [el('a', { href: setup.uri, target: '_blank', rel: 'noopener', text: setup.uri })]));
        info.appendChild(input);
        actionRow.appendChild(el('button', {
          class: 'btn small judge', type: 'button', id: 'totpEnableBtn', text: '验证并开启',
          onclick: async () => {
            try {
              const result = await api.authTotpAction({ action: 'enable', code: input.value.trim() });
              render({ enabled: true, recoveryRemaining: result.recoveryRemaining, recoveryCodes: result.recoveryCodes });
              msg('两步验证已开启，请立刻保存下方恢复码（只显示这一次）。');
            } catch (err) { msg(err.message || '验证失败', true); }
          },
        }));
        body.appendChild(info);
      }
    } else {
      statusLine.textContent = '当前已开启两步验证，剩余一次性恢复码 ' + (state.recoveryRemaining ?? 0) + ' 个。';
      actionRow.appendChild(input);
      actionRow.appendChild(el('button', {
        class: 'btn small', type: 'button', id: 'totpDisableBtn', text: '验证并关闭',
        onclick: async () => {
          try {
            const value = input.value.trim();
            await api.authTotpAction({ action: 'disable', code: value, recoveryCode: value });
            input.value = '';
            render({ enabled: false, superAdmin: true });
            msg('两步验证已关闭。');
          } catch (err) { msg(err.message || '关闭失败', true); }
        },
      }));
    }
    if (Array.isArray(state?.recoveryCodes) && state.recoveryCodes.length) {
      const box = el('div', { class: 'totp-recovery', style: 'margin-top:8px' });
      box.appendChild(el('p', { class: 'note', text: '一次性恢复码（每个只能使用一次，请离线抄写保存）：' }));
      box.appendChild(el('div', { style: 'display:flex;gap:10px;flex-wrap:wrap;font-family:monospace' },
        state.recoveryCodes.map(code => el('span', { text: code }))));
      card.appendChild(box);
    }
    if (!body.contains(actionRow)) body.appendChild(actionRow);
    if (!body.contains(statusLine)) body.appendChild(statusLine);
  }

  render(status);
  body.appendChild(actionRow);
  body.appendChild(statusLine);
  card.appendChild(body);
  host.prepend(card);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(boot, 600), { once: true });
else setTimeout(boot, 600);
