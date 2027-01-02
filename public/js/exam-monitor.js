import * as api from './api.js';
import { CONFIG } from './config.js';
import { VIOLATION_LABEL } from './conduct-labels.js';
import { questionCode } from './question-codes.js';

const penalties = { warn: '仅提醒', submit: '强制交卷', freeze: '暂时冻结', deduct: '自动扣分' };
const decisions = { restore: '撤销扣分并解冻', warn: '发送提醒', dismiss: '排除疑点', clear: '清零计次', confirm: '确认违规', submit: '强制交卷', reopen: '恢复作答' };
function el(tag, text = '', cls = '') {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = text;
  return node;
}
function button(label, fn) {
  const b = el('button', label, 'btn small');
  b.type = 'button';
  b.onclick = async () => {
    b.disabled = true;
    try { await fn(); }
    catch (error) { alert(error.message); }
    finally { b.disabled = false; }
  };
  return b;
}
function select(label, options) {
  const input = el('select', '', 'filter-input');
  input.setAttribute('aria-label', label);
  for (const [key, text] of Object.entries(options)) input.add(new Option(text, key));
  return input;
}
const time = t => t ? new Date(t).toLocaleString('zh-CN', { hour12: false }) : '时间未知';
const clock = t => t ? new Date(t).toLocaleTimeString('zh-CN', { hour12: false }) : '--:--:--';
const ago = t => {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 10) return '刚刚';
  if (s < 60) return s + ' 秒前';
  if (s < 3600) return Math.floor(s / 60) + ' 分钟前';
  return '超过 1 小时';
};
const SCREEN_FRESH_MS = CONFIG.monitorScreenFreshMs;
const isSharing = m => !m.submitted && !m.forced && !!m.screen && Date.now() - (m.screen.at || 0) <= SCREEN_FRESH_MS;
const durationText = ms => {
  const sec = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  if (h > 0) return h + ' 小时 ' + m + ' 分 ' + s + ' 秒';
  if (m > 0) return m + ' 分 ' + s + ' 秒';
  return s + ' 秒';
};

const presenceOf = m => (m && m.presence) || null;
const isOnline = m => !m.submitted && !m.forced && !!presenceOf(m)?.online;
const isEntered = m => isOnline(m) && !!presenceOf(m)?.entered;
const hasConflict = m => {
  const p = presenceOf(m);
  return !!p && (p.sessions > 1 || p.conflict);
};
const geoOf = m => (m && m.geo) || null;
const hasGeoRisk = m => !!geoOf(m)?.risk;

function pending(m) {
  const last = (m.decisions || []).at(-1);
  return (m.events || []).some(e => !e.cleared && e.at > (last?.at || 0));
}
// Co-occurrence is a review hint only. Never add points for the combination.
function linkedEvents(m) {
  const previous = new Map(), pairs = [];
  for (const e of m.events || []) {
    if (!e.questionId || e.cleared) continue;
    if (['switch-away', 'window-blur', 'multi-tab', 'multi-device', 'exit-fullscreen'].includes(e.kind)) previous.set(e.questionId, e);
    const first = previous.get(e.questionId);
    if (first && ['growth', 'burst', 'paste', 'drop'].includes(e.kind) && e.at >= first.at && e.at - first.at <= 60000) {
      pairs.push([first, e]);
      previous.delete(e.questionId);
    }
  }
  return pairs;
}

