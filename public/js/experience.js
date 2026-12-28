// A short delay avoids flashing a placeholder on a warm cache.
const tasks = new WeakMap();
export function pending(target, kind = 'rows', delay = 140) {
  if (!target) return () => {};
  tasks.get(target)?.();
  const panel = document.createElement('div');
  panel.className = 'ux-load ux-' + kind;
  panel.setAttribute('role', 'status');
  panel.setAttribute('aria-label', '正在加载');
  const count = {cards:6, article:4, rows:4, compact:2}[kind] || 4;
  for (let i = 0; i < count; i++) {
    const line = document.createElement('div');
    line.innerHTML = '<i></i><i></i><i></i>';
    panel.append(line);
  }
  target.setAttribute('aria-busy','true');
  function show() {
    if (target.isConnected && !target.hidden) target.before(panel);
  }
  const timer = delay ? setTimeout(show, delay) : null;
  if (!delay) show();
  function finish() {
    if (tasks.get(target) !== finish) return;
    clearTimeout(timer);
    panel.remove();
    target.removeAttribute('aria-busy');
    tasks.delete(target);
  }
  tasks.set(target, finish);
  return finish;
}

export function retryMessage(target, message, retry) {
  const note = document.createElement('div');
  note.className = 'ux-retry';
  note.setAttribute('role','alert');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn small';
  button.textContent = '重新加载';
  button.onclick = () => { note.remove(); retry(); };
  note.append(message, button);
  target.replaceChildren(note);
}

export function installNavigator(available, entries) {
  const opener = document.getElementById('quickJump');
  if (opener && /Mac|iPhone|iPad/.test(navigator.platform)) opener.title = '快速跳转（⌘ + K）';
  const top = document.createElement('button');
  top.className = 'ux-top';
  top.hidden = true;
  top.type = 'button';
  top.title = '回到顶部';
  top.setAttribute('aria-label',top.title);
  top.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l7-7 7 7M12 5v15"/></svg>';
  top.onclick = () => window.scrollTo({top:0,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
  document.body.append(top);
  const updateTop = () => { top.hidden = scrollY < innerHeight || !available(); };
  window.addEventListener('scroll',updateTop,{passive:true});
  window.addEventListener('resize',updateTop);
  const dialog = document.createElement('dialog');
  dialog.className = 'ux-jump';
  dialog.setAttribute('aria-label','快速跳转');
  dialog.innerHTML = '<form method="dialog"><input type="search" placeholder="搜索页面或专题" aria-label="搜索页面或专题" autocomplete="off"><button class="btn small">关闭</button></form><div class="ux-options"></div><footer>↑ ↓ 选择　 Enter 打开　 Esc 关闭</footer>';
  document.body.append(dialog);
  const input = dialog.querySelector('input');
  input.placeholder = document.getElementById('adminMain') ? '搜索后台页面' : '搜索页面、专题、题号或题名';
  input.setAttribute('aria-label',input.placeholder);
  const list = dialog.querySelector('.ux-options');
  const live = document.createElement('span');
  live.className = 'ux-live';
  live.setAttribute('role','status');
  dialog.append(live);
  let active = 0;
  function select(index) {
    const items = [...list.querySelectorAll('button')];
    if (!items.length) {
      live.textContent = '没有匹配的结果';
      return;
    }
    active = (index + items.length) % items.length;
    items.forEach((item,i) => item.classList.toggle('ux-active', i === active));
    items[active].scrollIntoView({block:'nearest'});
    live.textContent = items[active].textContent + '，第 ' + (active + 1) + ' 项，共 ' + items.length + ' 项';
  }
  function paint() {
    list.replaceChildren();
    const term = input.value.trim().toLowerCase();
    for (const [group, label, action, matches] of entries()) {
      if (list.childElementCount >= 50) break;
      if (!term && group === '题目') continue;
      if (matches ? !matches(term) : !(group + label).toLowerCase().includes(term)) continue;
      const row = document.createElement('button');
      row.type = 'button';
      const tag = document.createElement('span');
      tag.textContent = group;
      row.append(label, tag);
      row.onclick = () => {
        dialog.close();
        if (available()) action();
      };
      list.append(row);
    }
    if (!list.childElementCount) list.textContent = '没有匹配的结果';
    select(0);
  }
  function open() {
    if (!available() || dialog.open) return;
    if ([...document.querySelectorAll('[role="dialog"]')].some(el => el.getClientRects().length)) return;
    input.value = '';
    dialog.showModal();
    paint();
    input.focus();
  }
  opener.onclick = open;
  input.oninput = paint;
  input.onkeydown = e => {
    if (e.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      list.children[active]?.click();
    } else if (['ArrowUp','ArrowDown'].includes(e.key)) {
      e.preventDefault();
      select(active + (e.key === 'ArrowDown' ? 1 : -1));
    }
  };
  dialog.onclick = e => { if (e.target === dialog) dialog.close(); };
  document.addEventListener('keydown', e => {
    if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'k' || e.altKey || e.shiftKey) return;
    if (e.target.closest('textarea,input,[contenteditable],#editorBox') || !available()) return;
    e.preventDefault();
    open();
  });
  return () => {
    dialog.close();
    top.hidden = true;
  };
}
