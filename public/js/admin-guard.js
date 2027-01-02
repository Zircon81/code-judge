/**
 * 管理后台 · 危险操作二次确认弹层。
 *
 * 后端对高风险操作返回 403 + code=ADMIN_CONFIRM_REQUIRED 时，
 * api.js 调这里收集「确认词 / 原因 / 管理员密码」，再带着请求头自动重试。
 * 学生端不注册处理器，这套弹层只在后台生效。
 */
import { setAdminGuardHandler } from './api.js';

let current = null;

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function build() {
  const root = el('div', 'admin-guard');
  root.id = 'adminGuardModal';
  root.hidden = true;
  root.innerHTML = `
    <div class="admin-guard-box" role="alertdialog" aria-modal="true" aria-labelledby="agTitle" aria-describedby="agDesc">
      <div class="ag-head"><span class="ag-icon" aria-hidden="true">!</span><strong id="agTitle">危险操作确认</strong></div>
      <p class="ag-desc" id="agDesc"></p>
      <p class="ag-msg" id="agMsg" role="alert" hidden></p>
      <label class="ag-field" id="agWordField"><span class="ag-label">输入确认词 <code id="agWordHint"></code></span>
        <input id="agWord" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" inputmode="text"></label>
      <label class="ag-field" id="agReasonField"><span class="ag-label">操作原因 <em>必填，至少 2 个字，会写入审计</em></span>
        <input id="agReason" type="text" maxlength="120" autocomplete="off" placeholder="例如：清理测试账号"></label>
      <label class="ag-field" id="agPassField"><span class="ag-label">当前管理员密码</span>
        <input id="agPass" type="password" autocomplete="current-password" placeholder="用于确认是本人操作"></label>
      <p class="ag-error" id="agError" role="alert" hidden></p>
      <div class="ag-actions">
        <button type="button" class="btn small btn-quiet" id="agCancel">取消</button>
        <button type="button" class="btn small ag-confirm" id="agOk">确认执行</button>
      </div>
    </div>`;
  document.body.appendChild(root);
  return root;
}

function openDanger(danger, message, retry) {
  if (current) return Promise.resolve(null);

  let root = document.getElementById('adminGuardModal');
  if (!root) root = build();
  const $ = id => root.querySelector('#' + id);

  return new Promise(resolve => {
    current = { resolve, danger, root };
    const word = String(danger.word || '').toUpperCase();
    const title = $('agTitle');
    const desc = $('agDesc');
    const error = $('agError');
    title.textContent = `危险操作：${danger.label || '确认执行'}`;
    desc.textContent = message || '此操作影响较大，请确认后继续。';

    const msg = $('agMsg');
    if (retry && message) { msg.textContent = message; msg.hidden = false; } else { msg.hidden = true; }

    $('agWordHint').textContent = word;
    $('agWord').value = '';
    $('agWordField').hidden = false;
    $('agReasonField').hidden = !danger.reason;
    $('agReason').value = '';
    $('agPassField').hidden = !danger.password;
    $('agPass').value = '';
    error.hidden = true;
    $('agOk').disabled = false;

    root.hidden = false;
    const first = danger.word ? $('agWord') : (danger.reason ? $('agReason') : $('agPass'));
    setTimeout(() => first?.focus(), 0);

    const close = headers => {
      if (!current) return;
      current = null;
      root.hidden = true;
      document.removeEventListener('keydown', onKey, true);
      resolve(headers);
    };
    current.close = close;

    const fail = text => {
      error.textContent = text;
      error.hidden = false;
      return false;
    };

    const submit = () => {
      const typed = $('agWord').value.trim().toUpperCase();
      const reason = $('agReason').value.trim();
      const password = $('agPass').value;
      if (word && typed !== word) return fail(`确认词不正确，请输入 ${word}`);
      if (danger.reason && reason.length < 2) return fail('请填写至少 2 个字的操作原因');
      if (danger.password && !password) return fail('请输入当前管理员密码');
      const headers = { 'X-Admin-Confirm': word };
      if (danger.reason) headers['X-Admin-Reason'] = encodeURIComponent(reason);
      if (danger.password) headers['X-Admin-Password'] = password;
      close(headers);
    };

    const onKey = event => {
      if (event.key === 'Escape') { event.preventDefault(); close(null); }
      else if (event.key === 'Enter' && root.contains(document.activeElement)) { event.preventDefault(); submit(); }
    };

    $('agOk').onclick = submit;
    $('agCancel').onclick = () => close(null);
    document.addEventListener('keydown', onKey, true);
  });
}

/** 安装确认弹层（admin.js 启动时调用一次）。 */
export function mountAdminGuard() {
  setAdminGuardHandler(openDanger);
}
