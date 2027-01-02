import {mountBalance} from './ai-balance.js';
import {bindAuthoring,updateEdit,updateImport,updatePaper} from './authoring.js';
import { monitorPanel } from './exam-monitor.js';
import {directory, classOptions} from './directory.js';
import { mountAdminKnowledge } from './admin-knowledge.js';
import { auditLabel } from './audit-labels.js';
import { catalog, metrics, badge, pager, dateRange, subRow, auditRow, draw, bindWatermark } from './records.js';
import { questionCode, internalId } from './question-codes.js';
import { VIOLATION_LABEL } from './conduct-labels.js';
import { groupOfTopic, groupTopics } from './topic-groups.js';
import { createCampusMap, rectangleVertices } from './campus-map.js';
/**
 * 管理后台：概览、用户、提交、题库四块。
 *
 * 权限不在这里把关——非管理员进不来只是体验，
 * 真正的拦截是服务端对 /api/admin/* 一律返回 403。
 */
import { difficultyLabel } from './format.js';
import * as api from './api.js';
import { bindTheme } from './theme.js';
import { notify, syncPref as syncNotifyPref } from './notify.js';
import { mountNotifyCenter } from './notify-ui.js';
import { mountAdminGuard } from './admin-guard.js';
import { createScheduler } from './admin/scheduler.js';
import { createEvents } from './admin/events.js';
import { createDashboard } from './admin/dashboard.js';
import { createQuality } from './admin/quality.js';
import { createBackups } from './admin/backups.js';
import { createProctorReview } from './admin/proctor-review.js';
import { syncSettings } from './settings.js';
import { state as appState } from './state.js';
import { learningReport } from './learning-report.js';
import { pending, installNavigator, retryMessage } from './experience.js';
import { matchesQuestion, renderStatement, markDifficulty, statementParts } from './statement.js';
import { richTextInto } from './md.js';
import { mountSiteInfo } from './site-info.js';
import { renderTutorMarkdown } from './tutor-markdown.js';

// 主题按钮与首屏主题在这里接管（<head> 内联脚本已先设好初值）
bindTheme();
mountSiteInfo();
mountAdminGuard();

/*
 * 通知中心。和前台同一套 —— 铃铛、下拉面板、分级强度都复用，
 * 后台不再有自己那套「中间一行绿字」。
 */
mountNotifyCenter('notifyBtn');

const $ = id => document.getElementById(id);
const knowledgeView = mountAdminKnowledge();

/* ---------------- 侧边栏与视图切换 ---------------- */

/**
 * 后台一共有 9 个区块，单列排下来要滚好几屏。
 * 这里做成「一次只看一块」，由左侧导航切换；窄屏时导航收进汉堡抽屉。
 *
 * 地址栏用 hash 记录当前区块：刷新、分享、前进后退都能回到同一处。
 */
const VIEWS = ['overview', 'dashboard', 'events', 'ranking', 'submissions', 'publish', 'exams', 'proctor', 'scheduler', 'assignments', 'classes', 'questions', 'quality', 'edit', 'import', 'knowledge', 'users', 'security', 'audit', 'watermark', 'system'];

let navigationReady = false;
const loadedViews = new Set();
const inFlight = new Map();
let liveExam = false;

/* ---------------- 权限（服务端下发，只用于隐藏入口；真正的拦截在服务端） ---------------- */
let adminPerms = null;
const ROLE_NAMES = { admin: '管理员', teacher: '教师', assistant: '助教', proctor: '监考员', student: '学生' };

function canWrite(scope) { return !adminPerms || adminPerms.scopes?.[scope] === 'write'; }
function canView(view) { return !adminPerms || adminPerms.views?.includes(view); }
function roleName(role) { return adminPerms?.roleLabel && role === adminPerms.role ? adminPerms.roleLabel : (ROLE_NAMES[role] || role || '—'); }

function firstAllowedView() {
  if (!adminPerms) return 'overview';
  return adminPerms.views.find(view => VIEWS.includes(view)) || 'overview';
}

/**
 * 按权限隐藏导航项与空分组。
 * 分组标题是 .nav-group，后面紧跟属于它的 .nav-item，直到下一个分组标题。
 */
function applyAdminPermissions() {
  if (!adminPerms) return;
  const views = new Set(adminPerms.views || []);
  for (const btn of document.querySelectorAll('.nav-item')) {
    btn.hidden = !views.has(btn.dataset.view);
  }
  for (const title of document.querySelectorAll('.nav-group')) {
    let any = false;
    for (let node = title.nextElementSibling; node && !node.classList.contains('nav-group'); node = node.nextElementSibling) {
      if (node.classList.contains('nav-item') && !node.hidden) { any = true; break; }
    }
    title.hidden = !any;
  }
  document.body.dataset.adminRole = adminPerms.role || 'admin';
  /* 只读角色没有批量权限：清空残留选择 */
  if (!canWrite('users') && typeof bulkState !== 'undefined') bulkState.user.clear();
}

function currentView() {
  const key = location.hash.replace(/^#/, '');
  return VIEWS.includes(key) ? key : 'overview';
}

function showView(key, { scroll = true } = {}) {
  let target = VIEWS.includes(key) ? key : 'overview';
  if (!canView(target)) {
    /* 直接改 hash 进无权限视图时，退回第一个可用视图并说明原因 */
    const fallback = firstAllowedView();
    if (target === fallback) return;
    say('当前角色无权访问该模块，已返回可用页面', 'bad');
    target = fallback;
  }

  for (const section of document.querySelectorAll('#adminMain > .card[data-view]')) {
    section.hidden = section.dataset.view !== target;
  }
  for (const btn of document.querySelectorAll('.nav-item')) {
    const active = btn.dataset.view === target;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-current', active ? 'page' : 'false');
  }

  if (location.hash !== '#' + target) {
    // replaceState 而不是 pushState：切视图不该产生一堆历史记录，
    // 否则手机上按一次返回要退好几屏。
    history.replaceState(null, '', '#' + target);
  }

  paintViewHead(target);
  closeNav();
  if (scroll) window.scrollTo({ top: 0, behavior: 'smooth' });

  if (navigationReady) refresh({ entering: true });
}

/** 更新页面头部（分组、标题、说明）与浏览器标题。 */
function paintViewHead(view) {
  const meta = VIEW_META[view] || ['', view, ''];
  const groupEl = $('adminViewGroup');
  const titleEl = $('adminViewTitle');
  const descEl = $('adminViewDesc');
  if (groupEl) groupEl.textContent = meta[0];
  if (titleEl) titleEl.textContent = meta[1];
  if (descEl) descEl.textContent = meta[2];
  document.title = (meta[1] ? meta[1] + ' · ' : '') + '管理后台 · 程序设计判题平台';
}

function openNav() {
  document.body.classList.add('nav-open');
  $('navScrim').hidden = false;
  $('navToggle').setAttribute('aria-expanded', 'true');
  $('navToggle').setAttribute('aria-label', '关闭菜单');
}

function closeNav() {
  document.body.classList.remove('nav-open');
  $('navScrim').hidden = true;
  const toggle = $('navToggle');
  if (toggle) {
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-label', '打开菜单');
  }
}

function isNarrow() {
  return window.matchMedia('(max-width: 900px)').matches;
}

/*
 * 汉堡按钮在两种宽度下干两件不同的事：
 *   · 窄屏（≤900px）：打开 / 关闭抽屉
 *   · 宽屏：折叠 / 展开侧栏
 *
 * 同一颗按钮两套行为，是因为它们在视觉上就是一个位置 ——
 * 宽屏时再放第二个「折叠」按钮会和它挤在一起。
 */
const NAV_COLLAPSE_KEY = 'pyexam:admin-nav-collapsed';

function isCollapsed() {
  return document.body.classList.contains('nav-collapsed');
}

function setCollapsed(collapsed) {
  document.body.classList.toggle('nav-collapsed', collapsed);

  const toggle = $('navToggle');
  if (toggle) {
    toggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    toggle.setAttribute('aria-label', collapsed ? '展开导航' : '收起导航');
  }

  /* 记下来：下次进来还是上次的样子 */
  try { localStorage.setItem(NAV_COLLAPSE_KEY, collapsed ? '1' : '0'); } catch { /* 隐私模式 */ }
}

/* 恢复上次的折叠状态 */
try {
  if (localStorage.getItem(NAV_COLLAPSE_KEY) === '1') setCollapsed(true);
} catch { /* 忽略 */ }

$('navToggle').addEventListener('click', () => {
  if (isNarrow()) {
    if (document.body.classList.contains('nav-open')) closeNav();
    else openNav();
    return;
  }
  setCollapsed(!isCollapsed());
});

$('navScrim').addEventListener('click', closeNav);
$('navClose').addEventListener('click', closeNav);

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && document.body.classList.contains('nav-open')) closeNav();
});

const navIcons = {
  overview:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  ranking:'M3 21V10h6v11 M9 21V4h6v17 M15 21v-7h6v7 M2 21h20',
  questions:'M3 4h6l3 2 3-2h6v15h-6l-3 2-3-2H3z M12 6v15',
  edit:'M14 5l5 5 M4 20l5-1L21 7l-5-5L4 14z',
  import:'M12 16V3 M7 8l5-5 5 5 M3 14v6h18v-6',
  knowledge:'M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5z M4 5.5v16 M8 7h8 M8 11h6',
  publish:'M3 10L22 2l-8 19-3-8z M11 13L22 2',
  exams:'M5 3h14v18H5z M9 8h6 M9 12h6 M9 16h3',
  assignments:'M8 5H4v16h16V5h-4 M8 3h8v4H8z M8 14l3 3 5-6',
  classes:'M2 9L12 4l10 5-10 5z M6 12v5l6 3 6-3v-5 M22 9v7',
  users:'M15 21v-2a6 6 0 0 0-12 0v2 M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M17 4a4 4 0 0 1 0 7 M18 14q4 1 4 7',
  submissions:'M8 6l-6 6 6 6 M16 6l6 6-6 6 M14 3l-4 18',
  system:'M2 12h5l3-9 4 18 3-9h5',
  audit:'M12 2L3 6v6q1 7 9 10 8-3 9-10V6z M8 12l3 3 5-6',
  security:'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z M9 12l2 2 4-5',
  watermark:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6 M7 10h6 M10 7v6',
  dashboard:'M3 21h18 M6 17V9 M11 17V4 M16 17v-6 M21 17V7',
  events:'M13 2L4 14h7l-1 8 9-12h-7z',
  quality:'M4 20V4 M4 20h16 M8 16l3-5 3 3 5-7',
  proctor:'M12 3L2 21h20L12 3z M12 9v6 M12 18h.01',
  scheduler:'M12 6v6l4 2 M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20',
};

/* 视图元信息：[分组, 标题, 说明] —— 用于页面头部的面包屑、标题与描述 */
const VIEW_META = {
  overview: ['工作台', '概览', '平台今日概况、进行中的考试与待处理事项'],
  dashboard: ['工作台', '数据大屏', '提交、通过率、活跃用户与考试场次趋势'],
  events: ['工作台', '事件中心', '交卷、异常行为、安全处置与运维告警的时间线'],
  ranking: ['工作台', '排行榜', '学生、班级与账号的积分和通过统计'],
  submissions: ['工作台', '最近提交', '按考生、题目、结果与日期检索全站提交'],
  publish: ['教学', '发布考试', '组卷、应考范围、时间与监考规则配置'],
  exams: ['教学', '考试记录', '考试结果、监考面板、看板与导出'],
  proctor: ['教学', '异常复核', '汇总各场考试的监考异常线索，逐条确认违规或排除误报'],
  scheduler: ['教学', '定时任务', '定时发布与定时收卷的计划、执行结果与历史'],
  assignments: ['教学', '作业', '布置作业、检查完成度与结算'],
  classes: ['教学', '班级', '班级成员、学情分析与名单导入'],
  questions: ['题库', '题库', '题目上下架、专题分布与单题统计'],
  quality: ['题库', '题库质量', '通过率、尝试次数与偏难 / 偏易题识别'],
  edit: ['题库', '编辑题目', '题面、标程、参考解与题面证明'],
  import: ['题库', '批量导入', 'JSON 导入、模板与示例'],
  knowledge: ['题库', '知识库', '检索与维护平台知识条目'],
  users: ['成员', '用户', '账号、角色、班级与登录情况'],
  security: ['安全', '安全中心', '封禁、白名单、失败处置与策略'],
  audit: ['安全', '操作审计', '审计日志检索、导出与哈希链校验'],
  watermark: ['安全', '水印反查', '截图与文本溯源'],
  system: ['系统', '系统状态', '运行指标、存储、备份与恢复'],
};
for (const btn of document.querySelectorAll('.nav-item')) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('aria-hidden','true');
  svg.setAttribute('viewBox','0 0 24 24');
  const path = document.createElementNS(svg.namespaceURI,'path');
  path.setAttribute('d',navIcons[btn.dataset.view]);
  svg.append(path);
  btn.prepend(svg);
  btn.addEventListener('click', () => showView(btn.dataset.view));
}

// 浏览器前进/后退时跟着切
window.addEventListener('hashchange', () => showView(currentView(), { scroll: false }));

// 视口变宽时把抽屉状态清掉，否则桌面端会残留 nav-open 导致 body 滚动被锁
window.addEventListener('resize', () => { if (!isNarrow()) closeNav(); });

showView(currentView(), { scroll: false });

/**
 * 后台的操作反馈。
 *
 * 原来是把文字写进一个 `#status` 元素 —— 屏幕中间偏上一行绿字，
 * 4 秒后消失。三个问题：
 *
 *   · 没有图标，成功和失败只能靠颜色区分，色弱的人看不出来
 *   · 不会堆叠，连着做两个操作，后一条直接顶掉前一条
 *   · 消失了就没了，想回看「刚才到底提示了什么」不可能
 *
 * 现在转调通知系统（和前台同一套）：
 *   ok   → 右下角 toast，4 秒自消
 *   bad  → 升一档，带关闭按钮，要点掉才走
 *   busy → 静默，只写通知历史，不弹任何东西
 *
 * 签名保持不变 —— 四十多个调用点不用动。
 */
function say(text, kind = '') {
  if (!text) return;

  if (kind === 'busy') {
    /*
     * 「正在导出…」这类过程提示不该进通知历史，
     * 也不该弹 toast —— 它自己很快就结束。
     */
    return;
  }

  notify(kind === 'bad' ? 'admin.fail' : 'admin.ok', {
    title: text,
    /*
     * 去重键带上文案：同一条提示短时间内重复触发（比如连点两次导出）
     * 只播一次；不同内容的提示互不影响。
     */
    key: 'say|' + text,
    dedupeMs: 2500,
    tone: kind === 'bad' ? 'down' : 'ok',
  });
}

function fmtTime(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

const directories = {};
function openSubmissions({username,id,userId,questionId,result}) {
  exactStudent = id || userId || '';
  for (const suffix of ['Scope','Question','Result','Since','Until']) $('sub'+suffix).value = '';
  $('subFilter').value = username || '';
  $('subQuestion').value = questionId || '';
  $('subResult').value = result || '';
  submissionPage = 0;
  showView('submissions');
}

/* ---------------- 批量选择 ---------------- */

/*
 * 两张表各维护一份选中集合。
 *
 * 用 Set 而不是数组：勾选/取消是频繁操作，`includes` 在几百项时
 * 每次都要从头扫一遍，Set 是 O(1)。
 *
 * 状态放在模块级而不是每次渲染重建 —— 表格会因自动刷新重建，
 * 用户选了 10 个之后刚好撞上刷新，不应该全丢。
 */
const bulkState = {
  user: new Set(),
  q: new Set(),
};

/** 行首的勾选框。 */
function bulkCell(key, id) {
  /* 用户表只有管理员（users 写权限）能勾选；教师/助教只读 */
  if (key === 'user' && !canWrite('users')) return document.createElement('span');
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.className = 'bulk-check';
  box.checked = bulkState[key].has(id);
  box.setAttribute('aria-label', '选中这一行');
  /* 生成 rows 之后还要从「第一格」反推 id，挂在这里比再存一份映射省事 */
  box.__uid = id;

  box.addEventListener('change', () => {
    /* disabled 的框正常点不到，但脚本或辅助技术能触发 change —— 兜一层 */
    if (box.disabled) { box.checked = false; return; }

    if (box.checked) bulkState[key].add(id);
    else bulkState[key].delete(id);
    refreshBulkBar(key);
    if (key === 'q' && $('bankSelected').checked) renderBank();
  });

  return box;
}

/**
 * 表头的全选框。
 *
 * 只对**当前可见的行**生效 —— 搜索筛出 3 条时，全选不该把
 * 另外 187 条也勾上。用户看到什么就选什么。
 *
 * 传进来的是「取当前可见 id 的函数」而不是数组：
 * 表格会被搜索重画，而表头那个复选框节点是复用的，
 * 传数组的话它永远只知道第一次渲染时的那批 id。
 */
function bulkHeader(key, getIds) {
  if (key === 'user' && !canWrite('users')) return document.createElement('span');
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.className = 'bulk-check';
  box.setAttribute('aria-label', key === 'user' ? '全选本页可操作用户' : '全选当前列表');

  const sync = () => {
    const ids = getIds();
    const allOn = ids.length > 0 && ids.every(id => bulkState[key].has(id));
    box.checked = allOn;
    box.indeterminate = !allOn && ids.some(id => bulkState[key].has(id));
  };
  box.sync = sync;
  sync();

  box.addEventListener('change', () => {
    const ids = getIds();
    if (box.checked) for (const id of ids) bulkState[key].add(id);
    else for (const id of ids) bulkState[key].delete(id);

    refreshBulkBar(key);
    if (key === 'q') renderBank();
  });

  return box;
}

/** 批量栏的显示与计数。 */
function refreshBulkBar(key) {
  const bar = $(key + 'Bulk');
  const count = $(key + 'BulkCount');
  const n = bulkState[key].size;

  if (bar) bar.hidden = (key === 'user' && !canWrite('users')) || n === 0;
  if (count) count.textContent = `已选 ${n} 项`;
  if (key === 'q') syncBankChecks();
  else {
    const header = $('userTable').querySelector('thead input');
    header?.sync?.();
    let shown = 0;
    for (const check of $('userTable').querySelectorAll('tbody .bulk-check')) {
      check.checked = !check.disabled && bulkState.user.has(check.__uid);
      if (check.checked) shown++;
    }
    if (n > shown) count.textContent += '（含其他页或筛选外 ' + (n-shown) + ' 项）';
  }
}

/** 简易表格：header 数组 + rows（每格是字符串或 DOM 节点）。 */
function renderTable(container, headers, rows) {
  container.replaceChildren();
  if (!rows.length) {
    const empty = document.createElement('p');
    empty.className = 'note';
    empty.textContent = '暂无数据';
    container.append(empty);
    return;
  }

  const table = document.createElement('table');
  table.className = 'data-table';

  const thead = document.createElement('thead');
  const htr = document.createElement('tr');
  headers.forEach(h => {
    const th = document.createElement('th');
    /* 表头也允许传 DOM —— 批量操作那一列要放「全选」复选框 */
    if (h instanceof Node) th.append(h);
    else th.textContent = h;
    htr.append(th);
  });
  thead.append(htr);

  const tbody = document.createElement('tbody');
  rows.forEach(cells => {
    const tr = document.createElement('tr');
    cells.forEach(cell => {
      const td = document.createElement('td');
      if (cell instanceof Node) td.append(cell);
      else td.textContent = cell === null || cell === undefined ? '—' : String(cell);
      tr.append(td);
    });
    tbody.append(tr);
  });

  table.append(thead, tbody);

  // 表格自带横向滚动，避免宽表（比如 60 题的成绩明细）撑破卡片。
  // 有些调用方传进来的容器本身已经是 .table-wrap（题库、用户表），
  // 那种情况直接放，否则会套两层边框。
  const wide = headers.length > 12;

  if (container.classList.contains('table-wrap')) {
    container.append(table);
    if (wide) container.classList.add('is-wide');
  } else {
    const wrap = document.createElement('div');
    wrap.className = 'table-wrap' + (wide ? ' is-wide' : '');
    wrap.append(table);
    container.append(wrap);
  }
}

function tinyBtn(label, onClick, cls = 'tiny') {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}

let me = null;

/** 批量导入：解析 → 交给服务端校验 → 刷新题库。 */
async function importQuestionsFromBox() {
  const box = $('importBox');
  const status = $('importStatus');
  const btn = $('importBtn');

  status.hidden = false;
  status.className = 'status busy';
  status.textContent = '正在校验…';

  let items;
  try {
    items = JSON.parse(box.value);
  } catch (err) {
    status.className = 'status bad';
    status.textContent = 'JSON 格式错误：' + err.message;
    return;
  }

  btn.disabled = true;
  try {
    if (!Array.isArray(items)) throw new Error('题目 JSON 必须是数组');
    const result = await api.adminImportQuestions(items.map(item => ({ ...item, published: false })));
    status.className = 'status ok';
    status.textContent = `已作为草稿导入 ${result.added.length} 题，验收后可上架。`;
    box.value = '';
    updateImport();
    await refresh();
  } catch (err) {
    status.className = 'status bad';
    status.textContent = err.message || '导入失败';
  } finally {
    btn.disabled = false;
  }
}

/** 示例：让使用者知道字段长什么样。 */
/** 触发文件选择框。input 本身隐藏，用按钮代点。 */
function pickImportFile() {
  $('importFile').click();
}

/** 一个可复用的「下载文本为文件」。 */
function downloadText(filename, text, mime = 'application/json;charset=utf-8') {
  // 加 BOM：Windows 记事本打开 UTF-8 中文不乱码
  const blob = new Blob(['\uFEFF' + text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  // 立刻 revoke 会让部分浏览器来不及下载，延后释放
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** 导出模板：两题示例 + 字段说明，导入格式一目了然。 */
function exportTemplate() {
  const template = [
    {
      id: 'x01',
      topic: 'basics',
      chapter: '基础语法与输入输出',
      title: '两数相加（示例）',
      description: '读入两个整数，输出它们的和。',
      level: '简单',
      score: 10,
      inputFormat: '两个用空格分隔的整数',
      outputFormat: '一个整数',
      limits: '-1000 ≤ a, b ≤ 1000',
      hint: '直接输出 a + b 即可',
      starter: '',
      published: true,
      tests: [
        { input: '1 2', expected: '3' },
        { input: '-5 5', expected: '0' },
      ],
    },
    {
      id: 'x02',
      topic: 'strings',
      chapter: '字符串处理',
      title: '字符串长度（示例）',
      description: '读入一行，输出它的字符个数。',
      level: '简单',
      score: 10,
      inputFormat: '一行字符串（不含空格）',
      outputFormat: '一个整数',
      limits: '1 ≤ 长度 ≤ 1000',
      hint: '',
      starter: '',
      published: true,
      tests: [
        { input: 'abc', expected: '3' },
      ],
    },
  ];

  downloadText('题目导入模板.json', JSON.stringify(template, null, 2));
  say('模板已下载：改完题目后选「选择文件…」导回来', 'ok');
}

/** 导出当前全部题目：适合批量改一遍再导回去。 */
async function exportAllQuestions() {
  const btn = $('importExportBtn');
  btn.disabled = true;
  try {
    const data = await api.adminExportQuestions();
    const list = (data && data.questions) || [];
    downloadText('题库导出.json', JSON.stringify(list, null, 2));
    say(`已导出 ${list.length} 题。注意：导入时 id 已存在会被拒绝，改完记得换新题号`, 'ok');
  } catch (err) {
    say('导出失败：' + (err.message || err), 'bad');
  } finally {
    btn.disabled = false;
  }
}

/** 读入本地 JSON 文件，填进编辑框（先预览再导入，避免误操作）。 */
async function loadImportFile(file) {
  const nameNode = $('importFileName');
  const status = $('importStatus');
  status.hidden = false;
  status.className = 'status busy';
  status.textContent = '正在读取文件…';

  try {
    const text = await file.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      status.className = 'status bad';
      status.textContent = `文件不是合法 JSON：${err.message}`;
      nameNode.textContent = file.name;
      return;
    }

    const items = Array.isArray(parsed) ? parsed : parsed.questions;
    if (!Array.isArray(items)) {
      status.className = 'status bad';
      status.textContent = '文件内容必须是题目数组，或 { questions: [...] }';
      nameNode.textContent = file.name;
      return;
    }

    $('importBox').value = JSON.stringify(items, null, 2);
    updateImport();
    nameNode.textContent = `${file.name} · ${items.length} 题`;
    status.className = 'status ok';
    status.textContent = `已读入 ${items.length} 题，确认无误后点「导入」`;

    const ids = items.map(i => i && i.id).filter(Boolean);
    const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
    if (dup.length) {
      status.className = 'status bad';
      status.textContent = `文件内题号重复：${[...new Set(dup)].join(', ')}`;
    }
  } catch (err) {
    status.className = 'status bad';
    status.textContent = '读取文件失败：' + (err.message || err);
  }
}

function fillImportSample() {
  const sample = [
    {
      id: 'x01',
      topic: 'basics',
      chapter: '基础语法与输入输出',
      title: '两数相加（示例）',
      description: '读入两个整数，输出它们的和。',
      level: '简单',
      score: 10,
      inputFormat: '两个用空格分隔的整数',
      outputFormat: '一个整数',
      limits: '-1000 ≤ a, b ≤ 1000',
      starter: 'a, b = map(int, input().split())',
      tests: [
        { input: '1 2', expected: '3' },
        { input: '-5 5', expected: '0' },
      ],
    },
  ];
  $('importBox').value = JSON.stringify(sample, null, 2);
    updateImport();
}

/** 排行榜：按通过题数排名。 */
/* ---------------- 作业 ---------------- */

/**
 * 作业列表。
 *
 * 和考试的区别体现在这张表上：考试有「状态」（未开始/进行中/已结束），
 * 作业只有「截止时间过没过」—— 因为它不需要所有人同时在线。
 */
/* ---------------- 班级 ---------------- */

/**
 * 班级页的状态。
 *
 * `editing` 是正在改名的班级 id；`memberOf` 是当前展开成员管理的班级 id；
 * `memberDraft` 是那一份**本地勾选**（保存时才和服务端比对差异）。
 */
const clsState = {
  list: [],
  /** 全部账号（含管理员）——成员列表要靠它把 id 翻成人名 */
  accounts: [],
  /** 只能进班级的那部分：非管理员 */
  students: [],
  editing: '',
  memberOf: '',
  memberDraft: new Set(),
  memberSearch: '',
  /** 当前打开学情的班级 id 与报告 */
  analyticsOf: '',
  analytics: null,
};

async function loadClasses() {
  const [list, users] = await Promise.all([
    api.adminClasses(), api.adminUsers(),
  ]);

  clsState.list = Array.isArray(list) ? list : [];
  clsState.accounts = Array.isArray(users) ? users : [];
  clsState.students = clsState.accounts.filter(u => u.role !== 'admin');

  const occupied = clsState.list.filter(c => c.memberCount).length;
  const members = new Set(clsState.list.flatMap(c => c.members.map(m => m.id)));
  const byState = state => () => {
    $('clsReset').click();
    $('clsState').value = state;
    $('clsState').dispatchEvent(new Event('change'));
  };
  metrics('cls', [['全部班级',list.length,'all',byState('')],['有成员',occupied,'ok',byState('populated')],['空班级',list.length-occupied,'time',byState('empty')],
    ['未分班学生',clsState.students.filter(u => !members.has(u.id)).length,'active',() => {
      $('userReset').click();
      $('userClass').value = '-';
      showView('users');
    },false]]);
  const row = c => {
    const tools = document.createElement('span');
    tools.className = 'row-tools';

    tools.append(tinyBtn('学情', () => openClassAnalytics(c.id)));
    tools.append(tinyBtn('成员', () => openClassMembers(c.id)));
    tools.append(tinyBtn('班级榜', () => {
      requestedClass = c.id;
      showView('ranking');
    }, 'tiny rec-primary'));
    tools.append(tinyBtn('改名', () => startEditClass(c)));
    tools.append(tinyBtn('删除', async () => {
      if (!window.confirm(`删除班级「${c.name}」？\n\n班级里的人不会被删除，只是不再是这个班的成员。`)) return;
      try {
        await api.adminDeleteClass(c.id);
        say('已删除班级', 'ok');
        if (clsState.memberOf === c.id) closeClassMembers();
        await loadClasses();
      } catch (err) {
        say(err.message || '删除失败', 'bad');
      }
    }));

    /* 成员缩略：三个人名 + 等 N 人，完整名单挂在 title 上 */
    const who = document.createElement('span');
    who.className = 'asg-who-cell';
    const names = (c.members || []).map(m => m.nickname || m.username);
    who.textContent = names.length
      ? (names.length <= 3 ? names.join('、') : `${names.slice(0, 2).join('、')} 等 ${names.length} 人`)
      : '（暂无成员）';
    if (names.length) who.title = names.join('\n');

    return [
      c.name,
      `${c.memberCount} 人`,
      who,
      c.note || '',
      tools,
    ];
  };
  directories.cls({
    data:list, row, headers:() => ['名称','人数','成员','备注','操作'],
    search:c => [c.name,c.note,...c.members.flatMap(m => [m.nickname,m.username])].join(' '),
    match:c => !$('clsState').value || (c.memberCount ? 'populated' : 'empty') === $('clsState').value,
  });
  if (clsState.memberOf) renderClassMembers();
}

/** 打开某一行的改名表单。 */
function startEditClass(c) {
  clsState.editing = c.id;
  const form = $('clsForm');
  if (!form) return;
  form.hidden = false;
  const name = $('clsName');
  const note = $('clsNote');
  if (name) name.value = c.name;
  if (note) note.value = c.note || '';
  name?.focus();
  name?.select();
}

/** 收起新建/改名表单并清空。 */
function resetClassForm() {
  clsState.editing = '';
  const form = $('clsForm');
  if (form) form.hidden = true;
  for (const id of ['clsName', 'clsNote']) {
    const el = $(id);
    if (el) el.value = '';
  }
}

/** 展开某个班的成员管理。 */
function openClassMembers(id) {
  const c = clsState.list.find(x => x.id === id);
  if (!c) return;

  clsState.memberOf = id;
  clsState.memberSearch = '';
  /* 用当前成员初始化草稿 —— 之后勾选只改草稿，保存时才提交 */
  clsState.memberDraft = new Set((c.members || []).map(m => m.id));

  const box = $('clsMembers');
  if (box) box.hidden = false;

  const search = $('clsMemberSearch');
  if (search) search.value = '';

  renderClassMembers();
  box?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function closeClassMembers() {
  clsState.memberOf = '';
  clsState.memberDraft = new Set();
  const box = $('clsMembers');
  if (box) box.hidden = true;
}

/* ---------------- AI 文本结果展示与生成参数 ---------------- */
let aiTextRaw = '';
const ADMIN_AI_PARAMS_KEY = 'pyexam_admin_ai_params';
const ADMIN_AI_STRENGTH_LIMITS = { light: 700, standard: 1200, deep: 2000 };
let adminAiCatalog = [];
let adminAiCatalogLoaded = false;

function adminAiModelName(id) {
  const names = { advanced: 'Qwen3.5-9B', vision: 'OCR + 文本模型' };
  if (!id) return '';
  const hit = adminAiCatalog.find(item => item.id === id);
  return hit?.label || names[id] || id;
}

function readAdminAiPrefs() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(ADMIN_AI_PARAMS_KEY) || '{}') || {}; } catch { /* 忽略 */ }
  return {
    model: typeof saved.model === 'string' && saved.model ? saved.model : 'auto',
    strength: ['light', 'standard', 'deep'].includes(saved.strength) ? saved.strength : 'standard',
    temperature: saved.temperature ?? '',
    maxTokens: saved.maxTokens ?? '',
  };
}

function syncAdminAiParamHints(dialog) {
  const strength = dialog.querySelector('#aiParamsStrength')?.value || 'standard';
  const limit = ADMIN_AI_STRENGTH_LIMITS[strength] || 1200;
  const hint = dialog.querySelector('#aiParamsStrengthHint');
  if (hint) hint.textContent = `默认 ${limit} Token`;
  const max = dialog.querySelector('#aiParamsMax');
  if (max) max.placeholder = `默认 ${limit}`;
}

function readAdminAiParams(dialog) {
  const model = dialog.querySelector('#aiParamsModel')?.value || 'auto';
  const strength = dialog.querySelector('#aiParamsStrength')?.value || 'standard';
  const params = { strength: ADMIN_AI_STRENGTH_LIMITS[strength] ? strength : 'standard' };
  if (model && model !== 'auto') params.model = model;
  const tempRaw = (dialog.querySelector('#aiParamsTemp')?.value || '').trim();
  if (tempRaw !== '') {
    const temperature = Number(tempRaw);
    if (!Number.isFinite(temperature) || temperature < 0 || temperature > 1) return { error: '温度需为 0～1 之间的数字' };
    params.temperature = temperature;
  }
  const maxRaw = (dialog.querySelector('#aiParamsMax')?.value || '').trim();
  if (maxRaw !== '') {
    const maxTokens = Number(maxRaw);
    if (!Number.isFinite(maxTokens) || !Number.isInteger(maxTokens) || maxTokens < 128 || maxTokens > 8192) {
      return { error: '最大 Token 需为 128～8192 之间的整数' };
    }
    params.maxTokens = maxTokens;
  }
  return { params };
}

function ensureAdminAiParamsDialog() {
  let dialog = document.getElementById('adminAiParamsDialog');
  if (dialog) return dialog;
  dialog = document.createElement('dialog');
  dialog.id = 'adminAiParamsDialog';
  dialog.className = 'tutor-panel ai-params-dialog';
  dialog.setAttribute('aria-labelledby', 'adminAiParamsTitle');
  dialog.innerHTML = `<div><strong id="adminAiParamsTitle">AI 生成参数</strong><button type="button" class="btn small" id="adminAiParamsClose">关闭</button></div>
    <div class="ai-prompt-params" role="group" aria-label="生成参数">
      <label class="ai-field"><span>模型</span><select id="aiParamsModel" class="filter-input"><option value="auto">自动调度</option></select></label>
      <label class="ai-field"><span>回答强度<em id="aiParamsStrengthHint">默认 1200 Token</em></span><select id="aiParamsStrength" class="filter-input"><option value="light">简洁 · 只给要点</option><option value="standard" selected>标准 · 结构与要点</option><option value="deep">深入 · 推导与扩展</option></select></label>
      <label class="ai-field"><span>温度（0～1）</span><input id="aiParamsTemp" class="filter-input" type="number" min="0" max="1" step="0.05" inputmode="decimal" placeholder="默认"></label>
      <label class="ai-field"><span>最大 Token（128～8192）</span><input id="aiParamsMax" class="filter-input" type="number" min="128" max="8192" step="64" inputmode="numeric" placeholder="默认 1200"></label>
    </div>
    <p class="ai-hint">模型、强度、温度与最大 Token 只作用于本次生成；留空使用默认值，强度同时影响默认长度。</p>
    <p class="ai-inline-status" id="aiParamsStatus" role="status"></p>
    <div class="ai-manage-actions">
      <button type="button" class="btn primary" id="aiParamsGo">开始生成</button>
      <button type="button" class="btn small" id="aiParamsCancel">取消</button>
    </div>`;
  document.body.append(dialog);
  dialog.querySelector('#adminAiParamsClose').onclick = () => dialog.close();
  dialog.querySelector('#aiParamsCancel').onclick = () => dialog.close();
  dialog.querySelector('#aiParamsStrength').onchange = () => syncAdminAiParamHints(dialog);
  dialog.querySelector('#aiParamsGo').onclick = () => {
    const status = dialog.querySelector('#aiParamsStatus');
    const read = readAdminAiParams(dialog);
    if (read.error) { status.textContent = read.error; status.className = 'ai-inline-status is-bad'; return; }
    try {
      localStorage.setItem(ADMIN_AI_PARAMS_KEY, JSON.stringify({
        model: dialog.querySelector('#aiParamsModel').value,
        strength: dialog.querySelector('#aiParamsStrength').value,
        temperature: (dialog.querySelector('#aiParamsTemp').value || '').trim(),
        maxTokens: (dialog.querySelector('#aiParamsMax').value || '').trim(),
      }));
    } catch { /* 忽略 */ }
    const run = dialog.__onConfirm;
    dialog.close();
    if (typeof run === 'function') run(read.params);
  };
  return dialog;
}

function fillAdminAiModels(dialog) {
  const apply = catalog => {
    if (!dialog.open) return;
    const select = dialog.querySelector('#aiParamsModel');
    if (!select) return;
    const previous = select.value || readAdminAiPrefs().model || 'auto';
    select.replaceChildren(new Option('自动调度', 'auto'));
    for (const item of catalog || []) {
      const id = String(item.id || '');
      if (!id || id === 'auto') continue;
      const option = new Option((item.label || id) + (item.installed === false ? ' · 未安装' : ''), id);
      option.disabled = item.installed === false;
      select.append(option);
    }
    select.value = [...select.options].some(option => option.value === previous && !option.disabled) ? previous : 'auto';
  };
  apply(adminAiCatalog);
  if (!adminAiCatalogLoaded) {
    api.tutorStatus().then(info => {
      if (Array.isArray(info?.catalog)) { adminAiCatalog = info.catalog; adminAiCatalogLoaded = true; }
      apply(adminAiCatalog);
    }).catch(() => { /* 读取失败时保留自动调度 */ });
  }
}

function openAiParamsDialog(title, onConfirm) {
  const dialog = ensureAdminAiParamsDialog();
  dialog.__onConfirm = onConfirm;
  dialog.querySelector('#adminAiParamsTitle').textContent = title;
  const prefs = readAdminAiPrefs();
  dialog.querySelector('#aiParamsStrength').value = prefs.strength;
  dialog.querySelector('#aiParamsTemp').value = prefs.temperature === '' || prefs.temperature === null ? '' : String(prefs.temperature);
  dialog.querySelector('#aiParamsMax').value = prefs.maxTokens === '' || prefs.maxTokens === null ? '' : String(prefs.maxTokens);
  syncAdminAiParamHints(dialog);
  const status = dialog.querySelector('#aiParamsStatus');
  status.textContent = ''; status.className = 'ai-inline-status';
  fillAdminAiModels(dialog);
  dialog.showModal();
  dialog.querySelector('#aiParamsModel').focus();
}

async function showAiTextDialog(title, text) {
  let dialog = document.getElementById('aiTextDialog');
  if (!dialog) {
    dialog = document.createElement('dialog');
    dialog.id = 'aiTextDialog';
    dialog.className = 'tutor-panel ai-text-dialog';
    dialog.setAttribute('aria-labelledby', 'aiTextTitle');
    dialog.innerHTML = '<div><strong id="aiTextTitle"></strong><span class="ai-badges"><button type="button" class="btn small" id="aiTextCopy">复制</button></span><button type="button" class="btn small" id="aiTextClose">关闭</button></div><div id="aiTextBody" class="ai-text-body tutor-rich" role="status"></div>';
    document.body.append(dialog);
    dialog.querySelector('#aiTextClose').onclick = () => dialog.close();
    dialog.querySelector('#aiTextCopy').onclick = async () => {
      try { await navigator.clipboard.writeText(aiTextRaw); } catch { /* 忽略 */ }
    };
  }
  const body = dialog.querySelector('#aiTextBody');
  dialog.querySelector('#aiTextTitle').textContent = title;
  aiTextRaw = String(text || '');
  body.textContent = aiTextRaw;
  dialog.showModal();
  try {
    const html = await renderTutorMarkdown(aiTextRaw);
    if (dialog.open && aiTextRaw === String(text || '')) body.innerHTML = html;
  } catch { /* 保留纯文本 */ }
}

/* ---------------- 班级学情 ---------------- */

async function openClassAnalytics(id) {
  clsState.analyticsOf = id;
  clsState.analytics = null;
  const box = $('clsAnalytics');
  if (box) box.hidden = false;
  const body = $('clsAnalyticsBody');
  if (body) body.textContent = '正在统计…';
  try {
    const data = await api.adminClassAnalytics(id);
    if (clsState.analyticsOf !== id) return;
    clsState.analytics = data;
    renderClassAnalytics();
    box?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (err) {
    if (body) body.textContent = err.message || '统计失败';
  }
}

function closeClassAnalytics() {
  clsState.analyticsOf = '';
  clsState.analytics = null;
  const box = $('clsAnalytics');
  if (box) box.hidden = true;
}

function analyticsTable(headers, rows) {
  const table = document.createElement('table');
  table.className = 'data-table';
  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const text of headers) {
    const th = document.createElement('th');
    th.textContent = text;
    headRow.append(th);
  }
  thead.append(headRow);
  const tbody = document.createElement('tbody');
  for (const row of rows) {
    const tr = document.createElement('tr');
    for (const cell of row) {
      const td = document.createElement('td');
      td.textContent = String(cell ?? '');
      tr.append(td);
    }
    tbody.append(tr);
  }
  table.append(thead, tbody);
  return table;
}

function renderClassAnalytics() {
  const data = clsState.analytics;
  const body = $('clsAnalyticsBody');
  if (!data || !body) return;

  const title = $('clsAnalyticsTitle');
  if (title) title.textContent = `学情 · ${data.class.name}`;
  if (!$('clsAiActions')) {
    const bar = document.createElement('span');
    bar.id = 'clsAiActions';
    bar.style.display = 'inline-flex';
    bar.style.gap = '6px';
    const make = (label, kind) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn small';
      button.textContent = label;
      button.onclick = () => {
        const analytics = clsState.analytics || {};
        const summary = analytics.summary || {};
        const lines = [`班级：${analytics.class?.name || ''}；成员 ${summary.members ?? '-'} 人；30 天活跃 ${summary.active30 ?? '-'} 人；人均通过 ${summary.averagePassed ?? '-'} / ${summary.total ?? '-'} 题`];
        for (const topic of (analytics.topics || []).slice(0, 12)) lines.push(`专题「${topic.title || topic.topic}」通过率 ${topic.percent ?? '-'}%（${topic.passedPairs ?? '-'}/${topic.expected ?? '-'}，${topic.members ?? '-'} 人）`);
        for (const topic of (summary.weakest || [])) lines.push(`薄弱专题：${topic.title || topic.topic}（${topic.percent ?? '-'}%）`);
        const task = kind === 'rubric' ? 'rubric' : 'assignment';
        const prefill = kind === 'rubric'
          ? '请根据当前页面提供的班级学情数据，生成可人工核查的分档评分细则：列出满分档、部分分档、扣分项与扣分上限，并标注分值。'
          : '请根据当前页面提供的班级学情数据，设计分层作业（基础 / 进阶 / 挑战），标明预计用时、验收标准与常见错误。';
        document.dispatchEvent(new CustomEvent('ai-studio:open', { detail: {
          task, prefill,
          page: { view: 'admin-class', extraText: lines.join('\n').slice(0, 2400), contextLabel: '班级学情 · ' + (analytics.class?.name || '') },
        }}));
      };
      return button;
    };
    bar.append(make('AI 分层作业', 'assignment'), make('AI 评分细则', 'rubric'));
    const csv = $('clsAnalyticsCsv');
    if (csv) csv.before(bar); else title?.parentElement?.append(bar);
  }
  const meta = $('clsAnalyticsMeta');
  if (meta) {
    meta.textContent = `${data.summary.members} 人 · 30 天活跃 ${data.summary.active30} 人`
      + ` · 人均通过 ${data.summary.averagePassed} / ${data.summary.total} 题`;
  }

  const fmtDate = ts => (ts ? new Date(ts).toLocaleDateString('zh-CN') : '从未');
  body.replaceChildren();

  const topicHead = document.createElement('p');
  topicHead.className = 'note';
  topicHead.textContent = `专题掌握度（低于 ${data.threshold}% 标为薄弱）`;
  body.append(topicHead);
  body.append(analyticsTable(
    ['专题', '掌握度', '全员通过'],
    data.topics.map(topic => [
      topic.title,
      `${topic.percent}%`,
      `${topic.allPassed} / ${topic.members}`,
    ]),
  ));

  const studentHead = document.createElement('p');
  studentHead.className = 'note';
  studentHead.textContent = '学生进度（未通过多的排前面）';
  body.append(studentHead);
  body.append(analyticsTable(
    ['账号', '昵称', '已通过', '未通过', '最近活跃'],
    data.students.map(student => [
      student.username,
      student.nickname,
      `${student.passed} / ${student.total}`,
      String(student.unsolved),
      student.inactive30 ? `${fmtDate(student.lastActive)}（30 天未活跃）` : fmtDate(student.lastActive),
    ]),
  ));

  const materials = Array.isArray(data.materials) ? data.materials : [];
  const materialsHead = document.createElement('p');
  materialsHead.className = 'note';
  materialsHead.textContent = `已发布教学资料（${materials.length} 份，含全校共享与本班定向资料）`;
  body.append(materialsHead);
  if (materials.length) {
    const wrap = document.createElement('div');
    wrap.className = 'cls-ops-scroll';
    wrap.append(analyticsTable(
      ['资料名称', '学期', '适用范围', '版本', '更新时间'],
      materials.map(item => [
        item.title,
        item.term || '未标注学期',
        item.scope === 'classes' ? '指定班级' : '全校共享',
        'v' + (item.version || 1),
        fmtDate(item.updatedAt || item.createdAt),
      ]),
    ));
    body.append(wrap);
  } else {
    const empty = document.createElement('p');
    empty.className = 'note';
    empty.textContent = '尚未向本班发布教学资料，可在「AI 工作台 → 知识库与 RAG → 管理资料」中导入并设置学期与适用范围。';
    body.append(empty);
  }

  const period = data.period || null;
  const periodHead = document.createElement('p');
  periodHead.className = 'note';
  periodHead.textContent = period
    ? `周期汇总（近 ${period.days} 天）：活跃学生 ${period.activeStudents} / ${period.members ?? data.summary.members} 人 · 提交 ${period.submissions} 次 · 通过 ${period.passed} 次 · 教学资料 ${period.materials} 份`
    : '周期汇总：暂不可用';
  body.append(periodHead);
  if (period?.terms?.length) {
    const wrap = document.createElement('div');
    wrap.className = 'cls-ops-scroll';
    wrap.append(analyticsTable(
      ['学期', '教学资料', '最近更新'],
      period.terms.map(item => [item.term, `${item.materials} 份`, fmtDate(item.updatedAt)]),
    ));
    body.append(wrap);
  } else if (period) {
    const none = document.createElement('p');
    none.className = 'note';
    none.textContent = '本班暂无按学期归档的教学资料。';
    body.append(none);
  }
}

function analyticsCsvCell(value) {
  let text = String(value ?? '');
  /*
   * 公式注入防护：账号、昵称都是学生可控的，以 = + - @ 开头时
   * Excel / WPS 会当公式执行。与名单导出的口径保持一致，前面垫一个单引号。
   */
  if (/^\s*[=+\-@]/.test(text)) text = "'" + text;
  return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

function exportClassAnalyticsCsv() {
  const data = clsState.analytics;
  if (!data) return;
  /* 按本地时区取日期：toISOString 是 UTC，凌晨 0–8 点会显示成昨天 */
  const pad = n => String(n).padStart(2, '0');
  const fmt = ts => {
    if (!ts) return '从未';
    const d = new Date(ts);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };
  const lines = [
    ['账号', '昵称', '已通过', '未通过', '总题数', '最近活跃', '薄弱专题'].join(','),
    ...data.students.map(student => {
      const weak = data.topics
        .filter(topic => (student.byTopic[topic.topic] || 0) < topic.questions)
        .slice(0, 2)
        .map(topic => topic.title)
        .join(' / ');
      return [
        student.username,
        student.nickname,
        student.passed,
        student.unsolved,
        student.total,
        fmt(student.lastActive),
        weak,
      ].map(analyticsCsvCell).join(',');
    }),
  ];
  downloadText(`班级学情_${data.class.name}.csv`, lines.join('\r\n'), 'text/csv;charset=utf-8');
}

/** 画成员勾选列表。 */
function renderClassMembers() {
  const c = clsState.list.find(x => x.id === clsState.memberOf);
  if (!c) return;

  const title = $('clsMembersTitle');
  if (title) title.textContent = `成员 · ${c.name}`;

  const count = $('clsMembersCount');
  /*
   * 只报「已选 N 人」，不写 `/ 总数`。
   *
   * 分母是「可加入的学生数」，而名单里还可能包含已经被提升为管理员的
   * 老成员 —— 两者口径不同，硬写成一个分数会出现「2 / 1 人已选」
   * 这种自相矛盾的显示。
   */
  if (count) count.textContent = `已选 ${clsState.memberDraft.size} 人`;

  const box = $('clsMemberList');
  if (!box) return;
  box.replaceChildren();

  /*
   * 候选 = 全体学生 + 班里的现有成员。
   *
   * 后者不能少：一个学生被提升为管理员之后，他还留在班级名单里，
   * 但已经不在「学生」集合里了 —— 只列学生的话，这个人会凭空消失，
   * 既看不到也没法移出，班级人数和列表永远对不上。
   */
  const byId = new Map(clsState.accounts.map(u => [u.id, u]));
  const extra = [...clsState.memberDraft]
    .filter(id => !byId.get(id) || byId.get(id).role === 'admin')
    .map(id => byId.get(id))
    .filter(Boolean);

  const pool = [...clsState.students, ...extra];

  const kw = clsState.memberSearch.trim().toLowerCase();
  const hit = kw
    ? pool.filter(u => (u.username + ' ' + (u.nickname || '')).toLowerCase().includes(kw))
    : pool;

  if (!hit.length) {
    const p = document.createElement('p');
    p.className = 'note';
    p.style.padding = '8px';
    p.textContent = kw ? '没有匹配的学生' : '还没有学生账号';
    box.append(p);
    return;
  }

  const WEEK = 7 * 24 * 60 * 60 * 1000;
  const now = Date.now();

  for (const u of hit) {
    const row = document.createElement('label');
    row.className = 'asg-who-item' + (clsState.memberDraft.has(u.id) ? ' is-on' : '');

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'bulk-check';
    cb.checked = clsState.memberDraft.has(u.id);
    cb.addEventListener('change', () => {
      if (cb.checked) clsState.memberDraft.add(u.id);
      else clsState.memberDraft.delete(u.id);
      row.classList.toggle('is-on', cb.checked);
      /* 只更新计数，不重画整表 —— 重画会丢滚动位置 */
      if (count) count.textContent = `已选 ${clsState.memberDraft.size} 人`;
    });

    const name = document.createElement('span');
    name.className = 'asg-who-name';
    name.textContent = u.nickname || u.username;

    const account = document.createElement('span');
    account.className = 'asg-who-account';
    account.textContent = u.username;

    const active = document.createElement('span');
    active.className = 'asg-who-active';

    /* 管理员在这儿是个异常状态：标出来，让人能决定要不要把他移出班级 */
    if (u.role === 'admin') {
      active.textContent = '管理员（不在学生名单）';
      active.classList.add('is-idle');
    } else {
      const recent = u.lastLoginAt && (now - u.lastLoginAt) <= WEEK;
      active.textContent = u.lastLoginAt ? (recent ? '近 7 天登录' : '更早登录过') : '从未登录';
      if (!u.lastLoginAt) active.classList.add('is-idle');
    }

    row.append(cb, name, account, active);
    box.append(row);
  }
}

/* ---------------- 作业选题 ---------------- */

/**
 * 选题与选人。
 *
 * 状态放模块级而不是从 DOM 反查 —— 列表会因搜索重画，
 * 从勾选框读状态的话，重画一次就全丢。
 */
const asgPick = {
  questions: [],
  users: [],
  /** 全部班级，按班级布置时用 */
  classes: [],
  /** 已选题号 */
  qids: new Set(),
  /** 已选学生 id（仅「指定学生」模式生效） */
  uids: new Set(),
  /** 已选班级 id（仅「按班级」模式生效） */
  cids: new Set(),
  audience: 'all',
  /** 展开着的专题：收起时只画专题行，190 道题全铺开会淹没表单 */
  openTopics: new Set(),
  qSearch: '',
  uSearch: '',
};

/** 更新「已选 N 题 / N 人」那两个计数。 */
function syncAsgCounts() {
  const q = $('asgPickCount');
  if (q) q.textContent = `已选 ${asgPick.qids.size} 题`;

  const u = $('asgWhoCount');
  if (!u) return;

  if (asgPick.audience === 'all') {
    u.textContent = `全体 ${asgPick.users.length} 人`;
    return;
  }

  if (asgPick.audience === 'class') {
    /*
     * 按班级布置时要估个人数 —— 光说「2 个班」看不出实际影响多少人，
     * 而老师在按下发布前想知道的正是这个。
     */
    const seen = new Set();
    for (const cid of asgPick.cids) {
      const c = asgPick.classes.find(x => x.id === cid);
      for (const m of c?.members || []) seen.add(m.id);
    }
    u.textContent = `${asgPick.cids.size} 个班 · 约 ${seen.size} 人`;
    return;
  }

  u.textContent = `已选 ${asgPick.uids.size} 人`;
}

/** 画班级勾选列表。 */
function renderAsgClassList() {
  const box = $('asgClassList');
  if (!box) return;

  box.replaceChildren();

  if (!asgPick.classes.length) {
    const p = document.createElement('p');
    p.className = 'note';
    p.textContent = '还没有班级，先去「班级」页建一个';
    box.append(p);
    return;
  }

  for (const c of asgPick.classes) {
    const row = document.createElement('label');
    row.className = 'asg-who-item' + (asgPick.cids.has(c.id) ? ' is-on' : '');

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'bulk-check';
    cb.checked = asgPick.cids.has(c.id);
    cb.addEventListener('change', () => {
      if (cb.checked) asgPick.cids.add(c.id);
      else asgPick.cids.delete(c.id);
      row.classList.toggle('is-on', cb.checked);
      syncAsgCounts();
    });

    const name = document.createElement('span');
    name.className = 'asg-who-name';
    name.textContent = c.name;

    const count = document.createElement('span');
    count.className = 'asg-who-active';
    count.textContent = `${c.memberCount} 人`;

    row.append(cb, name, count);
    box.append(row);
  }
}

/**
 * 画题目列表。
 *
 * 按专题分组、专题可展开 —— 十八个专题 × 十个题号一口气铺开，
 * 表单会长到看不见底部的「发布」按钮。
 */
function renderAsgPickList() {
  const box = $('asgPickList');
  if (!box) return;

  box.replaceChildren();

  const kw = asgPick.qSearch.trim().toLowerCase();
  const hit = kw
    ? asgPick.questions.filter(q => matchesQuestion(q, kw))
    : asgPick.questions;

  if (!hit.length) {
    const p = document.createElement('p');
    p.className = 'note';
    p.textContent = kw ? '没有匹配的题目' : '题库还是空的';
    box.append(p);
    return;
  }

  /* 搜索时自动展开全部命中的专题 —— 不然搜到了还得一个个点开 */
  const forceOpen = !!kw;

  const byTopic = new Map();
  for (const q of hit) {
    const key = q.topic || '';
    if (!byTopic.has(key)) {
      byTopic.set(key, { label: q.chapter || key || '未分类', items: [] });
    }
    byTopic.get(key).items.push(q);
  }

  for (const [key, group] of byTopic) {
    const opened = forceOpen || asgPick.openTopics.has(key);

    const sec = document.createElement('div');
    sec.className = 'asg-topic';

    /* 专题行：箭头 + 全选框 + 名字 + 计数 */
    const head = document.createElement('div');
    head.className = 'asg-topic-head';

    const arrow = document.createElement('button');
    arrow.type = 'button';
    arrow.className = 'asg-topic-arrow';
    arrow.setAttribute('aria-expanded', opened ? 'true' : 'false');
    arrow.textContent = opened ? '▾' : '▸';
    arrow.setAttribute('aria-label', opened ? '收起' : '展开');
    arrow.addEventListener('click', () => {
      if (asgPick.openTopics.has(key)) asgPick.openTopics.delete(key);
      else asgPick.openTopics.add(key);
      renderAsgPickList();
    });

    const all = document.createElement('input');
    all.type = 'checkbox';
    all.className = 'bulk-check';
    all.setAttribute('aria-label', `全选${group.label}`);

    const ids = group.items.map(q => q.id);
    const on = ids.filter(id => asgPick.qids.has(id)).length;
    all.checked = on === ids.length && ids.length > 0;
    /* 半选：全选定不了，但点一下仍然全选 */
    all.indeterminate = on > 0 && on < ids.length;

    all.addEventListener('change', () => {
      if (all.checked) for (const id of ids) asgPick.qids.add(id);
      else for (const id of ids) asgPick.qids.delete(id);
      renderAsgPickList();
    });

    const name = document.createElement('button');
    name.type = 'button';
    name.className = 'asg-topic-name';
    name.textContent = group.label;
    name.addEventListener('click', () => {
      if (asgPick.openTopics.has(key)) asgPick.openTopics.delete(key);
      else asgPick.openTopics.add(key);
      renderAsgPickList();
    });

    const count = document.createElement('span');
    count.className = 'asg-topic-count';
    count.textContent = on > 0 ? `${on} / ${ids.length}` : `${ids.length} 题`;

    head.append(arrow, all, name, count);
    sec.append(head);

    if (opened) {
      const list = document.createElement('div');
      list.className = 'asg-q-list';

      for (const q of group.items) {
        const row = document.createElement('label');
        row.className = 'asg-q-item' + (asgPick.qids.has(q.id) ? ' is-on' : '');

        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.className = 'bulk-check';
        cb.checked = asgPick.qids.has(q.id);
        cb.addEventListener('change', () => {
          if (cb.checked) asgPick.qids.add(q.id);
          else asgPick.qids.delete(q.id);
          /*
           * 只更新这一行的类名和计数，不整表重画 ——
           * 重画会把滚动位置和展开状态都弹回去，
           * 连点几道题时会明显跳。
           */
          row.classList.toggle('is-on', cb.checked);
          syncAsgCounts();

          const nowOn = ids.filter(id => asgPick.qids.has(id)).length;
          all.checked = nowOn === ids.length;
          all.indeterminate = nowOn > 0 && nowOn < ids.length;
          count.textContent = nowOn > 0 ? `${nowOn} / ${ids.length}` : `${ids.length} 题`;
        });

        const id = document.createElement('span');
        id.className = 'asg-q-id';
        id.textContent = questionCode(q.id);

        const title = document.createElement('span');
        title.className = 'asg-q-title';
        title.textContent = q.title || '';

        const meta = document.createElement('span');
        meta.className = 'asg-q-meta';
        meta.append(markDifficulty(document.createElement('span'), q), ` · ${q.score ?? ''} 分`);

        row.append(cb, id, title, meta);
        list.append(row);
      }

      sec.append(list);
    }

    box.append(sec);
  }

  syncAsgCounts();
}

/** 画学生名单。 */
function renderAsgWhoList() {
  const box = $('asgWhoList');
  if (!box) return;

  box.replaceChildren();

  const kw = asgPick.uSearch.trim().toLowerCase();
  const hit = kw
    ? asgPick.users.filter(u => (u.username + ' ' + (u.nickname || '')).toLowerCase().includes(kw))
    : asgPick.users;

  if (!hit.length) {
    const p = document.createElement('p');
    p.className = 'note';
    p.textContent = kw ? '没有匹配的学生' : '还没有学生账号';
    box.append(p);
    return;
  }

  const WEEK = 7 * 24 * 60 * 60 * 1000;
  const now = Date.now();

  for (const u of hit) {
    const row = document.createElement('label');
    row.className = 'asg-who-item' + (asgPick.uids.has(u.id) ? ' is-on' : '');

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'bulk-check';
    cb.checked = asgPick.uids.has(u.id);
    cb.addEventListener('change', () => {
      if (cb.checked) asgPick.uids.add(u.id);
      else asgPick.uids.delete(u.id);
      row.classList.toggle('is-on', cb.checked);
      syncAsgCounts();
    });

    const name = document.createElement('span');
    name.className = 'asg-who-name';
    name.textContent = u.nickname || u.username;

    const account = document.createElement('span');
    account.className = 'asg-who-account';
    account.textContent = u.username;

    const active = document.createElement('span');
    active.className = 'asg-who-active';
    const recent = u.lastLoginAt && (now - u.lastLoginAt) <= WEEK;
    active.textContent = u.lastLoginAt ? (recent ? '近 7 天登录' : '更早登录过') : '从未登录';
    if (!u.lastLoginAt) active.classList.add('is-idle');

    row.append(cb, name, account, active);
    box.append(row);
  }

  syncAsgCounts();
}

/**
 * 准备选题数据。
 *
 * 题库和学生名单都只取一次 —— 这个表单是弹开展示的，
 * 每次收起再打开都请求一遍没有必要。
 */
async function prepareAsgPickers() {
  if (!asgPick.questions.length) {
    try {
      const res = await api.adminQuestions();
      asgPick.questions = Array.isArray(res) ? res : (res?.questions || []);
    } catch { /* 取不到就留空，列表会显示「题库还是空的」 */ }
  }

  if (!asgPick.users.length) {
    try {
      const all = await api.adminUsers();
      /*
       * 只列学生。管理员不该被布置作业 ——
       * 把他们放进名单只会让「全选」多勾两个不相干的人。
       */
      asgPick.users = (Array.isArray(all) ? all : []).filter(u => u.role !== 'admin');
    } catch { /* 同上 */ }
  }

  /* 班级每次打开都重新取 —— 老师可能刚在「班级」页加完人 */
  try {
    const cs = await api.adminClasses();
    asgPick.classes = Array.isArray(cs) ? cs : [];
  } catch { /* 取不到就只影响「按班级」这一档 */ }

  renderAsgPickList();
  renderAsgWhoList();
  renderAsgClassList();
}

/**
 * 把「布置给谁」说成人话。
 *
 * 三种情况：
 *   按班级 → 「1班、2班 · 共 N 人」（N 是展开后的实际人数）
 *   指定人 → 「张三、李四 等 N 人」
 *   都没指定 → 「全体 N 人」
 */
function assigneeText(a) {
  const classIds = Array.isArray(a.classIds) ? a.classIds : [];
  const extra = Array.isArray(a.assignees) ? a.assignees : [];
  const total = a.assigneeCount || 0;

  if (classIds.length) {
    const clsName = new Map(asgPick.classes.map(c => [c.id, c.name]));
    const names = classIds.map(id => clsName.get(id) || '(已删除)');
    const head = names.length <= 2
      ? names.join('、')
      : `${names.slice(0, 2).join('、')} 等 ${names.length} 个班`;

    /* 班级之外还点名了谁，单独说明 —— 不然「N 人」看起来对不上 */
    const tail = extra.length ? ` + ${extra.length} 人` : '';
    return `${head}${tail} · 共 ${total} 人`;
  }

  if (extra.length) {
    const nameOf = new Map(asgPick.users.map(u => [u.id, u.nickname || u.username]));
    const names = extra.map(id => nameOf.get(id) || '(已删除)');
    if (names.length <= 3) return names.join('、');
    return `${names.slice(0, 2).join('、')} 等 ${names.length} 人`;
  }

  return `全体 ${total} 人`;
}

let assignmentCatalog, examCatalog;
async function loadAssignments() {
  /*
   * 先把题库和名单备好 —— 下面要拿它们把 assignees 的 id 翻成名字。
   *
   * 这里 await 而不是 fire-and-forget：不 await 的话第一屏渲染时
   * `asgPick.users` 还是空的，「应做」那一列会全是「(已删除)」。
   */
  if (!asgPick.questions.length || !asgPick.users.length || !asgPick.classes.length) {
    await prepareAsgPickers().catch(() => null);
  }

  const list = await api.adminAssignments();

  const rows = list.map(a => {
    const due = a.dueAt
      ? fmtTime(a.dueAt)
      : '不限时';

    const state = a.overdue ? '已截止' : '进行中';

    const tools = document.createElement('span');
    tools.className = 'row-tools';

    tools.append(tinyBtn('进度', () => showAssignmentProgress(a.id), 'tiny rec-primary'));
    tools.append(tinyBtn('删除', async () => {
      if (!window.confirm(`删除作业「${a.title}」？`)) return;
      try {
        await api.adminDeleteAssignment(a.id);
        say('已删除', 'ok');
        await refresh();
      } catch (err) {
        say(err.message || '删除失败', 'bad');
      }
    }, 'tiny rec-danger'));

    /* 名单缩略，完整列表挂在 title 上 —— 二十个人全列出来会把这一行撑爆 */
    const who = document.createElement('span');
    who.className = 'asg-who-cell';
    who.textContent = assigneeText(a);
    if (Array.isArray(a.assignees) && a.assignees.length) {
      const nameOf = new Map(asgPick.users.map(u => [u.id, u.nickname || u.username]));
      who.title = a.assignees.map(id => nameOf.get(id) || id).join('\n');
    }

    const soon = !a.overdue && a.dueAt && a.dueAt <= Date.now() + 48 * 3600000;
    const classes = asgPick.classes.filter(c => a.classIds?.includes(c.id)).map(c => c.name);
    const audience = new Set(a.assignees || []);
    for (const c of asgPick.classes) {
      if (a.classIds?.includes(c.id)) for (const id of c.members || []) audience.add(id);
    }
    const all = !a.assignees?.length && !a.classIds?.length;
    const names = asgPick.users.filter(u => all || audience.has(u.id)).map(u => u.username + ' ' + (u.nickname || ''));
    return {
      states: a.overdue ? ['ended'] : soon ? ['active','soon'] : ['active'],
      size: a.questionIds.length, time: a.dueAt || Infinity,
      text: [a.title,who.textContent,...classes,...names,...a.questionIds.map(questionCode)].join(' ').toLowerCase(),
      row: [a.title, badge(soon ? '即将截止' : state, soon ? 'time' : a.overdue ? 'ended' : 'ok'),
        a.questionIds.length + ' 题',who,due,tools],
    };
  });
  assignmentCatalog(['名称','状态','题数','应做','截止时间','操作'], rows);
}

/**
 * 查看一份作业的完成情况。
 *
 * 判据是「截止前 AC 过一次」——学生不用点「交作业」，
 * 做题即统计。所以这里的数字和提交记录是同一份事实，
 * 不会出现「我明明做对了但系统说没交」。
 */
async function showAssignmentProgress(id) {
  try {
    const d = await api.adminAssignmentDetail(id);

    const rows = (d.rows || []).map(r => {
      const state = document.createElement('span');
      state.className = r.finished ? 'tag tag-ok' : 'tag';
      state.textContent = r.finished ? '已完成' : '未完成';

      return [
        r.nickname || r.username,
        `${r.solved} / ${r.total}`,
        state,
        r.missing?.length ? r.missing.map(questionCode).join('、') : '—',
        r.submittedAt ? fmtTime(r.submittedAt) : '—',
      ];
    });

    const box = $('asgDetail');
    if (!box) return;
    box.hidden = false;
    box.replaceChildren();

    const head = document.createElement('div');
    head.className = 'exam-detail-head';
    const title = document.createElement('strong');
    title.textContent = d.title || '作业';
    const meta = document.createElement('span');
    meta.className = 'note';
    meta.textContent = `完成 ${d.finished} / ${d.total} 人 · 平均完成率 ${d.rate}%`;
    const close = tinyBtn('收起', () => { box.hidden = true; });

    /* 按班级导出：成绩按班分组，方便班主任各自对账 */
    const byClass = tinyBtn('按班级导出', async () => {
      const d2 = new Date();
      const p2 = n => String(n).padStart(2, '0');
      const stamp = `${d2.getFullYear()}${p2(d2.getMonth() + 1)}${p2(d2.getDate())}`;
      try {
        await api.adminExportAssignmentByClass(id, `成绩_按班级_${d.title}_${stamp}.csv`);
      } catch (err) {
        say('导出失败：' + (err.message || err), 'bad');
      }
    });

    /*
     * 结算：冻结当前的应交名单、题单与完成情况。
     *
     * 作业的应交名单是动态展开的 —— 截止前转入班级的学生会自动收到。
     * 这在截止前是对的，但事后调整班级或题单会让历史导出的应交人数、
     * 完成率跟着变。结算把当时的口径固定下来。
     */
    const settle = tinyBtn('结算并留档', async () => {
      if (!window.confirm('结算会冻结当前应交名单与完成情况，之后的导出可选择按这份记录生成。\n\n继续？')) return;
      settle.disabled = true;
      try {
        const r = await api.adminSettleAssignment(id);
        const s = r?.settlement;
        say(`已结算：${s?.memberCount ?? 0} 人 · ${(s?.questionIds || []).length} 题`, 'ok');
        await showAssignmentProgress(id);
      } catch (err) {
        say('结算失败：' + (err.message || err), 'bad');
        settle.disabled = false;
      }
    });

    /* 按结算记录导出：数字与结算当时一致，不随组织调整变化 */
    const bySettle = tinyBtn('按结算导出', async () => {
      const d2 = new Date();
      const p2 = n => String(n).padStart(2, '0');
      const stamp = `${d2.getFullYear()}${p2(d2.getMonth() + 1)}${p2(d2.getDate())}`;
      try {
        await api.adminExportAssignmentByClass(id, `成绩_结算_${d.title}_${stamp}.csv`, 'latest');
      } catch (err) {
        say('导出失败：' + (err.message || err), 'bad');
      }
    });

    head.append(title, meta, byClass, settle, bySettle, close);
    box.append(head);

    const wrap = document.createElement('div');
    wrap.className = 'table-wrap';
    const missing = tinyBtn('只看未完成', () => {
      const only = missing.getAttribute('aria-pressed') !== 'true';
      missing.setAttribute('aria-pressed', String(only));
      missing.textContent = only ? '查看全班' : '只看未完成';
      paint(only);
    });
    const paint = only => renderTable(wrap, ['学生','完成','状态','还差','交作业时间'],
      only ? rows.filter((_,i) => !d.rows[i].finished) : rows);
    paint(false);
    box.append(missing, wrap);
    box.scrollIntoView({block:'start'});
  } catch (err) {
    say('读取进度失败：' + (err.message || err), 'bad');
  }
}

/* ---------------- 系统状态 ---------------- */

/** 毫秒 → 「3 天 4 小时」「12 分钟」。 */
function fmtUptime(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d} 天 ${h} 小时`;
  if (h > 0) return `${h} 小时 ${m} 分`;
  if (m > 0) return `${m} 分钟`;
  return `${s} 秒`;
}

/** 字节 → KB / MB。 */
function fmtBytes(n) {
  if (!Number.isFinite(n)) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * 系统状态。
 *
 * 三组各四格 —— 数量一致高度才能对齐。
 * 原来运行 4 格、判题 3 格、数据 5 格，第三组多出一行，
 * 整块看起来是没排完的样子。
 */
async function loadSystem() {
  const d = await api.adminSystem();
  api.tutorStatus().then(ai=>{
    const names={advanced:'Qwen3.5-9B'};
    const total=Object.values(ai.queue||{}).reduce((sum,n)=>sum+n,0);
    fillStatGrid('sysAI',[
      ['驻留模型',names[ai.active]||ai.active||'空闲',ai.processing?'正在推理':'等待任务'],
      ['GPU 显存',ai.gpuMemory?`${ai.gpuMemory.used} / ${ai.gpuMemory.total} MB`:'未读取',ai.gpuMemory?`利用率 ${ai.gpuMemory.utilization}%`:'本机加速状态'],
      ['可用内存',`${ai.memoryFreeGiB??'—'} GiB`,'系统剩余内存'],
      ['排队任务',String(total),'生成 / OCR / 教学 / 检索'],
      ['成功请求',String(ai.metrics?.success??0),`模型切换 ${ai.metrics?.switches??0} 次 · 检索缓存 ${ai.metrics?.cacheHits??0} 次`],
      ['平均耗时',`${((ai.metrics?.meanMs||0)/1000).toFixed(1)} s`,'包含排队与加载'],
      ['知识库检索',ai.rag||'待预热','Qwen3 Embedding + BGE 重排序'],
      ['语音与文档',ai['speech-turbo']||'待预热','CPU 本地推理'],
    ]);
  }).catch(()=>fillStatGrid('sysAI',[['AI 状态','暂不可用','请稍后刷新']]));
  const all = [...d.data.files,...d.data.benchFiles].sort((a,b) => b.bytes-a.bytes);
  $('sysSize').textContent = all.length+' 个文件 · '+fmtBytes(d.data.totalBytes+d.data.benchBytes);
  const files = $('sysFiles');
  files.replaceChildren();
  for (const f of all) {
    const item = document.createElement('div');
    const label = document.createElement('b');
    label.textContent = f.name;
    const size = document.createElement('progress');
    size.max = all[0].bytes || 1;
    size.value = f.bytes;
    size.setAttribute('aria-label',f.name+' 相对大小');
    const date = document.createElement('small');
    date.textContent = fmtTime(f.mtime);
    item.append(label,size,fmtBytes(f.bytes),date);
    files.append(item);
  }
  $('sysExport').onclick = () => {
    const summary = [...document.querySelectorAll('[data-view="system"] .stat-box')].map(box =>
      box.querySelector('span').textContent+'  '+box.querySelector('b').textContent);
    downloadText('系统状态.txt',[new Date().toLocaleString(),...summary,$('sysAdvice').innerText].join('\r\n'),'text/plain;charset=utf-8');
  };

  fillStatGrid('sysRun', [
    ['已运行', fmtUptime(d.run?.uptimeMs), `启动于 ${fmtTime(d.run?.startedAt || 0)}`],
    ['内存', `${d.run?.memMb ?? '?'} MB`, `堆内存 ${d.run?.heapMb ?? '?'} MB`],
    ['Node', d.run?.nodeVersion || '—', `PID ${d.run?.pid ?? '?'}`],
    ['协议', d.run?.https ? 'HTTPS' : 'HTTP', d.run?.https ? '局域网证书已启用' : '明文传输'],
  ]);

  fillStatGrid('sysData', [
    ['提交存储',d.run.submissionsFormat || '—',`笔记存储：${d.run.notesFormat||'—'}`],['用户数据',fmtBytes(d.data.totalBytes)],
    ['题库与题解',fmtBytes(d.data.benchBytes)],['统计文件',all.length],
  ]);
  const advice = $('sysAdvice');
  advice.replaceChildren();
  const languages = d.judge.languageStatus || [];
  for (const lang of languages) {
    const item = document.createElement('div');
    item.append(badge(lang.ready ? '可用' : '未就绪',lang.ready ? 'ok' : 'fail'),
      ' '+lang.name+' · '+(lang.ready ? [lang.source,lang.version].filter(Boolean).join(' ') || '已就绪' : lang.hint));
    advice.append(item);
  }
  const notes = [];
  if (!d.run.https) notes.push('当前使用 HTTP，局域网部署建议启用 HTTPS。');
  if (d.judge.isolation === 'jobrunner') notes.push('C/C++ 由 Windows 作业对象隔离，Python 使用进程内沙箱。');
  if (d.judge.isolation === 'process') notes.push('当前使用进程隔离，建议检查 Docker 或本机隔离环境。');
  if (d.judge.queue.pending) notes.push('有 '+d.judge.queue.pending+' 项任务排队，建议关注等待时间。');
  if (notes.length) advice.append(notes.join(' '));
  const resources = $('sysResources');
  resources.replaceChildren();
  const samples = d.resources?.history || [];
  for (const [label,key,maximum,unit] of [['CPU 使用率','cpu',100,'%'],['系统内存使用率','memory',100,'%'],['GPU 使用率','gpu',100,'%'],['GPU 显存占用','vram',100,'%'],['判题排队长度','queue',Math.max(1,d.judge.queue.maxPending||32),' 项'],['AI 平均响应耗时','aiLatencyMs',Math.max(1000,...samples.map(s=>s.aiLatencyMs||0)),' ms']]) {
    const card = document.createElement('div');card.className='sys-resource-card';
    const title=document.createElement('strong');title.textContent=label;
    const value=document.createElement('b');const last=samples.at(-1)?.[key];value.textContent=last==null?'—':last+unit;
    const chart=document.createElement('div');chart.className='sys-resource-chart';chart.setAttribute('role','img');chart.setAttribute('aria-label',label+' 最近 '+samples.length+' 次采样');
    for(const sample of samples.slice(-60)){const bar=document.createElement('i');bar.style.height=sample[key]==null?'0%':Math.max(2,Math.min(100,sample[key]/maximum*100))+'%';bar.title=fmtTime(sample.at)+' · '+(sample[key]??'—');chart.append(bar);}
    card.append(title,value,chart);resources.append(card);
  }
  if(d.resources?.disk){const disk=document.createElement('p');disk.className='note';disk.textContent='数据盘可用 '+fmtBytes(d.resources.disk.free)+' / '+fmtBytes(d.resources.disk.total);resources.append(disk);}
  const judge = d.judge;
  $('sysLoad').max = judge.queue.slots || 1;
  $('sysLoad').value = judge.queue.active;
  const queueMetrics = judge.queue.metrics || {};
  fillStatGrid('sysQueue', [
    ['累计调度', String(queueMetrics.completed ?? 0), '自服务启动以来进入执行的任务'],
    ['平均等待', `${((queueMetrics.meanWaitMs ?? 0) / 1000).toFixed(2)} s`, `最长 ${((queueMetrics.maxWaitMs ?? 0) / 1000).toFixed(2)} s`],
    ['排队超时', String(queueMetrics.timedOut ?? 0), '超过队列等待时限'],
    ['拒绝 / 取消', `${queueMetrics.rejected ?? 0} / ${queueMetrics.cancelled ?? 0}`, '请求限流 / 等待期间取消'],
  ]);
  fillStatGrid('sysJudge', [
    ['隔离', judge?.isolationLabel || '—', judge?.isolationReason || ''],
    ['执行中', `${judge?.queue?.active ?? 0} / ${judge?.queue?.slots ?? '—'}`, '正在运行的判题任务'],
    ['排队中', `${judge?.queue?.pending ?? 0} / ${judge?.queue?.maxPending ?? '—'}`, '等候中的判题任务'],
    ['时限 / 内存', (judge.timeoutMs / 1000)+'s / '+judge.memMb+' MB'],
  ]);
  ensureCampus();
}

/* ---------------- 校区位置、天气与考勤范围（腾讯位置服务） ---------------- */

const CAMPUS_BOUNDARY_LABELS = { circle: '圆形', rectangle: '矩形', polygon: '多边形', building: '建筑物' };

let campusBound = false;
let campusLoaded = false;
let campusDirty = false;
let campusFilling = false;
let campusBusy = false;
let campusLast = null;
let campusEditingId = null;
let campusSelectedId = '';
let campusMapCtl = null;
let campusDialogMapCtl = null;
let campusStatusTimer = 0;
let campusStatusRestoreTimer = 0;
/* 当前表单的边界草稿：起始点（地图选点结果，null 表示按地址解析）与多边形 / 建筑物顶点 */
let campusPoint = null;
let campusVertices = [];
let campusVerticesFromRect = false;
let campusCurrentLoc = null;
let campusBuildingBusy = false;
let campusBuildingCandidates = [];
let campusBoundaryTypePrev = 'circle';
/* 最近一次自动标记命中的离线区县归属（保存时随校区一并提交，用于补全省 / 市 / 区县） */
let campusOutlineDistrict = null;

function cNode(tag, className = '', text = '') {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null && text !== '') el.textContent = String(text);
  return el;
}

function fmtMeters(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n).toLocaleString('zh-CN') + ' 米' : '—';
}

function campusBoundaryType(value) {
  return CAMPUS_BOUNDARY_LABELS[value] ? value : 'circle';
}

function campusBoundaryLabel(loc) {
  return CAMPUS_BOUNDARY_LABELS[campusBoundaryType(loc?.boundaryType)] || '圆形';
}

function campusList() {
  return Array.isArray(campusLast?.campuses) ? campusLast.campuses : [];
}

function campusById(id) {
  return campusList().find(c => c.id === id) || null;
}

/** 表单当前可用的起始点：地图选点优先，其次为已保存 / 正在编辑校区的坐标。 */
function campusDraftAnchor() {
  if (campusPoint) return { lat: campusPoint.lat, lng: campusPoint.lng };
  if (campusCurrentLoc && Number.isFinite(Number(campusCurrentLoc.lat)) && Number.isFinite(Number(campusCurrentLoc.lng))) {
    return { lat: Number(campusCurrentLoc.lat), lng: Number(campusCurrentLoc.lng) };
  }
  return null;
}

/** 一句话描述校区的边界形状与处置规则（列表卡片与预览共用）。 */
function campusRuleText(loc) {
  if (!loc) return '';
  const type = campusBoundaryType(loc.boundaryType);
  const warnRaw = Number(loc.warnM) || 0;
  const submitM = Number(loc.submitM) || 0;
  if (type !== 'circle') {
    const shape = campusBoundaryLabel(loc) + (loc.buildingName ? `（${loc.buildingName}）` : '');
    const parts = [`${shape}边界内允许`];
    parts.push(warnRaw > 0 ? `超边界 ${fmtMeters(warnRaw)} 警告` : '超出即警告');
    parts.push(submitM > 0 ? `超边界 ${fmtMeters(submitM)} 直接交卷` : '不自动交卷');
    return parts.join(' · ');
  }
  const radiusM = Number(loc.radiusM) || 0;
  const warnM = warnRaw || radiusM;
  const parts = [`允许 ${fmtMeters(radiusM)}`];
  parts.push(warnM > radiusM ? `超 ${fmtMeters(warnM)} 警告` : '超出即警告');
  parts.push(submitM > 0 ? `超 ${fmtMeters(submitM)} 直接交卷` : '不自动交卷');
  return parts.join(' · ');
}

/** 校区面板底部的常态说明（Key 来源、校区数量与主校区）。 */
function campusStatusBaseText(data = campusLast) {
  const list = Array.isArray(data?.campuses) ? data.campuses : [];
  const keyNote = data?.keyConfigured
    ? 'Key 来源：' + (data.keySource === 'env' ? '环境变量 TENCENT_MAP_KEY' : 'data/tencent-map.key')
    : '未配置腾讯位置服务 Key：请设置环境变量 TENCENT_MAP_KEY 或在 data/tencent-map.key 写入 Key。';
  const primary = list.find(c => c.isPrimary);
  return keyNote + (list.length
    ? ` · 共 ${list.length}${data.maxCampuses ? ' / ' + data.maxCampuses : ''} 个校区 · 主校区：${primary?.name || primary?.address || '—'}`
    : ' · 尚未设置校区位置');
}

function resetCampusStatus() {
  const status = $('campusStatus');
  if (!status) return;
  clearTimeout(campusStatusTimer);
  clearTimeout(campusStatusRestoreTimer);
  campusStatusTimer = 0;
  campusStatusRestoreTimer = 0;
  status.className = 'note campus-status';
  status.textContent = campusStatusBaseText();
}

/**
 * 操作反馈条：结构化的成功/错误提示，显示一段时间后自动收起并恢复常态说明。
 * chips 中每个片段不换行，避免「超 200 米 直接交卷」被拆成两行。
 */
function showCampusStatus(message, { tone = 'ok', lead = '', chips = [], timeout = 4500 } = {}) {
  const status = $('campusStatus');
  if (!status) return;
  clearTimeout(campusStatusTimer);
  clearTimeout(campusStatusRestoreTimer);
  status.className = 'campus-status is-flash is-' + (tone === 'bad' ? 'bad' : 'ok');
  status.replaceChildren();
  const dot = cNode('span', 'cs-dot');
  dot.setAttribute('aria-hidden', 'true');
  const body = cNode('span', 'cs-body');
  body.append(cNode('span', 'cs-lead', lead || message || ''));
  if (chips.length) {
    const row = cNode('span', 'cs-chips');
    for (const chip of chips) row.append(cNode('span', 'cs-chip', chip));
    body.append(row);
  }
  status.append(dot, body);
  campusStatusTimer = setTimeout(() => {
    status.classList.add('is-leaving');
    campusStatusRestoreTimer = setTimeout(() => {
      status.classList.remove('is-leaving');
      resetCampusStatus();
    }, 220);
  }, Math.max(1500, timeout));
}

function campusStatusChips(loc) {
  if (!loc) return [];
  const type = campusBoundaryType(loc.boundaryType);
  const warnRaw = Number(loc.warnM) || 0;
  const submitM = Number(loc.submitM) || 0;
  if (type !== 'circle') {
    const shape = campusBoundaryLabel(loc) + (loc.buildingName ? ` · ${loc.buildingName}` : '');
    return [
      `${shape} 边界内`,
      warnRaw > 0 ? `超边界 ${fmtMeters(warnRaw)} 警告` : '超出即警告',
      submitM > 0 ? `超边界 ${fmtMeters(submitM)} 直接交卷` : '不自动交卷',
    ];
  }
  const radiusM = Number(loc.radiusM) || 0;
  const warnM = warnRaw || radiusM;
  return [
    `允许 ${fmtMeters(radiusM)}`,
    warnM > radiusM ? `超 ${fmtMeters(warnM)} 警告` : '超出即警告',
    submitM > 0 ? `超 ${fmtMeters(submitM)} 直接交卷` : '不自动交卷',
  ];
}

function updateCampusCoordsDisplay() {
  const el = $('campusCoords');
  if (!el) return;
  const anchor = campusDraftAnchor();
  if (campusPoint) {
    el.textContent = `${Number(campusPoint.lat).toFixed(5)}, ${Number(campusPoint.lng).toFixed(5)}（地图选点）`;
    el.classList.add('is-picked');
  } else if (anchor) {
    el.textContent = `${anchor.lat.toFixed(5)}, ${anchor.lng.toFixed(5)}（地址解析）`;
    el.classList.remove('is-picked');
  } else {
    el.textContent = '按地址解析，或点击「地图选点」';
    el.classList.remove('is-picked');
  }
}

function updateCampusVertexInfo() {
  const info = $('campusVertexInfo');
  if (!info) return;
  const type = campusBoundaryType($('campusBoundaryType')?.value);
  if (type === 'rectangle') {
    info.textContent = '矩形边界由起始点、宽度、深度与旋转角度生成 4 个角点';
    return;
  }
  if (!campusVertices.length) {
    info.textContent = type === 'building'
      ? '尚未绘制建筑轮廓：可在地图上逐点绘制，或填写宽度/深度生成矩形轮廓'
      : '尚未绘制边界顶点：点击「在地图上绘制边界」后在地图上依次点击';
    return;
  }
  info.textContent = `已绘制 ${campusVertices.length} 个顶点（可拖动顶点微调）`;
}

function syncCampusModeButtons() {
  const mode = campusMapCtl?.mode?.() || '';
  const pick = $('campusPickPoint');
  if (pick) {
    const on = mode === 'point';
    pick.classList.toggle('is-active', on);
    pick.setAttribute('aria-pressed', String(on));
    pick.textContent = on ? '选点中…点击地图' : '地图选点';
  }
  const draw = $('campusDrawToggle');
  if (draw) {
    const on = mode === 'draw';
    draw.classList.toggle('is-active', on);
    draw.setAttribute('aria-pressed', String(on));
    draw.textContent = on ? '绘制中…继续点击加点' : '在地图上绘制边界';
  }
}

function syncCampusFields(values) {
  const type = campusBoundaryType(values?.boundaryType);
  const radiusField = $('campusRadiusField');
  if (radiusField) radiusField.hidden = type !== 'circle';
  const shapeFields = $('campusShapeFields');
  if (shapeFields) {
    const showShape = type === 'rectangle' || type === 'building';
    shapeFields.hidden = !showShape;
    for (const field of shapeFields.querySelectorAll('[data-shape]')) {
      const kind = field.dataset.shape;
      field.hidden = kind === 'building' ? type !== 'building' : !showShape;
    }
  }
  const vertexTools = $('campusVertexTools');
  if (vertexTools) vertexTools.hidden = !(type === 'polygon' || type === 'building');
  const buildingAuto = $('campusBuildingAuto');
  if (buildingAuto) buildingAuto.hidden = type !== 'building';
  const warnLabel = $('campusWarnLabel');
  if (warnLabel) warnLabel.textContent = type === 'circle' ? '警告距离（米）' : '超出边界多少米警告';
  const submitLabel = $('campusSubmitLabel');
  if (submitLabel) submitLabel.textContent = type === 'circle' ? '直接交卷距离（米）' : '超出边界多少米直接交卷';
  const warnInput = $('campusWarnM');
  if (warnInput) warnInput.placeholder = type === 'circle' ? '默认同允许范围' : '0 表示超出即警告';
  const submitInput = $('campusSubmitM');
  if (submitInput) submitInput.placeholder = '0 表示不自动交卷';
}

/** 读取表单对象（含边界草稿）。 */
function readCampusForm() {
  const type = campusBoundaryType($('campusBoundaryType')?.value);
  const rawWarn = ($('campusWarnM')?.value || '').trim();
  const rawSubmit = ($('campusSubmitM')?.value || '').trim();
  const radius = Number(($('campusRadiusM')?.value || '').trim());
  const widthM = Number(($('campusShapeWidthM')?.value || '').trim());
  const depthM = Number(($('campusShapeDepthM')?.value || '').trim());
  const rotationRaw = ($('campusShapeRotation')?.value || '').trim();
  const rotation = rotationRaw === '' ? 0 : Number(rotationRaw);
  const anchor = campusDraftAnchor();
  let vertices = campusVertices.map(v => ({ lat: Number(v.lat), lng: Number(v.lng) }));
  if (type === 'rectangle' && anchor && Number.isFinite(widthM) && Number.isFinite(depthM) && widthM > 0 && depthM > 0) {
    vertices = rectangleVertices(anchor.lat, anchor.lng, widthM, depthM, Number.isFinite(rotation) ? rotation : 0);
  } else if (type === 'building' && campusVerticesFromRect && anchor && widthM > 0 && depthM > 0) {
    vertices = rectangleVertices(anchor.lat, anchor.lng, widthM, depthM, Number.isFinite(rotation) ? rotation : 0);
  }
  const values = {
    id: campusEditingId || undefined,
    name: ($('campusName')?.value || '').trim(),
    region: ($('campusRegion')?.value || '').trim(),
    address: ($('campusAddress')?.value || '').trim(),
    boundaryType: type,
    radiusM: Number.isFinite(radius) ? radius : 0,
    warnM: rawWarn === '' ? 0 : Number(rawWarn),
    submitM: rawSubmit === '' ? 0 : Number(rawSubmit),
    widthM: Number.isFinite(widthM) ? widthM : 0,
    depthM: Number.isFinite(depthM) ? depthM : 0,
    rotation: Number.isFinite(rotation) ? rotation : 0,
    buildingName: type === 'building' ? ($('campusBuildingName')?.value || '').trim() : '',
    vertices: type === 'circle' ? [] : vertices,
    enabled: !!$('campusEnabled')?.checked,
  };
  if (campusPoint) {
    values.lat = campusPoint.lat;
    values.lng = campusPoint.lng;
  }
  if (type === 'building' && campusOutlineDistrict?.adcode) {
    values.province = campusOutlineDistrict.province || '';
    values.city = campusOutlineDistrict.city || '';
    values.district = campusOutlineDistrict.district || '';
    values.adcode = campusOutlineDistrict.adcode || '';
  }
  return values;
}

/** 校验表单草稿：返回错误文案，通过时返回空字符串。 */
function validateCampusDraft(values) {
  if (!values.address || values.address.length < 2) {
    if (!campusPoint) return '请填写校区地址（至少 2 个字符）或在地图上选点';
  }
  const type = values.boundaryType;
  if (type === 'circle') {
    if (!Number.isFinite(values.radiusM) || values.radiusM < 10) return '允许范围应为不少于 10 米的整数';
    const warn = values.warnM > 0 ? values.warnM : values.radiusM;
    if (!Number.isFinite(warn) || warn < values.radiusM) return '警告距离不能小于允许范围';
    if (!Number.isFinite(values.submitM) || values.submitM < 0) return '直接交卷距离应为 0 或正数（米）';
    if (values.submitM > 0 && values.submitM < warn) return '直接交卷距离不能小于警告距离';
    return '';
  }
  if (!Number.isFinite(values.warnM) || values.warnM < 0) return '警告距离应为 0 或正数（米，0 表示超出即警告）';
  if (!Number.isFinite(values.submitM) || values.submitM < 0) return '直接交卷距离应为 0 或正数（米）';
  if (values.submitM > 0 && values.warnM > 0 && values.submitM < values.warnM) return '直接交卷距离不能小于警告距离';
  if (type === 'rectangle') {
    if (!(values.widthM > 0) || !(values.depthM > 0)) return '矩形边界需要填写宽度与深度（米）';
    if (!Number.isFinite(values.rotation)) return '旋转角度应为数字（度）';
    return '';
  }
  if (type === 'building') {
    if (values.vertices.length < 3 && !(values.widthM > 0 && values.depthM > 0)) {
      return '建筑物边界至少需要 3 个顶点，或填写宽度与深度生成矩形轮廓';
    }
    return '';
  }
  if (values.vertices.length < 3) return '多边形边界至少需要 3 个顶点，请在地图上绘制';
  return '';
}

/** 表单范围 / 边界调整时同步交互地图（仅编辑当前查看的校区）。 */
function syncCampusMapPreview(values) {
  if (!campusMapCtl || !campusEditingId || campusEditingId !== campusSelectedId) return;
  const anchor = campusDraftAnchor();
  if (!anchor) return;
  const type = values.boundaryType;
  if (type === 'circle') {
    const warn = values.warnM > 0 ? values.warnM : values.radiusM;
    if (!Number.isFinite(values.radiusM) || values.radiusM < 10) return;
    if (!Number.isFinite(warn) || warn < values.radiusM) return;
    if (!Number.isFinite(values.submitM) || values.submitM < 0) return;
    if (values.submitM > 0 && values.submitM < warn) return;
    campusMapCtl.update({
      lat: anchor.lat, lng: anchor.lng, boundaryType: 'circle',
      radiusM: values.radiusM, warnM: warn, submitM: values.submitM,
    });
    return;
  }
  const warnOk = Number.isFinite(values.warnM) && values.warnM >= 0;
  const submitOk = Number.isFinite(values.submitM) && values.submitM >= 0;
  if (!warnOk || !submitOk) return;
  campusMapCtl.update({
    lat: anchor.lat, lng: anchor.lng,
    boundaryType: type,
    vertices: values.vertices,
    warnM: values.warnM,
    submitM: values.submitM,
    widthM: values.widthM,
    depthM: values.depthM,
    rotation: values.rotation,
    buildingName: values.buildingName,
  });
}

/** 生成「范围与处置」链路的步骤节点（详情卡片与表单草稿预览共用）。 */
function buildCampusPolicyChain(type, radiusM, warnM, submitM) {
  const nodes = [];
  const step = (text, cls) => nodes.push(cNode('span', 'cp-step ' + cls, text));
  const arrow = () => nodes.push(cNode('span', 'cp-arrow', '→'));
  if (type === 'circle') {
    const warn = warnM > 0 ? warnM : radiusM;
    step(`校区内 ≤ ${fmtMeters(radiusM)}`, 'is-ok');
    if (warn > radiusM) {
      arrow();
      step(`${fmtMeters(radiusM)}–${fmtMeters(warn)} 仅复核`, 'is-dim');
    }
    arrow();
    step(`超 ${fmtMeters(warn)} 警告`, 'is-warn');
    arrow();
    if (submitM > 0) step(`超 ${fmtMeters(submitM)} 直接交卷`, 'is-bad');
    else step('不自动交卷', 'is-dim');
  } else {
    step(`${CAMPUS_BOUNDARY_LABELS[type] || '多边形'}边界内允许`, 'is-ok');
    arrow();
    step(warnM > 0 ? `超出边界 ${fmtMeters(warnM)} 警告` : '超出边界即警告', 'is-warn');
    arrow();
    if (submitM > 0) step(`超出边界 ${fmtMeters(submitM)} 直接交卷`, 'is-bad');
    else step('不自动交卷', 'is-dim');
  }
  return nodes;
}

/** 实时同步详情卡片里的处置链路（未保存时为草稿预览，保存后恢复常态说明）。 */
function syncCampusPolicyPreview(values, valid) {
  const chain = $('campusPolicyChain');
  if (!chain || !valid) return;
  chain.replaceChildren(...buildCampusPolicyChain(values.boundaryType, values.radiusM, values.warnM, values.submitM));
  const note = $('campusPolicyNote');
  if (note) note.textContent = campusDirty ? '草稿预览 · 保存后生效' : '按最近的启用校区判定';
}

function updateCampusPreview() {
  const el = $('campusRulePreview');
  const values = readCampusForm();
  const error = validateCampusDraft(values);
  syncCampusFields(values);
  updateCampusCoordsDisplay();
  updateCampusVertexInfo();
  syncCampusModeButtons();
  syncCampusPolicyPreview(values, !error);
  if (el) {
    if (error) {
      el.textContent = '当前规则：' + error + '。';
    } else if (values.boundaryType === 'circle') {
      const warn = values.warnM > 0 ? values.warnM : values.radiusM;
      const parts = [`允许 ${fmtMeters(values.radiusM)}`];
      parts.push(warn === values.radiusM ? '超出允许范围即警告' : `超出 ${fmtMeters(warn)} 警告`);
      parts.push(values.submitM > 0 ? `超出 ${fmtMeters(values.submitM)} 自动交卷` : '不自动交卷');
      el.textContent = '当前规则：' + parts.join(' → ') + '。';
    } else {
      const shape = campusBoundaryLabel(values) + (values.buildingName ? `「${values.buildingName}」` : '');
      const parts = [`${shape}边界内允许`];
      parts.push(values.warnM > 0 ? `超出边界 ${fmtMeters(values.warnM)} 警告` : '超出边界即警告');
      parts.push(values.submitM > 0 ? `超出边界 ${fmtMeters(values.submitM)} 自动交卷` : '不自动交卷');
      const verts = values.vertices.length >= 3 ? `（${values.vertices.length} 个顶点）` : '';
      el.textContent = '当前规则：' + parts.join(' → ') + verts + '。';
    }
  }
  syncCampusMapPreview(values);
  syncCampusButtons();
}

function syncCampusButtons() {
  const data = campusLast || {};
  const list = campusList();
  const busy = campusBusy;
  const save = $('campusSave');
  if (save) {
    save.disabled = busy || !data.keyConfigured;
    save.title = data.keyConfigured ? '' : '未配置腾讯位置服务 Key';
  }
  const clear = $('campusClear');
  if (clear) clear.disabled = busy || !list.length;
  const neu = $('campusNew');
  if (neu) neu.disabled = busy || (Number(data.maxCampuses) > 0 && list.length >= Number(data.maxCampuses));
  const cancel = $('campusCancel');
  if (cancel) cancel.hidden = !campusEditingId;
  const pick = $('campusPickPoint');
  if (pick) {
    pick.disabled = busy || !campusMapCtl;
    pick.title = campusMapCtl ? '在右侧地图上点击区域作为起始点 / 圆心' : '保存校区地址后可在地图上选点';
  }
  const type = campusBoundaryType($('campusBoundaryType')?.value);
  const draw = $('campusDrawToggle');
  if (draw) draw.disabled = busy || !campusMapCtl || !(type === 'polygon' || type === 'building');
  const undo = $('campusUndoVertex');
  if (undo) undo.disabled = busy || !campusVertices.length || !(type === 'polygon' || type === 'building');
  const clearV = $('campusClearVertices');
  if (clearV) clearV.disabled = busy || !campusVertices.length || !(type === 'polygon' || type === 'building');
  const buildingDisabled = busy || campusBuildingBusy || type !== 'building' || !campusDraftAnchor();
  const bSearch = $('campusBuildingSearchBtn');
  if (bSearch) bSearch.disabled = buildingDisabled;
  const bAuto = $('campusBuildingAutoBtn');
  if (bAuto) bAuto.disabled = buildingDisabled;
}

/** 把校区数据填入表单；campus 为空表示新增。 */
function fillCampusForm(campus) {
  campusFilling = true;
  const defaults = campusLast?.defaults || { radiusM: 1000, warnM: 1000, submitM: 0 };
  const loc = campus || null;
  campusCurrentLoc = loc;
  campusEditingId = loc?.id || null;
  campusPoint = loc && loc.coordSource === 'map' && Number.isFinite(Number(loc.lat)) && Number.isFinite(Number(loc.lng))
    ? { lat: Number(loc.lat), lng: Number(loc.lng) } : null;
  const type = campusBoundaryType(loc?.boundaryType);
  if ($('campusName')) $('campusName').value = loc?.name || '';
  if ($('campusRegion')) $('campusRegion').value = loc?.region || '';
  if ($('campusAddress')) $('campusAddress').value = loc?.address || '';
  if ($('campusBoundaryType')) $('campusBoundaryType').value = type;
  campusBoundaryTypePrev = type;
  if ($('campusRadiusM')) $('campusRadiusM').value = loc ? (loc.radiusM || defaults.radiusM) : (defaults.radiusM || 1000);
  if ($('campusWarnM')) {
    if (!loc) $('campusWarnM').value = '';
    else if (type === 'circle') $('campusWarnM').value = loc.warnM || loc.radiusM || '';
    else $('campusWarnM').value = Number(loc.warnM) || 0;
  }
  if ($('campusSubmitM')) $('campusSubmitM').value = loc ? (loc.submitM || 0) : '';
  if ($('campusEnabled')) $('campusEnabled').checked = loc ? loc.enabled !== false : true;
  if ($('campusShapeWidthM')) $('campusShapeWidthM').value = loc?.widthM || '';
  if ($('campusShapeDepthM')) $('campusShapeDepthM').value = loc?.depthM || '';
  if ($('campusShapeRotation')) $('campusShapeRotation').value = loc && loc.boundaryType && loc.boundaryType !== 'circle' ? (Number(loc.rotation) || 0) : '';
  if ($('campusBuildingName')) $('campusBuildingName').value = loc?.buildingName || '';
  campusVertices = type === 'circle' ? [] : (Array.isArray(loc?.vertices) ? loc.vertices.map(v => ({ lat: Number(v.lat), lng: Number(v.lng) })) : []);
  campusVerticesFromRect = false;
  campusOutlineDistrict = null;
  if (type === 'building' && campusVertices.length < 3 && Number(loc?.widthM) > 0 && Number(loc?.depthM) > 0 && loc) {
    campusVertices = rectangleVertices(Number(loc.lat), Number(loc.lng), Number(loc.widthM), Number(loc.depthM), Number(loc.rotation) || 0);
    campusVerticesFromRect = true;
  }
  if ($('campusFormTitle')) $('campusFormTitle').textContent = loc ? `编辑校区：${loc.name || loc.address}` : '新增校区';
  if ($('campusFormHint')) $('campusFormHint').textContent = type === 'circle'
    ? '地址解析坐标，或点击「地图选点」直接在地图上指定圆心'
    : `支持${campusBoundaryLabel(loc)}边界：可在地图上选点作为起始点，并绘制 / 拖动边界顶点`;
  if ($('campusSave')) $('campusSave').textContent = loc ? '保存修改并定位' : '保存并定位';
  campusDirty = false;
  campusFilling = false;
  campusBuildingBusy = false;
  resetCampusBuildingPanel(type === 'building' ? (loc?.buildingName || '') : '');
  if (campusMapCtl) campusMapCtl.setEditMode('');
  updateCampusPreview();
}

/* -------- 地图编辑回调（选点 / 绘制顶点 / 拖动顶点） -------- */

function handleCampusPickPoint(point) {
  if (!point || !Number.isFinite(Number(point.lat)) || !Number.isFinite(Number(point.lng))) return;
  campusPoint = { lat: Number(point.lat), lng: Number(point.lng) };
  campusOutlineDistrict = null;
  campusDirty = true;
  const type = campusBoundaryType($('campusBoundaryType')?.value);
  const widthM = Number(($('campusShapeWidthM')?.value || '').trim());
  const depthM = Number(($('campusShapeDepthM')?.value || '').trim());
  const rotation = Number(($('campusShapeRotation')?.value || '').trim()) || 0;
  if ((type === 'rectangle' || type === 'building') && widthM > 0 && depthM > 0) {
    campusVertices = rectangleVertices(campusPoint.lat, campusPoint.lng, widthM, depthM, rotation);
    campusVerticesFromRect = type === 'building';
  }
  updateCampusPreview();
  syncCampusModeButtons();
}

function handleCampusAddVertex(point) {
  const type = campusBoundaryType($('campusBoundaryType')?.value);
  if (type === 'circle' || type === 'rectangle') return;
  if (!point || !Number.isFinite(Number(point.lat)) || !Number.isFinite(Number(point.lng))) return;
  campusOutlineDistrict = null;
  const last = campusVertices[campusVertices.length - 1];
  if (last && Math.abs(last.lat - point.lat) < 1e-7 && Math.abs(last.lng - point.lng) < 1e-7) return;
  if (campusVertices.length >= 64) {
    showCampusStatus('顶点数量已达上限（64 个），可拖动已有顶点或清空后重绘', { tone: 'bad', timeout: 4000 });
    return;
  }
  campusVertices = [...campusVertices, { lat: Number(point.lat), lng: Number(point.lng) }];
  campusVerticesFromRect = false;
  campusDirty = true;
  updateCampusPreview();
}

function handleCampusVerticesChange(vertices) {
  if (!Array.isArray(vertices)) return;
  campusVertices = vertices.map(v => ({ lat: Number(v.lat), lng: Number(v.lng) }));
  campusVerticesFromRect = false;
  campusDirty = true;
  updateCampusCoordsDisplay();
  updateCampusVertexInfo();
  syncCampusButtons();
  syncCampusModeButtons();
}

function handleCampusShapeInput() {
  if (campusFilling) return;
  const type = campusBoundaryType($('campusBoundaryType')?.value);
  if (type === 'rectangle' || type === 'building') {
    const anchor = campusDraftAnchor();
    const widthM = Number(($('campusShapeWidthM')?.value || '').trim());
    const depthM = Number(($('campusShapeDepthM')?.value || '').trim());
    const rotation = Number(($('campusShapeRotation')?.value || '').trim()) || 0;
    if (anchor && widthM > 0 && depthM > 0) {
      campusVertices = rectangleVertices(anchor.lat, anchor.lng, widthM, depthM, rotation);
      campusVerticesFromRect = true;
    }
  }
  campusDirty = true;
  updateCampusPreview();
}

function handleCampusBoundaryTypeChange() {
  if (campusFilling) return;
  const type = campusBoundaryType($('campusBoundaryType')?.value);
  const prevType = campusBoundaryTypePrev;
  campusBoundaryTypePrev = type;
  if (type !== 'building') campusOutlineDistrict = null;
  /* 圆形阈值按距圆心距离、非圆形按超出边界距离：切换形状时换算已有数值，保持实际允许 / 处置距离含义 */
  if (prevType !== type) {
    const warnInput = $('campusWarnM');
    const submitInput = $('campusSubmitM');
    const radiusInput = $('campusRadiusM');
    const warnRaw = Number((warnInput?.value || '').trim());
    const submitRaw = Number((submitInput?.value || '').trim());
    if (prevType === 'circle' && type !== 'circle') {
      const radius = Number((radiusInput?.value || '').trim());
      if (Number.isFinite(radius) && radius >= 10) {
        if (warnInput && Number.isFinite(warnRaw) && warnRaw > 0) warnInput.value = String(Math.max(0, Math.round(warnRaw - radius)));
        if (submitInput && Number.isFinite(submitRaw) && submitRaw > 0) submitInput.value = String(Math.max(0, Math.round(submitRaw - radius)));
        const w = Number(warnInput?.value || 0);
        const sm = Number(submitInput?.value || 0);
        if (submitInput && sm > 0 && w > 0 && sm < w) submitInput.value = String(Math.round(w));
      }
    } else if (prevType !== 'circle' && type === 'circle') {
      const radiusRaw = Number((radiusInput?.value || '').trim());
      const radius = Number.isFinite(radiusRaw) && radiusRaw >= 10 ? radiusRaw : (Number(campusLast?.defaults?.radiusM) || 1000);
      if (radiusInput && !(radiusRaw >= 10)) radiusInput.value = String(radius);
      if (warnInput && Number.isFinite(warnRaw) && warnRaw >= 0) warnInput.value = String(Math.round(radius + warnRaw));
      if (submitInput && Number.isFinite(submitRaw) && submitRaw > 0) submitInput.value = String(Math.round(radius + submitRaw));
    }
  }
  if (type === 'polygon' || type === 'building') {
    if (!campusVertices.length) {
      const anchor = campusDraftAnchor();
      const widthM = Number(($('campusShapeWidthM')?.value || '').trim());
      const depthM = Number(($('campusShapeDepthM')?.value || '').trim());
      if (type === 'building' && anchor && widthM > 0 && depthM > 0) {
        const rotation = Number(($('campusShapeRotation')?.value || '').trim()) || 0;
        campusVertices = rectangleVertices(anchor.lat, anchor.lng, widthM, depthM, rotation);
        campusVerticesFromRect = true;
      }
    }
  }
  if (type === 'circle' && campusMapCtl) campusMapCtl.setEditMode('');
  campusDirty = true;
  updateCampusPreview();
}

/** 离线建筑库 / 区县表运行状态（后台自动标记面板顶部）。 */
function renderCampusBuildingIndex(data) {
  const el = $('campusBuildingIndexNote');
  if (!el) return;
  const info = data?.buildingIndex;
  if (!info) {
    el.textContent = '离线建筑库状态未知';
    return;
  }
  if (!info.ready) {
    el.textContent = info.message || '离线建筑库尚未构建';
    el.classList.add('is-warn');
    return;
  }
  el.classList.remove('is-warn');
  const r = info.regions || {};
  const count = Number(info.buildingCount || 0).toLocaleString('zh-CN');
  const size = Number(info.sizeMB || 0) > 0 ? ` · ${info.sizeMB} MB` : '';
  el.textContent = `离线建筑库：全国 ${r.provinces || 0} 省 / ${r.cities || 0} 市 / ${r.districts || 0} 区县 · ${count} 栋建筑${size} · 已归属 ${r.districtsWithBuildings || 0} 个区县`;
}

function setCampusBuildingStatus(text, tone = '') {
  const el = $('campusBuildingStatus');
  if (!el) return;
  el.textContent = text || '';
  el.classList.toggle('is-bad', tone === 'bad');
  el.classList.toggle('is-ok', tone === 'ok');
  el.classList.toggle('is-warn', tone === 'warn');
}

function renderCampusBuildingCandidates(list) {
  campusBuildingCandidates = Array.isArray(list) ? list : [];
  const box = $('campusBuildingCandidates');
  if (!box) return;
  box.replaceChildren(...campusBuildingCandidates.map(item => {
    const btn = cNode('button', 'cba-item');
    btn.type = 'button';
    btn.setAttribute('role', 'option');
    if (item.id) btn.dataset.poiId = item.id;
    btn.append(
      cNode('strong', '', item.title || '未命名建筑'),
      cNode('span', '', [item.category, item.distanceM != null ? `约 ${Math.round(item.distanceM)} 米` : ''].filter(Boolean).join(' · ')),
    );
    if (item.address) btn.append(cNode('span', '', item.address));
    btn.addEventListener('click', () => { autoMarkCampusBuilding(item); });
    return btn;
  }));
}

function resetCampusBuildingPanel(name = '') {
  renderCampusBuildingCandidates([]);
  setCampusBuildingStatus('');
  if ($('campusBuildingSearch')) $('campusBuildingSearch').value = name || '';
}

async function searchCampusBuildings() {
  if (campusBuildingBusy) return;
  const anchor = campusDraftAnchor();
  if (!anchor) {
    setCampusBuildingStatus('请先保存校区地址或使用「地图选点」确定起始点后再搜索建筑物', 'bad');
    return;
  }
  const keyword = ($('campusBuildingSearch')?.value || '').trim();
  campusBuildingBusy = true;
  syncCampusButtons();
  setCampusBuildingStatus('正在搜索附近建筑物…');
  try {
    const res = await api.adminLocationAction({
      action: 'building-search', lat: anchor.lat, lng: anchor.lng, keyword, radiusM: 300, limit: 12,
    });
    const list = Array.isArray(res?.candidates) ? res.candidates : [];
    renderCampusBuildingCandidates(list);
    setCampusBuildingStatus(list.length
      ? `找到 ${list.length} 个候选建筑物：点击候选即可自动标记轮廓，或直接点「自动标记边界」`
      : '附近未找到候选建筑物，请尝试输入更准确的建筑名称，或在地图上手动绘制', list.length ? 'ok' : 'bad');
  } catch (err) {
    renderCampusBuildingCandidates([]);
    setCampusBuildingStatus('搜索失败：' + (err.message || err), 'bad');
  } finally {
    campusBuildingBusy = false;
    syncCampusButtons();
  }
}

/** 点是否位于草稿边界多边形内（经纬度平面射线法，用于自动标记时判断能否保留原起始点定位）。 */
function pointInCampusPolygon(lat, lng, vertices) {
  let inside = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i, i += 1) {
    const a = vertices[i];
    const b = vertices[j];
    const hit = ((a.lat > lat) !== (b.lat > lat))
      && (lng < (b.lng - a.lng) * (lat - a.lat) / ((b.lat - a.lat) || 1e-12) + a.lng);
    if (hit) inside = !inside;
  }
  return inside;
}

function applyBuildingOutline(outline, candidate = null) {
  if (!outline || !Array.isArray(outline.vertices) || outline.vertices.length < 3) {
    setCampusBuildingStatus('返回的建筑轮廓无效，请重试或手动绘制', 'bad');
    return;
  }
  const vertices = outline.vertices
    .map(v => ({ lat: Number(v.lat), lng: Number(v.lng) }))
    .filter(v => Number.isFinite(v.lat) && Number.isFinite(v.lng));
  if (vertices.length < 3) {
    setCampusBuildingStatus('返回的建筑轮廓无效，请重试或手动绘制', 'bad');
    return;
  }
  const centroid = outline.center && Number.isFinite(Number(outline.center.lat)) && Number.isFinite(Number(outline.center.lng))
    ? { lat: Number(outline.center.lat), lng: Number(outline.center.lng) }
    : {
      lat: vertices.reduce((sum, v) => sum + v.lat, 0) / vertices.length,
      lng: vertices.reduce((sum, v) => sum + v.lng, 0) / vertices.length,
    };
  /* 优化定位：原起始点若已落在新边界内则保持不动（避免自动标记把校区定位平移到几何重心）；否则才移到边界重心 */
  const currentAnchor = campusDraftAnchor();
  const keepAnchor = !!currentAnchor && pointInCampusPolygon(currentAnchor.lat, currentAnchor.lng, vertices);
  const center = keepAnchor ? { lat: currentAnchor.lat, lng: currentAnchor.lng } : centroid;
  const title = outline.buildingName || outline.title || candidate?.title || '建筑物';
  if ($('campusBoundaryType')) $('campusBoundaryType').value = 'building';
  if (!keepAnchor || campusPoint) campusPoint = center;
  campusVertices = vertices;
  campusVerticesFromRect = false;
  campusOutlineDistrict = outline.district && outline.district.adcode ? { ...outline.district } : null;
  if ($('campusBuildingName')) $('campusBuildingName').value = title;
  if ($('campusBuildingSearch')) $('campusBuildingSearch').value = outline.title || title;
  campusDirty = true;
  renderCampusBuildingCandidates([]);
  updateCampusPreview();
  campusMapCtl?.fit?.();
  syncCampusButtons();
  const sourceLabel = outline.sourceLabel || (outline.source === 'tencent-aoi' ? '腾讯位置服务 AOI' : (outline.source === 'local-index' ? '离线建筑库（OpenStreetMap）' : 'OpenStreetMap'));
  const areaText = Number(outline.areaM2) > 0 ? ` · 约 ${Math.round(Number(outline.areaM2)).toLocaleString('zh-CN')} ㎡` : '';
  const district = outline.district || null;
  const districtText = district?.label ? ` · ${district.label}` : '';
  if (outline.estimated || outline.source === 'estimated') {
    const size = outline.sizeM && Number(outline.sizeM.widthM) > 0
      ? `约 ${Math.round(outline.sizeM.widthM)} × ${Math.round(outline.sizeM.depthM)} 米 · ${vertices.length} 个顶点`
      : `${vertices.length} 个顶点`;
    setCampusBuildingStatus(`未获取到官方精确轮廓，已按地图同名地点范围估算「${title}」边界：${size}${areaText} · 请拖动顶点核对调整后再保存`, 'warn');
    say('已生成估算轮廓，请核对调整', 'ok');
  } else {
    setCampusBuildingStatus(`已自动标记「${title}」边界：${sourceLabel}${districtText} · ${vertices.length} 个顶点${areaText} · 可继续拖动顶点微调`, 'ok');
    say(outline.source === 'local-index' ? '已从离线建筑库标记边界' : '已自动标记建筑物边界', 'ok');
  }
  /* 离线区县表回填：仅为空的城市 / 区域输入框补上归属地级市，不覆盖用户已填内容 */
  if (district) {
    const regionInput = $('campusRegion');
    if (regionInput && !String(regionInput.value || '').trim()) {
      const cityName = String(district.city || district.province || '').replace(/(市|地区|自治州|盟)$/, '');
      if (cityName) regionInput.value = cityName;
    }
    if (district.label) {
      const regionNote = $('campusRulePreview');
      if (regionNote && !regionNote.dataset.district) regionNote.dataset.district = district.label;
    }
    const addrInput = $('campusAddress');
    if (addrInput && !String(addrInput.value || '').trim() && district.label) {
      addrInput.placeholder = `${district.label}（离线区县表归属，可补充详细地址）`;
    }
  }
}

async function autoMarkCampusBuilding(candidate = null) {
  if (campusBuildingBusy) return;
  const anchor = candidate && Number.isFinite(Number(candidate.lat)) && Number.isFinite(Number(candidate.lng))
    ? { lat: Number(candidate.lat), lng: Number(candidate.lng) }
    : campusDraftAnchor();
  if (!anchor) {
    setCampusBuildingStatus('请先保存校区地址或使用「地图选点」确定起始点后再自动标记', 'bad');
    return;
  }
  const keyword = candidate ? '' : ($('campusBuildingSearch')?.value || '').trim();
  const body = { action: 'building-outline', lat: anchor.lat, lng: anchor.lng, keyword };
  if (candidate) {
    if (candidate.id) body.poiId = String(candidate.id);
    if (candidate.title) body.title = String(candidate.title);
  }
  campusBuildingBusy = true;
  syncCampusButtons();
  setCampusBuildingStatus(candidate ? `正在匹配「${candidate.title}」的边界轮廓…` : '正在匹配建筑物边界轮廓（腾讯 AOI / OpenStreetMap）…');
  try {
    const res = await api.adminLocationAction(body);
    applyBuildingOutline(res?.outline || null, candidate);
  } catch (err) {
    setCampusBuildingStatus('自动标记失败：' + (err.message || err), 'bad');
    say('建筑物边界自动标记失败', 'bad');
  } finally {
    campusBuildingBusy = false;
    syncCampusButtons();
  }
}

function bindCampus() {
  if (campusBound) return;
  campusBound = true;
  for (const id of ['campusName', 'campusRegion', 'campusAddress', 'campusRadiusM', 'campusWarnM', 'campusSubmitM', 'campusBuildingName']) {
    $(id)?.addEventListener('input', () => {
      if (campusFilling) return;
      campusDirty = true;
      updateCampusPreview();
    });
  }
  for (const id of ['campusShapeWidthM', 'campusShapeDepthM', 'campusShapeRotation']) {
    $(id)?.addEventListener('input', handleCampusShapeInput);
  }
  $('campusBoundaryType')?.addEventListener('change', handleCampusBoundaryTypeChange);
  $('campusEnabled')?.addEventListener('change', () => {
    if (campusFilling) return;
    campusDirty = true;
  });
  $('campusPickPoint')?.addEventListener('click', () => {
    if (campusBusy || !campusMapCtl) return;
    if (campusMapCtl.mode() === 'point') campusMapCtl.setEditMode('');
    else campusMapCtl.setEditMode('point');
    syncCampusModeButtons();
  });
  $('campusDrawToggle')?.addEventListener('click', () => {
    if (campusBusy || !campusMapCtl) return;
    const type = campusBoundaryType($('campusBoundaryType')?.value);
    if (!(type === 'polygon' || type === 'building')) return;
    if (campusMapCtl.mode() === 'draw') campusMapCtl.setEditMode('');
    else campusMapCtl.setEditMode('draw');
    syncCampusModeButtons();
  });
  $('campusUndoVertex')?.addEventListener('click', () => {
    if (!campusVertices.length) return;
    campusVertices = campusVertices.slice(0, -1);
    campusVerticesFromRect = false;
    campusDirty = true;
    updateCampusPreview();
  });
  $('campusClearVertices')?.addEventListener('click', () => {
    if (!campusVertices.length) return;
    campusVertices = [];
    campusVerticesFromRect = false;
    campusDirty = true;
    updateCampusPreview();
  });
  $('campusBuildingSearchBtn')?.addEventListener('click', searchCampusBuildings);
  $('campusBuildingAutoBtn')?.addEventListener('click', () => autoMarkCampusBuilding(null));
  $('campusBuildingSearch')?.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      searchCampusBuildings();
    }
  });
  $('campusSave')?.addEventListener('click', saveCampusForm);
  $('campusNew')?.addEventListener('click', () => {
    if (campusBusy) return;
    if (campusDirty && !window.confirm('当前表单有未保存的修改，新增校区将清空表单，是否继续？')) return;
    fillCampusForm(null);
    $('campusAddress')?.focus();
  });
  $('campusCancel')?.addEventListener('click', () => {
    if (campusBusy) return;
    const current = campusById(campusEditingId) || campusById(campusSelectedId);
    if (current) fillCampusForm(current);
    else fillCampusForm(null);
  });
  $('campusClear')?.addEventListener('click', clearAllCampuses);
  $('campusRefresh')?.addEventListener('click', () => {
    loadCampus({ refresh: true, campusId: campusSelectedId || campusEditingId || '', fill: !campusDirty });
  });
}

async function selectCampus(id) {
  if (campusBusy || !id) return;
  if (campusDirty && !window.confirm('当前表单有未保存的修改，切换校区将丢弃这些修改，是否继续？')) return;
  campusDirty = false;
  await loadCampus({ campusId: id, fill: true });
}

async function saveCampusForm() {
  if (campusBusy) return;
  const fail = message => {
    showCampusStatus(message, { tone: 'bad', timeout: 6000 });
    say(message, 'bad');
  };
  const values = readCampusForm();
  const invalid = validateCampusDraft(values);
  if (invalid) return fail(invalid);
  const body = { action: 'save', ...values };
  if (!body.id) delete body.id;
  const wasEdit = !!values.id;
  campusBusy = true;
  syncCampusButtons();
  showCampusStatus('正在解析地址并生成高清地图…', { timeout: 20000 });
  try {
    const data = await api.adminLocationAction(body);
    campusLast = data;
    campusDirty = false;
    if (data.location?.id) campusSelectedId = data.location.id;
    renderCampus(data);
    fillCampusForm(data.location || null);
    const saved = data.location;
    if (saved) {
      showCampusStatus('', {
        tone: 'ok',
        lead: `已保存「${saved.name || saved.address}」`,
        chips: campusStatusChips(saved),
        timeout: 5000,
      });
    }
    say(wasEdit ? '校区修改已保存' : '校区已添加', 'ok');
  } catch (err) {
    showCampusStatus('保存失败：' + (err.message || err), { tone: 'bad', timeout: 6000 });
    say('校区保存失败', 'bad');
  } finally {
    campusBusy = false;
    syncCampusButtons();
  }
}

async function setPrimaryCampus(campus) {
  if (campusBusy || !campus?.id) return;
  campusBusy = true;
  syncCampusButtons();
  try {
    const data = await api.adminLocationAction({ action: 'primary', id: campus.id });
    campusLast = data;
    if (!campusDirty) {
      renderCampus(data);
      fillCampusForm(data.location || campus);
    } else {
      renderCampus(data);
    }
    say(`已将「${campus.name || campus.address}」设为主校区`, 'ok');
  } catch (err) {
    say(err.message || '设置主校区失败', 'bad');
  } finally {
    campusBusy = false;
    syncCampusButtons();
  }
}

async function deleteCampus(campus) {
  if (campusBusy || !campus?.id) return;
  if (!window.confirm(`删除校区「${campus.name || campus.address}」？该校区不再参与位置判定与监考地图。`)) return;
  campusBusy = true;
  syncCampusButtons();
  try {
    const data = await api.adminLocationAction({ action: 'delete', id: campus.id });
    campusLast = data;
    campusDirty = false;
    if (campusEditingId === campus.id) campusEditingId = null;
    renderCampus(data);
    fillCampusForm(data.location || null);
    say('校区已删除', 'ok');
  } catch (err) {
    say(err.message || '删除校区失败', 'bad');
  } finally {
    campusBusy = false;
    syncCampusButtons();
  }
}

async function clearAllCampuses() {
  const list = campusList();
  if (campusBusy || !list.length) return;
  if (!window.confirm(`确认清除全部校区配置（共 ${list.length} 个）？清除后位置监测将不再判定校区范围。`)) return;
  campusBusy = true;
  syncCampusButtons();
  try {
    const data = await api.adminLocationAction({ action: 'clear' });
    campusLast = data;
    campusDirty = false;
    campusEditingId = null;
    campusSelectedId = '';
    renderCampus(data);
    fillCampusForm(null);
    say('已清除全部校区', 'ok');
  } catch (err) {
    showCampusStatus('清除失败：' + (err.message || err), { tone: 'bad', timeout: 6000 });
    say('清除全部校区失败', 'bad');
  } finally {
    campusBusy = false;
    syncCampusButtons();
  }
}

function renderCampusList(data) {
  const box = $('campusList');
  if (!box) return;
  const list = Array.isArray(data?.campuses) ? data.campuses : [];
  if (!list.length) {
    const empty = cNode('div', 'campus-empty');
    empty.append(
      cNode('strong', '', '还没有校区'),
      cNode('span', '', '在右侧填写校区地址或地图选点，设置边界类型与范围，保存后即可用于位置判定与监考地图。'),
    );
    box.replaceChildren(empty);
    return;
  }
  const activeId = data?.location?.id || '';
  box.replaceChildren(...list.map(campus => {
    const card = cNode('article', 'campus-card'
      + (campus.id === activeId ? ' is-active' : '')
      + (campus.id === campusEditingId ? ' is-editing' : ''));
    card.dataset.id = campus.id;
    const main = cNode('button', 'campus-card-main');
    main.type = 'button';
    main.setAttribute('aria-pressed', String(campus.id === activeId));
    const top = cNode('span', 'cc-top');
    top.append(cNode('strong', 'cc-name', campus.name || campus.address || '未命名校区'));
    if (campus.isPrimary) top.append(cNode('span', 'cc-badge is-primary', '主校区'));
    if (campus.enabled === false) top.append(cNode('span', 'cc-badge is-off', '已停用'));
    if (campusBoundaryType(campus.boundaryType) !== 'circle') {
      top.append(cNode('span', 'cc-badge is-shape', campusBoundaryLabel(campus)));
    }
    const addr = cNode('span', 'cc-address', campus.address || '');
    const meta = cNode('span', 'cc-meta', campusRuleText(campus));
    main.append(top, addr, meta);
    main.addEventListener('click', () => {
      if (campusBusy) return;
      /* 只有「已在查看且表单正编辑该校区的未修改状态」才跳过；新增态或查看其他校区时点击应回填表单 */
      if (campus.id === campusSelectedId && campus.id === campusEditingId && !campusDirty) return;
      selectCampus(campus.id);
    });
    card.append(main);
    const actions = cNode('div', 'cc-actions');
    if (!campus.isPrimary) {
      const primaryBtn = cNode('button', 'tiny', '设为主校区');
      primaryBtn.type = 'button';
      primaryBtn.addEventListener('click', event => {
        event.stopPropagation();
        setPrimaryCampus(campus);
      });
      actions.append(primaryBtn);
    }
    const delBtn = cNode('button', 'tiny cc-del', '删除');
    delBtn.type = 'button';
    delBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      deleteCampus(campus);
    });
    actions.append(delBtn);
    card.append(actions);
    return card;
  }));
}

function campusMapOptions(loc, data, editable) {
  const type = campusBoundaryType(loc.boundaryType);
  return {
    lat: Number(loc.lat),
    lng: Number(loc.lng),
    boundaryType: type,
    vertices: Array.isArray(loc.vertices) ? loc.vertices : [],
    radiusM: Number(loc.radiusM) || 0,
    warnM: type === 'circle'
      ? (Number(loc.warnM) || Number(loc.radiusM) || 0)
      : (Number(loc.warnM) || 0),
    submitM: Number(loc.submitM) || 0,
    widthM: Number(loc.widthM) || 0,
    depthM: Number(loc.depthM) || 0,
    rotation: Number(loc.rotation) || 0,
    buildingName: loc.buildingName || '',
    name: loc.name || loc.address || '校区',
    fallbackImage: data?.mapImage,
    editable,
    onPickPoint: editable ? handleCampusPickPoint : undefined,
    onAddVertex: editable ? handleCampusAddVertex : undefined,
    onVerticesChange: editable ? handleCampusVerticesChange : undefined,
    onModeChange: editable ? () => syncCampusModeButtons() : undefined,
    onCancelMode: editable ? () => syncCampusModeButtons() : undefined,
  };
}

/** 打开校区交互地图大图弹层（与详情页同一套拖拽 / 缩放 / 边界绘制）。 */
function openCampusMapDialog(loc) {
  const target = loc || campusLast?.location;
  if (!target) return;
  let dialog = document.getElementById('campusMapDialog');
  if (!dialog) {
    dialog = document.createElement('dialog');
    dialog.id = 'campusMapDialog';
    dialog.className = 'campus-map-dialog';
    dialog.innerHTML = ''
      + '<div class="campus-map-dialog-head">'
      + '<div class="cmd-title"><strong id="campusMapDialogTitle">校区地图</strong>'
      + '<span class="cmd-hint">滚轮缩放 · 拖拽移动 · 双击放大 · 键盘 +/- 与方向键 · 大图模式展示完整边界与范围</span></div>'
      + '<button type="button" class="campus-map-close" aria-label="关闭地图大图">关闭</button>'
      + '</div>'
      + '<div id="campusMapDialogHost" class="campus-map-dialog-host"></div>';
    dialog.querySelector('.campus-map-close').addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
    dialog.addEventListener('close', () => {
      campusDialogMapCtl?.destroy();
      campusDialogMapCtl = null;
    });
    document.body.append(dialog);
  }
  const title = document.getElementById('campusMapDialogTitle');
  if (title) title.textContent = `${target.name || target.address || '校区'} · 校区边界与范围地图`;
  if (!dialog.open) {
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }
  const host = document.getElementById('campusMapDialogHost');
  campusDialogMapCtl?.destroy();
  campusDialogMapCtl = createCampusMap(host, { ...campusMapOptions(target, campusLast, false), editable: false });
}

function renderCampusDetail(data) {
  const box = $('campusResult');
  if (!box) return;
  campusMapCtl?.destroy();
  campusMapCtl = null;
  box.replaceChildren();
  const loc = data?.location;
  if (!loc) {
    const empty = cNode('div', 'campus-empty-detail');
    empty.append(
      cNode('strong', '', '尚未添加校区'),
      cNode('p', 'note', '添加校区后，这里会显示行政区、坐标、实时天气与可交互的位置地图；考试期间按校区边界与范围触发警告或自动交卷。'),
    );
    box.append(empty);
    return;
  }
  const type = campusBoundaryType(loc.boundaryType);

  /* 1) 校区概况 */
  const summary = cNode('section', 'campus-summary');
  const head = cNode('div', 'cs-head');
  const title = cNode('div', 'cs-title');
  title.append(
    cNode('span', 'cs-eyebrow', '当前查看'),
    cNode('h4', '', loc.name || loc.address || '未命名校区'),
    cNode('p', 'cs-address', loc.address || ''),
  );
  const badges = cNode('div', 'cs-badges');
  if (loc.isPrimary) badges.append(cNode('span', 'cc-badge is-primary', '主校区'));
  badges.append(cNode('span', 'cc-badge ' + (loc.enabled === false ? 'is-off' : 'is-on'), loc.enabled === false ? '已停用' : '启用中'));
  badges.append(cNode('span', 'cc-badge is-shape', campusBoundaryLabel(loc)));
  head.append(title, badges);
  summary.append(head);
  const region = [loc.province, loc.city, loc.district].filter(Boolean).join(' ');
  const facts = cNode('dl', 'campus-facts');
  const fact = (label, value, cls = '') => {
    const cell = cNode('div');
    cell.append(cNode('dt', '', label), cNode('dd', cls, value));
    return cell;
  };
  if (type === 'circle') {
    facts.append(
      fact('行政区', region || '—', region ? '' : 'is-dim'),
      fact('起始点坐标', `${Number(loc.lat).toFixed(5)}, ${Number(loc.lng).toFixed(5)}`),
      fact('允许范围', fmtMeters(loc.radiusM)),
      fact('警告距离', fmtMeters(loc.warnM || loc.radiusM)),
      fact('直接交卷', Number(loc.submitM) > 0 ? fmtMeters(loc.submitM) : '不自动交卷', Number(loc.submitM) > 0 ? 'is-bad' : 'is-dim'),
    );
  } else {
    const warnM = Number(loc.warnM) || 0;
    const submitM = Number(loc.submitM) || 0;
    const shapeName = campusBoundaryLabel(loc) + (loc.buildingName ? ' · ' + loc.buildingName : '');
    facts.append(
      fact('边界类型', shapeName),
      fact('起始点坐标', `${Number(loc.lat).toFixed(5)}, ${Number(loc.lng).toFixed(5)}`),
      fact('边界顶点', `${(loc.vertices || []).length} 个 · ${Number(loc.areaM2) > 0 ? Math.round(Number(loc.areaM2)) + ' ㎡' : '—'}`),
      fact('警告距离', warnM > 0 ? `超出边界 ${fmtMeters(warnM)}` : '超出边界即警告'),
      fact('直接交卷', submitM > 0 ? `超出边界 ${fmtMeters(submitM)}` : '不自动交卷', submitM > 0 ? 'is-bad' : 'is-dim'),
    );
  }
  summary.append(facts);
  box.append(summary);

  /* 2) 天气 + 范围规则 */
  const insights = cNode('div', 'campus-insights');
  const weather = cNode('section', 'campus-weather');
  const wHead = cNode('div', 'cw-head');
  wHead.append(
    cNode('strong', '', '实时天气'),
    cNode('span', 'note', data.weather?.updatedAt ? '更新 ' + data.weather.updatedAt : ''),
  );
  weather.append(wHead);
  if (data.weather) {
    const wt = data.weather;
    const main = cNode('div', 'cw-main');
    const temp = Number.isFinite(Number(wt.temperature)) ? `${wt.temperature}℃` : '';
    main.append(cNode('strong', '', [wt.weather, temp].filter(Boolean).join(' ')));
    const wind = [wt.windDirection, wt.windPower].filter(Boolean).join(' · ');
    if (wind) main.append(cNode('span', 'cw-wind', wind));
    weather.append(main);
    const extra = [];
    if (Number.isFinite(Number(wt.humidity))) extra.push('湿度 ' + wt.humidity + '%');
    if (Number.isFinite(Number(wt.airPressure))) extra.push('气压 ' + wt.airPressure + ' hPa');
    if (extra.length) weather.append(cNode('p', 'cw-extra', extra.join(' · ')));
  } else {
    weather.append(cNode('p', 'cw-empty', data.weatherError ? '天气暂不可用：' + data.weatherError : '未获取天气'));
  }

  const policy = cNode('section', 'campus-policy');
  const pHead = cNode('div', 'cp-head');
  const policyNote = cNode('span', 'note', '按最近的启用校区判定');
  policyNote.id = 'campusPolicyNote';
  pHead.append(cNode('strong', '', '范围与处置'), policyNote);
  policy.append(pHead);
  const chain = cNode('div', 'cp-chain');
  chain.id = 'campusPolicyChain';
  const radiusM = Number(loc.radiusM) || 0;
  const warnM = Number(loc.warnM) || 0;
  const submitM = Number(loc.submitM) || 0;
  chain.append(...buildCampusPolicyChain(type, radiusM, warnM, submitM));
  policy.append(chain);
  policy.append(cNode('p', 'note', '位置优先采用考生设备在考试期间上报的高精度定位，并按定位误差半径保守判定（扣除误差后仍超出阈值才处置）；定位不可用时回退来源 IP。警告会推送给考生并记入事件中心，自动交卷可在监考面板撤销或恢复作答。'));
  insights.append(weather, policy);
  box.append(insights);

  /* 3) 交互式位置地图（缩放 / 拖拽 / 边界绘制 / 范围） */
  const figure = cNode('figure', 'sec-map campus-map');
  const hasCoords = Number.isFinite(Number(loc.lat)) && Number.isFinite(Number(loc.lng));
  if (hasCoords) {
    const frame = cNode('div', 'campus-map-frame');
    const host = cNode('div', 'campus-map-host');
    frame.append(host);
    const zoom = cNode('button', 'btn small campus-map-zoom', '查看大图');
    zoom.type = 'button';
    zoom.title = '在放大的交互地图中查看校区边界与范围';
    zoom.setAttribute('aria-label', '查看大图：放大的交互式校区地图');
    zoom.addEventListener('click', () => openCampusMapDialog(loc));
    frame.append(zoom);
    figure.append(frame);
    const caption = cNode('figcaption');
    caption.append(
      cNode('span', '', `${loc.name || loc.address} · 交互地图 · 腾讯地图`),
      cNode('span', 'campus-map-tips', '拖拽移动 · 滚轮缩放 · 表单上方可「地图选点」与绘制边界'),
    );
    figure.append(caption);
    campusMapCtl = createCampusMap(host, campusMapOptions(loc, data, true));
  } else {
    const emptyMap = cNode('div', 'campus-map-empty');
    emptyMap.append(
      cNode('strong', '', data?.keyConfigured ? '地图暂不可用' : '未配置腾讯位置服务 Key'),
      cNode('span', 'note', data?.mapError || (data?.keyConfigured ? '请先保存校区地址以解析坐标' : '配置 Key 后将显示校区交互地图')),
    );
    figure.append(emptyMap);
  }
  box.append(figure);
  syncCampusModeButtons();
}

function renderCampus(data) {
  campusLast = data || {};
  renderCampusBuildingIndex(campusLast);
  const list = campusList();
  if (data?.location?.id) campusSelectedId = data.location.id;
  else if (!list.some(c => c.id === campusSelectedId)) campusSelectedId = data?.primaryId || list[0]?.id || '';
  const status = $('campusStatus');
  if (status) resetCampusStatus();
  renderCampusList(campusLast);
  renderCampusDetail(campusLast);
  syncCampusButtons();
}

async function loadCampus({ refresh = false, campusId = '', fill = true } = {}) {
  bindCampus();
  const status = $('campusStatus');
  if (!campusLoaded && status) {
    status.className = 'note campus-status';
    status.textContent = '正在读取校区位置…';
  }
  try {
    const data = await api.adminLocation(refresh, campusId || '');
    campusLoaded = true;
    campusLast = data;
    renderCampus(data);
    if (fill) fillCampusForm(data.location || null);
  } catch (err) {
    if (status) status.textContent = '校区位置读取失败：' + (err.message || err);
  }
}

function ensureCampus() {
  bindCampus();
  if (!campusLoaded) loadCampus().catch(() => null);
}

/* ---------------- 操作审计 ---------------- */

/* 审计搜索的防抖句柄：输入每个字符都发请求太重，300ms 足够 */
let auditFilterTimer = null;

let auditPage = 0, auditRequest = 0;
function auditFilters() {
  return { action:$('auditAction').value, actor:$('auditFilter').value.trim(),
    result:$('auditResult').value, ...dateRange('audit') };
}
async function loadAudit() {
  const request = ++auditRequest;
  const filters = auditFilters();
  const size = 25;
  const data = await api.adminAudit({ ...filters, limit:size, offset:auditPage*size });
  if (request !== auditRequest) return;
  const pages = Math.max(1, Math.ceil(data.matched / size));
  if (auditPage >= pages) { auditPage = pages-1; return loadAudit(); }
  const sel = $('auditAction');
  const known = new Set([...sel.options].map(o => o.value));
  for (const a of data.actions) if (!known.has(a)) sel.add(new Option(auditLabel(a),a));
  const select = result => {
    $('auditResult').value = result;
    $('auditResult').dispatchEvent(new Event('change'));
  };
  metrics('audit', [
    ['全部结果',data.count,'all',() => select(''),!filters.result],
    ['成功',data.count-data.failed,'ok',() => select('ok'),filters.result === 'ok'],
    ['失败',data.failed,'fail',() => select('fail'),filters.result === 'fail'],
  ]);
  draw('audit',renderTable,['时间','操作人','操作','对象','结果','追溯'],
    data.rows.map(e => auditRow(e,auditLabel,fmtTime)));
  $('auditCount').textContent = data.matched + ' / ' + data.total + ' 条';
  pager('audit',auditPage,auditPage+1 < pages,pages);
}

/* ---------------- 安全中心 ---------------- */

let securityBound = false;
function securityButton(label, handler) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'btn small';
  b.textContent = label;
  b.onclick = handler;
  return b;
}
function securityMinutesLeft(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '已到期';
  const minutes = Math.ceil(ms / 60000);
  if (minutes < 60) return minutes + ' 分钟';
  return Math.floor(minutes / 60) + ' 小时 ' + (minutes % 60) + ' 分钟';
}
async function securityAct(payload, okText) {
  try {
    const res = await api.adminSecurityAction(payload);
    if (res && res.snapshot) renderSecurity(res.snapshot);
    say(okText || '已处理', 'ok');
  } catch (err) {
    say('操作失败：' + (err.message || err), 'bad');
  }
}
const SECURITY_POLICY_FIELDS = [
  ['challengeScore', 'securityChallengeScore'],
  ['lockScore', 'securityLockScore'],
  ['weightScale', 'securityWeightScale'],
  ['ipFailThreshold', 'securityIpFailThreshold'],
  ['accountFailThreshold', 'securityAccountFailThreshold'],
  ['registerLimit', 'securityRegisterLimit'],
];
const SECURITY_STRICTNESS_LABELS = { loose: '宽松', standard: '标准', strict: '严格', custom: '自定义' };
const SECURITY_REMOTE_ACTION_LABELS = { record: '仅记录', warn: '告警', block: '强制下线并锁定' };
let lastSecurityPolicy = null;
function securityStrictnessButtons() {
  return Array.from(document.querySelectorAll('#securityPresets .sec-preset'));
}
function syncSecurityStrictnessButtons(level) {
  for (const btn of securityStrictnessButtons()) {
    const on = btn.dataset.level === level;
    btn.setAttribute('aria-checked', on ? 'true' : 'false');
    btn.tabIndex = on ? 0 : -1;
  }
}
function securityPolicyHintText(level, policy) {
  if (level === 'custom') return '自定义：以标准档为基线，只覆盖下方被改动的数值；锁定阈值必须高于挑战阈值。';
  return (policy && policy.presets && policy.presets[level] && policy.presets[level].hint) || '';
}
function renderSecurityEffective(policy) {
  const box = $('securityPolicySummary');
  if (!box) return;
  const effective = (policy && policy.effective) || {};
  box.replaceChildren();
  const add = (key, value, cls) => {
    const chip = document.createElement('span');
    chip.className = 'sec-chip' + (cls ? ' ' + cls : '');
    if (key) {
      const k = document.createElement('span');
      k.className = 'sec-chip-k';
      k.textContent = key;
      chip.append(k);
    }
    chip.append(document.createTextNode(String(value)));
    box.append(chip);
  };
  add('', (policy && policy.label) || '标准', 'is-level');
  add('挑战', '≥' + effective.challengeScore + ' 分');
  add('锁定', '≥' + effective.lockScore + ' 分');
  add('权重', '×' + effective.weightScale);
  add('IP 失败', effective.ipFailThreshold + ' 次');
  add('账号失败', effective.accountFailThreshold + ' 次');
  add('注册上限', effective.registerLimit + ' 个');
  add('远程遥测', SECURITY_REMOTE_ACTION_LABELS[effective.remoteAction] || effective.remoteAction || '—');
}
function setSecurityPolicyDirty(dirty) {
  const pending = $('securityPolicyPending');
  if (pending) pending.hidden = !dirty;
  const panel = $('securityPolicyPanel');
  if (panel) panel.classList.toggle('is-dirty', !!dirty);
}
function refreshSecurityPolicyDirty() {
  const saved = lastSecurityPolicy || {};
  const strict = $('securityStrictness');
  const level = strict ? strict.value : 'standard';
  const effective = saved.effective || {};
  let dirty = level !== (saved.strictness || 'standard');
  if (!dirty) {
    for (const [key, id] of SECURITY_POLICY_FIELDS) {
      const input = $(id);
      if (input && Number(input.value) !== Number(effective[key])) { dirty = true; break; }
    }
  }
  if (!dirty && $('securityRemoteAction') && effective.remoteAction
    && $('securityRemoteAction').value !== effective.remoteAction) dirty = true;
  setSecurityPolicyDirty(dirty);
}
function renderSecurityPolicy(policy) {
  lastSecurityPolicy = policy || {};
  const strict = $('securityStrictness');
  if (!strict) return;
  const effective = policy.effective || {};
  const level = policy.strictness || 'standard';
  strict.value = level;
  for (const [key, id] of SECURITY_POLICY_FIELDS) {
    const input = $(id);
    if (input && document.activeElement !== input && effective[key] != null) input.value = effective[key];
  }
  const remoteSel = $('securityRemoteAction');
  if (remoteSel && effective.remoteAction) remoteSel.value = effective.remoteAction;
  syncSecurityStrictnessButtons(level);
  const hint = $('securityPolicyHint');
  if (hint) hint.textContent = securityPolicyHintText(level, policy);
  renderSecurityEffective(policy);
  setSecurityPolicyDirty(false);
}
function applySecurityPolicyPreset(id) {
  const preset = lastSecurityPolicy && lastSecurityPolicy.presets && lastSecurityPolicy.presets[id];
  if (!preset) return;
  for (const [key, inputId] of SECURITY_POLICY_FIELDS) {
    const input = $(inputId);
    if (input && preset[key] != null) input.value = preset[key];
  }
  const remoteSel = $('securityRemoteAction');
  if (remoteSel && preset.remoteAction) remoteSel.value = preset.remoteAction;
}
function securityKindLabel(info) {
  if (!info) return '—';
  if (info.loopback) return '本机回环';
  if (info.private) return '内网地址';
  return info.label || info.kind || '公网地址';
}
function renderSecurityLookup(info) {
  const out = $('securityLookupResult');
  if (!out) return;
  const geo = info.geo
    ? [info.geo.country, info.geo.region, info.geo.city, info.geo.district].filter(Boolean).join(' ')
      + (info.geo.isp ? ' · ' + info.geo.isp : '') + (info.geo.asn ? ' · ' + info.geo.asn : '')
    : '';
  const provider = String(info.geo?.provider || '');
  const geoSource = info.geo
    ? (provider.includes('tencent')
      ? '腾讯位置服务' + (provider.includes('ip-api') ? ' + ip-api' : '')
      : info.geo.source === 'online' ? '在线查询' : info.geo.source === 'custom' ? '自定义情报' : '内置样例')
    : '—';
  const hasCoords = Number.isFinite(Number(info.geo?.lat)) && Number.isFinite(Number(info.geo?.lng));
  const coords = hasCoords ? `${Number(info.geo.lat).toFixed(5)}, ${Number(info.geo.lng).toFixed(5)}` : '—';
  const rows = [
    ['IP 地址', info.ip || '—', ''],
    ['地址类型', securityKindLabel(info), ''],
    ['所属网段', info.prefix || '—', ''],
    ['网络属性', (info.network?.label || '—') + '（' + (info.network?.type || 'unknown') + '）', ''],
    ['归属地', geo || '未知（离线库未覆盖，可配置 security-intel.json 或启用在线查询）', geo ? '' : 'is-dim'],
    ['坐标', coords, hasCoords ? '' : 'is-dim'],
    ['情报来源', geoSource, ''],
    ['代理迹象', info.proxyLikely ? '是' : '否', info.proxyLikely ? 'is-warn' : 'is-ok'],
  ];
  if (Array.isArray(info.tags) && info.tags.length) rows.push(['标签', info.tags.join('、'), '']);
  const dl = document.createElement('dl');
  dl.className = 'sec-kv';
  for (const [key, value, cls] of rows) {
    const cell = document.createElement('div');
    const dt = document.createElement('dt');
    dt.textContent = key;
    const dd = document.createElement('dd');
    dd.textContent = value;
    if (cls) dd.className = cls;
    cell.append(dt, dd);
    dl.append(cell);
  }
  const nodes = [dl];
  if (typeof info.mapImage === 'string' && info.mapImage.startsWith('data:image/')) {
    const figure = document.createElement('figure');
    figure.className = 'sec-map';
    const img = document.createElement('img');
    img.src = info.mapImage;
    img.alt = 'IP 归属地位置地图';
    img.loading = 'lazy';
    const caption = document.createElement('figcaption');
    caption.textContent = [info.geo?.city, info.geo?.district].filter(Boolean).join(' · ') + ' · 腾讯位置服务';
    figure.append(img, caption);
    nodes.push(figure);
  }
  out.className = 'sec-result';
  out.replaceChildren(...nodes);
}
function securityInfoText(info) {
  if (!info) return '—';
  const parts = [];
  if (info.geo) parts.push(info.geo + (info.isp ? ' · ' + info.isp : ''));
  if (info.networkLabel) parts.push(info.networkLabel);
  if (info.proxy) parts.push('代理/数据中心');
  if (info.remote) parts.push('远程环境');
  if (info.automation) parts.push('自动化操控');
  if (info.tags && info.tags.length) parts.push(info.tags.join('、'));
  return parts.length ? parts.join(' / ') : '—';
}
function renderSecurity(data) {
  const stats = data.stats || {};
  renderSecurityPolicy(data.policy || {});
  metrics('security', [
    ['封禁中的 IP', stats.blockedIps || 0, 'fail'],
    ['锁定中的账号', stats.lockedAccounts || 0, 'time'],
    ['关注中的 IP', stats.watchedIps || 0, 'active'],
    ['24 小时事件', stats.events24h || 0, 'all'],
  ]);
  renderTable($('securityBlocked'), ['IP', '地址/网络', '剩余时间', '原因', '10 分钟失败', '操作'], (data.blockedIps || []).map(item => {
    const actions = document.createElement('span');
    actions.append(
      securityButton('解封', () => securityAct({ action: 'unban-ip', ip: item.ip }, '已解除封禁 ' + item.ip)),
      securityButton('加白', () => securityAct({ action: 'whitelist-ip', ip: item.ip }, '已加入白名单 ' + item.ip)),
    );
    return [item.ip, securityInfoText(item.info), securityMinutesLeft(item.remainingMs), item.reason || '—', (item.fails10m || 0) + ' 次 / ' + (item.accounts || 0) + ' 账号', actions];
  }));
  renderTable($('securityLocked'), ['账号', '剩余时间', '原因', '标记', '操作'], (data.lockedAccounts || []).map(item => [
    item.username,
    securityMinutesLeft(item.remainingMs),
    item.reason || '—',
    (item.tags || []).join('、') || '—',
    securityButton('解锁', () => securityAct({ action: 'unlock-user', userId: item.userId }, '已解锁 ' + item.username)),
  ]));
  renderTable($('securityWhitelistBox'), ['白名单 IP', '操作'], (data.whitelist || []).map(ip => [
    ip,
    securityButton('移出', () => securityAct({ action: 'unwhitelist-ip', ip }, '已移出白名单 ' + ip)),
  ]));
  renderTable($('securityAccounts'), ['账号', '最近登录', '最近地址', '网络/设备', '风险标记'], (data.recentAccounts || []).map(item => [
    item.username,
    item.lastLoginAt ? fmtTime(item.lastLoginAt) : '—',
    [item.geo, item.isp].filter(Boolean).join(' · ') || item.lastIp || '—',
    [item.network, item.device].filter(Boolean).join(' / ') || '—',
    [...(item.tags || []), item.riskScore != null ? '风险分 ' + item.riskScore : ''].filter(Boolean).join('、') || '—',
  ]));
  const kindLabels = {
    ip_blocked: 'IP 自动封禁', account_locked: '账号自动锁定', suspicious_login: '异常登录',
    login_notice: '登录提醒', session_drift: '会话漂移',
    automation_detected: '自动化操控', remote_environment: '远程/虚拟环境',
    environment_blocked: '异常环境下线', telemetry_warning: '环境告警',
    admin_ban_ip: '手动封禁 IP', admin_unban_ip: '解除 IP 封禁',
    admin_whitelist_ip: '加入白名单', admin_unwhitelist_ip: '移出白名单',
    admin_lock_user: '手动锁定账号', admin_unlock_user: '解锁账号',
    policy_changed: '策略调整',
  };
  const levelLabels = { high: '高', medium: '中', low: '低' };
  renderTable($('securityEvents'), ['时间', '类型', '级别', '账号', 'IP', '环境', '说明'], (data.events || []).map(item => [
    fmtTime(item.ts),
    kindLabels[item.kind] || item.kind,
    levelLabels[item.level] || item.level,
    item.username || '—',
    item.ip || '—',
    [...(item.tags || []), item.geo].filter(Boolean).join(' / ') || '—',
    item.detail || '—',
  ]));
  const host = data.hostRemote || {};
  const hostText = host.skipped ? '本机远程控制检测：测试模式跳过'
    : !host.available ? '本机远程控制检测：当前平台不可用'
    : (host.tools?.length || host.ports?.length)
      ? '本机远程控制风险：检测到 ' + [...(host.tools || []), ...(host.ports || []).map(port => '端口 ' + port)].join('、')
      : '本机远程控制检测：未发现常见远程控制软件或监听端口';
  const intel = data.intel || {};
  const intelText = 'IP 情报库：内置 ' + (intel.builtinNetworks || 0) + ' 条 / 自定义 ' + (intel.customNetworks || 0)
    + ' 条，地理样例 ' + ((intel.builtinGeo || 0) + (intel.customGeo || 0)) + ' 条，在线精确查询'
    + (intel.online ? '已开启（缓存 ' + (intel.cacheSize || 0) + ' 条）' : '已关闭')
    + '，腾讯位置服务' + (intel.tencentMap ? '已接入' : '未配置');
  $('securityNotice').textContent = '当前安全策略：' + (data.policy?.label || '标准') + ' · ' + hostText + ' · ' + intelText;
}
function bindSecurity() {
  securityBound = true;
  $('securityRefresh').onclick = () => loadSecurity().catch(err => say(err.message || String(err), 'bad'));
  $('securityClearEvents').onclick = () => securityAct({ action: 'clear-events' }, '已清空安全事件');
  const targetIp = () => ($('securityIp').value || '').trim();
  $('securityBan').onclick = () => {
    const ip = targetIp();
    if (!ip) { say('请填写 IP 地址', 'bad'); return; }
    securityAct({ action: 'ban-ip', ip, minutes: Number($('securityMinutes').value) || 60, reason: ($('securityReason').value || '').trim() }, '已封禁 ' + ip);
  };
  $('securityWhitelist').onclick = () => {
    const ip = targetIp();
    if (!ip) { say('请填写 IP 地址', 'bad'); return; }
    securityAct({ action: 'whitelist-ip', ip }, '已加入白名单 ' + ip);
  };
  if ($('securityStrictness')) {
    const strictSel = $('securityStrictness');
    const hint = $('securityPolicyHint');
    const choose = (id) => {
      const level = SECURITY_STRICTNESS_LABELS[id] ? id : 'standard';
      strictSel.value = level;
      if (level !== 'custom') applySecurityPolicyPreset(level);
      syncSecurityStrictnessButtons(level);
      if (hint) hint.textContent = securityPolicyHintText(level, lastSecurityPolicy);
      refreshSecurityPolicyDirty();
    };
    const markCustom = () => {
      if (strictSel.value === 'custom') return;
      strictSel.value = 'custom';
      syncSecurityStrictnessButtons('custom');
      if (hint) hint.textContent = securityPolicyHintText('custom', lastSecurityPolicy);
    };
    const presetButtons = securityStrictnessButtons();
    for (const btn of presetButtons) {
      btn.onclick = () => choose(btn.dataset.level);
      btn.onkeydown = (event) => {
        const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1
          : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
        if (!step) return;
        event.preventDefault();
        const next = presetButtons[(presetButtons.indexOf(btn) + step + presetButtons.length) % presetButtons.length];
        next.focus();
        choose(next.dataset.level);
      };
    }
    strictSel.onchange = () => choose(strictSel.value);
    for (const [, inputId] of SECURITY_POLICY_FIELDS) {
      const input = $(inputId);
      if (!input) continue;
      input.oninput = () => { markCustom(); refreshSecurityPolicyDirty(); };
    }
    if ($('securityRemoteAction')) {
      $('securityRemoteAction').onchange = () => { markCustom(); refreshSecurityPolicyDirty(); };
    }
    $('securityPolicySave').onclick = () => {
      const strictness = strictSel.value;
      const payload = { action: 'set-policy', strictness, expectedPolicyRevision: lastSecurityPolicy?.revision };
      if (strictness === 'custom') {
        payload.overrides = {};
        for (const [key, inputId] of SECURITY_POLICY_FIELDS) payload.overrides[key] = Number($(inputId).value);
        payload.overrides.remoteAction = $('securityRemoteAction').value;
      }
      const label = SECURITY_STRICTNESS_LABELS[strictness] || strictness;
      securityAct(payload, '安全策略已保存：' + label);
    };
    const lookupInput = $('securityLookupIp');
    if (lookupInput) {
      lookupInput.onkeydown = (event) => {
        if (event.key === 'Enter') { event.preventDefault(); $('securityLookupBtn').click(); }
      };
    }
    $('securityLookupBtn').onclick = async () => {
      const ip = (lookupInput ? lookupInput.value : '').trim();
      const out = $('securityLookupResult');
      if (!ip) {
        out.className = 'sec-result is-note';
        out.textContent = '请输入要查询的 IP 地址';
        return;
      }
      out.className = 'sec-result is-note';
      out.textContent = '正在查询…';
      try {
        renderSecurityLookup(await api.adminSecurityLookup(ip));
      } catch (err) {
        out.className = 'sec-result is-error';
        out.textContent = '查询失败：' + (err.message || err);
      }
    };
  }
}
async function loadSecurity() {
  if (!securityBound) bindSecurity();
  renderSecurity(await api.adminSecurity());
}

let requestedClass = '', rankingRequest = 0;
async function loadRanking() {
  const request = ++rankingRequest;
  const classId = requestedClass || $('rankClass').value;
  let data;
  try {
    data = await api.adminLeaderboard(classId);
  } catch (error) {
    if (request !== rankingRequest) return;
    $('rankClass').value = $('rankClass').dataset.loaded || '';
    requestedClass = '';
    $('rankExport').disabled = !$('rankTable').querySelector('tbody tr');
    throw error;
  }
  if (request !== rankingRequest) return;
  classOptions('rankClass',data.classes);
  if (classId && !data.classes.some(c => c.id === classId)) {
    requestedClass = '';
    $('rankClass').value = '';
    return loadRanking();
  }
  if (requestedClass) {
    $('rankFilter').value = $('rankRole').value = $('rankSort').value = '';
    $('rankClass').value = requestedClass;
    requestedClass = '';
  }
  $('rankClass').dataset.loaded = classId;
  const rows = data.rows;
  const average = field => rows.length ? Math.round(rows.reduce((n,r) => n+r[field],0)/rows.length*10)/10 : '—';
  metrics('rank',[['上榜人数',rows.length,'all'],['最高总分',rows[0]?.total ?? '—','ok'],
    ['人均通过题数',average('solved'),'active'],['有提交记录',rows.filter(r => r.submissions).length,'time']]);
  directories.rank({
    data:rows, scope:classId, filename:'排行榜.csv',
    fields:['名次','昵称','账号','总分','做题','打卡','考试','通过题数','提交次数','最近提交'],
    values:r => [r.rank,r.nickname,r.username,r.total,r.practiceScore,r.activeScore,r.examScore,r.solved,r.submissions,fmtTime(r.lastAt)],
    search:r => [r.nickname,r.username].join(' '),
    match:r => !$('rankRole').value || r.role === $('rankRole').value,
    headers:() => ['名次','考生','总分','做题 / 打卡 / 考试','通过','提交','最近提交'],
    row:r => [
      badge('#'+r.rank,r.rank <= 3 ? 'time' : 'ended'),
      tinyBtn((r.nickname || r.username)+(r.role !== 'student' ? '（'+roleName(r.role)+'）' : ''),() => openSubmissions(r),'rec-link'),
      r.total,[r.practiceScore,r.activeScore,r.examScore].join(' / '),
      r.solved+' / '+data.questionTotal, r.submissions,fmtTime(r.lastAt),
    ],
  });

}

/** 往一个 stat-grid 里填指标。 */
function fillStatGrid(id, items) {
  const grid = $(id);
  if (!grid) return;
  grid.replaceChildren();

  for (const [label, value, hint] of items) {
    const box = document.createElement('div');
    box.className = 'stat-box';

    const v = document.createElement('b');
    v.textContent = value === undefined || value === null ? '—' : value;

    const l = document.createElement('span');
    l.textContent = label;

    box.append(v, l);
    /* 有补充说明时挂在 title 上，不占版面 */
    if (hint) box.title = hint;
    grid.append(box);
  }
}

/** 把毫秒说成人话：还早说「42 分」，还晚说「已结束」。 */
function fmtRemain(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '已到结束时间';
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  if (h > 0) return `剩余 ${h} 小时 ${m} 分`;
  if (m > 0) return `剩余 ${m} 分 ${total % 60} 秒`;
  return `剩余 ${total} 秒`;
}

/**
 * 概览首页。
 *
 * 原来只有四个数字（用户数 / 管理员 / 提交总数 / 通过次数），
 * 而且其中两个是错的 —— 它们从「最近 200 条提交」那一页算出来，
 * 提交一多，面板上就永远停在 200。
 *
 * 现在按三块组织：题库规模、用户、提交活跃度；
 * 外加一条「进行中的考试」，那是老师进后台最想先看到的。
 */
let daySelected = 6;
let overviewPreferencesLoaded = false;
const overviewPanels = [['bank','题库','.ov-group[data-tone=bank]'],['user','用户','.ov-group[data-tone=user]'],['sub','提交','.ov-group[data-tone=sub]'],['class','班级','.ov-group[data-tone=class]'],['trend','七日趋势','#ovTrend'],['review','未通过题目','.dash-review']];
let overviewHidden = new Set();
function applyOverviewPreferences(){
  const view=document.querySelector('section[data-view=overview]');
  for(const [key,,selector] of overviewPanels){
    view.querySelector(selector)?.classList.toggle('ov-preference-hidden',overviewHidden.has(key));
    const control=$('ovPreferenceFields')?.querySelector(`[data-panel="${key}"]`);
    if(control)control.checked=!overviewHidden.has(key);
  }
  view.querySelector('.dash-pair')?.classList.toggle('ov-single',overviewHidden.has('trend')||overviewHidden.has('review'));
}
async function setupOverviewPreferences(){
  if(overviewPreferencesLoaded)return;
  overviewPreferencesLoaded=true;
  const fields=$('ovPreferenceFields'),status=$('ovPreferenceStatus');
  const key='adminOverviewHidden';
  let saving=Promise.resolve(),revision=0;
  const save=()=>{
    applyOverviewPreferences();status.textContent='正在保存…';
    const version=++revision,hidden=[...overviewHidden];
    saving=saving.catch(()=>{}).then(async()=>{
      try{await api.saveUserSettings({[key]:hidden});if(version===revision)status.textContent='已保存';}
      catch{if(version===revision)status.textContent='保存失败，请重试';}
    });
    return saving;
  };
  try{const settings=(await api.getUserSettings()).settings||{};overviewHidden=new Set(Array.isArray(settings[key])?settings[key].filter(id=>overviewPanels.some(panel=>panel[0]===id)):[]);}catch{}
  for(const [id,title] of overviewPanels){
    const label=document.createElement('label'),input=document.createElement('input');
    input.type='checkbox';input.dataset.panel=id;label.append(input,' '+title);fields.append(label);
    input.onchange=()=>{if(input.checked)overviewHidden.delete(id);else overviewHidden.add(id);void save();};
  }
  $('ovCustomize').onclick=()=>{const panel=$('ovPreferences');panel.hidden=!panel.hidden;$('ovCustomize').setAttribute('aria-expanded',String(!panel.hidden));};
  $('ovResetPreferences').onclick=()=>{overviewHidden.clear();void save();};
  applyOverviewPreferences();
}
async function loadOverview() {
  void setupOverviewPreferences();
  const data = await api.adminOverview();
  liveExam = !!data.exam;
  const review = $('ovReview');
  const attempts = new Map();
  for (const sub of data.recent) {
    if (sub.all) continue;
    attempts.set(sub.questionId,(attempts.get(sub.questionId) || 0)+1);
  }
  review.replaceChildren();
  const recent = document.createElement('p');
  recent.className = 'note';
  recent.textContent = data.recent.length ? '最近 '+data.recent.length+' 次提交 · 点击查看失败记录' : '暂无提交';
  review.append(recent);
  if (data.recent.length && !attempts.size) review.append('最近提交均已通过');
  for (const [qid,count] of [...attempts].sort((a,b) => b[1]-a[1]).slice(0,5)) {
    const b = tinyBtn(questionCode(qid),() => openSubmissions({questionId:questionCode(qid),result:'fail'}),'review-link');
    b.append(badge(count+' 次','fail'));
    review.append(b);
  }

  /* ① 进行中的考试 */
  const examBox = $('ovExam');
  if (examBox) {
    const ex = data.exam;
    examBox.hidden = !ex;
    examBox.replaceChildren();

    if (ex) {
      examBox.classList.add('is-live');

      const head = document.createElement('div');
      head.className = 'ov-exam-head';

      const dot = document.createElement('span');
      dot.className = 'ov-dot';
      dot.setAttribute('aria-hidden', 'true');

      const name = document.createElement('strong');
      name.textContent = ex.title || '未命名考试';

      const remain = document.createElement('span');
      remain.className = 'ov-exam-remain';
      remain.textContent = fmtRemain(ex.remainingMs);

      head.append(dot, name, remain,tinyBtn('查看成绩',() => {
        showView('exams');
        showExamResults(ex.id);
      }));

      /*
       * 交卷进度。
       *
       * 应考人数为 0（比如所有人都没进过考场）时不画进度，
       * 只写「应考 0 人」—— 除以 0 会得到 NaN%。
       */
      const bar = document.createElement('div');
      bar.className = 'ov-exam-progress';

      const fill = document.createElement('i');
      const pct = ex.expected > 0
        ? Math.min(100, Math.round((ex.submitted / ex.expected) * 100))
        : 0;
      fill.style.width = pct + '%';
      bar.append(fill);

      const meta = document.createElement('p');
      meta.className = 'ov-exam-meta';
      meta.textContent = ex.expected > 0
        ? `${ex.submitted} / ${ex.expected} 人已交卷 · 题单 ${ex.questionCount} 题`
        : `尚无人应考 · 题单 ${ex.questionCount} 题`;

      examBox.append(head, bar, meta);
    }
  }

  /*
   * ② 题库
   *
   * 四个指标，和下面两组一样多 —— 三组各摆 2×2，
   * 高度才对得齐。少一个的话那一组会矮一截，整行看起来是断的。
   */
  fillStatGrid('ovBank', [
    ['题目', data.questionCount, '已发布的题目总数'],
    ['专题', data.topicCount, '题库覆盖的知识点数量'],
    ['测试点', data.testPointCount, '所有题目的测试点总数'],
    ['困难', data.hardCount, '难度标为「困难」的题目数'],
  ]);

  /* ③ 用户 */
  fillStatGrid('ovUsers', [
    ['用户', data.userCount, '含管理员'],
    ['学生', data.studentCount],
    ['管理员', data.adminCount],
    ['近 7 天活跃', data.activeUsers, '最近 7 天有提交的人数'],
  ]);

  /*
   * ④ 提交
   *
   * 全部按**全量**统计。这四项以前是从「最近 200 条」算的，
   * 提交一多就停住不动 —— 面板上的数字看起来没更新，其实是被截断了。
   */
  fillStatGrid('ovSubs', [
    ['提交总数', data.submissionCount, '全部历史提交'],
    ['通过次数', data.solvedCount, '全部历史里全部测试点通过的次数（同题过多次算多次）'],
    ['通过的题', data.solvedQuestionCount, '至少通过过一次的题目数'],
    ['近 24 小时', data.todayCount, '最近 24 小时（固定窗口，不按自然日）'],
  ]);

  /*
   * ⑤ 通过率：一条细进度条，比再放一个数字直观
   *
   * 字段缺失时**不画 0%**。服务端还没重启（跑着旧代码）时，
   * 新加的 passRate / weekCount 都是 undefined —— 如果兜底成 0，
   * 面板上会显示「通过率 0%」，看起来像「没人做对过」，
   * 而实际只是这个进程还不认识这几个字段。
   *
   * 显示成「—」并说明原因，比给一个错的结论好。
   */
  const rate = $('ovRate');
  if (rate) {
    rate.replaceChildren();

    const known = Number.isFinite(data.passRate);

    const label = document.createElement('span');
    label.className = 'ov-rate-label';
    label.textContent = known ? `通过率 ${data.passRate}%` : '通过率 —';

    const note = document.createElement('span');
    note.className = 'ov-rate-note';

    if (known) {
      const bar = document.createElement('span');
      bar.className = 'ov-rate-bar';
      const fill = document.createElement('i');
      fill.style.width = data.passRate + '%';
      /* 低于 30% 用暖色提示：不是「不好」，而是值得看看卡在哪 */
      if (data.passRate < 30) fill.classList.add('is-low');
      bar.append(fill);

      /* 通过率与「近 7 天」的口径不同，标签上标清楚，免得被当成同一区间 */
      note.textContent = `全量 ${data.submissionCount} 次 · 近 7 天 ${data.weekCount} 次`;
      rate.append(label, bar, note);
    } else {
      note.textContent = '服务端版本较旧，重启后可见';
      rate.append(label, note);
    }
  }

  /* ⑥ 最近 7 天提交趋势 */
  const trend = $('ovTrend');
  const bars = $('ovTrendBars');
  const emptyHint = $('ovTrendEmpty');
  const daily = Array.isArray(data.daily) ? data.daily : [];

  if (trend && bars) {
    trend.hidden = daily.length === 0;
    bars.replaceChildren();

    /* 兼容旧服务端：那时 daily 是纯数字数组 */
    const rows = daily.map((d, i) => (typeof d === 'number'
      ? { count: d, passed: 0, users: 0, date: '' }
      : { count: Number(d?.count) || 0, passed: Number(d?.passed) || 0, users: Number(d?.users) || 0, date: String(d?.date || '') }));

    const total = rows.reduce((a, r) => a + r.count, 0);
    const totalPassed = rows.reduce((a, r) => a + r.passed, 0);

    /* 7 天全空时给一句说明，而不是留七根空柱子 */
    if (emptyHint) emptyHint.hidden = total > 0;
    bars.hidden = total === 0;
    $('ovInspect').hidden = total === 0;

    if (rows.length) {
      /*
       * 柱高按峰值归一，不按固定刻度。
       *
       * 一周只有 3 次提交时，按 100 归一的话三根柱子都是 3% 高，
       * 看起来像一张空图；按峰值归一至少能看出「哪天多一点」。
       */
      const peak = Math.max(1, ...rows.map(r => r.count));

      const sum = $('ovTrendSum');
      if (sum) {
        sum.textContent = total
          ? `合计 ${total} 次 · 通过 ${totalPassed} 次`
          : '合计 0 次';
      }

      /* 环比：与前一个 7 天比较，只在两边都有数据时给结论 */
      const delta = $('ovTrendDelta');
      if (delta) {
        const prev = Number(data.prevWeekCount) || 0;
        delta.className = 'ov-trend-delta';

        if (!total && !prev) {
          delta.textContent = '';
        } else if (!prev) {
          delta.textContent = '前 7 天无提交';
        } else {
          const pct = Math.round(((total - prev) / prev) * 100);
          if (pct === 0) {
            delta.textContent = '与前 7 天持平';
          } else {
            delta.textContent = `较前 7 天 ${pct > 0 ? '+' : ''}${pct}%`;
            delta.classList.add(pct > 0 ? 'is-up' : 'is-down');
          }
        }
      }

      rows.forEach((r, i) => {
        /* i=6 是今天，往前推得越远数字越小 */
        const daysAgo = rows.length - 1 - i;
        const when = daysAgo === 0 ? '今天' : `${daysAgo} 天前`;

        const col = document.createElement('button');
        col.type = 'button';
        col.className = 'ov-bar-col' + (daysAgo === 0 ? ' is-today' : '');

        /* 悬停与读屏都能拿到完整信息，比只挂一个次数有用得多 */
        const detail = `${when}${r.date ? '（' + r.date + '）' : ''}：`
          + `提交 ${r.count} 次，通过 ${r.passed} 次`
          + (r.users ? `，${r.users} 人参与` : '');
        const inspect = () => {
          daySelected = i;
          for (const item of bars.children) item.setAttribute('aria-pressed',String(item === col));
          $('ovInspect').textContent = (daysAgo ? daysAgo+'～'+(daysAgo+1)+' 天前' : '近 24 小时')
            +' · '+r.users+' 人 · 通过 '+r.passed+' / '+r.count+' 次 · 通过率 '+(r.count ? Math.round(r.passed/r.count*100)+'%' : '—');
        };
        col.onclick = inspect;
        col.setAttribute('aria-pressed',String(daySelected === i));
        if (i === daySelected) inspect();
        col.title = detail;
        col.setAttribute('aria-label', detail);
        col.tabIndex = 0;

        const value = document.createElement('b');
        value.className = 'ov-bar-value';
        /* 0 次不写数字，免得七根柱子上挂一排 0 */
        value.textContent = r.count > 0 ? r.count : '';

        const track = document.createElement('div');
        track.className = 'ov-bar-track';

        /*
         * 两段堆叠：下段通过、上段未通过。
         *
         * 总高按 count 归一；段内按 passed / count 拆。
         * 有提交时至少给 6% 高，否则 1 次和 0 次看起来一样 ——
         * 「有」和「没有」是这张图最该区分的信息。
         */
        const stack = document.createElement('div');
        stack.className = 'ov-bar-stack';
        stack.style.height = r.count > 0
          ? Math.max(6, Math.round((r.count / peak) * 100)) + '%'
          : '0';

        if (r.count > 0) {
          const passPct = Math.round((r.passed / r.count) * 100);

          const pass = document.createElement('i');
          pass.className = 'ov-bar-pass';
          pass.style.height = passPct + '%';

          const miss = document.createElement('i');
          miss.className = 'ov-bar-miss';
          miss.style.height = (100 - passPct) + '%';

          stack.append(miss, pass);
        }

        track.append(stack);

        const tick = document.createElement('span');
        tick.className = 'ov-bar-tick';
        tick.textContent = daysAgo === 0 ? '今天' : r.date || `${daysAgo}天`;

        col.append(value, track, tick);
        bars.append(col);
      });
    }
  }

  /* ⑥.5 班级完成率 */
  const clsBox = $('ovClasses');
  if (clsBox) {
    const list = data.classStats || [];
    clsBox.replaceChildren();

    /* 一个班都没有时整组就别占地方了 */
    const group = clsBox.closest('.ov-group');
    if (group) group.hidden = !list.length;

    for (const c of list) {
      const row = document.createElement('div');
      row.className = 'ov-class-row';

      const name = document.createElement('span');
      name.className = 'ov-class-name';
      name.textContent = c.name;
      name.title = `${c.name}：${c.members} 人`;

      /*
       * 完成率。
       *
       * 服务端在「该班没有任何应交作业」时给 null —— 这时显示「—」，
       * 不显示 0%。两者含义不同：前者是「没布置过」，后者是
       * 「布置了但一道没做」，都是 0% 的话老师无从判断。
       */
      const rate = document.createElement('span');
      rate.className = 'ov-class-rate';

      if (c.rate === null || c.rate === undefined) {
        rate.textContent = '—';
        rate.classList.add('is-empty');
        rate.title = '该班还没有需要完成的作业';
      } else {
        rate.textContent = `${c.rate}%`;
        const done = Number(c.solvedCount) || 0;
        const all = Number(c.totalCount) || 0;
        rate.title = all
          ? `平均作业完成率：${done} / ${all} 题`
          : '平均作业完成率';
      }

      const meta = document.createElement('span');
      meta.className = 'ov-class-meta';
      meta.textContent = `${c.members} 人 · ${c.active7d} 活跃`;

      row.append(name,meta,rate,tinyBtn('学情',() => {
        showView('classes');
        openClassAnalytics(c.id);
      }));
      clsBox.append(row);
    }
  }

  /* ⑦ 更新时间 */
  const stamp = $('ovStamp');
  if (stamp) {
    const d = new Date();
    const p = n => String(n).padStart(2, '0');
    stamp.textContent = `更新于 ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }
}

async function loadUsers() {
  const users = (await api.adminUsers()).map(u => ({...u,classes:u.classes || []}));
  const classes = [...new Map(users.flatMap(u => u.classes || []).map(c => [c.id,c])).values()];
  classOptions('userClass',classes);
  const eligible = u => !u.super && u.id !== me.id;
  const valid = new Set(users.filter(eligible).map(u => u.id));
  for (const id of bulkState.user) if (!valid.has(id)) bulkState.user.delete(id);
  const week = Date.now()-7*86400000;
  const filterUsers = (role='',active='') => () => {
    $('userReset').click();
    $('userRole').value = role;
    $('userActive').value = active;
    $('userActive').dispatchEvent(new Event('change'));
  };
  metrics('user',[['全部账号',users.length,'all',filterUsers()],
    ['学生',users.filter(u => u.role === 'student').length,'active',filterUsers('student')],
    ['近 7 天登录',users.filter(u => u.lastLoginAt >= week).length,'ok',filterUsers('','week')],
    ['从未登录',users.filter(u => !u.lastLoginAt).length,'time',filterUsers('','never')]]);
  const row = u => {
    /*
     * 角色 tag。
     *
     * 超级管理员是独立的一档：比管理员高，且是保留账号。
     * 用金色（--warn 的亮色变体）而不是管理员那个色 ——
     * 两个身份看着一样的话，「不可操作」的保护就没了视觉依据。
     */
    const role = document.createElement('span');
    if (u.super) {
      role.className = 'tag tag-super';
      role.title = '超级管理员：保留账号，不可降级、不可删除';
      role.textContent = '超级管理员';
    } else {
      role.className = u.role === 'admin' ? 'tag tag-admin' : u.role === 'student' ? 'tag' : 'tag tag-staff';
      role.textContent = roleName(u.role);
    }

    const actions = document.createElement('span');
    actions.className = 'h-tools';

    /*
     * 超管那一行不放任何操作按钮。
     *
     * 服务端对超管的三类操作（改角色/重置密码/删除）都会 403，
     * 但把按钮摆在那、点了才报错，等于告诉人「这里有功能但被禁了」——
     * 不如根本不给入口。见 return 前的 isSuperU 判断。
     *
     * 受限角色（教师/助教）对 users 只有查看权限：同样不渲染写操作按钮，
     * 批量勾选也被隐藏；服务端仍会做最终拦截。
     */
    const isSuperU = !!u.super;
    const isSelf = me && me.id === u.id;
    const canManage = canWrite('users');

    actions.append(tinyBtn('提交', () => openSubmissions(u),'tiny rec-primary'));

    if (canManage && !isSuperU && !isSelf) {
      /* 角色切换：教师/助教/监考员/管理员/学生，统一一个下拉 */
      const pick = document.createElement('select');
      pick.className = 'role-select';
      pick.setAttribute('aria-label', `修改 ${u.username} 的角色`);
      for (const [value, label] of [['student', '学生'], ['teacher', '教师'], ['assistant', '助教'], ['proctor', '监考员'], ['admin', '管理员']]) {
        const opt = document.createElement('option');
        opt.value = value;
        opt.textContent = label;
        if (u.role === value) opt.selected = true;
        pick.append(opt);
      }
      pick.addEventListener('change', async () => {
        const next = pick.value;
        try {
          await api.adminSetRole(u.id, next);
          say(`已把 ${u.username} 的角色改为${roleName(next)}`, 'ok');
          await refresh();
        } catch (err) {
          say(err.message || '操作失败', 'bad');
          pick.value = u.role;
        }
      });
      actions.append(pick);
    }

    if (canManage && !isSelf && !isSuperU) {
      actions.append(tinyBtn('重置密码', async () => {
        try {
          const result = await api.adminResetPassword(u.id);
          window.prompt('请将此口令交给用户。15 分钟内可用，用户登录时须设置新密码。', result.temporaryPassword);
          say(`已为 ${u.username} 签发临时口令`, 'ok');
        } catch (err) {
          say(err.message || '重置失败', 'bad');
        }
      }));
    }

    if (canManage && !isSelf && !isSuperU) {
      actions.append(tinyBtn('删除', async () => {
        try {
          await api.adminDeleteUser(u.id);
          say(`已删除 ${u.username}`, 'ok');
          await refresh();
        } catch (err) {
          say(err.message || '删除失败', 'bad');
        }
      }));
    }

    /*
     * 昵称和用户名分两列，不拼成「小明（zhangsan）」。
     *
     * 这一页是管理操作台：改角色、删账号靠的是用户名，
     * 而认人靠昵称。混在一格里，复制用户名时会把括号和昵称一起带上；
     * 分成两列则各自可读、各自可选。
     */
    /*
     * 自己那一行的勾选框禁用。
     *
     * 服务端已经拒绝「改自己的角色」，但如果等到提交才提示，
     * 用户是「选了 5 个、成功 4 个、1 个失败」——
     * 不如根本不让选。降级自己之后可能连后台都进不来，
     * 这不是一个该在批量里顺手做的事。
     */
    const cell = bulkCell('user', u.id);
    if (isSelf) {
      cell.disabled = true;
      cell.checked = false;
      cell.title = '不能修改自己的角色';
      bulkState.user.delete(u.id);
    }
    /* 超管同样不可批量 —— 降级和删除都对它无效，选了只会「成功 4 失败 1」 */
    if (isSuperU) {
      cell.disabled = true;
      cell.checked = false;
      cell.title = '超级管理员不可操作';
      bulkState.user.delete(u.id);
    }

    /*
     * 所属班级。
     *
     * 无班时显示「—」，有班时列出班名（多个用顿号），
     * 完整名单挂在 title 上。管理员通常不在任何班。
     */
    const classes = Array.isArray(u.classes) ? u.classes : [];
    const clsCell = document.createElement('span');
    clsCell.className = 'asg-who-cell';
    if (classes.length) {
      clsCell.textContent = classes.map(c => c.name).join('、');
      clsCell.title = classes.map(c => c.name).join('\n');
    } else {
      clsCell.textContent = '—';
      clsCell.classList.add('is-empty');
    }

    return [
      cell,
      u.nickname || u.username,
      u.username + (isSelf ? '（我）' : ''),
      role,
      clsCell,
      fmtTime(u.createdAt),
      fmtTime(u.lastLoginAt),
      actions,
    ];
  };
  directories.user({
    data:users, row, filename:'用户清单.csv',
    fields:['昵称','用户名','角色','班级','注册时间','最近登录'],
    values:u => [u.nickname || u.username,u.username,u.super ? '超级管理员' : roleName(u.role),
      u.classes.map(c => c.name).join('、'),fmtTime(u.createdAt),fmtTime(u.lastLoginAt)],
    headers:page => [bulkHeader('user',() => page.filter(eligible).map(u => u.id)),
      '昵称','用户名','角色','班级','注册时间','最近登录','操作'],
    search:u => [u.nickname,u.username,roleName(u.role),...u.classes.map(c => c.name)].join(' '),
    match:u => {
      const role = $('userRole').value, active = $('userActive').value, cls = $('userClass').value;
      if (role && role !== u.role) return false;
      if (cls === '-' ? u.role !== 'student' || u.classes.length : cls && !u.classes.some(c => c.id === cls)) return false;
      return active === 'never' ? !u.lastLoginAt : active !== 'week' || u.lastLoginAt >= week;
    },
    after:() => refreshBulkBar('user'),
  });
}

/*
 * 最近提交。
 *
 * 三个筛选条件都交给服务端：列表只取最近 50 条，
 * 在客户端筛的话「更早的那条」根本不在手里。
 *
 * 之前这里挂了本地搜索框，但那只在人名和题号都落在最近 50 条里时有用，
 * 换个思路 —— 让服务端按条件查。
 */
const SUBMISSION_PAGE_SIZE = 50;
let submissionPage = 0;
let submissionRequest = 0, exactStudent = '';

async function loadSubmissions() {
  const requestId = ++submissionRequest;
  const page = submissionPage;
  const user = ($('subFilter')?.value || '').trim();
  const questionId = ($('subQuestion')?.value || '').trim();
  const result = $('subResult')?.value || '';
  /* 服务端分页：返回真实总数与总页数，不再用「多取一条」猜下一页 */
  const data = await api.adminSubmissionsFiltered({
    limit: SUBMISSION_PAGE_SIZE,
    offset: page * SUBMISSION_PAGE_SIZE,
    paged: true, page: page + 1,
    user, questionId, result,
    userId: exactStudent, scope: $('subScope').value, ...dateRange('sub'),
  });
  if (requestId !== submissionRequest) return;
  const list = Array.isArray(data.items) ? data.items : [];
  const total = Number(data.total) || list.length;
  const totalPages = Math.max(1, Number(data.totalPages) || 1);
  const current = Math.max(0, Math.min(page, totalPages - 1));
  pager('sub', current, current + 1 < totalPages, totalPages);
  const ac = list.filter(x => x.all).length;
  metrics('sub', [
    ['本页提交',list.length,'all'],['本页通过',ac,'ok'],['本页未通过',list.length-ac,'fail'],
    ['本页通过率',list.length ? Math.round(100*ac/list.length)+'%' : '—','active'],
  ]);
  const rows = list.map(x => subRow(x,fmtTime,code => {
    $('subQuestion').value = code;
    $('subQuestion').dispatchEvent(new Event('input'));
  }));
  draw('sub',renderTable,['用户','题号','通过','结果','来源','时间','核验'],rows);
  $('subCount').textContent = '第 ' + (current + 1) + ' / ' + totalPages + ' 页 · 共 ' + total + ' 条';
}

/* ---------------- 题目预览 ---------------- */

/**
 * 只读预览一道题。
 *
 * 走 `/api/questions/:id`（管理员身份下不 scrub），拿到的是完整内容 ——
 * 包括隐藏测试点的数量。但**不显示测试点的输入输出**：
 * 那一屏是给「确认题意」用的，用例应该在「编辑」或判题结果里看。
 */
async function previewQuestion(id) {
  bank.preview = id;
  const index = bank.matches.findIndex(q => q.id === id);
  $('bankEarlier').disabled = index <= 0;
  $('bankLater').disabled = index < 0 || index === bank.matches.length - 1;
  const box = $('qPreview');
  const body = $('qPreviewBody');
  if (!box || !body) return;

  body.replaceChildren();

  const finish = pending(body, 'article');

  /*
   * 顶栏先给个占位，拿到数据后再换成题名。
   *
   * 不写成「题目预览 · b01」—— 用户是从题库点进来的，
   * 「题目预览」四个字是废话；真正想知道的是「这道题叫什么」。
   */
  const title = $('qPreviewTitle');
  const sub = $('qPreviewSub');
  if (title) title.textContent = '读取中…';
  if (sub) sub.textContent = questionCode(id);
  box.hidden = false;
  body.scrollTop = 0;
  $('qPreviewClose').focus();

  let q = null;
  try {
    q = await api.getQuestion(id);
    if (bank.preview !== id) return;
  } catch (err) {
    if (bank.preview !== id) return;
    body.replaceChildren();
    const p = document.createElement('p');
    p.className = 'note';
    p.textContent = '读取失败：' + (err.message || err);
    body.append(p);
    return;
  } finally {
    finish();
  }

  body.replaceChildren();

  /*
   * 顶栏换成真名。
   *
   * 副标题放「题号 · 难度 · 分值」—— 顶栏右侧原本空着一大片，
   * 把这些高辨识度的字段提上来，正文就只剩题面本身。
   */
  if (title) richTextInto(title, q.title || q.id);
  if (sub) {
    sub.textContent = [
      questionCode(q.id),
      difficultyLabel(q),
      q.score != null ? `${q.score} 分` : '',
    ].filter(Boolean).join(' · ');
  }

  /*
   * 元信息条。
   *
   * 只放顶栏里没有的字段：题号、难度、分值已经在顶栏副标题上了，
   * 这里再列一遍就是同一屏里重复两遍，读者第一眼会以为是不一样的数。
   *
   * 留下专题（顶栏没有）和测试点数（判题相关，值得知道）。
   */
  const meta = document.createElement('div');
  meta.className = 'q-preview-meta';
  for (const text of [
    q.chapter || q.topic || '',
    `测试点 ${q.testCount ?? q.tests?.length ?? 0} 组`,
    q.published === false ? '未发布' : '',
  ].filter(Boolean)) {
    const tag = document.createElement('span');
    tag.className = 'q-preview-tag';
    tag.textContent = text;
    meta.append(tag);
  }

  /* 全都为空时不留一条空行 */
  if (meta.childElementCount) body.append(meta);

  const statement = document.createElement('div');
  renderStatement(statement, q);
  body.append(statement);

  /* 三级提示：有就列出来，方便检查措辞 */
  const hints = q.hints;
  if (hints && typeof hints === 'object') {
    const h = document.createElement('h3');
    h.className = 'q-preview-h';
    h.textContent = '解题提示';
    body.append(h);

    const levels = [
      ['1 · 观察', hints.l1],
      ['2 · 思路', hints.l2],
      ['3 · 关键', hints.l3],
    ];

    for (const [label, val] of levels) {
      /* 提示可能是 { python, c, cpp }，预览里只取 python 那份做代表 */
      const text = val && typeof val === 'object' ? (val.python || val.c || val.cpp || '') : val;
      if (!text) continue;

      const row = document.createElement('div');
      row.className = 'q-preview-hint';

      const tag = document.createElement('span');
      tag.className = 'q-preview-tag';
      tag.textContent = label;

      const pre = document.createElement('pre');
      pre.className = 'q-preview-text';
      /* 提示正文里同样有 **加粗** 和 `代码`，走同一套行内渲染 */
      richTextInto(pre, String(text));

      row.append(tag, pre);
      body.append(row);
    }
  } else if (q.hint) {
    section('解题提示', q.hint);
  }
}

function bindBank() {
  for (const [id,label,,path] of quickFilters) {
    const b = tinyBtn('', () => {
      if (!id) return $('qReset').click();
      bank.quick = bank.quick === id ? '' : id;
      renderBank(true);
    }, 'bank-metric');
    b.dataset.quick = id;
    b.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path/></svg><span></span><strong>0</strong>';
    b.querySelector('path').setAttribute('d',path);
    b.querySelector('span').textContent = label;
    $('bankMetrics').append(b);
  }
  $('bankImport').onclick = () => showView('import');
  $('bankExport').onclick = () => {
    const rows = [['题目代号','原题号','标题','专题','题型','难度','分值','测试点','通过率','提交次数','引用次数','状态'],
      ...bank.matches.map(q => [questionCode(q.id),q.id,q.title,q.chapter,q.questionType,difficultyLabel(q),q.score,q.testCount,
        q.passRate == null ? '' : q.passRate+'%',q.attempts,q.refs.length,q.published === false?'未发布':'已发布'])];
    const csv = rows.map(row => row.map(v => analyticsCsvCell(/^\s*[=+@-]/.test(v) ? "'"+v : v)).join(',')).join('\r\n');
    downloadText('题库清单.csv',csv,'text/csv;charset=utf-8');
  };
  const layout = mode => {
    $('questionBank').dataset.layout = mode;
    $('bankCards').setAttribute('aria-pressed',mode === 'cards');
    $('bankList').setAttribute('aria-pressed',mode === 'list');
  };
  $('bankCards').onclick = () => layout('cards');
  $('bankList').onclick = () => layout('list');
  const groupToggle = $('bankTopicsToggle');
  if (groupToggle) {
    groupToggle.onclick = () => {
      const sections = [...$('bankTopics').querySelectorAll('.bank-topic-group')];
      const set = bankOpenSet();
      const allOpen = sections.length > 0 && sections.every(section => set.has(section.dataset.group));
      if (allOpen) set.clear();
      else for (const section of sections) set.add(section.dataset.group);
      syncBankGroupUi();
    };
  }
  $('qFilter').oninput = () => renderBank(true);
  for (const id of ['qTopic','qLevel','qState','qSort','bankSelected','bankSize']) {
    $(id).onchange = () => {
      if (id === 'qTopic' && !$(id).value) bank.domain = '';
      renderBank(true);
    };
  }
  $('qReset').onclick = () => {
    for (const id of ['qFilter','qTopic','qLevel','qState','qSort']) $(id).value = '';
    $('bankSelected').checked = false;
    bank.quick = '';
    bank.domain = '';
    renderBank(true);
  };
  function jump(page) {
    bank.page = page;
    renderBank();
    $('bankTitle').scrollIntoView({block:'start'});
  }
  $('bankPage').onchange = e => jump(Number(e.target.value));
  $('bankPrev').onclick = () => jump(bank.page - 1);
  $('bankNext').onclick = () => jump(bank.page + 1);
  $('bankPageCheck').onchange = e => {
    for (const q of bank.visible) bulkState.q[e.target.checked ? 'add' : 'delete'](q.id);
    renderBank();
  };
  $('bankSelect').onclick = () => {
    for (const q of bank.matches) bulkState.q.add(q.id);
    renderBank();
  };
  $('bankEdit').onclick = () => editFromBank(bank.preview);
  function step(delta) {
    const i = bank.matches.findIndex(q => q.id === bank.preview);
    if (i >= 0 && bank.matches[i+delta]) previewQuestion(bank.matches[i+delta].id);
  }
  $('bankEarlier').onclick = () => step(-1);
  $('bankLater').onclick = () => step(1);
  document.addEventListener('keydown', e => {
    if ($('qPreview').hidden || currentView() !== 'questions') return;
    if (e.key === 'Escape') $('qPreviewClose').click();
    if (e.key === 'ArrowLeft') step(-1);
    if (e.key === 'ArrowRight') step(1);
  });
}
// The question bank filters data before building the visible controls.
const bank = { all: [], matches: [], page: 1, visible: [], quick: '', busy: new Set(), preview: null, request: 0, domain: '', groups: [], groupByTopic: new Map() };
const quickFilters = [
  ['', '全部题目', () => true, 'M3 5l9-4 9 4-9 4z M3 11l9 4 9-4 M3 17l9 4 9-4'],
  ['hard', '难度 ≥ 90%', q => q.difficulty >= 90, 'M2 19L10 5l4 7 3-4 6 11z M7 11l3 2 3-2'],
  ['low', '通过率 < 30%', q => q.passRate != null && q.passRate < 30, 'M3 4v16h18 M6 7l5 5 4-3 6 7 M16 16h5v-5'],
  ['fresh', '暂无提交', q => !q.attempts, 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 7v5l4 2'],
];

function updateBankCatalog() {
  const meta = new Map();
  for (const q of bank.all) {
    if (!q.topic) continue;
    if (!meta.has(q.topic)) meta.set(q.topic, { key: q.topic, name: q.chapter || q.topic, count: 0 });
    meta.get(q.topic).count++;
  }
  const topics = [...meta.values()];
  const groups = groupTopics(topics);
  const groupByTopic = new Map();
  for (const group of groups) for (const topic of group.topics) groupByTopic.set(topic.key, group);
  bank.groupByTopic = groupByTopic;
  bank.groups = groups;
  const signature = JSON.stringify([topics, groups.map(group => group.id)]);
  if (bank.signature !== signature) {
    bank.signature = signature;
    if (!bankOpenGroups) bankOpenGroups = new Set(groups.slice(0, 1).map(group => group.id));
    const sel = $('qTopic'), old = sel.value;
    sel.replaceChildren();
    sel.add(new Option('全部专题', ''));
    $('bankTopics').replaceChildren();

    const allBtn = tinyBtn('全部专题', () => { sel.value = ''; bank.domain = ''; renderBank(true); }, 'bank-topic bank-topic-all');
    allBtn.dataset.topic = '';
    const allBadge = document.createElement('span');
    allBadge.textContent = bank.all.length;
    allBtn.append(allBadge);
    $('bankTopics').append(allBtn);

    for (const group of groups) {
      const optgroup = document.createElement('optgroup');
      optgroup.label = group.name;
      const section = document.createElement('section');
      section.className = 'bank-topic-group';
      section.dataset.group = group.id;

      const head = document.createElement('button');
      head.type = 'button';
      head.className = 'bank-group-head';
      head.dataset.group = group.id;
      head.title = group.desc || '';
      const chevron = document.createElement('span');
      chevron.className = 'bg-chevron';
      chevron.setAttribute('aria-hidden', 'true');
      const icon = document.createElement('span');
      icon.className = 'bg-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = group.icon || '';
      const name = document.createElement('span');
      name.className = 'bg-name';
      name.textContent = group.name;
      const count = document.createElement('span');
      count.className = 'bg-count';
      count.textContent = group.topics.length;
      count.title = group.topics.length + ' 个专题';
      head.append(chevron, icon, name, count);
      head.onclick = () => {
        const set = bankOpenSet();
        if (set.has(group.id)) set.delete(group.id); else set.add(group.id);
        syncBankGroupUi();
      };

      const body = document.createElement('div');
      body.className = 'bank-group-items';
      for (const topic of group.topics) {
        optgroup.append(new Option(topic.name, topic.key));
        const b = tinyBtn(topic.name, () => { sel.value = topic.key; renderBank(true); }, 'bank-topic');
        b.dataset.topic = topic.key;
        const badge = document.createElement('span');
        badge.textContent = topic.count;
        b.append(badge);
        body.append(b);
      }
      section.append(head, body);
      $('bankTopics').append(section);
      sel.append(optgroup);
    }
    $('bankTopicCount').textContent = topics.length;
    // 领域筛选标签（领域 → 专题 → 题目 的第一层）
    const domainHost = $('bankDomains');
    if (domainHost) {
      domainHost.replaceChildren();
      const makeDomain = (id, icon, name, count) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'bank-domain';
        chip.dataset.domain = id;
        chip.setAttribute('aria-pressed', 'false');
        const iconSpan = document.createElement('span');
        iconSpan.className = 'bd-icon';
        iconSpan.setAttribute('aria-hidden', 'true');
        iconSpan.textContent = icon || '';
        const nameSpan = document.createElement('span');
        nameSpan.className = 'bd-name';
        nameSpan.textContent = name;
        const countSpan = document.createElement('span');
        countSpan.className = 'bd-count';
        countSpan.textContent = count;
        chip.append(iconSpan, nameSpan, countSpan);
        chip.onclick = () => selectBankDomain(id);
        domainHost.append(chip);
      };
      makeDomain('', '🗂️', '全部领域', bank.all.length);
      for (const group of groups) {
        makeDomain(group.id, group.icon || '', group.name, group.topics.reduce((sum, topic) => sum + topic.count, 0));
      }
    }
    syncBankGroupUi();
    const keep = old && [...sel.options].some(option => option.value === old) ? old : '';
    sel.value = keep;
  }
  $('bankTotal').textContent = topics.length + ' 个专题';
  for (const [i, [, , test]] of quickFilters.entries()) {
    $('bankMetrics').children[i].querySelector('strong').textContent = bank.all.filter(test).length;
  }
}

/** 专题分组的展开/收起状态（会话内保留；初始展开第一个领域）。 */
let bankOpenGroups = null;
function bankOpenSet() {
  if (!bankOpenGroups) bankOpenGroups = new Set();
  return bankOpenGroups;
}
function syncBankGroupUi() {
  const set = bankOpenSet();
  const sections = [...$('bankTopics').querySelectorAll('.bank-topic-group')];
  const allOpen = sections.length > 0 && sections.every(section => set.has(section.dataset.group));
  for (const section of sections) {
    const open = set.has(section.dataset.group);
    const head = section.querySelector('.bank-group-head');
    const body = section.querySelector('.bank-group-items');
    if (head) head.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (body) body.hidden = !open;
  }
  const toggle = $('bankTopicsToggle');
  if (toggle) toggle.textContent = allOpen ? '收起全部' : '展开全部';
}
function ensureBankGroupOpen(topicKey) {
  const group = groupOfTopic(topicKey);
  if (!group) return;
  if (!bankOpenSet().has(group.id)) {
    bankOpenSet().add(group.id);
    syncBankGroupUi();
  }
}

/** 切换领域筛选：清掉已选专题，只展开并显示该领域。 */
function selectBankDomain(id) {
  bank.domain = id || '';
  if (id) bankOpenSet().add(id);
  $('qTopic').value = '';
  syncBankGroupUi();
  renderBank(true);
}

/** 同步领域标签选中态与侧栏可见分组（未选领域时显示全部领域）。 */
function syncBankDomains() {
  const host = $('bankDomains');
  if (host) {
    for (const chip of host.querySelectorAll('.bank-domain')) {
      chip.setAttribute('aria-pressed', chip.dataset.domain === bank.domain ? 'true' : 'false');
    }
  }
  if (bank.domain && !bankOpenSet().has(bank.domain)) {
    bankOpenSet().add(bank.domain);
    syncBankGroupUi();
  }
  for (const section of $('bankTopics').querySelectorAll('.bank-topic-group')) {
    section.hidden = !!bank.domain && section.dataset.group !== bank.domain;
  }
}

function syncBankChecks() {
  const chosen = bulkState.q;
  const n = bank.visible.filter(q => chosen.has(q.id)).length;
  for (const box of [$('bankPageCheck'), $('qTable').querySelector('thead input')]) {
    if (!box) continue;
    box.checked = n > 0 && n === bank.visible.length;
    box.indeterminate = n > 0 && n < bank.visible.length;
    box.disabled = !bank.visible.length;
  }
  $('qBulkCount').textContent = '已选 ' + chosen.size + ' 题' + (chosen.size > n ? '（本页外 ' + (chosen.size - n) + '）' : '');
  $('bankSelect').disabled = !bank.matches.length || bank.matches.every(q => chosen.has(q.id));
}

function renderBank(reset = false) {
  if (reset) bank.page = 1;
  const topic = $('qTopic').value, level = $('qLevel').value, state = $('qState').value;
  const query = $('qFilter').value;
  const test = quickFilters.find(([id]) => id === bank.quick)[2];
  const sortMode = $('qSort').value;
  // 选中具体专题时，领域筛选自动跟随该专题所属领域
  if (topic) {
    const topicGroup = bank.groupByTopic?.get(topic) || groupOfTopic(topic);
    if (topicGroup) bank.domain = topicGroup.id;
  }
  const sorted = bank.all.filter(q => {
    if (!test(q) || (topic && topic !== q.topic)) return false;
    if (bank.domain) {
      const group = bank.groupByTopic?.get(q.topic) || groupOfTopic(q.topic);
      if (!group || group.id !== bank.domain) return false;
    }
    if ($('bankSelected').checked && !bulkState.q.has(q.id)) return false;
    if (level === '90') { if (!(q.difficulty >= 90)) return false; }
    else if (level === '中等偏难') { if (!(q.difficulty >= 60 && q.difficulty <= 70)) return false; }
    else if (level && q.level !== level) return false;
    if (state && (state === 'off') !== (q.published === false)) return false;
    return matchesQuestion(q, query);
  });
  if (sortMode.startsWith('difficulty-')) {
    sorted.sort((a,b) => (sortMode.endsWith('asc') ? 1 : -1) * (a.difficulty - b.difficulty));
  } else if (sortMode === 'refs') sorted.sort((a,b) => b.refs.length - a.refs.length);
  else if (sortMode.startsWith('rate-')) {
    sorted.sort((a,b) => {
      if (a.passRate == null || b.passRate == null) return Number(a.passRate == null) - Number(b.passRate == null);
      return (a.passRate - b.passRate) * (sortMode.endsWith('asc') ? 1 : -1) || b.attempts - a.attempts;
    });
  } else if (sortMode === 'attempts-desc') sorted.sort((a,b) => b.attempts - a.attempts);
  else if (sortMode === 'id') sorted.sort((a,b) => questionCode(a.id).localeCompare(questionCode(b.id), 'en', { numeric: true }));

  bank.matches = sorted;
  const size = Number($('bankSize').value) || sorted.length || 1;
  const pages = Math.max(1, Math.ceil(sorted.length / size));
  bank.page = Math.max(1, Math.min(bank.page, pages));
  const start = (bank.page - 1) * size;
  bank.visible = sorted.slice(start, start + size);
  const domainName = bank.domain ? (bank.groups || []).find(group => group.id === bank.domain)?.name || '' : '';
  $('bankTitle').textContent = topic
    ? ($('qTopic').selectedOptions[0]?.textContent || '全部专题')
    : (domainName ? domainName + ' · 全部专题' : '全部专题');
  $('qCount').textContent = sorted.length + ' / ' + bank.all.length + ' 题';
  $('bankExport').disabled = !sorted.length;
  for (const b of $('bankTopics').querySelectorAll('.bank-topic')) b.setAttribute('aria-pressed', b.dataset.topic === topic);
  if (topic) ensureBankGroupOpen(topic);
  syncBankDomains();
  for (const b of $('bankMetrics').children) b.setAttribute('aria-pressed', b.dataset.quick === bank.quick);
  const picker = $('bankPage');
  picker.replaceChildren();
  for (let i=1;i<=pages;i++) picker.add(new Option('第 ' + i + ' / ' + pages + ' 页', i));
  picker.value = bank.page;
  picker.parentElement.hidden = pages === 1;
  $('bankPrev').disabled = bank.page === 1;
  $('bankNext').disabled = bank.page === pages;
  const rowIds = () => bank.visible.map(q => q.id);
  const target = $('qTable');
  const focus = target.contains(document.activeElement) ? document.activeElement : null;
  const focusId = focus?.closest('tr')?.querySelector('input')?.__uid;
  const header = bulkHeader('q', rowIds);
  header.setAttribute('aria-label', '全选本页');
  renderTable(target, [header, '题号','标题','专题','难度','分值','测试点','通过率','引用','操作','状态'], bank.visible.map(bankRow));
  if (!sorted.length) {
    target.firstElementChild.textContent = '没有符合条件的题目';
    target.firstElementChild.append(tinyBtn('清除筛选', () => $('qReset').click(), 'btn small'));
  }
  if (focusId) {
    const row = [...target.querySelectorAll('tbody tr')].find(tr => tr.querySelector('input').__uid === focusId);
    row?.querySelector('.' + focus.classList[0])?.focus({ preventScroll: true });
  }
  refreshBulkBar('q');
}

async function loadQuestions() {
  const request = ++bank.request;
  const data = await api.adminQuestions();
  if (request !== bank.request) return;
  bank.all = data.questions;
  const ids = new Set(bank.all.map(q => q.id));
  for (const id of bulkState.q) if (!ids.has(id)) bulkState.q.delete(id);
  updateBankCatalog();
  renderBank();
}

async function editFromBank(id) {
  const picker = $('editPick');
  const q = bank.all.find(item => item.id === id);
  if (!q) return;
  const dirty = hasEditorChanges();
  if (dirty && picker.value !== id && !confirm('编辑器中有未保存的修改，确定放弃并切换题目？')) return;
  if (![...picker.options].some(o => o.value === id)) picker.add(new Option(questionCode(id) + ' · ' + q.title, id));
  $('qPreview').hidden = true;
  bank.preview = null;
  const initial = !loadedViews.has('edit');
  if (initial) picker.value = id;
  showView('edit');
  if (!initial && (picker.value !== id || !dirty)) {
    picker.value = id;
    try { await loadIntoForm(id); } catch (e) { say(e.message, 'bad'); }
  }
}

function bankRow(q) {

    // 用 let：连点两次要能正确取反，const 会让闭包一直读到初始值
    let published = q.published !== false;

    const toggle = document.createElement('button');
    toggle.type = 'button';

    const paint = () => {
      toggle.className = 'tag ' + (published ? 'tag-ok' : 'tag-warn');
      toggle.textContent = published ? '已发布' : '未发布';
      toggle.title = published ? '点击下架（学生看不到也判不了）' : '点击发布';
    };
    paint();

    toggle.addEventListener('click', async () => {
      const next = !published;
      if (bank.busy.has(q.id)) return;
      if (!next && q.refs.length && !confirm('此题有 ' + q.refs.length + ' 项引用，确定下架？')) return;
      bank.busy.add(q.id);
      toggle.disabled = true;
      // 先给出反馈，网络往返期间也不会像「没点上」
      toggle.textContent = next ? '正在验收' : '正在下架';
      try {
        if (next) {
          await runValidation(await api.adminValidateQuestion(q.id, { save: true, patch: { published: true } }));
        } else {
          await api.adminSaveQuestion(q.id, { published: false });
        }
        published = q.published = next;
        const latest = bank.all.find(item => item.id === q.id);
        if (latest) latest.published = next;
        bank.request++;
        updateBankCatalog();
        paint();
        say(`${questionCode(q.id)} 已${next ? '发布' : '下架'}`, 'ok');
      } catch (err) {
        toggle.textContent = published ? '已发布' : '未发布';   // 回滚显示
        say(`切换 ${questionCode(q.id)} 失败：` + (err.message || err), 'bad');
      } finally {
        bank.busy.delete(q.id);
        toggle.disabled = false;
        if ($('qState').value || !toggle.isConnected) renderBank();
      }
    });

    /*
     * 通过率。
     *
     * 「哪道题太难」是老师真会问的问题，而没有数据时只能靠感觉 ——
     * 感觉往往不准：看着绕的题可能全班都会，看着简单的题可能卡住一半人。
     *
     * 没人做过时显示「—」而不是 0% —— 0% 会被误读成「没人做对」。
     */
    const rate = document.createElement('span');
    rate.className = 'q-rate';
    if (q.passRate === null || q.passRate === undefined) {
      rate.textContent = '—';
      rate.classList.add('is-empty');
      rate.title = '还没有人提交过';
    } else {
      rate.textContent = `${q.passRate}%`;
      /* 三档上色：<30% 偏难、>85% 偏简单，中间是不需要特别关注的 */
      if (q.passRate < 30) rate.classList.add('is-hard');
      else if (q.passRate >= 85) rate.classList.add('is-easy');
      rate.title = `${q.solved} / ${q.attempts} 次提交通过 · ${q.attempts} 次尝试`;
    }

    /*
     * 引用计数。
     *
     * 下架或删题之前要知道会影响谁 —— 在作业里「不下发就完了」不成立：
     * 已经把作业布置下去了，学生看到的是「作业里少了一题」。
     */
    const refs = Array.isArray(q.refs) ? q.refs : [];
    const refCell = document.createElement('span');
    refCell.className = 'q-refs';
    if (refs.length) {
      refCell.textContent = String(refs.length);
      refCell.classList.add('has-refs');
      refCell.title = refs.map(r => `${r.kind === 'exam' ? '考试' : '作业'}：${r.name}`).join('\n');
    } else {
      refCell.textContent = '—';
      refCell.classList.add('is-empty');
      refCell.title = '没有被作业或考试引用';
    }

    /*
     * 标题做成可点：点开预览。
     *
     * 190 道题，光看「标题 + 专题 + 难度」判断不了内容对不对 ——
     * 想确认某道题写的是什么，以前只能点「编辑」进表单再退出来。
     */
    const titleCell = document.createElement('button');
    titleCell.type = 'button';
    titleCell.className = 'q-title-btn';
    titleCell.textContent = q.title;
    titleCell.title = '点击预览题目内容';
    titleCell.addEventListener('click', () => previewQuestion(q.id).catch(() => null));

    const level = document.createElement('span');
    level.className = 'bank-level';
    level.dataset.level = q.level;
    markDifficulty(level, q);
    level.style.setProperty('--value', (q.difficulty || 0) + '%');
    const check = bulkCell('q', q.id);
    check.setAttribute('aria-label', '选择 ' + q.title);
    const edit = tinyBtn('编辑', () => editFromBank(q.id), 'bank-edit');
    edit.setAttribute('aria-label', '编辑 ' + q.title);
    toggle.disabled = bank.busy.has(q.id);
    return [check,questionCode(q.id),titleCell,q.chapter || q.topic,level,q.score,q.testCount,rate,refCell,edit,toggle];
}

let editorDirty = false;
let editingQuestion = '';
/* 载入编辑器时的题目指纹：保存时带回，服务端不一致说明他人已改过 → 409 */
let editingRevision = '';
function hasEditorChanges() {
  return editorDirty || $('editReference').value !== (reference?.code || '');
}
let reference = null;

async function runValidation(job, status) {
  const result = await api.waitForJudgeJob(job, progress => {
    const phase = progress.phase === 'rejudge' ? '正在重判' : '正在验收';
    const label = progress.label ? ' · ' + progress.label : '';
    if (status) status.textContent = phase + ' ' + progress.done + '/' + progress.total + label;
  });
  if (!result.ok) {
    const failed = (result.validation?.checks || result.checks || []).filter(check => !check.ok);
    const summary = failed.slice(0, 4).map(check =>
      [check.questionId, check.language, check.error].filter(Boolean).join(' · ')).join('；');
    throw new Error(summary + (failed.length > 4 ? '；另有 ' + (failed.length - 4) + ' 项失败' : ''));
  }
  return result;
}

async function loadReference() {
  const id = $('editPick').value;
  if (!id) return;
  const language = $('editReferenceLanguage').value;
  const button = $('editReferenceSave');
  const current = () => $('editPick').value === id && $('editReferenceLanguage').value === language;
  reference = null;
  $('editReference').value = '';
  button.disabled = true;
  let payload;
  try {
    payload = await api.adminGetSolution(id);
  } catch (error) {
    if (error.status !== 404) throw error;
  }
  if (!current()) return;
  reference = payload?.solution?.[language] || null;
  $('editReference').value = reference?.code || '';
  button.disabled = false;
}

async function saveReference() {
  const id = $('editPick').value;
  if (!id || id !== editingQuestion) return;
  const status = $('editStatus');
  const button = $('editReferenceSave');
  status.hidden = false;
  button.disabled = true;
  try {
    await api.adminSaveSolution(id, {
      language: $('editReferenceLanguage').value,
      code: $('editReference').value,
      complexity: reference?.complexity || '',
      idea: reference?.idea || '',
    });
    status.className = 'status ok';
    status.textContent = '参考解已保存，可以运行验收';
  } catch (error) {
    status.className = 'status bad';
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

async function validateSavedQuestion() {
  const id = $('editPick').value;
  if (!id) return;
  const status = $('editStatus');
  const button = $('editValidate');
  status.hidden = false;
  status.className = 'status busy';
  status.textContent = '正在验收已保存版本…';
  button.disabled = true;
  try {
    const result = await runValidation(await api.adminValidateQuestion(id, {
      language: $('editReferenceLanguage').value,
    }), status);
    status.className = 'status ok';
    const check = result.checks[0];
    status.textContent = '公开样例及 ' + check.tests + ' 个判题用例全部通过'
      + (Number.isInteger(check.distinctInputs) ? ` · ${check.distinctInputs} 组独立输入` : '')
      + (check.duplicateInputs ? ` · ${check.duplicateInputs} 组重复输入（含公开样例）` : '');
  } catch (error) {
    status.className = 'status bad';
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

async function initEditor() {
  const data = await api.adminQuestions();
  const sel = $('editPick');
  const selected = sel.value;
  sel.replaceChildren();
  for (const q of data.questions) {
    const opt = document.createElement('option');
    opt.value = q.id;
    opt.textContent = `${questionCode(q.id)} · ${q.title}`;
    sel.append(opt);
  }
  if (data.questions.some(q => q.id === selected)) sel.value = selected;
  if (data.questions.length) await loadIntoForm(sel.value);
}

async function loadIntoForm(id) {
  const q = await api.getQuestion(id);
  if ($('editPick').value !== id) return;
  editingQuestion = id;
  editingRevision = q.revision || '';
  editorDirty = false;
  $('editTitle').value = q.title || '';
  $('editScore').value = q.score ?? '';
  $('editDifficulty').value = q.difficulty ?? '';
  $('editTimeLimit').value = q.timeLimitMs ?? 800;
  $('editPythonTimeLimit').value = q.pythonTimeLimitMs ?? 900;
  $('editMemoryLimit').value = q.memoryLimitMb ?? 32;
  $('editPythonMemoryLimit').value = q.pythonMemoryLimitMb ?? 48;
  const parts = statementParts(q.description);
  $('editType').value = parts.type;
  $('editDesc').value = parts.body;
  $('editModel').value = parts.model;
  $('editExplanation').value = parts.explanation;
  $('editInputFormat').value = q.inputFormat || '';
  $('editOutputFormat').value = q.outputFormat || '';
  $('editLimits').value = q.limits || '';
  originalDescription = { text: q.description, fields: descriptionFields() };
  $('editSampleInput').value = q.sampleInput ?? '';
  $('editSampleOutput').value = q.sampleOutput ?? '';
  $('editTests').value = JSON.stringify(q.tests || [], null, 2);
  // 缺省视为已发布：旧题库里没有这个字段
  $('editPublished').checked = q.published !== false;
  $('editStatus').hidden = true;
  renderProof();
  updateEdit(true);
  await loadReference();
}

// Store optional fields in the existing Markdown format so exports remain compatible.
let originalDescription;
function descriptionFields() {
  return ['editType','editDesc','editModel','editExplanation'].map(id => $(id).value);
}

function readStatement() {
  const fields = descriptionFields();
  const [type,body,model,example] = fields;
  const unchanged = originalDescription && fields.every((v,i) => v === originalDescription.fields[i]);
  const description = unchanged ? originalDescription.text : [
    type.trim() && '**题型**：' + type.trim(), body,
    model && '**建模要求**：' + model, example && '**样例说明**：' + example,
  ].filter(Boolean).join('\n\n');
  return {
    description,
    inputFormat: $('editInputFormat').value,
    outputFormat: $('editOutputFormat').value,
    limits: $('editLimits').value,
    sampleInput: $('editSampleInput').value,
    sampleOutput: $('editSampleOutput').value,
  };
}

function renderProof() {
  if (!$('editProof').open) return;
  $('proofTitle').textContent = $('editPick').value + ' · ' + $('editTitle').value;
  renderStatement($('proofBody'), readStatement());
}

async function saveEdit() {
  const id = $('editPick').value;
  if (!id || id !== editingQuestion) return;
  const status = $('editStatus');
  const btn = $('editSave');
  btn.disabled = true;
  status.hidden = false;
  status.className = 'status busy';
  status.textContent = '正在保存…';
  try {
    let tests;
    try { tests = JSON.parse($('editTests').value); } catch { throw new Error('判题用例必须是有效的 JSON 数组'); }
    const patch = {
      title: $('editTitle').value,
      score: Number($('editScore').value),
      difficulty: Number($('editDifficulty').value),
      timeLimitMs: Number($('editTimeLimit').value),
      pythonTimeLimitMs: Number($('editPythonTimeLimit').value),
      memoryLimitMb: Number($('editMemoryLimit').value),
      pythonMemoryLimitMb: Number($('editPythonMemoryLimit').value),
      ...readStatement(),
      tests,
      published: $('editPublished').checked,
    };
    if (!patch.title.trim() || !$('editDesc').value.trim()) throw new Error('请填写题目标题和题目描述');
    if (!$('editScore').value || !$('editScore').checkValidity() || !$('editDifficulty').checkValidity()) {
      throw new Error('分值须为 1 至 1000 的整数，难度须为 1 至 100 的整数');
    }
    if (!$('editTimeLimit').value || !$('editTimeLimit').checkValidity()
      || !$('editPythonTimeLimit').value || !$('editPythonTimeLimit').checkValidity()
      || !$('editMemoryLimit').value || !$('editMemoryLimit').checkValidity()
      || !$('editPythonMemoryLimit').value || !$('editPythonMemoryLimit').checkValidity()) {
      throw new Error('单点时限须为 200～5000 的整数，内存限制须为 16～512 的整数');
    }
    const saved = patch.published
      ? await runValidation(await api.adminValidateQuestion(id, {
        save: true, patch, ...(editingRevision ? { expectedVersion: editingRevision } : {}),
      }), status)
      : await api.adminSaveQuestion(id, editingRevision ? { ...patch, expectedVersion: editingRevision } : patch);
    status.className = 'status ok';
    status.textContent = '已保存：' + (saved.applied || []).join('、');
    /* 保存成功后刷新题目指纹，连续保存同一题时不会被自己的上一次写入误判冲突 */
    try {
      const fresh = await api.getQuestion(id);
      if (fresh?.revision) editingRevision = fresh.revision;
    } catch { /* 取不到新指纹时保留旧值，下次保存会提示重新载入 */ }
    const option = [...$('editPick').options].find(item => item.value === id);
    if (option) option.textContent = questionCode(id) + ' · ' + patch.title;
    if ($('editPick').value === id) editorDirty = false;
    await loadOverview();
    await loadQuestions();
  } catch (err) {
    status.className = 'status bad';
    status.textContent = err.status === 409
      ? '保存失败：' + (err.message || '题目已被他人修改') + '（请点击「重新载入」后重试）'
      : '保存失败：' + (err.message || err);
  } finally {
    btn.disabled = false;
  }
}

/* ---------------- 发布考试 ---------------- */

/**
 * 题目分组：专题 → { name, items[] }。
 * 发布表单按专题收起，专题内可逐题勾选。
 */
let topicGroups = new Map();

/** `datetime-local` 需要本地时区的 `YYYY-MM-DDTHH:mm`，不能用 toISOString（那是 UTC）。 */
function toLocalInput(date) {
  const p = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`
    + `T${p(date.getHours())}:${p(date.getMinutes())}`;
}

let scopeBuiltFor = '';
async function syncPublishScope() {
  const data = await api.adminQuestions();
  // 题目改名、调分、改变发布状态时也同步，提交统计的变化不重建表单。
  const signature = JSON.stringify(data.questions.map(q =>
    [q.id,q.topic,q.chapter,q.title,q.questionType,q.difficulty,q.level,q.score,q.published]));
  if (signature === scopeBuiltFor) return;

  /* 记下已勾选的题，重建后恢复 */
  const checked = new Set(
    [...document.querySelectorAll('#newExamScope input.q-cb:checked')]
      .map(cb => cb.value),
  );

  await initPublishForm(data);
  scopeBuiltFor = signature;

  for (const cb of document.querySelectorAll('#newExamScope input.q-cb')) {
    cb.checked = checked.has(cb.value);
  }

  /* 勾选变了要同步「已选 N 题」和专题全选框的状态 */
  syncTopicHeads();
  updateScopeInfo();
}

/**
 * 填充「应考人」勾选列表。
 *
 * 只列学生：管理员是监考方，不参加考试
 * （服务端那边管理员本来就不受考试模式约束）。
 *
 * 幂等：syncPublishScope 会重新调 initPublishForm，
 * 每次都重建的话老师刚勾好的人会被清掉。
 */
let peopleLoaded = false;

async function loadExamPeople() {
  const box = $('newExamPeople');
  if (!box || peopleLoaded) return;

  let list = [];
  try {
    const users = await api.adminUsers();
    list = (Array.isArray(users) ? users : []).filter(u => u.role !== 'admin');
  } catch { return; }

  if (!list.length) {
    const empty = document.createElement('p');
    empty.className = 'note';
    empty.textContent = '还没有学生账号';
    box.append(empty);
    peopleLoaded = true;
    return;
  }

  for (const u of list) {
    const row = document.createElement('label');
    row.className = 'people-row';

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'people-cb';
    cb.value = u.id;

    const name = document.createElement('span');
    name.className = 'people-name';

    /*
     * 账号（昵称）。
     *
     * 只显示昵称的话，同名的两个人分不清；只显示账号的话，
     * 老师对不上是谁。两者都给，用括号区分主次。
     *
     * 昵称等于账号时（老数据回填的就是用户名）只写一遍，
     * 免得出现「zhangsan（zhangsan）」。
     */
    const nick = u.nickname || u.username;
    name.textContent = nick === u.username ? u.username : `${u.username}（${nick}）`;
    name.title = `账号 ${u.username} · 昵称 ${nick}`;

    row.append(cb, name);
    box.append(row);
  }

  peopleLoaded = true;
}

/** 当前勾选的应考人 id；空数组表示「不指定」。 */
function pickedParticipants() {
  return [...document.querySelectorAll('#newExamPeople input.people-cb:checked')]
    .map(cb => cb.value);
}

/* ---------------- 考试按班级快速选人 ---------------- */

/** 当前「按班级」勾了哪些班（用于发布时带上 classIds）。 */
let examClassIds = new Set();

/**
 * 渲染班级 chips。
 *
 * 每个 chip 是一个按钮：点一下把该班所有学生勾进下面的名单，
 * 再点一下取消。chips 是「快捷操作」，最终名单仍是下面那排 checkbox ——
 * 点完还可以逐个调整（比如把请假的人取消掉）。
 */
async function loadExamClasses() {
  const box = $('newExamClasses');
  if (!box) return;

  let list = [];
  try {
    list = await api.adminClasses();
  } catch { return; }

  box.replaceChildren();

  if (!Array.isArray(list) || !list.length) {
    const p = document.createElement('p');
    p.className = 'note';
    p.textContent = '还没有班级，先去「班级」页建一个';
    box.append(p);
    return;
  }

  for (const c of list) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'exam-class-chip';
    chip.dataset.classId = c.id;
    chip.textContent = `${c.name}（${c.memberCount} 人）`;

    /* 已有勾选状态就恢复（改名/回编辑考试时表单可能重画） */
    if (examClassIds.has(c.id)) chip.classList.add('is-on');

    chip.addEventListener('click', () => {
      const on = !examClassIds.has(c.id);
      const memberIds = new Set((c.members || []).map(m => m.id));

      if (on) examClassIds.add(c.id);
      else examClassIds.delete(c.id);
      chip.classList.toggle('is-on', on);

      /* 把该班学生的勾选状态同步到下面的名单 */
      for (const cb of document.querySelectorAll('#newExamPeople input.people-cb')) {
        if (memberIds.has(cb.value)) cb.checked = on;
      }

      syncExamPeopleInfo();
    });

    box.append(chip);
  }
}

/**
 * 更新「应考人」那行的提示文字。
 *
 * 原来只在「勾了谁」时改，这里要覆盖「按班级勾了」的情况，
 * 让老师随时知道当前选中范围。
 */
function syncExamPeopleInfo() {
  updatePaper();
  const info = $('newExamPeopleInfo');
  if (!info) return;

  const n = pickedParticipants().length;
  const cls = examClassIds.size;

  if (!n && !cls) {
    info.textContent = '不勾选表示不指定，所有学生都能参加';
  } else {
    const parts = [];
    if (cls) parts.push(`${cls} 个班`);
    if (n) parts.push(`${n} 人`);
    info.textContent = `已选 ${parts.join(' · ')}`;
  }
}

async function initPublishForm(data) {
  await Promise.all([loadExamPeople(), loadExamClasses()]);

  topicGroups = new Map();
  for (const q of data.questions) {
    if (!topicGroups.has(q.topic)) {
      topicGroups.set(q.topic, { name: q.chapter || q.topic, items: [] });
    }
    topicGroups.get(q.topic).items.push(q);
  }

  const box = $('newExamScope');
  box.replaceChildren();

  for (const [key, group] of topicGroups) {
    const block = document.createElement('div');
    block.className = 'scope-topic';

    // 专题行：整行可点 = 折叠；勾选框自己拦掉点击 = 只切换全选。
    // 不用 <button> 包名称 —— button 作为 flex item 时会被压成 0 宽，整行文字跟着消失。
    const head = document.createElement('div');
    head.className = 'scope-head';
    head.setAttribute('role', 'button');
    head.tabIndex = 0;
    head.setAttribute('aria-expanded', 'true');
    head.title = '点击折叠 / 展开该专题';

    const topicCb = document.createElement('input');
    topicCb.type = 'checkbox';
    topicCb.className = 'topic-cb';
    topicCb.dataset.topic = key;
    topicCb.title = '全选 / 全不选该专题';

    const name = document.createElement('span');
    name.className = 'scope-name';
    name.textContent = group.name;

    const count = document.createElement('span');
    count.className = 'scope-count';
    count.dataset.topic = key;
    count.textContent = `0/${group.items.length}`;

    const arrow = document.createElement('span');
    arrow.className = 'scope-arrow';
    arrow.textContent = '▾';

    head.append(topicCb, name, count, arrow);

    const list = document.createElement('div');
    list.className = 'scope-questions';
    list.dataset.topic = key;

    const toggleList = () => {
      const willCollapse = !list.hidden;
      list.hidden = willCollapse;
      arrow.textContent = willCollapse ? '▸' : '▾';
      head.setAttribute('aria-expanded', willCollapse ? 'false' : 'true');
      block.classList.toggle('is-collapsed', willCollapse);
    };

    head.addEventListener('click', event => {
      // 点勾选框只切换全选，不折叠
      if (event.target === topicCb) return;
      toggleList();
    });
    head.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      toggleList();
    });

    for (const q of group.items) {
      const item = document.createElement('label');
      item.className = 'q-item';
      item.title = questionCode(q.id) + ' · ' + q.title;
      item.question = q;

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'q-cb';
      cb.value = q.id;
      cb.dataset.topic = key;

      const title = document.createElement('span');
      title.className = 'q-title';
      title.textContent = `${questionCode(q.id)} · ${q.title}`;

      const level = document.createElement('span');
      level.className = 'q-level';
      markDifficulty(level, q);

      const info = document.createElement('span');
      info.className = 'scope-meta';
      info.append(level, ' · ' + q.score + ' 分' + (q.published === false ? ' · 未发布' : ''));
      item.append(cb, title, info);
      list.append(item);
    }

    block.append(head, list);
    box.append(block);
  }

  // 事件委托：勾专题行 = 整组切换；勾单题 = 回头同步专题行的状态
  box.onchange = event => {
    const target = event.target;
    if (target.classList.contains('topic-cb')) {
      const on = target.checked;
      target.closest('.scope-topic').querySelectorAll('.q-item:not([hidden]) .q-cb').forEach(cb => { cb.checked = on; });
    }
    syncTopicHeads();
    updateScopeInfo();
  };

  filterScope();
}

function filterScope() {
  const query = $('scopeSearch').value.trim();
  let count = 0;
  for (const block of $('newExamScope').children) {
    let hits = 0;
    for (const row of block.querySelectorAll('.q-item')) {
      row.hidden = !matchesQuestion(row.question, query);
      if (!row.hidden) hits++;
    }
    block.hidden = !hits;
    count += hits;
    if (hits && query && block.classList.contains('is-collapsed')) block.querySelector('.scope-head').click();
  }
  $('scopeMatches').textContent = (query ? '匹配 ' : '共 ') + count + ' 题';
  $('scopeAllBtn').textContent = query ? '全选匹配项' : '全选';
  $('scopeNoneBtn').textContent = query ? '取消匹配项' : '清空';
  syncTopicHeads();
  updateScopeInfo();
}

/** 单题勾选变化后，专题行要反映「全选 / 部分 / 全不选」。 */
function syncTopicHeads() {
  for (const topicCb of $('newExamScope').querySelectorAll('.topic-cb')) {
    const items = [...topicCb.closest('.scope-topic').querySelectorAll('.q-item:not([hidden]) .q-cb')];
    const checked = items.filter(cb => cb.checked).length;
    topicCb.checked = checked > 0 && checked === items.length;
    // indeterminate 只能通过属性设，HTML 里没有这个 attribute
    topicCb.indeterminate = checked > 0 && checked < items.length;

    // 折叠状态下也要能看出这组选了多少
    const counter = topicCb.closest('.scope-topic').querySelector('.scope-count');
    if (counter) counter.textContent = `${checked}/${items.length}`;
  }
}

function pickedQuestionIds() {
  return [...$('newExamScope').querySelectorAll('.q-cb:checked')].map(cb => cb.value);
}

function updateScopeInfo() {
  updatePaper();
  const ids = pickedQuestionIds();
  const outside = $('newExamScope').querySelectorAll('.q-item[hidden] .q-cb:checked').length;
  let total = 0;
  for (const group of topicGroups.values()) {
    for (const q of group.items) {
      if (ids.includes(q.id)) total += Number(q.score) || 0;
    }
  }
  $('newExamScopeInfo').textContent = ids.length
    ? `已选 ${ids.length} 题 · 满分 ${total}` + (outside ? `（其中 ${outside} 题在搜索结果外）` : '')
    : '未选任何题目时使用全部题目';
}

/** 当前正在编辑的考试 id；为空表示「发布新模式」。 */
let editingExamId = null;
/* 编辑已有考试时载入的 updatedAt，用于提交时做乐观锁校验 */
let editingExamUpdatedAt = null;

function setEditMode(exam) {
  if (!exam) {
    editingExamId = null;
    editingExamUpdatedAt = null;
    $('newExamTitle').value = '模拟考试';
    $('newExamStart').value = '';
    $('newExamDuration').value = '3600000';
    $('newExamLang').value = '';
    $('newExamScope').querySelectorAll('.q-cb').forEach(cb => { cb.checked = false; });
    syncTopicHeads();
    $('publishExamBtn').textContent = '发布考试';
    $('cancelEditBtn').hidden = true;
    updateScopeInfo();
    return;
  }

  editingExamId = exam.id;
  editingExamUpdatedAt = exam.updatedAt ?? null;
  $('newExamTitle').value = exam.title || '';
  $('newExamStart').value = toLocalInput(new Date(exam.startAt));
  $('newExamDuration').value = String(exam.durationMs);
  $('newExamLang').value = exam.language || '';

  // 逐题回填：这场考试里有哪些题就勾哪些，允许只勾某专题的一部分
  const ids = new Set(exam.questionIds || []);
  $('newExamScope').querySelectorAll('.q-cb').forEach(cb => { cb.checked = ids.has(cb.value); });
  syncTopicHeads();

  $('publishExamBtn').textContent = '保存修改';
  $('cancelEditBtn').hidden = false;
  updateScopeInfo();
  window.scrollTo({ top: 0, behavior: 'smooth' });
  $('newExamTitle').focus();
}

async function publishExam() {
  const btn = $('publishExamBtn');
  const status = $('publishStatus');
  const title = $('newExamTitle').value.trim() || '模拟考试';
  const durationMs = Number($('newExamDuration').value);
  const ids = pickedQuestionIds();

  // 开始时间：留空按「立即开始」
  if (!ids.length && $('scopeSearch').value.trim()) {
    status.hidden = false;
    status.className = 'status bad';
    status.textContent = '请先勾选题目，或清空搜索后使用全部题目';
    return;
  }
  const raw = $('newExamStart').value;
  const startAt = raw ? new Date(raw).getTime() : undefined;
  if (Number.isNaN(startAt) || (raw && startAt <= Date.now())) {
    status.hidden = false;
    status.className = 'status bad';
    status.textContent = '请选择未来的开始时间，或留空在验收后立即开考';
    return;
  }

  const isEdit = !!editingExamId;
  btn.disabled = true;
  status.hidden = false;
  status.className = 'status busy';
  status.textContent = isEdit ? '正在保存…' : '正在发布…';

  try {
    const people = pickedParticipants();
    const classIds = [...examClassIds];
    const result = await runValidation(await api.adminValidateAndPublish({
      examId: editingExamId || undefined,
      expectedUpdatedAt: isEdit ? editingExamUpdatedAt : undefined,
      title,
      durationMs,
      questionIds: ids,
      startAt,
      language: $('newExamLang').value,
      participants: people,
      /* 布置给了哪些班 —— 服务端会再展开一遍，这里带上供显示 */
      classIds,
    }), status);
    if (isEdit) {
      status.className = 'status ok';
      status.textContent = '验收通过，已保存修改：' + title;
      setEditMode(null);
    } else {
      const exam = result.exam || result;
      status.className = 'status ok';
      status.textContent = (exam.status === 'active'
        ? `已发布并立即开始：${exam.title}`
        : `已排期：${exam.title}，${new Date(exam.startAt).toLocaleString()} 开始`)
        + (people.length ? ` · 应考 ${people.length} 人` : ' · 未指定应考人');
    }
    liveExam = result.exam?.status === 'active' || liveExam;
  } catch (err) {
    status.className = 'status bad';
    status.textContent = (isEdit ? '保存失败：' : '发布失败：') + (err.message || err);
  } finally {
    btn.disabled = false;
  }
}

/* ---------------- 考试模板与定时发布 ---------------- */

let templateItems = [];
let schedulerView = null;

function setTplStatus(text, cls = 'note') {
  const el = $('tplStatus');
  if (!el) return;
  el.className = cls;
  el.textContent = text || '';
}

function syncTemplateButtons() {
  const has = !!($('tplSelect')?.value);
  if ($('tplApply')) $('tplApply').disabled = !has;
  if ($('tplDelete')) $('tplDelete').disabled = !has;
}

async function loadTemplates() {
  try {
    const data = await api.adminTemplates();
    templateItems = Array.isArray(data.items) ? data.items : [];
  } catch { templateItems = []; }
  const sel = $('tplSelect');
  if (!sel) return;
  const current = sel.value;
  sel.replaceChildren(new Option('不使用模板', ''),
    ...templateItems.map(t => new Option(
      `${t.name}（${(t.questionIds || []).length ? t.questionIds.length + ' 题' : '全部题目'} · ${Math.round((t.durationMs || 0) / 60000)} 分钟）`, t.id)));
  if (templateItems.some(t => t.id === current)) sel.value = current;
  syncTemplateButtons();
}

function applyTemplateToForm(tpl) {
  $('newExamTitle').value = tpl.title || tpl.name || '模拟考试';
  const dur = $('newExamDuration');
  for (const opt of [...dur.options]) if (opt.dataset.custom) opt.remove();
  const ms = Number(tpl.durationMs) || 3600000;
  if (![...dur.options].some(o => Number(o.value) === ms)) {
    const opt = new Option(`${Math.round(ms / 60000)} 分钟`, String(ms));
    opt.dataset.custom = '1';
    dur.append(opt);
  }
  dur.value = String(ms);
  $('newExamLang').value = tpl.language || '';
  const ids = new Set(tpl.questionIds || []);
  $('newExamScope').querySelectorAll('.q-cb').forEach(cb => { cb.checked = ids.has(cb.value); });
  syncTopicHeads();
  updateScopeInfo();
  const people = new Set(tpl.participants || []);
  document.querySelectorAll('#newExamPeople input.people-cb').forEach(cb => { cb.checked = people.has(cb.value); });
  examClassIds = new Set(tpl.classIds || []);
  document.querySelectorAll('#newExamClasses .exam-class-chip').forEach(chip => {
    chip.classList.toggle('is-on', examClassIds.has(chip.dataset.classId));
  });
  syncExamPeopleInfo();
}

async function saveCurrentTemplate() {
  const title = $('newExamTitle').value.trim() || '模拟考试';
  const input = window.prompt('模板名称（同名模板会被覆盖）', title);
  if (input === null) return;
  const name = input.trim().slice(0, 80);
  if (!name) { setTplStatus('模板名称不能为空', 'task-error'); return; }
  const existing = templateItems.find(t => t.name === name);
  try {
    const res = await api.adminSaveTemplate({
      id: existing?.id,
      name,
      title,
      questionIds: pickedQuestionIds(),
      durationMs: Number($('newExamDuration').value) || 3600000,
      language: $('newExamLang').value,
      participants: pickedParticipants(),
      classIds: [...examClassIds],
    });
    await loadTemplates();
    if (res?.template?.id) $('tplSelect').value = res.template.id;
    syncTemplateButtons();
    setTplStatus(`已保存模板「${name}」`);
    say(`已保存模板「${name}」`, 'ok');
  } catch (err) {
    setTplStatus(err.message || '保存模板失败', 'task-error');
    say(err.message || '保存模板失败', 'bad');
  }
}

async function deleteSelectedTemplate() {
  const id = $('tplSelect')?.value;
  if (!id) return;
  const tpl = templateItems.find(t => t.id === id);
  if (!window.confirm(`删除模板「${tpl?.name || id}」？已排定的定时任务不受影响。`)) return;
  try {
    await api.adminDeleteTemplate(id);
    setTplStatus('已删除模板');
    await loadTemplates();
    say('已删除模板', 'ok');
  } catch (err) {
    setTplStatus(err.message || '删除失败', 'task-error');
    say(err.message || '删除失败', 'bad');
  }
}

async function scheduleExamPublish() {
  const status = $('scheduleStatus');
  const btn = $('scheduleExamBtn');
  const fail = text => {
    status.hidden = false;
    status.className = 'status bad';
    status.textContent = text;
  };
  if (editingExamId) {
    fail('正在编辑已有考试，请先取消编辑或直接保存修改');
    return;
  }
  const raw = $('newExamScheduleAt')?.value || '';
  const at = raw ? new Date(raw).getTime() : NaN;
  if (!Number.isFinite(at)) { fail('请选择定时发布的日期与时间'); return; }
  if (at <= Date.now()) { fail('定时发布时间必须晚于当前时间'); return; }
  const ids = pickedQuestionIds();
  if (!ids.length && $('scopeSearch').value.trim()) {
    fail('请先勾选题目，或清空搜索后使用全部题目');
    return;
  }
  btn.disabled = true;
  status.hidden = false;
  status.className = 'status busy';
  status.textContent = '正在创建定时任务…';
  try {
    await api.adminCreateTask({
      kind: 'publish',
      at,
      payload: {
        title: $('newExamTitle').value.trim() || '模拟考试',
        durationMs: Number($('newExamDuration').value) || 3600000,
        questionIds: ids,
        language: $('newExamLang').value,
        participants: pickedParticipants(),
        classIds: [...examClassIds],
      },
    });
    status.className = 'status ok';
    status.textContent = `已排定定时发布：${new Date(at).toLocaleString('zh-CN', { hour12: false })}（可在「定时任务」查看）`;
    $('newExamScheduleAt').value = '';
  } catch (err) {
    fail('排定失败：' + (err.message || err));
  } finally {
    btn.disabled = false;
  }
}

/** 查看某场考试的题目清单。 */
async function showExamInfo(examId) {
  stopExamResultTimer();
  const box = $('examDetail');
  box.hidden = false;
  box.scrollIntoView({block:'start'});
  box.replaceChildren();

  try {
    const data = await api.adminGetExam(examId);
    box.replaceChildren();

    const bar = document.createElement('div');
    bar.className = 'result-bar';

    const title = document.createElement('strong');
    title.textContent = `${data.exam.title} · ${data.questions.length} 题 · 满分 ${data.totalScore}`;

    const state = document.createElement('span');
    state.className = 'tag';
    state.textContent = data.exam.status === 'active' ? '进行中'
      : data.exam.status === 'pending' ? '未开始' : '已结束';

    const span = document.createElement('span');
    span.className = 'hint';
    span.textContent = `${fmtTime(data.exam.startAt)} → ${fmtTime(data.exam.endsAt)}`
      + ` · ${Math.round(data.exam.durationMs / 60000)} 分钟`
      + ` · ${data.participants} 人已交卷`;

    /* 收起时一并停掉成绩的自动刷新，否则它会一直空转 */
    const close = tinyBtn('收起', () => {
      box.hidden = true;
      stopExamResultTimer();
    });

    bar.append(title, state, span, close);
    box.append(bar);

    renderTable(
      box,
      ['题号', '标题', '专题', '难度', '分值'],
      data.questions.map(q => [questionCode(q.id), q.title, q.chapter, difficultyLabel(q), q.score])
    );
  } catch (err) {
    box.replaceChildren();
    const fail = document.createElement('p');
    fail.className = 'note';
    fail.textContent = '读取失败：' + (err.message || err);
    box.append(fail);
  }
}

/** 把某场考试载入发布表单进行编辑。 */
async function editExam(examId) {
  try {
    const data = await api.adminGetExam(examId);
    if (data.exam.status === 'ended') {
      say('已结束的考试不能修改', 'bad');
      return;
    }
    await syncPublishScope();
    $('scopeSearch').value = '';
    filterScope();
    setEditMode(data.exam);
    showView('publish');
    say(data.exam.status === 'active'
      ? '进行中的考试只能改名称'
      : '已载入，改完点「保存修改」', '');
  } catch (err) {
    say('读取考试失败：' + (err.message || err), 'bad');
  }
}

/** 展开某场考试的全体成绩。 */
/*
 * 成绩弹层的自动刷新。
 *
 * 学生是陆续交卷的，老师盯着这一屏时新成绩应该自己冒出来。
 *
 * 为什么不做「逐格改 textContent」：
 * 表格是 renderTable 整块建的，它内部 replaceChildren，没有留句柄；
 * 要逐格改就得把那张表的构建逻辑复制一份，两处以后必然走偏。
 *
 * 折中做法：**先比对数据签名，变了才重画**。
 * 绝大多数轮询周期里数据没变（没新人交卷），一个 DOM 节点都不动；
 * 真变了才整块替换。视觉上不会闪，逻辑也只有一个来源。
 */
let examResultSig = '';

function examRejudgePanel(data) {
  const panel = document.createElement('details');
  panel.className = 'review-section';
  const summary = document.createElement('summary');
  summary.textContent = '按题重判';
  panel.append(summary);

  const controls = document.createElement('div');
  controls.className = 'review-toolbar';
  const question = document.createElement('select');
  question.setAttribute('aria-label', '选择重判题目');
  for (const { id, title } of data.exam.questions || []) {
    const option = document.createElement('option');
    option.value = id;
    option.textContent = questionCode(id) + ' · ' + title;
    question.append(option);
  }
  const reason = document.createElement('input');
  reason.type = 'text';
  reason.maxLength = 300;
  reason.placeholder = '例如：更正测试点的预期输出';
  reason.setAttribute('aria-label', '重判原因');
  const status = document.createElement('p');
  status.className = 'note';
  status.setAttribute('role', 'status');
  status.textContent = '按当前题库用例重判已保存的作答，分值沿用考试版本。';

  /*
   * 两段式：先预览分数变化，确认后再写盘。
   *
   * 重判会覆盖已发布的成绩。用例改错、或改的其实不是这一题时，
   * 一步到位会直接改掉全班分数；预览让管理员先看清「谁升谁降、
   * 涉及多少人」，再决定是否落库。
   */
  const previewBox = document.createElement('div');
  previewBox.className = 'rejudge-preview';
  previewBox.hidden = true;

  const renderPreview = (result) => {
    previewBox.replaceChildren();
    previewBox.hidden = false;

    const head = document.createElement('p');
    head.className = 'note';
    head.textContent = `参与 ${result.attemptCount} 份提交、${result.scored} 人取最佳作答，`
      + `其中 ${result.changed} 人的分数或通过数发生变化。`;
    previewBox.append(head);

    if (!result.changes?.length) return;

    const table = document.createElement('table');
    table.className = 'audit-table';
    const thead = document.createElement('thead');
    const hr = document.createElement('tr');
    for (const t of ['考生', '原通过', '新通过', '原得分', '新得分', '变化']) {
      const th = document.createElement('th');
      th.textContent = t;
      hr.append(th);
    }
    thead.append(hr);

    const tbody = document.createElement('tbody');
    for (const c of result.changes) {
      const tr = document.createElement('tr');
      const delta = c.after.score - c.before.score;
      const cells = [
        c.userId,
        `${c.before.passed}/${c.before.total}`,
        `${c.after.passed}/${c.after.total}`,
        String(c.before.score),
        String(c.after.score),
        delta === 0 ? '不变' : (delta > 0 ? '+' : '') + delta,
      ];
      for (const [i, text] of cells.entries()) {
        const td = document.createElement('td');
        td.textContent = text;
        if (i === 5 && delta !== 0) td.className = delta > 0 ? 'audit-ok' : 'audit-fail';
        tr.append(td);
      }
      tbody.append(tr);
    }
    table.append(thead, tbody);
    previewBox.append(table);
  };

  const confirmBtn = tinyBtn('确认更新成绩', async () => {
    confirmBtn.disabled = true;
    status.textContent = '正在按修订用例重新判题…';
    try {
      await runValidation(await api.adminRejudgeQuestion(data.exam.id, {
        questionId: question.value, reason: reason.value.trim(),
      }), status);
      if (examResultId === data.exam.id) await showExamResults(data.exam.id);
      say('重判完成，已保留原成绩与变更记录', 'ok');
    } catch (error) {
      status.textContent = error.message;
    } finally {
      confirmBtn.disabled = false;
    }
  });
  confirmBtn.disabled = true;
  confirmBtn.hidden = true;

  const button = tinyBtn('预览分数变化', async () => {
    if (!reason.value.trim()) {
      status.textContent = '请填写重判原因。';
      reason.focus();
      return;
    }
    button.disabled = true;
    status.textContent = '正在按修订用例试判（不写盘）…';
    try {
      const result = await runValidation(await api.adminRejudgeQuestion(data.exam.id, {
        questionId: question.value, reason: reason.value.trim(), preview: true,
      }), status);

      if (result?.preview) {
        renderPreview(result);
        status.textContent = '预览完成。确认无误后点「确认更新成绩」。';
        confirmBtn.hidden = false;
        confirmBtn.disabled = false;
      } else {
        status.textContent = '预览未返回结果。';
      }
    } catch (error) {
      status.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
  button.disabled = !question.options.length;
  controls.append(question, reason, button, confirmBtn);
  panel.append(controls, status, previewBox);

  for (const event of [...(data.rejudgeHistory || [])].reverse()) {
    const entry = document.createElement('details');
    entry.className = 'review-section';
    const label = document.createElement('summary');
    label.textContent = fmtTime(event.at) + ' · ' + questionCode(event.questionId) + ' · ' + event.reason;
    const list = document.createElement('ul');
    list.className = 'learning-list';
    for (const change of event.changes) {
      const row = document.createElement('li');
      row.textContent = change.nickname + ' · 原始 ' + change.original.score
        + ' 分 · 本次 ' + change.before.score + ' → ' + change.after.score + ' 分';
      list.append(row);
    }
    for (const skipped of event.skipped) {
      const row = document.createElement('li');
      row.textContent = (skipped.nickname || skipped.userId) + ' · 跳过 · ' + skipped.reason;
      list.append(row);
    }
    entry.append(label, list);
    panel.append(entry);
  }
  return panel;
}
let examResultTimer = null;
let examResultId = '';

/** 停掉成绩弹层的自动刷新。收起弹层、切换考试时都要调。 */
function stopExamResultTimer() {
  if (examResultTimer) { clearInterval(examResultTimer); examResultTimer = null; }
  examResultSig = '';
  examResultId = '';
}

async function showExamResults(examId, { silent = false } = {}) {
  const box = $('examDetail');

  /* 静默刷新时不显示「正在读取」，否则表格会周期性闪一下 */
  if (!silent) {
    /* 换了考试就重置签名，否则新考试因为「签名不同」被当成变化，多画一次 */
    if (examResultId !== examId) { examResultSig = ''; examResultId = examId; }
    box.hidden = false;
    box.replaceChildren();

    const loading = document.createElement('p');
    loading.className = 'note';
    loading.textContent = '正在读取成绩…';
    box.append(loading);
    box.scrollIntoView({block:'start'});
  }

  try {
    const data = await api.adminExamResults(examId);
    if (examResultId !== examId) return;

    /*
     * 数据签名：只取会变的字段。
     *
     * 不签整个 data —— 里面的 detail 数组很长，序列化开销比渲染还大。
     */
    const sig = JSON.stringify([
      data.monitoring?.map(m=>[m.uid,m.events.at(-1)?.at,m.decisions.length,m.attempts]),
      data.exam.status, data.rejudgeHistory?.map(event => event.id),
      data.rows.map(r => [r.userId, r.score, r.solved, r.violations, r.submittedAt]),
    ]);

    /* 静默刷新且数据没变：什么都不做，DOM 保持原样。
     * 监考面板展开且考试进行中时跳过整块重绘（面板自己有自动刷新，避免打断操作）；
     * 考试结束后仍正常重绘，切回完整成绩视图。 */
    if (silent && box.querySelector('.exam-monitor[open]') && data.exam.status === 'active') return;
    if (silent && sig === examResultSig) return;
    examResultSig = sig;

    box.replaceChildren();

    const bar = document.createElement('div');
    bar.className = 'result-bar';

    const title = document.createElement('strong');
    title.textContent = `${data.exam.title} · ${data.stats.count} 人 · 平均 ${data.stats.average} 分`;

    const exportBtn = tinyBtn('导出成绩', async () => {
      exportBtn.disabled = true;
      try {
        await api.adminExportExam(examId, `成绩_${data.exam.title}.csv`);
      } catch (err) {
        say('导出失败：' + (err.message || err), 'bad');
      } finally {
        exportBtn.disabled = false;
      }
    });

    /* 收起时一并停掉成绩的自动刷新，否则它会一直空转 */
    const close = tinyBtn('收起', () => {
      box.hidden = true;
      stopExamResultTimer();
    });

    bar.append(title, exportBtn, close);
    if (data.report) {
      bar.insertBefore(tinyBtn('导出学情报告', () =>
        api.adminExportLearningReport(examId, '学情报告_' + data.exam.title + '.csv')
          .catch(error => say(error.message, 'bad'))), close);
      bar.insertBefore(tinyBtn('AI 学情文字版', () => {
        const title = data.exam.title;
        const lines = [`考试：${title}；作答人数：${data.report.people ?? '-'}；平均分：${data.average ?? data.avg ?? '-'}`];
        for (const item of data.report.questions || []) lines.push(`题 ${item.questionId}「${item.title}」：作答 ${item.attempted}，通过 ${item.passed}，未答 ${item.unanswered}，失败类型 ${JSON.stringify(item.failures || {})}`);
        for (const topic of data.report.topics || []) lines.push(`专题「${topic.title}」通过率 ${topic.percent ?? '-'}%`);
        document.dispatchEvent(new CustomEvent('ai-studio:open', { detail: {
          task: 'report',
          prefill: '请根据当前页面提供的考试学情数据生成学情分析：指出薄弱知识点、证据局限与下一步教学建议。',
          page: { view: 'admin-exam', extraText: lines.join('\n').slice(0, 2400), contextLabel: '考试学情 · ' + title },
        }}));
      }), close);
    }
    box.append(bar);
    if (!data.exam.unlimited) box.append(monitorPanel(data));
    if (data.report) box.append(learningReport(data.report, { detailed: true }));
    if (data.exam.status === 'ended' && data.rows.length) box.append(examRejudgePanel(data));

    if (!data.rows.length) {
      const empty = document.createElement('p');
      empty.className = 'note';
      empty.textContent = '这场考试还没有人作答';
      box.append(empty);
      return;
    }

    const qIds = data.exam.questionIds.length
      ? data.exam.questionIds
      : (data.rows[0]?.detail || []).map(d => d.questionId);

    const header = ['考生', '总分', '通过', '违规', '交卷', ...qIds.map(questionCode)];
    const rows = data.rows.map(r => {
      const byId = new Map((r.detail || []).map(d => [d.questionId, d]));
      return [
        r.nickname,
        `${r.score} / ${r.total}`+(r.deduction?'（已扣 '+r.deduction+' 分）':''),
        `${r.solved} / ${r.questionCount}`,
        r.violations || 0,
        r.submittedAt ? fmtTime(r.submittedAt) : '未交卷',
        ...qIds.map(id => {
          const d = byId.get(id);
          return d ? `${d.score}/${d.max}` : '-';
        }),
      ];
    });

    // ---- 考试分析：每题通过率 + 分数分布 ----
    // 数据都在 data.rows 里，不用额外接口
    const people = data.rows.length;

    if (people) {
      const stats = document.createElement('div');
      stats.className = 'exam-stats';

      // 每题通过率
      const passBox = document.createElement('div');
      passBox.className = 'stat-block';

      const passHead = document.createElement('div');
      passHead.className = 'stat-title';
      passHead.textContent = '每题通过率';
      passBox.append(passHead);

      for (const id of qIds) {
        let ok = 0;
        for (const r of data.rows) {
          const d = (r.detail || []).find(x => x.questionId === id);
          if (d && d.all) ok += 1;
        }
        const pct = Math.round((ok / people) * 100);

        const line = document.createElement('div');
        line.className = 'stat-line';

        const name = document.createElement('span');
        name.className = 'stat-name';
        line.classList.add('question-stat');
        name.textContent = questionCode(id);

        const bar = document.createElement('span');
        bar.className = 'stat-bar';
        const fill = document.createElement('i');
        fill.style.width = pct + '%';
        bar.append(fill);

        const val = document.createElement('span');
        val.className = 'stat-val';
        val.textContent = `${ok}/${people} · ${pct}%`;

        line.append(name, bar, val);
        passBox.append(line);
      }
      stats.append(passBox);

      // 分数分布
      const distBox = document.createElement('div');
      distBox.className = 'stat-block';

      const distHead = document.createElement('div');
      distHead.className = 'stat-title';
      distHead.textContent = '分数分布';
      distBox.append(distHead);

      const buckets = [
        { label: '0–59%', min: 0, max: 59 },
        { label: '60–69%', min: 60, max: 69 },
        { label: '70–79%', min: 70, max: 79 },
        { label: '80–89%', min: 80, max: 89 },
        { label: '90–100%', min: 90, max: 100 },
      ];
      const counts = buckets.map(b => data.rows.filter(r => {
        const p = r.total ? Math.floor((r.score / r.total) * 100) : 0;
        return p >= b.min && p <= b.max;
      }).length);
      const peak = Math.max(1, ...counts);

      for (let i = 0; i < buckets.length; i++) {
        const line = document.createElement('div');
        line.className = 'stat-line';

        const name = document.createElement('span');
        name.className = 'stat-name';
        name.textContent = buckets[i].label;

        const bar = document.createElement('span');
        bar.className = 'stat-bar';
        const fill = document.createElement('i');
        fill.style.width = Math.round((counts[i] / peak) * 100) + '%';
        bar.append(fill);

        const val = document.createElement('span');
        val.className = 'stat-val';
        val.textContent = `${counts[i]} 人`;

        line.append(name, bar, val);
        distBox.append(line);
      }
      stats.append(distBox);

      box.append(stats);
    }

    const table = document.createElement('div');
    table.className = 'table-wrap';
    renderTable(table, header, rows);
    box.append(table);

    // 列多时明说一句：滚动条在深色下不显眼，光有滚动能力用户也未必发现。
    // 必须放在 renderTable 之后 —— 它内部会 replaceChildren，先加会被清掉。
    if (header.length > 12) {
      const tip = document.createElement('p');
      tip.className = 'note scroll-tip';
      tip.textContent = `共 ${header.length} 列，可左右拖动表格查看全部题目`;
      box.prepend(tip);
    }

    /*
     * 自动刷新。
     *
     * 5 秒一次，和「考试记录」列表同频 —— 同一场考试在列表里
     * 已经变成「已结束」，点进成绩却还是旧数据，会让人以为点错了。
     *
     * 只在这一个弹层开着时跑，收起就停（见 stopExamResultTimer）。
     */
    if (examResultTimer) { clearInterval(examResultTimer); examResultTimer = null; }
    examResultTimer = setInterval(() => {
      if (document.hidden) return;
      if (box.hidden) { stopExamResultTimer(); return; }
      showExamResults(examId, { silent: true }).catch(() => null);
    }, 5000);
  } catch (err) {
    box.replaceChildren();
    const fail = document.createElement('p');
    fail.className = 'note';
    fail.textContent = '读取失败：' + (err.message || err);
    box.append(fail);
  }
}

/** 考试记录表：进行中的可收卷，已结束的可看全班成绩。 */
/**
 * 最近一次拉到的考试列表。
 *
 * 自动刷新的间隔要按「有没有考试在进行」调整，得先能读到这个状态。
 * 原来 `state` 只是 `loadExams` 里的一个局部变量（那个 `<span>` 标签），
 * 外面读不到 —— 直接写 `state.exams` 会抛 ReferenceError，
 * 而它藏在定时器回调里，报错也不会有人看见，表现就是「再也不刷新了」。
 */
let examCache = [];

async function loadExams() {
  const list = await api.adminListExams();
  examCache = Array.isArray(list) ? list : [];
  liveExam = examCache.some(e => e.status === 'active');
  const rows = list.map(e => {
    const state = e.status === 'active' ? '进行中' : e.status === 'pending' ? '未开始' : '已结束';
    const tools = document.createElement('span');
    tools.className = 'h-tools';

    if (e.status === 'active') {
      tools.append(tinyBtn('收卷', async () => {
        if (!window.confirm(`提前结束「${e.title}」？已作答的成绩会保留。`)) return;
        try {
          await api.adminEndExam(e.id);
          say('已收卷', 'ok');
          await refresh();
        } catch (err) {
          say(err.message || '收卷失败', 'bad');
        }
      }, 'tiny rec-danger'));
    }

    tools.append(tinyBtn('查看', () => showExamInfo(e.id)));
    tools.append(tinyBtn('成绩', () => showExamResults(e.id), 'tiny rec-primary'));
    if (!e.unlimited) tools.append(tinyBtn('监考复核',async () => {
      await showExamResults(e.id);
      const panel = $('examDetail').querySelector('.exam-monitor');
      if (panel && examResultId === e.id) panel.open = true;
    }));

    /*
     * 单场成绩导出，直接放在行上。
     *
     * 原来只能「成绩 → 展开弹层 → 导出 CSV」，汇总几场成绩要点开三次。
     * 导出的内容和弹层里那个按钮完全一样（同一个接口），
     * 只是少了一次展开。
     *
     * 没人作答的场次不显示 —— 导出来是一张只有表头的空表，
     * 点了会让人以为「导出坏了」。
     */
    if (Object.keys(e.answers || {}).length || Object.keys(e.submitted || {}).length) {
      tools.append(tinyBtn('导出', async (ev) => {
        const b = ev?.currentTarget;
        if (b) b.disabled = true;
        try {
          await api.adminExportExam(e.id, `成绩_${e.title}.csv`);
        } catch (err) {
          say('导出失败：' + (err.message || err), 'bad');
        } finally {
          if (b) b.disabled = false;
        }
      }));
    }

    // 已结束的只能看，不能再改；进行中的只能改名称
    if (e.status !== 'ended') {
      tools.append(tinyBtn('编辑', () => editExam(e.id)));
    }

    // 进行中的不能删：先收卷，避免把正在答题的人的数据直接抹掉
    if (e.status !== 'active') {
      tools.append(tinyBtn('删除', async () => {
        if (!window.confirm(`删除「${e.title}」？这场考试的成绩会一起消失。`)) return;
        try {
          await api.adminDeleteExam(e.id);
          say('已删除', 'ok');
          await refresh();
        } catch (err) {
          say(err.message || '删除失败', 'bad');
        }
      }, 'tiny rec-danger'));
    }

    const submitted = Object.keys(e.submitted || {}).length;
    const audience = e.participants?.length;
    return {
      states:[e.status], time:e.startAt, size:e.questionIds.length,
      text:[e.title,...e.questionIds.map(questionCode)].join(' ').toLowerCase(),
      row:[e.title,badge(state,e.status === 'active' ? 'ok' : e.status === 'pending' ? 'time' : 'ended'),
        e.questionIds.length + ' 题', e.unlimited ? '不限时' : Math.round(e.durationMs/60000) + ' 分钟',
        fmtTime(e.startAt), submitted + (audience ? ' / ' + audience : '') + ' 人',tools],
    };
  });
  examCatalog(['名称','状态','题数','时长','开始时间','已交卷','操作'],rows);
}

/* 反作弊复核、事件中心、数据大屏、题库质量、自动备份与定时任务
 * 已拆分为 public/js/admin/*.js，由 main() 通过 ctx 注入公共能力后绑定。 */

const lastUpdate = new Map();
function paintSyncStatus() {
  const view = currentView();
  const stamp = lastUpdate.get(view);
  const local = ['import', 'publish', 'edit', 'watermark', 'proctor'].includes(view);
  $('footNote').textContent = local ? '表单不会自动刷新'
    : document.hidden ? '自动刷新已暂停' : '每 ' + (liveExam ? 5 : 15) + ' 秒自动刷新';
  $('footerTime').textContent = stamp ? '数据更新于 ' + stamp.toLocaleTimeString('zh-CN', {hour12:false}) : '';
  $('footerTime').title = stamp ? fmtTime(stamp.getTime()) : '';
  $('reloadBtn').hidden = view === 'edit' || view === 'import' || view === 'watermark';
}

let eventsView = null;
let dashboardView = null;
let qualityView = null;
let backupsView = null;
let proctorView = null;

/** 绑定拆分出去的各视图模块（事件中心 / 大屏 / 质量 / 备份 / 复核）。 */
function bindInsights() {
  eventsView?.bindEvents();
  dashboardView?.bindDashboard();
  qualityView?.bindQuality();
  backupsView?.bindBackups();
  proctorView?.bindProctorReview();
}

// Only fetch the visible view. Polls never reset an editor or an exam draft.
async function refresh({ entering = false, automatic = false } = {}) {
  const key = currentView();
  const loaders = {
    overview: loadOverview, ranking: loadRanking, users: loadUsers,
    submissions: loadSubmissions, questions: loadQuestions, exams: loadExams,
    assignments: loadAssignments, classes: loadClasses, audit: loadAudit,
    security: loadSecurity,
    dashboard: () => dashboardView ? dashboardView.loadDashboard() : Promise.resolve(),
    events: () => eventsView ? eventsView.loadEvents() : Promise.resolve(),
    quality: () => qualityView ? qualityView.loadQuality() : Promise.resolve(),
    proctor: (entering || !loadedViews.has('proctor')) ? () => proctorView ? proctorView.loadProctorReview() : Promise.resolve() : null,
    scheduler: () => schedulerView ? schedulerView.loadTasks() : Promise.resolve(),
    system: async () => { await loadSystem(); await backupsView?.loadAutoBackups().catch(() => null); },
    knowledge: () => knowledgeView.load(),
    edit: loadedViews.has('edit') ? null : initEditor,
    publish: entering || !loadedViews.has('publish') ? async () => { await syncPublishScope(); await loadTemplates(); } : null,
  };
  const load = loaders[key];
  if (entering) paintSyncStatus();
  if (inFlight.has(key)) return inFlight.get(key);
  const root = $('adminMain');
  const view = root.querySelector('section[data-view="' + key + '"]');
  root.querySelector('.ux-start')?.remove();
  if (!load || (key === 'questions' && bank.busy.size)) return true;
  if (automatic && view.querySelector(':scope > .table-wrap details[open], :scope > .table-wrap :focus-visible')) return true;
  const first = !loadedViews.has(key);
  const finish = first ? pending(view, ['questions','overview'].includes(key) ? 'cards' : 'rows', 0) : null;
  view.querySelector(':scope > .ux-error')?.remove();
  const task = Promise.resolve().then(load).then(() => {
    loadedViews.add(key);
    lastUpdate.set(key, new Date());
    if (key === currentView()) paintSyncStatus();
    return true;
  }).catch(err => {
    if (currentView() === key) {
      const message = '加载失败：' + (err.message || err);
      if (first) {
        const error = document.createElement('div');
        error.className = 'ux-error';
        view.prepend(error);
        retryMessage(error, message, () => refresh({ entering: true }));
      } else say(message, 'bad');
    }
    return false;
  }).finally(() => {
    finish?.();
    inFlight.delete(key);
  });
  inFlight.set(key, task);
  return task;
}

/**
 * 把页头实际高度写入 --admin-header-h。
 * 桌面端侧栏紧贴页头下沿并按其高度计算可视高度；页头在窄屏会换行，
 * 用 ResizeObserver 跟随，避免写死高度导致缝隙或重叠。
 */
function syncAdminHeaderHeight() {
  const header = document.querySelector('.admin-header');
  const height = header?.getBoundingClientRect().height;
  if (height) document.documentElement.style.setProperty('--admin-header-h', Math.round(height) + 'px');
}
syncAdminHeaderHeight();
window.addEventListener('resize', syncAdminHeaderHeight, { passive: true });
if (typeof ResizeObserver === 'function') {
  const header = document.querySelector('.admin-header');
  if (header) new ResizeObserver(syncAdminHeaderHeight).observe(header);
}

async function main() {
  let info = null;
  try {
    info = await api.getMe();
  } catch { /* 服务不可用 */ }

  if (!info || !info.user) {
    location.href = '/';
    return;
  }
  me = info.user;

  /*
   * 后台与学生端共用 settings/notify 模块，它们按 state.user.id 区分账号。
   * 后台原先没有写入这个共享用户态，导致管理员的主题、通知偏好与通知历史
   * 全部落在 anon 名下：换管理员串味，也从不与服务端同步。
   */
  appState.user = me;
  syncNotifyPref(me.id).catch(() => null);
  syncSettings().catch(() => null);

  /* 页头显示昵称，和学生端一致；用户名只在用户表里出现 */
  const shownName = me.nickname || me.username;

  /*
   * 权限：受限角色（教师/助教/监考员）能进入后台，但只能看到被授权的模块。
   * 没拿到权限描述时只放行管理员（沿用旧行为）；学生永远进不来。
   */
  let perms = null;
  try { perms = await api.adminPermissions(); } catch { perms = null; }
  if (perms) adminPerms = perms;

  if (!(me.role === 'admin' || (perms && perms.staff))) {
    $('userBadge').textContent = shownName;
    say('需要管理员权限，正在返回主页…', 'bad');
    setTimeout(() => { location.href = '/'; }, 1200);
    return;
  }

  mountBalance(me);
  const badgeEl = $('userBadge');
  if (badgeEl) {
    /* 和学生端同一套：超管金色、管理员橙 */
    const isSuper = !!me.super;
    const roleText = isSuper ? '超级管理员' : roleName(me.role);
    badgeEl.textContent = shownName + ' · ' + roleText;
    badgeEl.title = isSuper ? '超级管理员：最高权限，保留账号' : `当前角色：${roleText}`;
    badgeEl.classList.toggle('is-super', isSuper);
    badgeEl.classList.toggle('is-admin', !isSuper);
  }

  bindAccountModal();

  $('logoutBtn').addEventListener('click', async () => {
    try { await api.logout(); } catch { /* 忽略 */ }
    location.href = '/';
  });

  bindAuthoring({loadImportFile,editFromBank,scopeChanged(){syncTopicHeads();updateScopeInfo();}});
  $('returnBank').onclick = () => showView('questions');
  $('editProof').ontoggle = renderProof;
  let proofTimer;
  document.querySelector('section[data-view="edit"]').addEventListener('input', e => {
    if ($('editProof').open) {
      clearTimeout(proofTimer);
      proofTimer = setTimeout(renderProof, 150);
    }
    if (e.target.id==='findEdit') return;
    updateEdit();
    if (!['editPick','editReference','editReferenceLanguage'].includes(e.target.id)) editorDirty = true;
  });
  $('editPick').addEventListener('change', e => {
    if (hasEditorChanges() && !confirm('确定放弃未保存的修改并切换题目？')) {
      e.target.value = editingQuestion;
      return;
    }
    loadIntoForm(e.target.value).catch(err => {
      e.target.value = editingQuestion;
      say('读取题目失败：' + err.message, 'bad');
    });
  });
  $('editSave').addEventListener('click', saveEdit);
  $('editValidate').addEventListener('click', validateSavedQuestion);
  $('editReferenceSave').addEventListener('click', saveReference);
  $('editReferenceLanguage').addEventListener('change', () => loadReference().catch(error => say(error.message, 'bad')));
  $('editReload').addEventListener('click', () => {
    if (hasEditorChanges() && !confirm('确定放弃未保存的修改并重新载入？')) return;
    loadIntoForm($('editPick').value).catch(err => say(err.message,'bad'));
  });

  $('publishExamBtn').addEventListener('click', publishExam);
  $('tplSelect')?.addEventListener('change', () => { syncTemplateButtons(); setTplStatus(''); });
  $('tplApply')?.addEventListener('click', () => {
    const id = $('tplSelect')?.value;
    const tpl = templateItems.find(t => t.id === id);
    if (!tpl) return;
    applyTemplateToForm(tpl);
    setTplStatus(`已套用模板「${tpl.name}」`);
  });
  $('tplSave')?.addEventListener('click', saveCurrentTemplate);
  $('tplDelete')?.addEventListener('click', deleteSelectedTemplate);
  $('scheduleExamBtn')?.addEventListener('click', scheduleExamPublish);
  $('importBtn').addEventListener('click', importQuestionsFromBox);
  $('importFormatBtn').addEventListener('click', fillImportSample);
  $('importPickFile').addEventListener('click', pickImportFile);
  $('importTemplateBtn').addEventListener('click', exportTemplate);
  $('importExportBtn').addEventListener('click', exportAllQuestions);

  /*
   * 三张表的搜索框。
   *
   * 用 input 事件即时过滤，不做防抖 —— 数据都在内存里，
   * 一次过滤就是几百次字符串包含，比防抖的定时器开销还小。
   */
  for (const key of ['user','rank','cls']) directories[key] = directory(key,renderTable,downloadText);
  for (const btn of document.querySelectorAll('[data-go]')) btn.onclick = () => showView(btn.dataset.go);
  $('rankClass').onchange = () => {
    requestedClass = '';
    $('rankExport').disabled = true;
    loadRanking().catch(err => say(err.message,'bad'));
  };
  for (const [key,target] of [['bank','questions'],['user','users'],['sub','submissions'],['class','classes']]) {
    const title = document.querySelector('[data-view="overview"] [data-tone="'+key+'"] h3');
    title.append(tinyBtn('查看 →',() => showView(target),'rec-link'));
  }
  bindBank();

  /* 考试记录：文本 + 状态 */
  for (const key of ['sub','audit','rank','cls','user']) {
    const b = $(key+'Layout');
    b.setAttribute('aria-pressed',String(key === 'cls'));
    if (key === 'cls') b.textContent = '紧凑表格';
    b.onclick = () => {
      const cards = $(key+'Table').classList.toggle('rec-cards');
      b.setAttribute('aria-pressed',String(cards));
      b.textContent = cards ? '紧凑表格' : '卡片视图';
    };
  }
  examCatalog = catalog('exam', renderTable);
  assignmentCatalog = catalog('asg', renderTable);

  let subTimer = null;
  const reloadSubs = () => loadSubmissions().catch(error => say(error.message, 'bad'));
  const resetSubmissionPage = () => { submissionPage = 0; reloadSubs(); };

  for (const id of ['subFilter', 'subQuestion']) {
    $(id)?.addEventListener('input', () => {
      if (id === 'subFilter') exactStudent = '';
      clearTimeout(subTimer);
      subTimer = setTimeout(resetSubmissionPage, 300);
    });
  }

  for (const id of ['subResult', 'subScope', 'subSince', 'subUntil']) {
    $(id)?.addEventListener('change', resetSubmissionPage);
  }
  for (const [id, days] of [['subToday',0],['subWeek',6]]) {
    $(id).onclick = () => {
      const date = new Date();
      const localDate = () => [date.getFullYear(),date.getMonth()+1,date.getDate()].map(n => String(n).padStart(2,'0')).join('-');
      $('subUntil').value = localDate();
      date.setDate(date.getDate()-days);
      $('subSince').value = localDate();
      resetSubmissionPage();
    };
  }
  $('subPrevious')?.addEventListener('click', () => {
    if (submissionPage > 0) submissionPage -= 1;
    reloadSubs();
  });
  $('subNext')?.addEventListener('click', () => {
    submissionPage += 1;
    reloadSubs();
  });

  $('subReset')?.addEventListener('click', () => {
    exactStudent = '';
    for (const id of ['subFilter', 'subQuestion', 'subScope', 'subSince', 'subUntil']) {
      const el = $(id);
      if (el) el.value = '';
    }
    const sel = $('subResult');
    if (sel) sel.value = '';
    resetSubmissionPage();
  });

  /* ---------------- 批量操作 ---------------- */

  /*
   * 用户批量改角色。
   *
   * 确认框里带上人数 —— 「把 12 个人设为管理员」比「确定要操作吗」
   * 有用得多，后者点完之后根本想不起来刚才选了多少。
   */
  for (const btn of document.querySelectorAll('[data-bulk-user]')) {
    btn.addEventListener('click', async () => {
      const role = btn.dataset.bulkUser;
      const ids = [...bulkState.user];
      if (!ids.length) return;

      const label = roleName(role);
      btn.disabled = true;
      try {
        const r = await api.adminBulkRole(ids, role);
        if (r.failed?.length) {
          say(`已改 ${r.done} 个，${r.failed.length} 个失败：`
            + r.failed.map(f => `${f.name}（${f.error}）`).join('；'), 'bad');
        } else {
          say(`已把 ${r.done} 个用户设为${label}`, 'ok');
        }
        bulkState.user.clear();
        await refresh();
      } catch (err) {
        say('批量改角色失败：' + (err.message || err), 'bad');
      } finally {
        btn.disabled = false;
      }
    });
  }

  /* 题目批量上下架 */
  for (const btn of document.querySelectorAll('[data-bulk-q]')) {
    btn.addEventListener('click', async () => {
      const publish = btn.dataset.bulkQ === 'publish';
      const ids = [...bulkState.q];
      if (!ids.length) return;

      if (!window.confirm(`把选中的 ${ids.length} 道题${publish ? '发布' : '下架'}？`
        + (publish ? '' : '\n下架后学生看不到，也判不了。'))) return;

      btn.disabled = true;
      try {
        if (publish) say('正在验收选中的题目…', 'busy');
        const r = publish ? await runValidation(await api.adminValidateBulkPublish(ids))
          : await api.adminBulkPublish(ids, false);
        if (r.failed?.length) {
          say(`已处理 ${r.done} 道，${r.failed.length} 道失败`, 'bad');
        } else {
          say(`已${publish ? '发布' : '下架'} ${r.done} 道题`, 'ok');
        }
        bulkState.q.clear();
        $('bankSelected').checked = false;
        await refresh();
      } catch (err) {
        say('批量操作失败：' + (err.message || err), 'bad');
      } finally {
        btn.disabled = false;
      }
    });
  }

  /*
   * 批量删除用户。
   *
   * 二次确认，且把人数念出来 —— 这一步不可逆，
   * 「确定要删除吗」太轻，用户点完才发现选错了 3 个。
   */
  $('userBulkDelete')?.addEventListener('click', async () => {
    const ids = [...bulkState.user];
    if (!ids.length) return;

    const ok = window.confirm(
      `删除选中的 ${ids.length} 个账号？\n\n`
      + '账号会消失，他们的提交记录会变成「(已删除)」。此操作不可撤销。',
    );
    if (!ok) return;

    const btn = $('userBulkDelete');
    btn.disabled = true;
    try {
      const r = await api.adminBulkDeleteUsers(ids);
      if (r.failed?.length) {
        say(`已删 ${r.done} 个，${r.failed.length} 个失败：`
          + r.failed.map(f => `${f.name}（${f.error}）`).join('；'), 'bad');
      } else {
        say(`已删除 ${r.done} 个账号`, 'ok');
      }
      bulkState.user.clear();
      await refresh();
    } catch (err) {
      say('批量删除失败：' + (err.message || err), 'bad');
    } finally {
      btn.disabled = false;
    }
  });

  /* 取消选择 */
  for (const [key, btnId] of [['user', 'userBulkClear'], ['q', 'qBulkClear']]) {
    $(btnId)?.addEventListener('click', () => {
      bulkState[key].clear();
      refreshBulkBar(key);
      if (key === 'q') { $('bankSelected').checked = false; renderBank(); }
    });
  }

  /*
   * 审计的筛选走服务端：它是「全量里筛最近 N 条」，
   * 和上面三张表（本地缓存几十上百行）不是一回事 ——
   * 审计可能有 2000 条，全下到浏览器再筛太重。
   */
  const reloadAudit = (page = 0) => {
    clearTimeout(auditFilterTimer);
    auditPage = page;
    loadAudit().catch(err => say(err.message,'bad'));
  };
  $('auditFilter').oninput = () => {
    clearTimeout(auditFilterTimer);
    auditFilterTimer = setTimeout(() => reloadAudit(),300);
  };
  const auditInputs = ['auditAction','auditResult','auditSince','auditUntil'];
  for (const id of auditInputs) $(id).onchange = () => reloadAudit();
  $('auditReset').onclick = () => {
    for (const id of [...auditInputs,'auditFilter']) $(id).value = '';
    reloadAudit();
  };
  $('auditPrevious').onclick = () => reloadAudit(Math.max(0,auditPage-1));
  $('auditNext').onclick = () => reloadAudit(auditPage+1);
  $('auditVerify').onclick = async () => {
    const btn = $('auditVerify'), proof = $('auditProof');
    btn.disabled = true;
    proof.textContent = '正在校验全部日志…';
    try {
      const data = await api.adminVerifyAudit();
      proof.textContent = data.ok
        ? (data.verified ? '已核验 ' + data.verified + ' 条，未发现异常' : '没有可核验的签名记录') + ' · 未核验旧记录 ' + data.legacy + ' 条' + (data.rotated ? ' · 仅校验保留范围内的记录' : '')
        : '日志链异常 · ' + fmtTime(data.brokenAt.ts) + ' · ' + data.brokenAt.id;
    } catch (err) { proof.textContent = err.message; }
    finally { btn.disabled = false; }
  };
  bindWatermark({
    submissions:openSubmissions,
  });

  /* 审计导出：带上当前筛选，导出和看到的是同一批 */
  $('auditExport')?.addEventListener('click', async () => {
    const btn = $('auditExport');
    if (btn.disabled) return;
    btn.disabled = true;

    try {
      const d = new Date();
      const p2 = n => String(n).padStart(2, '0');
      const stamp = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}`;

      await api.adminExportAudit({
        ...auditFilters(),
        filename: `操作审计_${stamp}.csv`,
      });
      say('已导出审计日志', 'ok');
    } catch (err) {
      say('导出失败：' + (err.message || err), 'bad');
    } finally {
      btn.disabled = false;
    }
  });

  /* ---------------- 班级 ---------------- */

  /* 名单模板 */
  $('clsTemplateBtn')?.addEventListener('click', async () => {
    const d = new Date();
    const p2 = n => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}`;
    try {
      await api.downloadRosterTemplate(`学生名单模板_${stamp}.csv`);
    } catch (err) {
      say('下载模板失败：' + (err.message || err), 'bad');
    }
  });

  /* 导出班级名单 */
  $('clsExportBtn')?.addEventListener('click', async () => {
    const d = new Date();
    const p2 = n => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}`;
    try {
      await api.downloadClassRoster(`班级名单_${stamp}.csv`);
    } catch (err) {
      say('导出失败：' + (err.message || err), 'bad');
    }
  });

  /* 导入名单：展开/收起 */
  $('clsImportBtn')?.addEventListener('click', () => {
    const box = $('clsImportBox');
    if (box) box.hidden = false;
    $('clsImportArea')?.focus();
  });

  /*
   * 选择 .csv 文件。
   *
   * 读进 textarea 而不是直接提交：老师能先看一眼内容对不对，
   * 再点「导入」。直接提交的话，文件里混了半角逗号、编码不对，
   * 都要等导入失败才知道。
   *
   * 读文件用 FileReader，csv 通常是几十 KB 的文本，异步读不卡界面。
   */
  $('clsPickFile')?.addEventListener('click', () => $('clsFile')?.click());

  /*
   * 把文件字节解成字符串，自动识别 UTF-8 还是 GBK。
   *
   * 为什么不能直接 `readAsText(file)`：它只按 UTF-8 读，
   * 而老师用中文 Excel「另存为 CSV」出来的默认就是 GBK ——
   * 直接读会乱码（「软件1班」变成「杞欢1鐝」这种）。
   *
   * 识别顺序：
   *   1. 有 UTF-8 BOM（EF BB BF）→ UTF-8，跳过探测
   *   2. 用 UTF-8 严格解码（fatal: true）—— 成功就说明确实是 UTF-8
   *   3. 抛错说明不是合法 UTF-8（几乎可以确定是 GBK）→ 按 gb18030 解
   *
   * 用 gb18030 而不是 gbk：它是 GBK 的超集，还能顺带兼容 GB2312，
   * 多出来的字符在名单场景用不到，但「宁多勿缺」。
   */
  function decodeCsvBytes(buf) {
    const bytes = new Uint8Array(buf);

    /* BOM 直接定编码，不用试 */
    if (bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) {
      return new TextDecoder('utf-8').decode(bytes.subarray(3));
    }

    try {
      /* fatal: true 让非法 UTF-8 抛错，而不是替换成 � 后糊弄过去 */
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      /* 不是合法 UTF-8，按 GBK 处理 */
      try {
        return new TextDecoder('gb18030').decode(bytes);
      } catch {
        /* 极老的浏览器可能不认识 gb18030，退回 gbk */
        try {
          return new TextDecoder('gbk').decode(bytes);
        } catch {
          throw new Error('浏览器不支持 GBK 解码，请把 CSV 另存为 UTF-8');
        }
      }
    }
  }

  $('clsFile')?.addEventListener('change', () => {
    const file = $('clsFile')?.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const area = $('clsImportArea');
        if (area) area.value = decodeCsvBytes(reader.result);
      } catch (err) {
        say(err.message || '读取文件失败', 'bad');
      }
    };
    reader.onerror = () => say('读取文件失败', 'bad');
    reader.readAsArrayBuffer(file);
  });

  $('clsImportCancel')?.addEventListener('click', () => {
    const box = $('clsImportBox');
    if (box) box.hidden = true;
    const area = $('clsImportArea');
    if (area) area.value = '';
  });

  /* 执行导入 */
  $('clsImportGo')?.addEventListener('click', async () => {
    const btn = $('clsImportGo');
    if (btn.disabled) return;

    const csv = ($('clsImportArea')?.value || '').trim();
    if (!csv) { say('请先粘贴名单内容，或点「导出模板」照着填', 'bad'); return; }

    btn.disabled = true;
    btn.textContent = '导入中…';
    try {
      const r = await api.adminImportRoster(csv);

      const parts = [`创建 ${r.created} 个账号`];
      if (r.newClasses?.length) parts.push(`新班 ${r.newClasses.join('、')}`);
      if (r.addedCount) parts.push(`入班 ${r.addedCount} 人`);
      if (r.skipped?.length) parts.push(`跳过 ${r.skipped.length} 个`);
      if (r.defaultPassword) parts.push(`默认密码 ${r.defaultPassword}`);

      say(`导入完成：${parts.join('，')}`, r.rowErrors?.length ? 'bad' : 'ok');

      /* 有行错误时把前几条贴到状态条，别让老师去猜哪行错了 */
      if (r.rowErrors?.length) {
        say('导入有误：' + r.rowErrors.slice(0, 5).join('；')
          + (r.rowErrors.length > 5 ? ` 等 ${r.rowErrors.length} 处` : ''), 'bad');
      }

      /* 成功后清空并收起 */
      if (r.created || r.newClasses?.length) {
        const area = $('clsImportArea');
        if (area) area.value = '';
        const box = $('clsImportBox');
        if (box) box.hidden = true;
      }
      await loadClasses();
    } catch (err) {
      say('导入失败：' + (err.message || err), 'bad');
    } finally {
      btn.disabled = false;
      btn.textContent = '导入';
    }
  });

  $('clsNewBtn')?.addEventListener('click', () => {
    resetClassForm();
    const form = $('clsForm');
    if (form) form.hidden = false;
    $('clsName')?.focus();
  });

  $('clsCancelBtn')?.addEventListener('click', resetClassForm);

  $('clsSaveBtn')?.addEventListener('click', async () => {
    const btn = $('clsSaveBtn');
    if (btn.disabled) return;

    const name = ($('clsName')?.value || '').trim();
    const note = ($('clsNote')?.value || '').trim();
    if (!name) { say('班级名称不能为空', 'bad'); return; }

    btn.disabled = true;
    try {
      if (clsState.editing) {
        await api.adminUpdateClass(clsState.editing, { name, note });
        say('已保存', 'ok');
      } else {
        await api.adminCreateClass({ name, note });
        say('班级已创建', 'ok');
      }
      resetClassForm();
      await loadClasses();
    } catch (err) {
      say(err.message || '保存失败', 'bad');
    } finally {
      btn.disabled = false;
    }
  });

  /* 成员搜索 */
  $('clsMemberSearch')?.addEventListener('input', () => {
    clsState.memberSearch = $('clsMemberSearch')?.value || '';
    renderClassMembers();
  });

  $('clsMemberAll')?.addEventListener('click', () => {
    const kw = clsState.memberSearch.trim().toLowerCase();
    const list = kw
      ? clsState.students.filter(u => (u.username + ' ' + (u.nickname || '')).toLowerCase().includes(kw))
      : clsState.students;
    for (const u of list) clsState.memberDraft.add(u.id);
    renderClassMembers();
  });

  $('clsMemberNone')?.addEventListener('click', () => {
    /* 只清当前搜索到的那些 —— 和「全选」对称 */
    const kw = clsState.memberSearch.trim().toLowerCase();
    const list = kw
      ? clsState.students.filter(u => (u.username + ' ' + (u.nickname || '')).toLowerCase().includes(kw))
      : clsState.students;
    for (const u of list) clsState.memberDraft.delete(u.id);
    renderClassMembers();
  });

  $('clsMemberClose')?.addEventListener('click', closeClassMembers);
  $('clsAnalyticsClose')?.addEventListener('click', closeClassAnalytics);
  $('clsAnalyticsCsv')?.addEventListener('click', exportClassAnalyticsCsv);

  /*
   * 保存成员。
   *
   * 只提交差异：草稿里有、服务端没有的 → add；反之 → remove。
   *
   * 全量覆盖（先清空再加）也能达到同样效果，但那会在这两步之间
   * 制造一个「班是空的」的窗口 —— 如果这时有人正好在看作业，
   * 按班级布置的作业会瞬间变成「没人需要做」。
   */
  $('clsMemberSave')?.addEventListener('click', async () => {
    const c = clsState.list.find(x => x.id === clsState.memberOf);
    if (!c) return;

    const btn = $('clsMemberSave');
    if (btn.disabled) return;

    const before = new Set((c.members || []).map(m => m.id));
    const added = [...clsState.memberDraft].filter(id => !before.has(id));
    const removed = [...before].filter(id => !clsState.memberDraft.has(id));

    if (!added.length && !removed.length) {
      say('成员没有变化', 'ok');
      return;
    }

    btn.disabled = true;
    try {
      if (added.length) await api.adminChangeClassMembers(c.id, added, 'add');
      if (removed.length) await api.adminChangeClassMembers(c.id, removed, 'remove');

      const parts = [];
      if (added.length) parts.push(`加入 ${added.length} 人`);
      if (removed.length) parts.push(`移出 ${removed.length} 人`);
      say(`已保存：${parts.join('，')}`, 'ok');

      await loadClasses();
    } catch (err) {
      say('保存失败：' + (err.message || err), 'bad');
    } finally {
      btn.disabled = false;
    }
  });

  /* ---------------- 作业发布 ---------------- */

  /* 展开/收起发布表单 */
  $('asgNewBtn')?.addEventListener('click', () => {
    const form = $('asgForm');
    if (!form) return;
    form.hidden = !form.hidden;
    if (!form.hidden) {
      prepareAsgPickers().catch(() => null);
      $('asgTitle')?.focus();
    }
  });

  /** 收起表单并把选题、选人、输入框全部复位。 */
  const resetAsgForm = () => {
    for (const id of ['asgTitle', 'asgQuestions', 'asgDue', 'asgPickSearch', 'asgWhoSearch']) {
      const el = $(id);
      if (el) el.value = '';
    }

    asgPick.qids.clear();
    asgPick.uids.clear();
    asgPick.cids.clear();
    asgPick.openTopics.clear();
    asgPick.qSearch = '';
    asgPick.uSearch = '';
    asgPick.audience = 'all';

    const all = document.querySelector('input[name="asgAudience"][value="all"]');
    if (all) all.checked = true;
    for (const id of ['asgWhoBox', 'asgClassBox']) {
      const box = $(id);
      if (box) box.hidden = true;
    }

    renderAsgPickList();
    renderAsgWhoList();

    const form = $('asgForm');
    if (form) form.hidden = true;
  };

  $('asgCancelBtn')?.addEventListener('click', resetAsgForm);

  /* 题目搜索 */
  $('asgPickSearch')?.addEventListener('input', () => {
    asgPick.qSearch = $('asgPickSearch')?.value || '';
    renderAsgPickList();
  });

  /*
   * 题号快速添加。
   *
   * 按回车（或失焦）时把输入框里的题号换算成勾选，
   * 认不出来的自动忽略 —— 老师从别处复制一串过来时，
   * 混一两个非题号的词是常事，不该整批失败。
   */
  const applyQuickIds = () => {
    const raw = ($('asgQuestions')?.value || '').trim();
    if (!raw) return;

    const known = new Set(asgPick.questions.map(q => q.id));
    const ids = raw.split(/[,，\s]+/).map(internalId).filter(Boolean);

    let added = 0;
    let unknown = 0;
    for (const id of ids) {
      if (!known.has(id)) { unknown += 1; continue; }
      if (!asgPick.qids.has(id)) added += 1;
      asgPick.qids.add(id);
    }

    if (!added && !unknown) return;

    /* 有新增就展开对应的专题，否则勾上了也看不见 */
    for (const q of asgPick.questions) {
      if (asgPick.qids.has(q.id) && q.topic) asgPick.openTopics.add(q.topic);
    }
    renderAsgPickList();

    if (unknown) say(`已添加 ${added} 题；${unknown} 个题号不存在`, 'bad');
    else say(`已添加 ${added} 题`, 'ok');
  };

  $('asgQuestions')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      applyQuickIds();
      const el = $('asgQuestions');
      if (el) el.value = '';
    }
  });

  $('asgQuestions')?.addEventListener('blur', () => {
    applyQuickIds();
    const el = $('asgQuestions');
    if (el) el.value = '';
  });

  /* 全选 / 清空（只作用于当前搜索结果 —— 用户看到什么就选什么） */
  $('asgPickAll')?.addEventListener('click', () => {
    const kw = asgPick.qSearch.trim().toLowerCase();
    const list = kw
      ? asgPick.questions.filter(q => matchesQuestion(q, kw))
      : asgPick.questions;
    for (const q of list) asgPick.qids.add(q.id);
    /* 全选后全部展开，能一眼确认选了什么 */
    for (const q of list) if (q.topic) asgPick.openTopics.add(q.topic);
    renderAsgPickList();
  });

  $('asgPickNone')?.addEventListener('click', () => {
    asgPick.qids.clear();
    renderAsgPickList();
  });

  /* 布置范围 */
  for (const radio of document.querySelectorAll('input[name="asgAudience"]')) {
    radio.addEventListener('change', () => {
      asgPick.audience = radio.value;

      const whoBox = $('asgWhoBox');
      if (whoBox) whoBox.hidden = radio.value !== 'pick';

      const clsBox = $('asgClassBox');
      if (clsBox) clsBox.hidden = radio.value !== 'class';

      /* 切到哪一档就把那一档的数据备好 */
      if (radio.value === 'pick' && !asgPick.users.length) prepareAsgPickers().catch(() => null);
      if (radio.value === 'class') prepareAsgPickers().catch(() => null);

      syncAsgCounts();
    });
  }

  /* 学生搜索 */
  $('asgWhoSearch')?.addEventListener('input', () => {
    asgPick.uSearch = $('asgWhoSearch')?.value || '';
    renderAsgWhoList();
  });

  $('asgWhoAll')?.addEventListener('click', () => {
    const kw = asgPick.uSearch.trim().toLowerCase();
    const list = kw
      ? asgPick.users.filter(u => (u.username + ' ' + (u.nickname || '')).toLowerCase().includes(kw))
      : asgPick.users;
    for (const u of list) asgPick.uids.add(u.id);
    renderAsgWhoList();
  });

  $('asgWhoNone')?.addEventListener('click', () => {
    asgPick.uids.clear();
    renderAsgWhoList();
  });

  $('asgSaveBtn')?.addEventListener('click', async () => {
    const btn = $('asgSaveBtn');
    if (btn.disabled) return;

    const title = ($('asgTitle')?.value || '').trim();
    if (!title) { say('作业名称不能为空', 'bad'); return; }

    if (!asgPick.qids.size) {
      say('至少要选一道题', 'bad');
      return;
    }

    /*
     * 选了「指定学生」或「按班级」却一个都没勾，等于布置给零个人 ——
     * 这种作业发出去只有老师自己看得见，学生端什么都没有。
     * 与其让它悄悄发出去，不如拦住。
     */
    if (asgPick.audience === 'pick' && !asgPick.uids.size) {
      say('选了「指定学生」但一个都没勾', 'bad');
      return;
    }
    if (asgPick.audience === 'class' && !asgPick.cids.size) {
      say('选了「按班级」但一个班都没勾', 'bad');
      return;
    }

    const dueRaw = $('asgDue')?.value || '';
    const dueAt = dueRaw ? new Date(dueRaw).getTime() : 0;

    /* 三档各自的 payload —— 互斥，不会同时带两种 */
    const assignees = asgPick.audience === 'pick' ? [...asgPick.uids] : [];
    const classIds = asgPick.audience === 'class' ? [...asgPick.cids] : [];

    btn.disabled = true;
    btn.textContent = '发布中…';
    try {
      await api.adminCreateAssignment({
        title,
        questionIds: [...asgPick.qids],
        dueAt,
        assignees,
        classIds,
      });

      const who = asgPick.audience === 'all'
        ? `全体 ${asgPick.users.length} 人`
        : asgPick.audience === 'class'
          ? `${classIds.length} 个班`
          : `${assignees.length} 人`;

      say(`作业已发布 · ${asgPick.qids.size} 题 · ${who}`, 'ok');

      resetAsgForm();
      await refresh();
    } catch (err) {
      say('发布失败：' + (err.message || err), 'bad');
    } finally {
      btn.disabled = false;
      btn.textContent = '发布';
    }
  });

  /*
   * 数据备份。
   *
   * 两种产物分开两个按钮，文件名与服务端保持同一规则：
   *
   *   code-judge-daily-<yyyymmdd>-<HHmm>.json     仅用户数据
   *   code-judge-snapshot-<yyyymmdd>-<HHmm>.json  整站快照
   *
   * 种类写进名字是必要的 —— 两者用途不同，混在同一个下载目录里，
   * 真要恢复时得逐个打开看 `format` 字段才知道拿的是哪一份。
   *
   * 时分也写进去：只到日期的话，同一天导出两次，后一份会静默覆盖前一份。
   */
  const bindBackup = (btnId, mode, label, okText) => {
    const btn = $(btnId);
    if (!btn) return;

    btn.addEventListener('click', async () => {
      if (btn.disabled) return;
      btn.disabled = true;
      btn.textContent = '打包中…';

      try {
        const d = new Date();
        const p2 = n => String(n).padStart(2, '0');
        const stamp = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}`
          + `-${p2(d.getHours())}${p2(d.getMinutes())}`;
        const kind = mode === 'full' ? 'snapshot' : 'daily';

        await api.adminBackup(`code-judge-${kind}-${stamp}.json`, mode);
        say(okText, 'ok');
      } catch (err) {
        say('备份失败：' + (err.message || err), 'bad');
      } finally {
        btn.disabled = false;
        btn.textContent = label;
      }
    });
  };

  bindBackup('backupBtn', 'daily', '日常导出', '日常导出已下载，请妥善保管');
  bindBackup('snapshotBtn', 'full', '整站快照', '整站快照已下载，密钥请另行保管');

  /*
   * 校验备份文件。
   *
   * 恢复本身必须停服执行（内存缓存、SQLite 连接、写锁都假定
   * 数据目录只被一个进程持有），后台不提供一键恢复。
   *
   * 但「这份备份能不能用」可以在线判断 —— 格式、逐文件校验和、
   * 当前密钥指纹是否与备份匹配，三项都查。这是恢复前最容易出错的
   * 一环：拿着上一台机器的备份、却配了这一台机器的 vault.key，
   * 恢复完发现源码全是乱码。
   */
  let pickedSnapshot = null;

  const fileInput = $('restoreFile');
  const checkBtn = $('restoreCheck');
  const resultBox = $('restoreResult');

  const paintRestore = (report) => {
    if (!resultBox) return;
    resultBox.hidden = false;
    resultBox.replaceChildren();

    const head = document.createElement('p');
    head.className = report.ok ? 'restore-ok' : 'restore-bad';
    head.textContent = report.ok
      ? `校验通过 · ${report.fileCount} 个文件 · ${report.mode === 'full' ? '整站快照' : '日常导出'}`
      : `校验未通过 · ${(report.problems || []).length} 项问题`;
    resultBox.append(head);

    /* 密钥检查逐项列：required 的那几个不匹配，恢复后已加密数据打不开 */
    const keys = Array.isArray(report.keyChecks) ? report.keyChecks : [];
    const badKeys = keys.filter(k => k.status !== 'ok');
    const keyText = !keys.length
      ? ''
      : badKeys.length
        ? `密钥不匹配（${badKeys.map(k => k.label || k.file).join('、')}）`
        : '密钥匹配';

    const meta = document.createElement('p');
    meta.className = 'note';
    meta.textContent = [
      `格式 ${report.format || '(无)'}`,
      report.exportedAt ? `导出 ${new Date(report.exportedAt).toLocaleString()}` : '',
      keyText,
    ].filter(Boolean).join(' · ');
    resultBox.append(meta);

    for (const p of report.problems || []) {
      const line = document.createElement('p');
      line.className = 'restore-bad';
      line.textContent = '· ' + p;
      resultBox.append(line);
    }

    if (!report.ok) return;

    /*
     * 校验通过才给「立即恢复」入口。
     *
     * 恢复期间服务不中断，只短暂拒绝写请求 —— 读请求全程可用，
     * 页面上看得到「正在恢复，请稍候」。写请求会收到 503，
     * 几秒后重试即可，不需要任何人重启进程。
     */
    const actions = document.createElement('div');
    actions.className = 'restore-actions';

    const applyBtn = document.createElement('button');
    applyBtn.type = 'button';
    applyBtn.className = 'btn small';
    applyBtn.textContent = '立即恢复（不停服）';

    applyBtn.addEventListener('click', async () => {
      const sure = window.confirm(
        '恢复会用这份备份覆盖当前全部数据。\n\n'
        + '耗时通常在一秒以内，期间提交类操作会被拒绝（提示几秒后重试），'
        + '浏览不受影响。\n\n'
        + '现有数据会归档到 data/.pre-restore-* 目录，可手工退回。\n\n'
        + '确定继续？',
      );
      if (!sure) return;

      applyBtn.disabled = true;
      applyBtn.textContent = '恢复中…';

      /* 恢复很快，轮询主要用于把「停写 / 替换 / 重载」显示出来 */
      const phaseText = { draining: '等待进行中的写完成', swapping: '替换数据文件', reloading: '重载缓存与数据库' };
      const timer = setInterval(async () => {
        try {
          const s = await api.adminRestoreStatus();
          if (s?.phase && s.phase !== 'idle') {
            applyBtn.textContent = '恢复中：' + (phaseText[s.phase] || s.phase);
          }
        } catch { /* 恢复期间偶尔失败正常 */ }
      }, 400);

      const startedAt = Date.now();

      try {
        const r = await api.adminApplyRestore(pickedSnapshot, false);
        clearInterval(timer);
        applyBtn.textContent = '已恢复';

        resultBox.replaceChildren();
        const ok = document.createElement('p');
        ok.className = 'restore-ok';
        ok.textContent = `恢复完成 · ${r.written?.length || 0} 个文件 · 用时 ${Date.now() - startedAt}ms`;
        resultBox.append(ok);

        const detail = document.createElement('p');
        detail.className = 'note';
        detail.textContent = [
          r.archive ? `原数据已归档到 ${r.archive}` : '',
          r.drainMs ? `等待写完成 ${r.drainMs}ms` : '无需等待写请求',
          (r.reloadFailed || []).length ? `清理失败：${r.reloadFailed.map(x => x.name).join('、')}` : '',
        ].filter(Boolean).join(' · ');
        resultBox.append(detail);

        const tip = document.createElement('p');
        tip.className = 'note';
        tip.textContent = '页面将在 2 秒后自动刷新。其他已打开的页面需要手动刷新才能看到新数据。';
        resultBox.append(tip);

        setTimeout(() => location.reload(), 2000);
      } catch (err) {
        clearInterval(timer);
        applyBtn.disabled = false;
        applyBtn.textContent = '立即恢复（不停服）';

        const bad = document.createElement('p');
        bad.className = 'restore-bad';
        bad.textContent = '恢复失败：' + (err.message || err);
        resultBox.append(bad);
      }
    });

    const keep = document.createElement('p');
    keep.className = 'note';
    keep.textContent = '也可以用命令行停服恢复：node tools/restore-backup.js <这份文件>';
    keep.style.marginTop = '6px';

    actions.append(applyBtn);
    resultBox.append(actions, keep);
  };

  $('restorePick')?.addEventListener('click', () => fileInput?.click());

  fileInput?.addEventListener('change', async () => {
    const f = fileInput.files?.[0];
    pickedSnapshot = null;
    if (checkBtn) checkBtn.disabled = true;
    if (resultBox) resultBox.hidden = true;

    if (!f) return;

    try {
      const text = await f.text();
      pickedSnapshot = JSON.parse(text);
      if (checkBtn) {
        checkBtn.disabled = false;
        checkBtn.textContent = '校验 ' + (f.name || '这份备份');
      }
    } catch (err) {
      if (resultBox) {
        resultBox.hidden = false;
        resultBox.replaceChildren();
        const p = document.createElement('p');
        p.className = 'restore-bad';
        p.textContent = '读取失败：不是合法的备份 JSON（' + (err.message || err) + '）';
        resultBox.append(p);
      }
    }
  });

  checkBtn?.addEventListener('click', async () => {
    if (!pickedSnapshot) return;
    checkBtn.disabled = true;
    const old = checkBtn.textContent;
    checkBtn.textContent = '校验中…';

    try {
      paintRestore(await api.adminVerifyRestore(pickedSnapshot));
    } catch (err) {
      if (resultBox) {
        resultBox.hidden = false;
        resultBox.replaceChildren();
        const p = document.createElement('p');
        p.className = 'restore-bad';
        p.textContent = '校验失败：' + (err.message || err);
        resultBox.append(p);
      }
    } finally {
      checkBtn.disabled = false;
      checkBtn.textContent = old;
    }
  });

  /*
   * 导出全部考试记录。
   *
   * 单场成绩的导出在「成绩」弹层里（那条带每人每题得分）；
   * 这里导的是**一览**：名称、时间、题数、应考与交卷人数。
   * 期末要汇总一学期的所有测验时，逐个点开复制太慢了。
   */
  $('examExportAll')?.addEventListener('click', async () => {
    const btn = $('examExportAll');
    if (btn.disabled) return;
    btn.disabled = true;

    try {
      const d = new Date();
      const p2 = n => String(n).padStart(2, '0');
      const stamp = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}`;
      await api.adminExportExams(`考试记录_${stamp}.csv`);
      say('已导出全部考试记录', 'ok');
    } catch (err) {
      say('导出失败：' + (err.message || err), 'bad');
    } finally {
      btn.disabled = false;
    }
  });

  $('importClearBtn').addEventListener('click', () => {
    $('importBox').value = '';
    updateImport();
    $('importFileName').textContent = '';
    $('importStatus').hidden = true;
    $('importFile').value = '';
  });

  $('importFile').addEventListener('change', e => {
    const file = e.target.files && e.target.files[0];
    if (file) loadImportFile(file).catch(err => say('读取失败：' + (err.message || err), 'bad'));
  });
  $('cancelEditBtn').addEventListener('click', () => {
    setEditMode(null);
    say('已取消编辑', '');
  });
  $('scopeSearch').oninput = filterScope;
  for (const id of ['scopeAllBtn','scopeNoneBtn']) {
    $(id).onclick = () => {
      for (const cb of $('newExamScope').querySelectorAll('.q-item:not([hidden]) .q-cb')) {
        cb.checked = id === 'scopeAllBtn';
      }
      syncTopicHeads();
      updateScopeInfo();
    };
  }

  eventsView = createEvents({
    api, $, say, fmtTime, tinyBtn, canView, showView, currentView, refresh,
    isNavigationReady: () => navigationReady,
  });
  dashboardView = createDashboard({ api, $, say, metrics, renderTable });
  qualityView = createQuality({ api, $, say, metrics, renderTable, downloadText, fmtTime });
  backupsView = createBackups({ api, $, say, fmtTime, fmtBytes, renderTable });
  proctorView = createProctorReview({ api, $, say, fmtTime, metrics });
  schedulerView = createScheduler({ api, $, say, metrics, renderTable, tinyBtn, canWrite });
  bindInsights();
  schedulerView.bindScheduler();
  applyAdminPermissions();
  /* 地址栏指向无权限的视图（收藏夹/分享链接）时，切回第一个可用视图 */
  if (adminPerms && !adminPerms.views.includes(currentView())) {
    const fallback = firstAllowedView();
    history.replaceState(null, '', '#' + fallback);
    showView(fallback, { scroll: false });
  }
  navigationReady = true;
  eventsView?.loadEvents().catch(() => null);
  installNavigator(() => $('qPreview').hidden, () =>
    [...document.querySelectorAll('.nav-item[data-view]')].filter(btn => !btn.hidden)
      .map(btn => ['后台', btn.textContent.trim(), () => btn.click()]));
  await refresh({ entering: true });
  /*
   * 手动刷新。
   *
   * 自动刷新 5 / 15 秒一次够日常用，但「刚收完卷想立刻看结果」
   * 这类场景等一轮就是多余。按一下立刻拉，按钮转 0.6 秒表示受理了。
   */
  $('reloadBtn')?.addEventListener('click', async () => {
    const btn = $('reloadBtn');
    if (!btn || btn.disabled) return;

    btn.disabled = true;
    btn.classList.add('is-spinning');

    try {
      if (await refresh({ entering: true })) say('已刷新', 'ok');
    } catch (err) {
      say('刷新失败：' + (err.message || err), 'bad');
    } finally {
      /* 转半圈就停：转太久反而让人以为卡住了 */
      setTimeout(() => {
        btn.disabled = false;
        btn.classList.remove('is-spinning');
      }, 600);
    }
  });

  /*
   * 自动刷新。
   *
   * 原来固定 30 秒一次 —— 学生交卷后老师要等半分钟才能看到状态变化，
   * 而这段时间里他可能正盯着「进行中」那三个字决定要不要收卷。
   *
   * 现在分两档：
   *   · 有考试正在进行 → 5 秒（这段最需要及时）
   *   · 其它时候       → 15 秒
   *
   * 页面不可见时不刷新：切到别的标签页还在拉数据纯属浪费，
   * 回来时会立刻补一次。
   */
  let tickTimer = null;

  const schedule = () => {
    if (tickTimer) clearTimeout(tickTimer);

    const busy = liveExam;
    const gap = busy ? 5000 : 15000;

    tickTimer = setTimeout(async () => {
      if (!document.hidden) await refresh({ automatic: true });
      schedule();
    }, gap);
  };

  /* 切回来立刻刷一次，不用等下一个周期 */
  document.addEventListener('visibilitychange', () => {
    paintSyncStatus();
    if (!document.hidden) refresh({ automatic: true }).catch(() => null);
  });

  schedule();
}

/* ---------------- 账号详情 ---------------- */

let acctBound = false;

/** 距下次可改昵称还有几天（0 表示现在就能改）。 */
function renameWaitDays(user) {
  const last = Number(user?.nicknameChangedAt) || 0;
  if (!last) return 0;
  const wait = 30 * 86400000 - (Date.now() - last);
  return wait > 0 ? Math.ceil(wait / 86400000) : 0;
}

/** 把当前用户的信息铺进弹层。 */
function renderAccountModal() {
  const list = $('acctList');
  if (!list || !me) return;

  list.replaceChildren();

  const row = (label, value, opts = {}) => {
    const dt = document.createElement('dt');
    dt.textContent = label;

    const dd = document.createElement('dd');
    if (opts.fixed) dd.className = 'is-fixed';

    if (opts.role) {
      const tag = document.createElement('span');
      /* 和学生端一致：超管是独立的一档，用金色区分 */
      tag.className = 'acct-role'
        + (opts.super ? ' is-super' : opts.role === 'admin' ? ' is-admin' : opts.role !== 'student' ? ' is-staff' : '');
      tag.textContent = opts.super ? '超级管理员' : roleName(opts.role);
      dd.append(tag);
    } else {
      dd.textContent = value || '—';
    }

    list.append(dt, dd);
  };

  row('昵称', me.nickname || me.username);
  /* 用户名单独标注不可修改，免得有人以为能在这里改 */
  row('用户名', me.username, { fixed: true });
  row('角色', '', { role: me.role, super: me.super });
  /* 和学生端同一条信息，管理员通常不在任何班，显示「—」 */
  const myClasses = Array.isArray(me.classes) ? me.classes : [];
  row('班级', myClasses.length ? myClasses.map(c => c.name).join('、') : '未加入任何班级');
  row('注册时间', me.createdAt ? fmtTime(me.createdAt) : '—');
  row('最近登录', me.lastLoginAt ? fmtTime(me.lastLoginAt) : '—');

  /*
   * 冷却期不再单独占一行。
   *
   * 「还需 N 天」的信息已经通过禁用「修改昵称」按钮 + 按钮的 title
   * 表达出来了 —— 列表里再写一遍是重复，而且「现在可以改」这种
   * 常态占着一行位置，读起来像在强调一件不需要注意的事。
   */
  const wait = renameWaitDays(me);

  const note = $('acctNote');
  if (note) {
    note.textContent = wait > 0
      ? '昵称每月只能改一次；用户名是登录凭据，不支持修改。'
      : '用户名是登录凭据，不支持修改；昵称每月可改一次。';
  }

  /* 冷却期内禁用改名按钮，而不是点了才报错 */
  const renameBtn = $('acctRename');
  if (renameBtn) {
    renameBtn.disabled = wait > 0;
    renameBtn.title = wait > 0 ? `还需 ${wait} 天才能再改` : '每月可改一次';
  }

  /* 设备列表异步加载，不挡弹层打开 */
  loadDeviceList().catch(() => null);
}

/**
 * 在线设备（后台版）。
 *
 * 和学生端那份逻辑一致，只是这边是独立模块，不能直接复用 ——
 * 抽到公共模块要动 import 图，为这三十行不值得。
 */
async function loadDeviceList() {
  const box = $('acctDeviceList');
  const count = $('acctDeviceCount');
  if (!box) return;

  let data = null;
  try {
    data = await api.mySessions();
  } catch {
    if (count) count.textContent = '';
    return;
  }

  const rows = data?.rows || [];
  if (count) count.textContent = `${rows.length} / ${data?.max || 3}`;

  box.replaceChildren();

  if (!rows.length) {
    const p = document.createElement('p');
    p.className = 'note';
    p.textContent = '没有其他设备在线';
    box.append(p);
    return;
  }

  /** UA → 「Chrome · Windows」；拿不到就返回空，交给调用方措辞。 */
  const prettyUa = (ua) => {
    const s = String(ua || '').trim();
    if (!s) return '';

    /* 不带 Mozilla 的 UA 不猜浏览器名 —— 对脚本类客户端没有意义 */
    if (!/Mozilla|Chrome|Safari|Firefox|Edg|OPR/i.test(s)) return '未知客户端';

    const browser = /Edg\//.test(s) ? 'Edge'
      : /Firefox\//.test(s) ? 'Firefox'
        : /Chrome\//.test(s) ? 'Chrome'
          : /Safari\//.test(s) ? 'Safari'
            : '其他浏览器';
    const os = /Windows/.test(s) ? 'Windows'
      : /iPhone|iPad/.test(s) ? 'iOS'
        : /Android/.test(s) ? 'Android'
          : /Mac OS X/.test(s) ? 'macOS'
            : /Linux/.test(s) ? 'Linux' : '';
    return os ? `${browser} · ${os}` : browser;
  };

  for (const r of rows) {
    const row = document.createElement('div');
    row.className = 'acct-device' + (r.current ? ' is-current' : '');

    const main = document.createElement('div');
    main.className = 'acct-device-main';

    const ua = prettyUa(r.ua);
    const name = document.createElement('b');
    /* 不写「未知设备」—— 那听着像被人登录了，实际多半只是老会话没记录 */
    name.textContent = (ua || '未记录设备') + (r.current ? '（本机）' : '');
    if (!ua) name.classList.add('is-unknown');

    const meta = document.createElement('span');
    meta.className = 'note';
    meta.textContent = [
      r.ip ? `IP ${r.ip}.*` : '',
      r.at ? `登录于 ${fmtTime(r.at)}` : '',
    ].filter(Boolean).join(' · ');

    main.append(name, meta);

    if (!r.current) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn small btn-quiet';
      btn.textContent = '下线';
      btn.addEventListener('click', async () => {
        if (!window.confirm('把这台设备登出？它下次操作时需要重新登录。')) return;
        btn.disabled = true;
        try {
          await api.kickMySession(r.id);
          say('已将该设备下线', 'ok');
          await loadDeviceList();
        } catch (err) {
          say(err.message || '操作失败', 'bad');
          btn.disabled = false;
        }
      });
      row.append(main, btn);
    } else {
      row.append(main);
    }

    box.append(row);
  }
}

function openAccountModal() {
  const modal = $('acctModal');
  if (!modal) return;

  renderAccountModal();
  modal.hidden = false;

  const badge = $('userBadge');
  if (badge) badge.setAttribute('aria-expanded', 'true');

  /* 焦点移进弹层，键盘用户不用再 Tab 半天 */
  $('acctClose')?.focus();
}

function closeAccountModal() {
  const modal = $('acctModal');
  if (!modal) return;

  modal.hidden = true;
  const badge = $('userBadge');
  if (badge) {
    badge.setAttribute('aria-expanded', 'false');
    badge.focus();
  }
}

/**
 * 绑定弹层的交互。
 *
 * 重复初始化时避免重复绑定。
 */
function bindAccountModal() {
  if (acctBound) return;
  acctBound = true;

  const modal = $('acctModal');
  if (!modal) return;

  $('userBadge')?.addEventListener('click', openAccountModal);
  $('acctClose')?.addEventListener('click', closeAccountModal);

  /* 点遮罩关闭，点面板内部不关 */
  modal.addEventListener('click', e => {
    if (e.target === modal) closeAccountModal();
  });

  /*
   * 题目预览的关闭。
   *
   * 单独绑而不是复用账号弹层那套 —— 两者的「打开态」是独立变量，
   * 混在一起会出现「关掉预览把账号弹层也关了」。
   */
  const closePreview = () => {
    const box = $('qPreview');
    if (box) box.hidden = true;
    const i = bank.visible.findIndex(q => q.id === bank.preview);
    bank.preview = null;
    $('qTable').querySelectorAll('.q-title-btn')[i]?.focus({ preventScroll: true });
  };

  $('qPreviewClose')?.addEventListener('click', closePreview);

  $('qPreview')?.addEventListener('click', e => {
    /* 点遮罩关闭；点面板内部不关 */
    if (e.target === $('qPreview')) closePreview();
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !modal.hidden) closeAccountModal();
  });

  /* 改昵称 */
  $('acctRename')?.addEventListener('click', async () => {
    if (!me) return;

    const current = me.nickname || me.username;
    const next = window.prompt(
      `修改昵称（当前：${current}）\n\n· 2–16 个字符\n· 每月只能改一次\n· 用户名不可修改`,
      current,
    );
    if (next === null) return;

    const trimmed = String(next).trim();
    if (!trimmed || trimmed === current) return;

    const btn = $('acctRename');
    if (btn) btn.disabled = true;

    try {
      const r = await api.updateNickname(trimmed);
      if (r?.user) {
        me = r.user;
        /* 页头徽标跟着换 */
        const badge = $('userBadge');
        if (badge) badge.textContent = (me.nickname || me.username) + ' · 管理员';
        renderAccountModal();
        say('昵称已更新', 'ok');
      }
    } catch (err) {
      say('改昵称失败：' + (err?.message || '未知错误'), 'bad');
    } finally {
      if (btn) btn.disabled = renameWaitDays(me) > 0;
    }
  });

  /* 弹层里的退出，和页头那个走同一条路 */
  $('acctLogout')?.addEventListener('click', async () => {
    try { await api.logout(); } catch { /* 失败也按已登出处理 */ }
    location.reload();
  });
}

main();

import {mountJudgeLab} from './judge-lab.js';
mountJudgeLab();

/* 会话中途失效：回到登录页并说明原因，而不是让后台各面板反复报「请先登录」。 */
window.addEventListener('pyexam:unauthorized', event => {
  try { sessionStorage.setItem('pyexam:authNotice', event?.detail?.message || '登录状态已失效，请重新登录。'); } catch { /* 忽略 */ }
  try { if (api.clearAuth) api.clearAuth(); } catch { /* 忽略 */ }
  setTimeout(() => { location.href = '/'; }, 60);
});