export function monitorPanel(initialData, options = {}) {
  let data = initialData;
  const panel = el('details', '', 'exam-monitor');
  const title = el('summary');
  const search = el('input', '', 'filter-input');
  search.type = 'search';
  search.placeholder = '搜索姓名或账号';
  search.setAttribute('aria-label', search.placeholder);
  const filter = select('监考筛选', {
    all: '全部考生',
    pending: '有新线索',
    linked: '切屏或多端后出现输入异常',
    idle: '有长时间无操作',
    none: '未提交过代码',
    forced: '强制交卷',
    online: '在线',
    entered: '已进入考试',
    notentered: '未进入考试',
    conflict: '多端或多窗口',
    geo: '位置异常',
    sharing: '投屏中',
  });
  const list = el('div', '', 'monitor-list'), detail = el('div', '', 'monitor-detail');
  const grid = el('div', '', 'monitor-grid');
  grid.append(list, detail);
  const toolbar = el('div', '', 'rec-actions');
  const autoLabel = el('label', ' 自动刷新');
  const autoToggle = el('input');
  autoToggle.type = 'checkbox';
  autoToggle.checked = true;
  autoLabel.prepend(autoToggle);
  const updated = el('span', '', 'note');
  let uid, generation = 0;
  /* 只有从查重面板等处点名切到某位考生时才把列表滚到他；定时刷新应保留老师当前的滚动位置 */
  let revealSelection = false;
  let refreshing = false;
  const refreshWaiters = [];
  let autoTimer = null;
  let lastRefresh = Date.now();
  let shown = 0;
  let settingsSig = '';
  const screenCache = { key: '', url: '', pendingKey: '' };
  let screenToken = 0;
  let zoom = null;

  function applyScreenUrl(url) {
    for (const img of document.querySelectorAll('img[data-screen-key]')) {
      if (img.dataset.screenKey !== screenCache.key) continue;
      img.src = url;
      const slot = img.closest('.monitor-screen-slot');
      if (slot) slot.querySelectorAll('.monitor-screen-empty').forEach(node => node.remove());
    }
    if (zoom && zoom.key === screenCache.key && zoom.img) zoom.img.src = url;
  }
  /** 画面取不到时把占位提示换掉，避免一直停在「正在加载投屏画面…」。 */
  function markScreenPlaceholder(key, text) {
    for (const slot of document.querySelectorAll('.monitor-screen-slot[data-screen-key]')) {
      if (slot.dataset.screenKey !== key) continue;
      if (slot.querySelector('img.monitor-screen-img[src]')) continue;
      const placeholder = slot.querySelector('.monitor-screen-empty');
      if (placeholder) placeholder.textContent = text;
    }
  }
  function loadScreenImage(m, key) {
    if (!key || !m?.screen) return;
    if (screenCache.key === key) {
      if (screenCache.url) applyScreenUrl(screenCache.url);
      return;
    }
    if (screenCache.pendingKey === key) return;
    const token = ++screenToken;
    screenCache.pendingKey = key;
    api.adminExamScreen(data.exam.id, m.uid, m.screen.at || 0).then(blob => {
      if (token !== screenToken) return;
      screenCache.pendingKey = '';
      if (!blob) { markScreenPlaceholder(key, '暂无投屏画面'); return; }
      const url = URL.createObjectURL(blob);
      if (screenCache.url) { try { URL.revokeObjectURL(screenCache.url); } catch { /* ignore */ } }
      screenCache.key = key;
      screenCache.url = url;
      applyScreenUrl(url);
    }).catch(() => {
      if (token !== screenToken) return;
      screenCache.pendingKey = '';
      markScreenPlaceholder(key, '投屏画面加载失败');
    });
  }
  function closeZoom() {
    if (!zoom) return;
    try { document.removeEventListener('keydown', zoom.onKey); } catch { /* ignore */ }
    try { zoom.node.remove(); } catch { /* ignore */ }
    zoom = null;
  }
  function openZoom(m, key) {
    closeZoom();
    const node = el('div', '', 'monitor-screen-zoom');
    const img = document.createElement('img');
    img.alt = m.name + ' 的界面投屏（放大）';
    img.dataset.screenKey = key;
    if (screenCache.key === key && screenCache.url) img.src = screenCache.url;
    const caption = el('span', m.name + ' · ' + (isSharing(m) ? '实时投屏中' : '最近投屏画面') + '（点击空白处或按 Esc 关闭）', 'note');
    node.append(img, caption);
    node.onclick = () => closeZoom();
    const onKey = event => { if (event.key === 'Escape') closeZoom(); };
    document.addEventListener('keydown', onKey);
    document.body.append(node);
    zoom = { uid: m.uid, key, node, img, caption, onKey };
    loadScreenImage(m, key);
  }

  function stopAuto() {
    if (autoTimer) { clearInterval(autoTimer); autoTimer = null; }
  }
  function paintUpdated() {
    const total = (data.monitoring || []).length;
    const tails = [];
    if (data.exam.status === 'active' && autoToggle.checked) {
      tails.push(autoTimer ? '每 ' + Math.round(CONFIG.monitorRefreshMs / 1000) + ' 秒自动刷新' : '展开后自动刷新');
    }
    tails.push('最后刷新 ' + clock(lastRefresh));
    updated.textContent = shown + ' / ' + total + ' 人 · ' + tails.join(' · ');
    updated.title = '最后刷新：' + time(lastRefresh);
  }
  function scheduleAuto() {
    stopAuto();
    if (!autoToggle.checked || !panel.open || data.exam.status !== 'active') return;
    autoTimer = setInterval(() => {
      if (!panel.isConnected) { stopAuto(); return; }
      if (document.hidden) return;
      if (data.exam.status !== 'active') { stopAuto(); paintUpdated(); return; }
      refresh(false).catch(() => null);
    }, CONFIG.monitorRefreshMs);
  }

  async function refresh(manual = true) {
    if (refreshing) {
      if (!manual) return;
      await new Promise(resolve => refreshWaiters.push(resolve));
      if (!panel.isConnected) return;
      return refresh(true);
    }
    refreshing = true;
    const token = ++generation;
    try {
      const next = await api.adminExamResults(data.exam.id);
      if (token !== generation) return;
      data = next;
      const policySig = JSON.stringify(data.exam.policy || null);
      const policyChanged = policySig !== settingsSig;
      /*
       * 规则表单展开时绝不重建：老师正在改权重/阶段/阈值，点一下刷新或
       * 自动刷新回来不能把未保存的编辑冲掉；等收起后下次刷新再按最新策略重建。
       */
      if (!settings.open && (manual || policyChanged)) rules(manual);
      /* 查重面板只在首次挂载时创建；刷新监考不再清掉已经跑出来的查重结果。 */
      lastRefresh = Date.now();
      draw();
      if (data.exam.status !== 'active') stopAuto();
      paintUpdated();
    } catch (error) {
      updated.textContent = manual ? '刷新失败：' + (error.message || error) : '自动刷新失败，稍后重试';
    } finally {
      refreshing = false;
      const waiters = refreshWaiters.splice(0);
      for (const wake of waiters) wake();
    }
  }

  toolbar.append(search, filter, button('刷新监考', () => refresh(true)), autoLabel, updated);

  const settings = el('details');
  function rules(force = false) {
    const p = data.exam.policy;
    const sig = JSON.stringify(p || null);
    if (!force && sig === settingsSig && settings.childElementCount) return;
    settingsSig = sig;
    const wasOpen = settings.open;
    settings.replaceChildren(el('summary', '判定与处罚规则 · ' + (p.stages?.length ? p.stages.length + ' 阶段' : p.limit + ' 点 · ' + penalties[p.action])));
    const form = el('fieldset');
    form.disabled = data.exam.status === 'ended';
    const checks = el('div', '', 'rec-actions');
    for (const [kind, name] of Object.entries(VIOLATION_LABEL)) {
      if (['idle', 'burst', 'growth'].includes(kind)) continue;
      const label = el('label'), input = el('input');
      input.type = 'checkbox';
      input.value = kind;
      input.checked = p.kinds.includes(kind);
      const w = el('input', '', 'filter-input');
      Object.assign(w, { type: 'number', min: 1, max: 10, value: p.weights?.[kind] || 1, disabled: !input.checked });
      w.style.width = '68px';
      w.setAttribute('aria-label', name + '权重');
      input.onchange = () => w.disabled = !input.checked;
      label.append(input, name);
      const pair = el('span', '', 'rec-actions');
      pair.append(label, w);
      checks.append(pair);
    }
    const controls = el('div', '', 'rec-actions');
    function number(text, value, min, max) {
      const label = el('label', text), n = el('input', '', 'filter-input');
      Object.assign(n, { type: 'number', min, max, value });
      n.style.width = '80px';
      label.append(n);
      controls.append(label);
      return n;
    }
    const limit = number('累计阈值 ', p.limit, 1, 30);
    const seconds = number('同类合并秒数 ', p.seconds, 2, 120);
    const points = number('每次扣分 ', p.points || 5, 1, 100);
    const duration = number('冻结秒数 ', p.duration || 60, 1, 1800);
    const action = select('达到阈值', penalties);
    const presets = el('div', '', 'rec-actions');
    for (const [name, mode, max, map] of [
      ['日常测验', 'warn', 3, { paste: 1, drop: 1 }],
      ['标准机考', 'submit', 3, { paste: 1, drop: 1 }],
      ['阶梯扣分', 'deduct', 4, { paste: 2, drop: 2, copy: 1, cut: 1 }],
      ['限时冻结', 'freeze', 4, { paste: 2, drop: 2, 'multi-tab': 1, 'multi-device': 1 }],
    ]) presets.append(button(name, () => {
      for (const input of checks.querySelectorAll('[type=checkbox]')) {
        input.checked = !!map[input.value];
        input.onchange();
        input.parentNode.nextSibling.value = map[input.value] || 1;
      }
      limit.value = max; seconds.value = 5; points.value = 5; duration.value = 60;
      toggle.checked = false; renderStages();
      action.value = mode;
      action.onchange();
    }));
    action.onchange = () => {
      points.parentNode.hidden = action.value !== 'deduct';
      duration.parentNode.hidden = action.value !== 'freeze';
    };
    action.value = p.action;
    action.onchange();
    const ladder = el('div');
    const stages = structuredClone(p.stages || []);
    const toggle = el('input');
    toggle.type = 'checkbox';
    toggle.checked = !!stages.length;
    const switcher = el('label', ' 启用多阶段处罚');
    switcher.prepend(toggle);
    function renderStages() {
      ladder.replaceChildren();
      ladder.hidden = !toggle.checked;
      limit.parentNode.hidden = action.hidden = toggle.checked;
      points.parentNode.hidden = toggle.checked || action.value !== 'deduct';
      duration.parentNode.hidden = toggle.checked || action.value !== 'freeze';
      if (!toggle.checked) return;
      if (!stages.length) stages.push({ limit: 2, action: 'warn' }, { limit: 2, action: 'deduct', points: 5 }, { limit: 3, action: 'freeze', duration: 60 });
      ladder.append(el('p', '各阶段单独累计，触发后清零并进入下一阶段。末级重复执行，强制交卷仅能放末级。撤销单笔不会回退阶段。', 'note'));
      stages.forEach((s, i) => {
        const row = el('div', '', 'rec-actions');
        const mode = select('阶段 ' + (i + 1), penalties);
        mode.value = s.action;
        mode.onchange = () => { s.action = mode.value; renderStages(); };
        function field(key, max, initial, unit) {
          const n = el('input', '', 'filter-input');
          s[key] ??= initial;
          Object.assign(n, { type: 'number', required: true, min: 1, max, value: s[key] });
          n.style.width = '82px';
          n.setAttribute('aria-label', '阶段 ' + (i + 1) + unit);
          n.oninput = () => s[key] = +n.value;
          row.append(n, unit);
        }
        row.append(el('strong', '第 ' + (i + 1) + ' 阶段'));
        field('limit', 30, 2, '点');
        row.append(mode);
        if (s.action === 'deduct') field('points', 100, 5, '分');
        if (s.action === 'freeze') field('duration', 1800, 60, '秒');
        if (stages.length > 1) row.append(button('移除', () => { stages.splice(i, 1); renderStages(); }));
        ladder.append(row);
      });
      if (stages.length < 8) ladder.append(button('添加阶段', () => { stages.push({ action: 'warn', limit: 2 }); renderStages(); }));
    }
    toggle.onchange = renderStages;
    renderStages();
    controls.append(action, button('保存本场规则', async () => {
      const kinds = Array.from(checks.querySelectorAll(':checked'), n => n.value);
      const weights = {};
      for (const input of checks.querySelectorAll(':checked')) {
        const w = input.parentNode.nextSibling;
        if (!w.value || !w.reportValidity()) throw new Error('权重范围 1～10');
        weights[input.value] = +w.value;
      }
      if (!points.value || !duration.value || !points.reportValidity() || !duration.reportValidity()) throw new Error('扣分范围 1～100，冻结范围 1～1800 秒');
      if (!limit.value || !seconds.value || !limit.reportValidity() || !seconds.reportValidity()) throw new Error('次数为 1～30，合并秒数为 2～120');
      if (toggle.checked && [...ladder.querySelectorAll('input')].some(n => !n.reportValidity())) return;
      if (!confirm('新规则对后续事件生效，保留已有计次。' + '达到阈值将' + (toggle.checked ? stages.map(s => penalties[s.action]).join(' → ') : penalties[action.value]) + '。失焦和切屏可能误触发。')) return;
      await api.adminPolicy(data.exam.id, { stages: toggle.checked ? stages : [], limit: +limit.value, seconds: +seconds.value, weights, points: +points.value, duration: +duration.value, kinds, action: action.value });
      /* 先收起再刷新：表单已提交，刷新时重建以显示最新生效的规则与摘要 */
      settings.open = false;
      await refresh();
    }));
    form.append(el('legend', '选择预设或自定义，保存后生效'), presets, el('p', '勾选行为并设置权重（1～10 点）。扣分或冻结后累计点数清零，可再次触发。冻结期间考试继续计时。', 'note'), checks, switcher, ladder, controls,
      el('p', '粘贴与拖入共用计次间隔，切屏、失焦与退出全屏共用间隔。多端同时进入默认只记录，勾选后按权重计点。清空勾选可关闭自动处罚。建议将失焦等偶发行为留给人工判断。', 'note'));
    settings.append(form);
    settings.open = wasOpen;
  }
  rules(true);
  const geoMapBox = el('div', '', 'monitor-geo-map');
  const geoMapHead = el('div', '', 'monitor-timeline-head');
  const geoMapMeta = el('span', '', 'note');
  const geoMapRefresh = button('刷新地图', () => loadGeoMap(true));
  geoMapHead.append(el('strong', '考生位置分布'), geoMapMeta, geoMapRefresh);
  const geoMapBody = el('div', '', 'monitor-geo-map-body');
  const geoMapImg = document.createElement('img');
  geoMapImg.className = 'monitor-geo-map-img';
  geoMapImg.alt = '考生位置分布地图（绿=校区，蓝=正常，红=位置异常）';
  geoMapImg.hidden = true;
  const geoMapPlaceholder = el('div', '展开面板后加载位置地图', 'monitor-screen-empty');
  geoMapImg.onerror = () => {
    geoMapImg.hidden = true;
    geoMapPlaceholder.hidden = false;
    geoMapPlaceholder.textContent = '位置地图加载失败，请点击「刷新地图」重试';
  };
  geoMapBody.append(geoMapImg, geoMapPlaceholder);
  geoMapBox.append(geoMapHead, geoMapBody);
  panel.append(title, settings, toolbar, geoMapBox, grid, similarity(() => data, choose));

  function choose(id) {
    search.value = '';
    filter.value = 'all';
    uid = id;
    revealSelection = true;
    draw();
    revealSelection = false;
    detail.scrollIntoView({ block: 'nearest' });
  }

  let geoMapLoading = false;
  let geoMapLoadedAt = 0;
  let geoMapSig = '';
  function geoMonitorSignature() {
    return (data.monitoring || []).map(m => [
      m.uid, geoOf(m)?.status || '', geoOf(m)?.lat ?? '', geoOf(m)?.lng ?? '', geoOf(m)?.risk ? 1 : 0,
    ].join(':')).join('|');
  }
  async function loadGeoMap(force = false) {
    if (geoMapLoading) return;
    const now = Date.now();
    const sig = geoMonitorSignature();
    if (!force && sig === geoMapSig && now - geoMapLoadedAt < CONFIG.monitorGeoMapMs) return;
    if (data.exam.status !== 'active' && !force) return;
    geoMapLoading = true;
    geoMapMeta.textContent = '正在加载位置地图…';
    try {
      const info = await api.adminExamGeoMap(data.exam.id, force);
      geoMapSig = geoMonitorSignature();
      geoMapLoadedAt = Date.now();
      if (!info.keyConfigured) {
        geoMapImg.hidden = true;
        geoMapPlaceholder.hidden = false;
        geoMapPlaceholder.textContent = '未配置腾讯位置服务，无法显示位置地图';
      } else if (!info.mapImage) {
        geoMapImg.hidden = true;
        geoMapPlaceholder.hidden = false;
        geoMapPlaceholder.textContent = info.reason === 'no-location'
          ? '暂无可定位的公网 IP（本机或局域网地址不参与位置解析）'
          : (info.mapError || '暂无位置地图');
      } else {
        geoMapImg.src = info.mapImage;
        geoMapImg.hidden = false;
        geoMapPlaceholder.hidden = true;
      }
      const bits = [];
      if (info.campus) {
        const c = info.campus;
        const shape = c.boundaryType && c.boundaryType !== 'circle'
          ? '（' + (c.boundaryLabel || '边界') + (c.buildingName ? '·' + c.buildingName : '') + '边界内允许）'
          : (c.radiusM ? '（允许 ' + c.radiusM + ' 米）' : (info.radiusKm != null ? '（判定半径 ' + info.radiusKm + ' 公里）' : ''));
        bits.push('校区：' + c.name + shape);
      }
      if ((info.campuses?.length || 0) > 1) bits.push('共 ' + info.campuses.length + ' 个校区');
      bits.push('已定位 ' + (info.mapped || 0) + ' 人');
      if (info.riskCount) bits.push('位置异常 ' + info.riskCount + ' 人');
      if (info.truncated) bits.push('仅标注前 ' + info.mapped + ' 人');
      if (info.mapImage) bits.push('绿=校区 · 蓝=正常 · 红=位置异常');
      const riskNames = (info.markers || []).filter(m => m.kind === 'candidate' && m.risk).map(m => m.name);
      if (riskNames.length) bits.push('异常：' + riskNames.slice(0, 5).join('、') + (riskNames.length > 5 ? ' 等' : ''));
      geoMapMeta.textContent = bits.join(' · ');
    } catch (error) {
      geoMapMeta.textContent = '位置地图加载失败：' + (error.message || error);
    } finally {
      geoMapLoading = false;
    }
  }

  function draw() {
    const all = data.monitoring || [];
    const live = data.exam.status === 'active';
    const activeFilter = {
      all: () => true,
      pending: m => pending(m),
      linked: m => linkedEvents(m).length > 0,
      idle: m => (m.events || []).some(e => e.kind === 'idle') || (presenceOf(m)?.idleSec || 0) >= 300,
      none: m => !m.attempts,
      forced: m => m.forced,
      online: m => isOnline(m),
      entered: m => isEntered(m),
      notentered: m => isOnline(m) && !presenceOf(m)?.entered,
      conflict: m => hasConflict(m),
      geo: m => hasGeoRisk(m),
      sharing: m => isSharing(m),
    }[filter.value] || (() => true);
    const people = all.filter(m => (m.name + ' ' + m.username).toLowerCase().includes(search.value.trim().toLowerCase()) && activeFilter(m))
      .sort((a, b) => Number(pending(b)) - Number(pending(a)) || Number(hasConflict(b)) - Number(hasConflict(a))
        || Number(hasGeoRisk(b)) - Number(hasGeoRisk(a))
        || b.strikes - a.strikes || (b.events || []).length - (a.events || []).length
        || Number(isOnline(b)) - Number(isOnline(a)));
    const onlineCount = all.filter(isOnline).length;
    const enteredCount = all.filter(isEntered).length;
    const conflictCount = all.filter(hasConflict).length;
    const notFullscreen = all.filter(m => isEntered(m) && presenceOf(m) && !presenceOf(m).fullscreen).length;
    const sharingCount = all.filter(isSharing).length;
    const geoRiskCount = all.filter(hasGeoRisk).length;
    title.textContent = '监考与查重  ·  在线 ' + onlineCount + ' / ' + all.length + '  ·  已进入 ' + enteredCount
      + '  ·  投屏中 ' + sharingCount + '  ·  非全屏 ' + notFullscreen + '  ·  多端/多窗口 ' + conflictCount
      + '  ·  位置异常 ' + geoRiskCount
      + '  ·  有新线索 ' + all.filter(pending).length + '  ·  强制交卷 ' + all.filter(m => m.forced).length;
    shown = people.length;
    /* 自动刷新每 5 秒重绘详情：保留正在看的逐笔处罚展开状态与滚动位置 */
    const prevUid = uid;
    const prevLedgerOpen = !!detail.querySelector('details[open]');
    const prevTimelineScroll = detail.querySelector('.monitor-timeline-list')?.scrollTop || 0;
    const prevLogScroll = detail.querySelector('.monitor-log')?.scrollTop || 0;
    const prevListScroll = list.scrollTop;
    list.replaceChildren();
    detail.replaceChildren();
    const m = people.find(p => p.uid === uid) || people[0];
    if (!m) {
      detail.append(el('p', '当前没有符合条件的考生', 'note'));
      paintUpdated();
      return;
    }
    const sameStudent = prevUid === m.uid;
    uid = m.uid;
    let selectedRow = null;
    for (const person of people) {
      const p = presenceOf(person);
      const online = isOnline(person);
      const b = button('', () => { uid = person.uid; draw(); });
      b.textContent = '';
      const dot = el('i', '', 'p-dot' + (online ? ' is-online' : ''));
      dot.setAttribute('aria-hidden', 'true');
      let sub;
      if (person.forced) sub = '强制交卷';
      else if (pending(person)) sub = '有新线索';
      else if (person.submitted) sub = '已交卷';
      else if (online) {
        if (p.sessions > 1) sub = '多会话在线';
        else if (!p.entered) sub = '在线 · 未进入';
        else if (!p.fullscreen) sub = '在线 · 未全屏';
        else sub = '在线 · 全屏';
      } else if (p?.lastSeen) sub = '离线';
      else sub = person.attempts ? person.attempts + ' 次提交' : '未进入';
      if (hasGeoRisk(person)) sub = '位置异常 · ' + sub;
      b.append(dot, el('span', person.name, 'p-name'), el('small', sub));
      b.setAttribute('aria-pressed', String(person === m));
      list.append(b);
      if (person === m) selectedRow = b;
    }
    /*
     * 自动刷新每 5 秒重绘左栏；若每次都把 scrollTop 设成选中项，老师手动往下翻
     * 看其他考生时会被一把拽回去。同一考生刷新保留当前滚动，只有首次渲染、
     * 切换筛选或从查重面板点名定位时才滚到选中项。
     */
    if (sameStudent && !revealSelection) list.scrollTop = prevListScroll;
    else if (selectedRow) list.scrollTop = selectedRow.offsetTop;
    const totalQuestions = m.questionCount || (data.exam.questionIds || []).length || 0;
    detail.append(el('strong', m.name + ' · ' + m.username + '　' + (m.forced ? '强制交卷' : m.submitted ? '已交卷' : '未交卷')),
      el('p', '已答 ' + (m.answered || 0) + ' / ' + totalQuestions + ' 题（通过 ' + (m.solved || 0) + ' 题）　代码提交 ' + m.attempts + ' 次　累计扣分设置 ' + m.deduction + ' 分 ' + (m.frozenUntil > Date.now() ? '冻结至 ' + time(m.frozenUntil) : '') + (m.policy?.stages?.length ? '　阶段 ' + (m.stage + 1) : '') + '　违规点数 ' + m.strikes + ' / ' + m.limit + '　监考记录 ' + (m.events || []).length + ' 条', 'note'));
    const p = presenceOf(m);
    if (p && !m.submitted && !m.forced) {
      const online = isOnline(m);
      const bits = [
        online ? '在线' : (p.lastSeen ? '已离线' : '未见心跳'),
        p.lastSeen ? (online ? '最近心跳 ' + ago(p.lastSeen) : '最后心跳 ' + time(p.lastSeen)) : '',
        online ? (p.entered ? '已进入考试' : '未点击「进入考试」') : '',
        online && p.entered ? (p.fullscreen ? '全屏中' : '已退出全屏') : '',
        online && p.hidden ? '页面在后台' : '',
        online && p.entered ? (p.idleSec >= 60 ? Math.floor(p.idleSec / 60) + ' 分钟无操作' : '刚刚有操作') : '',
        p.questionId ? '当前题 ' + questionCode(p.questionId) : '',
        p.device || '',
        p.ip ? 'IP ' + p.ip : '',
        geoOf(m)?.status === 'ok'
          ? (geoOf(m).source === 'device' ? '设备定位' : geoOf(m).label)
            + (geoOf(m).accuracyM != null ? '（±' + Math.round(geoOf(m).accuracyM) + ' 米）' : '')
            + (geoOf(m).distanceKm != null ? '（距校区 ' + geoOf(m).distanceKm + ' 公里）' : '')
          : (geoOf(m)?.label || ''),
        p.sessions > 1 ? '同时 ' + p.sessions + ' 个会话进入' : '',
      ].filter(Boolean);
      const line = el('p', '实时状态：' + bits.join(' · '), 'note monitor-presence');
      if (hasConflict(m) || (online && p.entered && !p.fullscreen)) line.classList.add('is-alert');
      detail.append(line);
    } else if (!p && !m.submitted && !m.forced) {
      detail.append(el('p', '实时状态：尚无心跳（考生尚未打开考试页面，或客户端版本较旧）', 'note monitor-presence'));
    }
    // 界面投屏
    const screenBox = el('div', '', 'monitor-screen');
    const screenHead = el('div', '', 'monitor-screen-head');
    screenHead.append(el('strong', '界面投屏'));
    let screenStatus;
    if (m.submitted || m.forced) screenStatus = '已交卷，停止投屏';
    else if (isSharing(m)) screenStatus = '实时投屏中 · 最近画面 ' + ago(m.screen.at) + (m.screen.width ? ' · ' + m.screen.width + '×' + m.screen.height : '');
    else if (m.screen) screenStatus = '投屏已中断 · 最后画面 ' + time(m.screen.at);
    else screenStatus = '未投屏（考生尚未开启界面共享）';
    screenHead.append(el('span', screenStatus, 'note'));
    screenBox.append(screenHead);
    const screenBody = el('div', '', 'monitor-screen-body');
    if (m.screen && !m.submitted && !m.forced) {
      const key = m.uid + ':' + (m.screen.at || 0);
      const slot = el('div', '', 'monitor-screen-slot');
      slot.dataset.screenKey = key;
      const img = document.createElement('img');
      img.className = 'monitor-screen-img' + (isSharing(m) ? '' : ' is-stale');
      img.alt = m.name + ' 的界面投屏';
      img.title = '点击放大查看界面投屏';
      img.dataset.screenKey = key;
      /* 只复用同一帧的缓存：上一位考生或上一帧的画面绝不能先挂到这位考生名下 */
      const ready = screenCache.key === key && !!screenCache.url;
      if (ready) img.src = screenCache.url;
      img.onerror = () => {
        if (screenCache.key === key) img.replaceWith(el('div', '投屏画面加载失败', 'monitor-screen-empty'));
      };
      img.onclick = () => openZoom(m, key);
      slot.append(img);
      if (!ready) slot.append(el('div', '正在加载投屏画面…', 'monitor-screen-empty'));
      screenBody.append(slot);
      loadScreenImage(m, key);
    } else {
      screenBody.append(el('div', m.screen ? '本场考试已结束或已交卷，投屏已停止' : '考生尚未开启界面投屏', 'monitor-screen-empty'));
    }
    screenBox.append(screenBody);
    detail.append(screenBox);

    // 地理位置与风险（来源 IP 解析，仅作监考复核线索）
    const geo = geoOf(m);
    if (geo) {
      const geoBox = el('div', '', 'monitor-geo' + (geo.risk ? ' is-alert' : ''));
      const geoHead = el('div', '', 'monitor-timeline-head');
      geoHead.append(el('strong', '地理位置'));
      if (geo.status === 'ok') {
        const polygon = geo.boundaryType && geo.boundaryType !== 'circle';
        const dist = geo.distanceM != null
          ? (polygon
            ? ' · 距“' + (geo.campusName || '校区') + '”' + (geo.boundaryLabel || '边界') + '边界 ' + Math.round(geo.distanceM) + ' 米'
            : ' · 距“' + (geo.campusName || '校区') + '” ' + Math.round(geo.distanceM) + ' 米'
              + (geo.allowedM != null ? '（允许 ' + geo.allowedM + ' 米）' : ''))
          : (geo.distanceKm != null ? ' · 距校区 ' + geo.distanceKm + ' 公里' : '');
        const accuracy = geo.accuracyM != null ? ' · 精度 ±' + Math.round(geo.accuracyM) + ' 米' : '';
        const sourceLabel = geo.source === 'device' ? '设备定位' : geo.label;
        const within = geo.withinCampus === false ? ' · 偏离校区' : (geo.withinCampus === true ? ' · 校区范围内' : '');
        geoHead.append(el('span', sourceLabel + accuracy + dist + within, 'note'));
      } else {
        geoHead.append(el('span', geo.label || '暂无位置信息', 'note'));
      }
      geoBox.append(geoHead);
      if (m.geoAlert?.message) {
        geoBox.append(el('p', (m.geoAlert.action === 'submit' ? '已自动交卷：' : '已警告：') + m.geoAlert.message, 'note monitor-geo-alert'));
      }
      if (geo.flags?.length) {
        const flagRow = el('div', '', 'monitor-geo-flags');
        for (const flag of geo.flags) {
          flagRow.append(el('span', '⚠ ' + (flag.label || flag.code) + (flag.detail ? '：' + flag.detail : ''), 'monitor-geo-flag'));
        }
        geoBox.append(flagRow);
      } else if (geo.status === 'ok') {
        geoBox.append(el('p', geo.source === 'device'
          ? '来源考生设备的高精度定位，服务端已按定位误差半径保守判定；位置信息仅用于监考复核。'
          : '来源 IP 位置未见异常；地理位置仅作监考复核线索，可能受代理或运营商定位误差影响。', 'note'));
      }
      detail.append(geoBox);
    }

    // 每题作答时间段（开始/结束精确到秒）
    const timeline = el('div', '', 'monitor-timeline');
    const timelineHead = el('div', '', 'monitor-timeline-head');
    timelineHead.append(el('strong', '答题时间线'),
      el('span', '已答 ' + (m.answered || 0) + ' / ' + totalQuestions + ' 题 · 通过 ' + (m.solved || 0) + ' 题 · 每题起止精确到秒', 'note'));
    timeline.append(timelineHead);
    const timelineList = el('div', '', 'monitor-timeline-list');
    const titleOf = new Map((data.exam.questions || []).map(q => [q.id, q.title]));
    const timingItems = Array.isArray(m.questionTimings) ? m.questionTimings : [];
    if (!timingItems.length) {
      timelineList.append(el('p', m.attempts ? '暂无作答时间记录' : '尚未开始作答任何题目', 'note'));
    } else {
      const pNow = presenceOf(m);
      const onlineNow = isOnline(m);
      for (const item of timingItems) {
        const row = el('div', '', 'monitor-timeline-row');
        const isCurrent = onlineNow && !!pNow?.entered && pNow.questionId === item.questionId && !m.submitted && !m.forced;
        if (isCurrent) row.classList.add('is-live');
        const code = el('strong', questionCode(item.questionId));
        code.title = titleOf.get(item.questionId) || item.questionId;
        const startText = item.firstAt ? clock(item.firstAt) : '--:--:--';
        const endTime = isCurrent ? Date.now() : (item.lastAt || Date.now());
        const endText = isCurrent ? '至今' : (item.lastAt ? clock(item.lastAt) : '--:--:--');
        const used = item.firstAt ? durationText(Math.max(0, endTime - item.firstAt)) : '—';
        const stateText = item.passed
          ? '已通过' + (item.attempts ? ' · 提交 ' + item.attempts + ' 次' : '')
          : item.attempts ? '未通过 · 提交 ' + item.attempts + ' 次' : '未提交';
        row.append(code,
          el('span', startText + ' → ' + endText + '（' + used + '）' + (isCurrent ? ' · 作答中' : ''), 'monitor-timeline-span'),
          el('small', stateText));
        timelineList.append(row);
      }
    }
    timeline.append(timelineList);
    if (sameStudent) timelineList.scrollTop = prevTimelineScroll;
    detail.append(timeline);

    for (const [a, b] of linkedEvents(m).slice(-3)) {
      detail.append(el('p', questionCode(b.questionId) + ' · ' + time(a.at) + ' ' + VIOLATION_LABEL[a.kind] + '，' + Math.ceil((b.at - a.at) / 1000) + ' 秒后出现' + VIOLATION_LABEL[b.kind] + '。关联提示，不额外计点。', 'note'));
    }
    if (m.ledger?.length) {
      const ledger = el('details');
      if (sameStudent && prevLedgerOpen) ledger.open = true;
      ledger.append(el('summary', '逐笔处罚 · ' + m.ledger.length + ' 条'));
      for (const item of m.ledger.slice().reverse()) {
        const row = el('div', '', 'rec-actions');
        row.append(el('span', time(item.at) + ' · ' + (item.stage ? '第 ' + item.stage + ' 阶段 · ' : '') + penalties[item.penalty] + (item.points ? ' ' + item.points + ' 分' : item.until ? '至 ' + time(item.until) : '')));
        if (item.revoked) row.append(el('small', '已撤销 ' + time(item.revoked)));
        else if (item.penalty !== 'submit' || live && m.forced) row.append(button('撤销此笔', async () => {
          const reason = prompt('撤销 ' + m.username + ' 的此笔处罚，保留其他处罚和阶段进度。请填写理由');
          if (!reason?.trim()) return;
          await api.adminReviewConduct(data.exam.id, m.uid, 'undo', reason.trim(), item.pid);
          await refresh();
        }));
        ledger.append(row);
      }
      detail.append(ledger);
    }
    const log = el('div', '', 'monitor-log');
    for (const e of [...(m.events || []), ...(m.decisions || [])].sort((a, b) => b.at - a.at)) {
      const row = el('div');
      row.append(el('small', time(e.at)), el('span', e.decision ?
        (e.decision === 'undo' ? '撤销处罚 ' + e.pid : decisions[e.decision]) + ' · ' + e.actor + ' · ' + e.reason :
        (VIOLATION_LABEL[e.kind] || e.kind) + (e.kind === 'growth' ? ' · ' + Math.ceil(e.elapsed / 1000) + ' 秒增加 ' + e.delta + ' 字符' : '') + (e.questionId ? ' · ' + questionCode(e.questionId) : '') +
        (e.cleared ? ' · 已清零' : e.counted ? ' · +' + (e.weight || 1) + ' 点' + (e.penalty ? ' · ' + penalties[e.penalty] + (e.points ? e.points + ' 分' : e.until ? '至 ' + time(e.until) : '') : '') : ' · 仅供复核')));
      log.append(row);
    }
    if (!log.childElementCount) log.textContent = '暂无监考记录';
    detail.append(log, el('p', '计次按本场规则执行。无操作、未提交、切屏、多端同时进入或代码相似均需人工核实。', 'note'));
    if (sameStudent) log.scrollTop = prevLogScroll;
    const actions = el('div', '', 'rec-actions');
    for (const [key, label] of Object.entries(decisions)) {
      if (['warn', 'submit'].includes(key) && (!live || m.submitted)) continue;
      if (key === 'restore' && !m.deduction && !(m.frozenUntil > Date.now())) continue;
      if (key === 'clear' && (!live || m.submitted || !m.strikes && !m.stage)) continue;
      if (key === 'reopen' && (!live || !m.forced)) continue;
      const b = button(label, async () => {
        const reason = prompt(m.name + '（' + m.username + '） · ' + label + '，请填写复核依据（1～200 字）' +
          (key === 'clear' || key === 'reopen' ? '。清零计点并回到第一阶段' : key === 'confirm' || key === 'dismiss' ? '。仅记录结论，不改变成绩或计次' : ''));
        if (reason === null) return;
        if (!reason.trim() || reason.trim().length > 200) throw new Error('请填写 1～200 字复核依据');
        if (key === 'submit' && !confirm('确认立即结束 ' + m.username + ' 的作答？若全员交卷，本场将结束，不能恢复。')) return;
        await api.adminReviewConduct(data.exam.id, m.uid, key, reason.trim());
        await refresh();
      });
      if (key === 'submit') b.classList.add('monitor-danger');
      actions.append(b);
    }
    detail.append(actions);
    if (panel.open) loadGeoMap().catch(() => null);
    if (zoom) {
      if (zoom.uid !== m.uid) closeZoom();
      else if (m.screen && !m.submitted && !m.forced) {
        const key = m.uid + ':' + (m.screen.at || 0);
        zoom.key = key;
        zoom.img.dataset.screenKey = key;
        if (screenCache.key === key && screenCache.url) zoom.img.src = screenCache.url;
        else loadScreenImage(m, key);
        zoom.caption.textContent = m.name + ' · ' + (isSharing(m) ? '实时投屏中' : '最近投屏画面') + '（点击空白处或按 Esc 关闭）';
      } else {
        zoom.caption.textContent = m.name + ' · 投屏已停止（点击空白处或按 Esc 关闭）';
      }
    }
    paintUpdated();
  }
  search.oninput = filter.onchange = draw;
  autoToggle.onchange = () => { scheduleAuto(); paintUpdated(); };
  panel.ontoggle = () => {
    if (panel.open) {
      const active = list.querySelector('[aria-pressed=true]');
      if (active) list.scrollTop = active.offsetTop;
      scheduleAuto();
      loadGeoMap().catch(() => null);
      if (Date.now() - lastRefresh > 4000) refresh(false).catch(() => null);
    } else {
      stopAuto();
      closeZoom();
    }
    paintUpdated();
  };
  draw();
  return panel;
}

function similarity(source, choose) {
  const getData = typeof source === 'function' ? source : () => source;
  const initial = getData();
  const id = initial.exam.id;
  let events = new Map((initial.monitoring || []).map(m => [m.uid, m.events || []]));
  const focus = select('复核范围', { all: '全部匹配', mixed: '仅跨语言', repeat: '同一对考生多题命中', recent: '提交前有异常记录', close: '提交相隔 60 秒以内' });
  const question = select('按题查重', { '': '全卷查重' });
  for (const qid of initial.exam.questionIds) question.add(new Option(questionCode(qid), qid));
  const key = p => JSON.stringify([p.a, p.b].sort());
  function before(uid, at, qid) {
    return (events.get(uid) || []).filter(e => e.questionId === qid && !e.cleared && e.at <= at && at - e.at <= 120000 &&
      ['switch-away', 'window-blur', 'exit-fullscreen', 'multi-tab', 'multi-device', 'burst', 'growth', 'drop', 'paste'].includes(e.kind));
  }
  const box = el('section', '', 'monitor-sim');
  const row = el('div', '', 'rec-actions');
  const threshold = select('相似度下限', { '0.85': '≥ 85%', '0.95': '≥ 95%', '0.75': '≥ 75%', '0.65': '≥ 65%（宽松）' });
  const include = el('input');
  include.type = 'checkbox';
  const label = el('label', ' 包含短代码与少量重合');
  label.prepend(include);
  const output = el('div');
  let pairs;
  const semantic = el('input');
  semantic.type = 'checkbox';
  const semanticLabel = el('label', ' AI 语义查重（本机）');
  semanticLabel.prepend(semantic);
  const cross = el('input');
  cross.type = 'checkbox';
  const crossLabel = el('label', ' 跨语言（自动启用 AI）');
  crossLabel.prepend(cross);
  let task, stats;
  const stop = button('停止查重', () => task?.abort());
  stop.hidden = true;
  const partial = el('input');
  partial.type = 'checkbox';
  const partialLabel = el('label', ' 检查局部复用（至少 35 段重合）');
  partialLabel.prepend(partial);
  const history = el('input');
  history.type = 'checkbox';
  const historyLabel = el('label', ' 加查最近 5 次提交');
  historyLabel.prepend(history);
  const scan = button('开始查重', async () => {
    task = new AbortController();
    stop.hidden = false;
    question.disabled = cross.disabled = semantic.disabled = partial.disabled = history.disabled = threshold.disabled = true;
    output.textContent = '正在比较作答…';
    pairs = null;
    try {
      const snap = getData();
      events = new Map((snap.monitoring || []).map(m => [m.uid, m.events || []]));
      const response = await api.adminSimilarity(id, threshold.value, history.checked, partial.checked, semantic.checked, cross.checked, task.signal, question.value);
      pairs = response.pairs;
      stats = response.stats;
      const counts = new Map();
      for (const p of pairs) counts.set(key(p), (counts.get(key(p)) || 0) + 1);
      for (const p of pairs) {
        p.repeats = counts.get(key(p));
        p.recent = [before(p.a, p.ta, p.questionId), before(p.b, p.tb, p.questionId)];
      }
      render();
    } catch (error) { output.textContent = task.signal.aborted ? '已停止查重' : error.message; }
    finally { stop.hidden = true; question.disabled = cross.disabled = semantic.disabled = partial.disabled = history.disabled = threshold.disabled = false; }
  });
  row.append(el('strong', '代码查重'), question, threshold, semanticLabel, crossLabel, historyLabel, partialLabel, label, scan, stop);
  semantic.onchange = partial.onchange = history.onchange = threshold.onchange = () => { pairs = null; output.replaceChildren(); };
  cross.onchange = () => { if (cross.checked) semantic.checked = true; threshold.onchange(); };
  semantic.onchange = () => { if (!semantic.checked) cross.checked = false; threshold.onchange(); };
  question.onchange = threshold.onchange;
  focus.onchange = include.onchange = render;
  box.append(row, focus, el('p', '同题跨语言只看语义，同语言取结构和语义较高值。长程序分段重叠比较，显示最高分片段的模型词元位置。相似度仅供复核。加查时每对考生每题保留一组，优先展示较长代码中的最高相似结果。短程序与公共模板容易重合，请结合原文和提交时间核实。', 'note'), output);
  function render() {
    if (!pairs) return;
    const shown = pairs.filter(p => (include.checked || !p.short) && ({
      all: true, mixed: p.mixed, repeat: p.repeats > 1, recent: p.recent.some(a => a.length),
      close: p.ta && p.tb && Math.abs(p.ta - p.tb) <= 60000,
    })[focus.value]);
    output.replaceChildren(el('p', '显示 ' + shown.length + ' 组 · 已折叠 ' + (pairs.length - shown.length) + ' 组'));
    if (stats) output.append(el('small', '共命中 ' + stats.matched + ' 组' + (stats.matched > pairs.length ? '，仅保留前 ' + pairs.length + ' 组（优先非短代码）' : '') + ' · ' + stats.questions + ' 题 · ' + (stats.versions || 0) + ' 份作答 · AST 解析 ' + (stats.astParsed || 0) + ' 份，语法回退 ' + (stats.astFallback || 0) + ' 份 · ' + (stats.ms / 1000).toFixed(1) + ' 秒' + (semantic.checked ? ' · 推理 ' + (stats.inferences || 0) + ' 段 · 缓存复用 ' + (stats.hits || 0) + ' 段 · 去重 ' + (stats.duplicates || 0) + ' 份' : '')));
    let offset = 0;
    function more() {
      for (const p of shown.slice(offset, offset + 20)) {
        const item = el('div', '', 'monitor-pair'), head = el('div', '', 'rec-actions');
        const code = el('div', '', 'monitor-code');
        const compare = button('对照代码', async () => {
          if (code.childElementCount) { code.replaceChildren(); compare.textContent = '对照代码'; return; }
          const rows = await api.adminComparison(id, p);
          rows.forEach((r, i) => {
            const col = el('div');
            col.append(el('strong', (i ? p.bName : p.aName) + ' · ' + time(r.at)));
            const pre = el('pre', '', 'similarity-lines');
            const ranges = [...(p.lineEvidence || []), ...(p.astEvidence || [])].map(pair => pair[i]);
            r.code.split('\n').forEach((line, index) => {
              const number = index + 1;
              const row = el('span', '', 'similarity-line' + (ranges.some(range => number >= range[0] && number <= range[1]) ? ' is-match' : ''));
              row.append(el('span', String(number), 'similarity-line-no'), el('span', line || ' ')); pre.append(row);
            });
            col.append(pre);
            code.append(col);
          });
          compare.textContent = '收起代码';
        });
        head.append(el('strong', p.similarity + '% · ' + questionCode(p.questionId) + ' · ' + p.language),
          button(p.aName, () => choose(p.a)), button(p.bName, () => choose(p.b)),
          el('small', (p.ast != null ? 'AST ' + p.ast + '% · ' : '') + (p.semantic != null ? '语义 ' + p.semantic + '% · ' : '') + (p.mixed ? '跨语言' : ('整体 ' + p.overall + '% · 较短代码覆盖 ' + p.coverage + '% · ' + p.common + ' 段重合')) + (p.match ? ' · 词元 ' + p.match.map(r => r.join('–')).join(' ↔ ') : '') + (p.ta && p.tb ? ' · 提交相隔 ' + Math.round(Math.abs(p.ta - p.tb) / 1000) + ' 秒' : '') + (p.short ? ' · 样本较短' : '')), compare);
        item.append(head);
        if (p.lineEvidence?.length || p.astEvidence?.length) item.append(el('small', '结构重合行已标记，展开对照可查看对应位置。', 'note'));
        if (p.repeats > 1) item.append(el('small', '本次返回结果中，两人有 ' + p.repeats + ' 道题命中。'));
        p.recent.forEach((list, i) => {
          if (!list.length) return;
          const label = i ? p.bName : p.aName;
          item.append(el('p', label + ' · 提交前 2 分钟内（仅供复核） ' + list.slice(-4).map(e => time(e.at) + ' ' + VIOLATION_LABEL[e.kind]).join('，'), 'note'));
        });
        item.append(code);
        output.append(item);
      }
      offset += 20;
      if (offset < shown.length) {
        const next = button('再显示 20 组', () => { next.remove(); more(); });
        output.append(next);
      }
    }
    more();
  }
  return box;
}
