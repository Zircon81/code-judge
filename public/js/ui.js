import {tile} from './screen-mark.js';
import { questionCode } from './question-codes.js';
/**
 * 渲染层：只负责把数据画到 DOM，不含业务判断。
 */
import { STATUS_TEXT } from './judge.js';
import { formatTime, difficultyLabel } from './format.js';
import { optionLabel, matchesQuestion, renderStatement, markDifficulty } from './statement.js';
import { richTextInto } from './md.js';
import { groupOfTopic, groupTopics, groupProgress } from './topic-groups.js';

export const $ = id => document.getElementById(id);

export function setStatus(text, kind = '') {
  const node = $('stateBadge');
  node.className = 'status ' + kind;
  node.textContent = text;
}

export function setRuntime(text, kind = '') {
  const node = $('runtimeBadge');
  node.className = 'status ' + kind;
  node.textContent = text;
}

export function setServer(online, info) {
  // 判题约束以服务端下发的为准：前后端各写一份迟早会脱节
  if (info && info.limits) {
    if (Number.isFinite(info.limits.timeoutMs)) LIMITS.timeoutMs = info.limits.timeoutMs;
    if (Number.isFinite(info.limits.memKb)) LIMITS.memKb = info.limits.memKb;
    if (Number.isFinite(info.limits.pythonTimeoutMs)) LIMITS.pythonTimeoutMs = info.limits.pythonTimeoutMs;
    if (Number.isFinite(info.limits.pythonMemKb)) LIMITS.pythonMemKb = info.limits.pythonMemKb;
  }

  const node = $('serverBadge');
  if (online) {
    node.className = 'status ok';
    node.textContent = '服务端在线' + (info?.python ? '' : '（无 Python）');
  } else {
    node.className = 'status bad';
    node.textContent = '服务端离线';
  }

  setIsolation(info?.isolation);
}

/**
 * 判题隔离方式。
 *
 * 容器隔离和进程内沙箱的安全强度差很多（C/C++ 尤其明显），
 * 所以这个状态必须一直挂在界面上，而不是只在启动日志里出现过一次。
 *
 * 离线时隐藏 —— 那时候连服务端都连不上，谈隔离没有意义。
 */
export function setIsolation(isolation) {
  const node = $('isolationBadge');
  if (!node) return;

  if (!isolation || !isolation.kind) {
    node.hidden = true;
    return;
  }

  const isDocker = isolation.kind === 'docker';
  const fallback = {
    docker: '有对应镜像的判题任务使用 Docker 隔离。',
    jobrunner: 'Docker 未运行，C/C++ 由 Windows 作业对象限制内存与进程数；Python 使用进程内沙箱',
    process: 'Python 使用进程内沙箱，C/C++ 需要 Docker 或作业对象',
  };
  node.hidden = false;
  node.className = 'status' + (isDocker ? ' ok' : ' warn');
  node.textContent = isolation.label || (isDocker ? '容器隔离' : '进程内沙箱');
  node.title = isolation.reason || fallback[isolation.kind] || '';
}

/* ---------------- 练习 / 考试模式 ---------------- */

/** 把毫秒格式化成 mm:ss（超过 1 小时则 h:mm:ss）。 */
/** KB → 人类可读的内存大小。取不到值时不显示。 */
function formatMem(kb) {
  if (!kb || kb < 0) return '';
  if (kb < 1024) return kb + ' KB';
  return (kb / 1024).toFixed(1) + ' MB';
}

export function formatClock(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const s = total % 60;
  const m = Math.floor(total / 60) % 60;
  const h = Math.floor(total / 3600);
  const pad = n => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/** 刷新倒计时；剩余 5 分钟内转为红色。 */
export function updateClock(ms) {
  const node = $('examClock');
  if (!node) return;
  node.textContent = formatClock(ms);
  const wrap = node.closest('.exam-rest');
  if (wrap) wrap.classList.toggle('is-low', ms <= 5 * 60 * 1000);
}

/**
 * 按模式收起不该出现的面板。
 * 注意这只是体验层——真正的拦截在服务端，改这里绕不过去。
 */
export function applyMode(mode, exam) {
  const isExam = mode === 'exam';

  // 挂在 body 上供 CSS 用：考试期间题面不可选中，练习模式可以
  document.body.classList.toggle('is-exam', isExam);

  const badge = $('modeBadge');
  badge.textContent = isExam ? '考试模式' : '练习模式';
  badge.className = 'mode-badge' + (isExam ? ' is-exam' : '');



  $('examBar').hidden = !isExam;
  if (isExam && exam) {
    $('examName').textContent = exam.title || '考试进行中';
    updateClock(exam.remainingMs || 0);
  }

  /*
   * 考试锁屏。
   *
   * 上一版刻意不弹：那时的问题是「一进页面就用整屏遮罩盖住，
   * 刷新一次弹一次」，改成只显示上方状态条。
   *
   * 但那样也放开了另一件事：学生进页面就能看到题、能作答，
   * 全屏和粘贴拦截要等他自己点「进入考试」才生效 ——
   * 不点的话等于没有监考。
   *
   * 现在的口径是：**必须点过「进入考试」才能看题**。
   *   · 未进入（guard.active 为 false）→ 锁屏挡住，可以点按钮
   *   · 已进入 → 锁屏收起
   *   · 交卷后的等待遮罩优先级更高，由 syncSubmitWait 单独控制
   */
  const lock = $('examLock');
  if (lock) {
    if (!isExam) {
      lock.hidden = true;
      delete lock.dataset.entered;
    } else if (lock.dataset.entered !== '1') {
      lock.hidden = false;
    }
  }

  // 参考答案整块收起
  if (isExam) $('solutionBox').hidden = true;

  // 提交历史（含源码）整卡隐藏
  const historyCard = $('historyList') ? $('historyList').closest('.card') : null;
  if (historyCard) historyCard.hidden = isExam;
}

/**
 * 考试中心：进行中的考试 + 历史记录。
 * @param {{current:object, history:object}} data
 * @param {{onEnter:Function, onPick:Function, onPage:Function}} handlers
 */
export function showExamHub(data, handlers) {
  const { current = null, history = null } = data;
  const { onEnter = null, onPick = null, onPage = null, onClose = null } = handlers || {};

  // 渲染到页面顶部的独立卡片，而不是判题结果区：
  // 结果区在页面中部偏下，点完按钮内容出现在那里，用户不滚动就以为"没反应"。
  const area = $('examHub');
  area.hidden = false;
  area.replaceChildren();

  const head = document.createElement('div');
  head.className = 'card-head';

  const title = document.createElement('strong');
  title.textContent = '考试中心';

  head.append(title);

  if (onClose) {
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'tiny';
    close.textContent = '收起';
    close.addEventListener('click', onClose);
    head.append(close);
  }

  area.append(head);

  /* ① 正在进行 / 即将开始 */
  const live = current && current.mode === 'exam' ? current.exam : null;
  const next = current && current.nextExam ? current.nextExam : null;

  if (live) {
    const card = document.createElement('div');
    card.className = 'exam-live';

    const text = document.createElement('div');
    text.className = 'el-text';

    const name = document.createElement('span');
    name.className = 'el-name';
    name.textContent = live.title || '考试进行中';

    const meta = document.createElement('span');
    meta.className = 'el-meta';
    meta.textContent = `剩余 ${formatClock(live.remainingMs)} · ${(live.questionIds || []).length} 题`;

    text.append(name, meta);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn judge';
    btn.textContent = '进入考试';
    btn.addEventListener('click', () => onEnter && onEnter(live));

    card.append(text, btn);
    area.append(card);
  } else if (next) {
    const card = document.createElement('div');
    card.className = 'exam-live is-pending';

    const text = document.createElement('div');
    text.className = 'el-text';

    const name = document.createElement('span');
    name.className = 'el-name';
    name.textContent = next.title || '待开始考试';

    /*
     * 给出开始时刻而不只是「还有 N 分钟」。
     *
     * 只说相对时间，学生无法判断「要不要先去吃饭」；
     * 两种都写，既能马上知道多久，也能对上钟表。
     */
    const at = next.startAt ? new Date(next.startAt) : null;
    const p2 = n => String(n).padStart(2, '0');
    const clock = at ? `${p2(at.getHours())}:${p2(at.getMinutes())}` : '';

    const meta = document.createElement('span');
    meta.className = 'el-meta';

    const mins = Math.max(0, Math.ceil((Number(next.startsInMs) || 0) / 60000));
    const when = mins >= 1440
      ? `${Math.floor(mins / 1440)} 天后`
      : mins >= 60
        ? `${Math.floor(mins / 60)} 小时 ${mins % 60} 分钟后`
        : `${mins} 分钟后`;

    meta.textContent = clock ? `${clock} 开始 · 还有 ${when}` : `还有 ${when}`;

    /* 十分钟以内标红：这时候该准备了 */
    if (mins <= 10) card.classList.add('is-soon');

    text.append(name, meta);
    card.append(text);
    area.append(card);
  } else {
    /*
     * 空态给出引导而非陈述。
     *
     * 「当前没有安排中的考试」只说明状态，不告诉人下一步做什么 ——
     * 学生看到这句仍然不知道考试从哪来、什么时候会有。
     */
    const none = document.createElement('div');
    none.className = 'hub-empty';

    const icon = document.createElement('span');
    icon.className = 'hub-empty-icon';
    icon.textContent = '考';

    const lines = document.createElement('div');
    lines.className = 'hub-empty-text';

    const t1 = document.createElement('b');
    t1.textContent = '当前没有安排中的考试';

    const t2 = document.createElement('span');
    t2.textContent = '考试由教师在后台发布，发布后此处会出现倒计时与「进入考试」按钮，页面每 15 秒自动刷新。';

    lines.append(t1, t2);
    none.append(icon, lines);
    area.append(none);
  }

  /* ② 历史记录 */
  const list = document.createElement('div');
  list.className = 'hub-history';
  area.append(list);

  const summary = history?.summary || null;

  if (!history || !history.total) {
    const empty = document.createElement('div');
    empty.className = 'hub-empty is-small';

    const icon = document.createElement('span');
    icon.className = 'hub-empty-icon';
    icon.textContent = '绩';

    const lines = document.createElement('div');
    lines.className = 'hub-empty-text';

    const t1 = document.createElement('b');
    t1.textContent = '还没有参加过考试';

    const t2 = document.createElement('span');
    t2.textContent = '交卷后成绩会归档在这里，可随时回看每场的得分、用时与作答明细。';

    lines.append(t1, t2);
    empty.append(icon, lines);
    list.append(empty);
    return;
  }

  /* ③ 成绩概览：只在有记录时出现 */
  if (summary && summary.count) {
    const stats = document.createElement('div');
    stats.className = 'hub-stats';

    const cards = [
      { label: '参加场次', value: summary.count, unit: '场', tone: '' },
      {
        label: '平均得分率',
        value: summary.avgPercent,
        unit: '%',
        tone: summary.avgPercent >= 60 ? 'on' : (summary.avgPercent > 0 ? 'warn' : ''),
      },
      {
        label: '最好成绩',
        value: summary.bestPercent ?? 0,
        unit: '%',
        tone: (summary.bestPercent ?? 0) >= 100 ? 'on' : '',
      },
      { label: '违规记录', value: summary.violations, unit: '次', tone: summary.violations ? 'bad' : '' },
    ];

    for (const c of cards) {
      const box = document.createElement('div');
      box.className = 'hub-stat' + (c.tone ? ' is-' + c.tone : '');

      const num = document.createElement('b');
      num.className = 'hub-stat-num';
      num.textContent = String(c.value);

      const unit = document.createElement('i');
      unit.className = 'hub-stat-unit';
      unit.textContent = c.unit;

      const label = document.createElement('span');
      label.className = 'hub-stat-label';
      label.textContent = c.label;

      num.append(unit);
      box.append(num, label);
      stats.append(box);
    }

    list.append(stats);
  }

  const historyHead = document.createElement('strong');
  historyHead.className = 'hub-history-title';
  historyHead.textContent = `历史记录（共 ${history.total} 场）`;
  list.append(historyHead);

  const wrap = document.createElement('div');
  wrap.className = 'history-pick';

  for (const e of history.exams || []) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'history-row';
    row.disabled = e.status === 'active';

    const main = document.createElement('div');
    main.className = 'hr-body';

    const line1 = document.createElement('span');
    line1.className = 'hr-main';
    line1.textContent = e.title;

    const line2 = document.createElement('span');
    line2.className = 'hr-sub';

    const at = new Date(e.startAt);
    const p2 = n => String(n).padStart(2, '0');
    const parts = [
      `${at.getFullYear()}-${p2(at.getMonth() + 1)}-${p2(at.getDate())} ${p2(at.getHours())}:${p2(at.getMinutes())}`,
      `${e.questionCount} 题`,
      `答对 ${e.solved ?? 0} 题`,
    ];

    /*
     * 违规次数只在大于 0 时显示。
     * 每场都挂一个「违规 0 次」，会让正常记录看起来像被标记过。
     */
    if (Number(e.violations) > 0) parts.push(`违规 ${e.violations} 次`);

    line2.textContent = parts.join(' · ');
    main.append(line1, line2);

    /* 分数与得分率：分数是绝对值，得分率便于跨场比较 */
    const right = document.createElement('div');
    right.className = 'hr-right';

    const score = document.createElement('span');
    score.className = 'hr-score';
    score.textContent = `${e.score} / ${e.total}`;

    const pct = document.createElement('span');
    pct.className = 'hr-pct';

    const percent = Number(e.percent) || 0;
    pct.textContent = percent + '%';
    if (percent >= 100) pct.classList.add('is-full');
    else if (percent < 60) pct.classList.add('is-low');

    right.append(score, pct);

    /* 满分徽标：一眼找出考得最好的一场 */
    if (percent >= 100 && Number(e.total) > 0) {
      const badge = document.createElement('span');
      badge.className = 'hr-badge';
      badge.textContent = '满分';
      main.append(badge);
    }

    row.append(main, right);
    if (e.status !== 'active' && onPick) row.addEventListener('click', () => onPick(e.id));
    wrap.append(row);
  }

  list.append(wrap);

  if (history.totalPages > 1 && onPage) {
    const pager = document.createElement('div');
    pager.className = 'pager';

    const prev = document.createElement('button');
    prev.type = 'button';
    prev.className = 'tiny';
    prev.textContent = '上一页';
    prev.disabled = history.page <= 1;
    prev.addEventListener('click', () => onPage(history.page - 1));

    const info = document.createElement('span');
    info.className = 'pager-info';
    info.textContent = `${history.page} / ${history.totalPages}`;

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'tiny';
    nextBtn.textContent = '下一页';
    nextBtn.disabled = history.page >= history.totalPages;
    nextBtn.addEventListener('click', () => onPage(history.page + 1));

    pager.append(prev, info, nextBtn);
    list.append(pager);
  }
}

/**
 * 学习面板：错题本。一行一题，点开跳到那道题。
 * @param {Array} rows  listMistakes 返回的数组
 * @param {{titles:Object, onPick:Function, onClose:Function}} handlers
 */
/** 学习面板的三个页签。 */
const STUDY_TABS = [
  { key: 'mistakes', label: '错题本' },
  /*
   * 作业。
   *
   * 它原来是一张独立卡片，挂在题库上方 —— 有作业时一直占着一屏顶部。
   * 但作业是「偶尔看一眼」的东西，和错题本、每日一题属于同一类，
   * 收进这里之后，页面上方只留一个「学习」入口。
   */
  { key: 'assignments', label: '作业' },
  { key: 'daily', label: '每日一题' },
  { key: 'heatmap', label: '打卡' },
];

/**
 * 学习面板外壳：页签 + 内容区。
 * 内容由 renderMistakes / renderDaily / renderHeatmap 填进 #studyBody。
 */
export function showStudyPanel(activeTab, { onTab = null, onClose = null } = {}) {
  const area = $('studyPanel');
  area.hidden = false;
  area.replaceChildren();

  const head = document.createElement('div');
  head.className = 'card-head';

  const tabs = document.createElement('div');
  tabs.className = 'study-tabs';
  tabs.setAttribute('role', 'tablist');

  for (const t of STUDY_TABS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'study-tab' + (t.key === activeTab ? ' is-active' : '');
    btn.textContent = t.label;
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', t.key === activeTab ? 'true' : 'false');
    btn.addEventListener('click', () => { if (onTab) onTab(t.key); });
    tabs.append(btn);
  }

  head.append(tabs);

  if (onClose) {
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'tiny';
    close.textContent = '收起';
    close.addEventListener('click', onClose);
    head.append(close);
  }

  const body = document.createElement('div');
  body.id = 'studyBody';

  area.append(head, body);
}

/**
 * 每日一题。
 *
 * 不自动跳转 —— 用户可能只想看看今天是什么题。
 *
 * @param {object} data `/api/daily` 的完整响应：
 *        `{ date, question, today, recent, streak, poolSize }`
 * @param {{ onPick: (qid: string) => void }} handlers
 */
export function renderDaily(data, { onPick = null } = {}) {
  const area = $('studyBody');
  area.replaceChildren();

  const question = data?.question;
  if (!question) {
    const empty = document.createElement('p');
    empty.className = 'note';
    empty.textContent = '题库为空，今天没有题。';
    area.append(empty);
    return;
  }

  const date = data?.date || '';
  const today = data?.today || {};
  const recent = Array.isArray(data?.recent) ? data.recent : [];
  const streak = Number(data?.streak?.current) || 0;
  const done = !!today.solved;

  /* ① 日期说明 */
  const head = document.createElement('p');
  head.className = 'metric';
  const weekday = ['日', '一', '二', '三', '四', '五', '六'][new Date().getDay()];
  head.textContent = `${date} 周${weekday}`;
  area.append(head);

  /* ② 指标卡：连续完成、本周完成、今日尝试 */
  const weekDone = recent.filter(d => d.solved).length;
  const stats = document.createElement('div');
  stats.className = 'daily-stats';

  const cards = [
    { label: '连续完成', value: streak, unit: '天', tone: streak > 0 ? 'on' : '' },
    { label: '最近 7 天', value: weekDone, unit: '/ ' + (recent.length || 7) + ' 天', tone: '' },
    { label: '今日尝试', value: Number(today.attempts) || 0, unit: '次', tone: '' },
  ];

  for (const c of cards) {
    const box = document.createElement('div');
    box.className = 'daily-stat' + (c.tone ? ' is-on' : '');

    const num = document.createElement('b');
    num.className = 'daily-stat-num';
    num.textContent = String(c.value);

    const unit = document.createElement('i');
    unit.className = 'daily-stat-unit';
    unit.textContent = c.unit;

    const label = document.createElement('span');
    label.className = 'daily-stat-label';
    label.textContent = c.label;

    num.append(unit);
    box.append(num, label);
    stats.append(box);
  }
  area.append(stats);

  /* ③ 今日题目卡片 */
  const card = document.createElement('div');
  card.className = 'daily-card' + (done ? ' is-done' : '');

  const main = document.createElement('div');
  main.className = 'daily-main';

  const titleRow = document.createElement('div');
  titleRow.className = 'daily-titlerow';

  const title = document.createElement('strong');
  title.className = 'daily-title';
  title.textContent = `${questionCode(question.id)} · ${question.title}`;

  const level = document.createElement('span');
  level.className = 'daily-level is-' + (question.level || '简单');
  markDifficulty(level, question);

  titleRow.append(title, level);

  const tags = document.createElement('span');
  tags.className = 'daily-tags';
  tags.textContent = [
    question.chapter,
    `${question.score ?? 0} 分`,
    question.testCount ? `${question.testCount} 个测试点` : '',
  ].filter(Boolean).join(' · ');

  main.append(titleRow, tags);

  /*
   * 今天的作答情况。
   *
   * 只标「已通过」时，做十次没过和一次没做看起来一样 ——
   * 前者说明卡住了，后者说明还没开始。
   */
  const stateLine = document.createElement('span');
  stateLine.className = 'daily-state';

  if (!today.attempts) {
    stateLine.textContent = '今天还没开始';
    stateLine.classList.add('is-idle');
  } else if (done) {
    const at = today.lastAt ? new Date(today.lastAt) : null;
    const p2 = n => String(n).padStart(2, '0');
    stateLine.textContent = `已通过 · 尝试 ${today.attempts} 次`
      + (at ? ` · ${at.getMonth() + 1}-${p2(at.getDate())} ${p2(at.getHours())}:${p2(at.getMinutes())}` : '');
    stateLine.classList.add('is-ok');
  } else {
    stateLine.textContent = `尝试 ${today.attempts} 次，最好通过 ${today.bestPassed} / ${today.total} 个测试点`;
    stateLine.classList.add('is-partial');
  }

  main.append(stateLine);

  const go = document.createElement('button');
  go.type = 'button';
  go.className = 'btn judge daily-go';
  go.textContent = done ? '再做一次' : today.attempts ? '继续做' : '去做这题';
  if (onPick) go.addEventListener('click', () => onPick(question.id));

  card.append(main, go);
  area.append(card);

  /*
   * ④ 最近 7 天。
   *
   * 每日一题的价值一半在「今天做不做」，另一半在「有没有断」。
   * 只给今天一道题时，断了三天也看不出来。
   */
  if (recent.length) {
    const label = document.createElement('p');
    label.className = 'daily-recent-label';
    label.textContent = '最近 7 天';

    const strip = document.createElement('div');
    strip.className = 'daily-recent';

    for (const d of recent) {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'daily-cell'
        + (d.solved ? ' is-done' : '')
        + (d.isToday ? ' is-today' : '');

      const wd = document.createElement('span');
      wd.className = 'daily-cell-wd';
      wd.textContent = d.isToday ? '今天' : '周' + d.weekday;

      const mark = document.createElement('span');
      mark.className = 'daily-cell-mark';
      mark.textContent = d.solved ? '已做' : '未做';

      const qid = document.createElement('span');
      qid.className = 'daily-cell-id';
      qid.textContent = questionCode(d.id);

      cell.append(wd, mark, qid);

      /* 悬停与读屏都能拿到完整信息 */
      const detail = `${d.date} 周${d.weekday} · ${questionCode(d.id)} ${d.title} · ${d.solved ? '已完成' : '未完成'}`;
      cell.title = detail;
      cell.setAttribute('aria-label', detail);

      if (onPick) {
        cell.addEventListener('click', () => onPick(d.id));
      } else {
        cell.disabled = true;
      }

      strip.append(cell);
    }

    area.append(label, strip);

    const hint = document.createElement('p');
    hint.className = 'daily-hint';
    hint.textContent = '点任意一天可跳转到当天的题目。历史题目按当前题库换算，题库增删后可能与当时不同。';
    area.append(hint);
  }
}

/* ---------------- 打卡热力图 ---------------- */

/** 星期名，索引 0 为周一。 */
const WEEKDAY_NAMES = ['一', '二', '三', '四', '五', '六', '日'];

/** 次数 → 色阶。0 次不配色，1 次起四档递增。 */
function heatLevel(n) {
  if (!n) return 0;
  if (n <= 2) return 1;
  if (n <= 5) return 2;
  if (n <= 10) return 3;
  return 4;
}

/**
 * 打卡热力图。
 *
 * 排布沿用贡献图的读法：横轴为周（周一至周日为一列），纵轴为星期。
 * 与常见实现的两点差异：
 *
 *   1. 每列自周一起算。中文语境下「一周」默认从周一开始，
 *      从周日起算会让「本周」的门槛提前一天，与用户的直觉不符。
 *   2. 顶部与左侧带刻度。没有月份标签时，53 列的点阵无法定位到具体时段。
 *
 * @param {Array<{date: string, count: number}>} days 有提交的日期
 * @param {object|null} summary 服务端的汇总指标
 */
export function renderHeatmap(days, summary = null) {
  const area = $('studyBody');
  area.replaceChildren();

  const list = Array.isArray(days) ? days : [];
  const map = new Map(list.map(d => [d.date, d.count]));
  const pad = n => String(n).padStart(2, '0');
  const keyOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  /* 汇总指标：优先用服务端算好的，缺字段时前端补一份兜底 */
  const active = summary?.activeDays ?? list.filter(d => d.count > 0).length;
  const total = summary?.total ?? list.reduce((n, d) => n + d.count, 0);
  const currentStreak = summary?.currentStreak ?? 0;
  const longestStreak = summary?.longestStreak ?? 0;

  /* ① 指标卡 */
  const stats = document.createElement('div');
  stats.className = 'heat-stats';

  const cards = [
    { label: '当前连续', value: currentStreak, unit: '天', tone: currentStreak > 0 ? 'on' : '' },
    { label: '最长连续', value: longestStreak, unit: '天', tone: '' },
    { label: '有提交', value: active, unit: '天', tone: '' },
    { label: '累计', value: total, unit: '次', tone: '' },
  ];

  for (const c of cards) {
    const box = document.createElement('div');
    box.className = 'heat-stat' + (c.tone ? ' is-on' : '');

    const num = document.createElement('b');
    num.className = 'heat-stat-num';
    num.textContent = String(c.value);

    const unit = document.createElement('i');
    unit.className = 'heat-stat-unit';
    unit.textContent = c.unit;

    const label = document.createElement('span');
    label.className = 'heat-stat-label';
    label.textContent = c.label;

    num.append(unit);
    box.append(num, label);
    stats.append(box);
  }
  area.append(stats);

  /* ② 计算网格范围：53 列（含本周），每列自周一起 */
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const monday = new Date(today);
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));

  const start = new Date(monday);
  start.setDate(start.getDate() - 52 * 7);

  const WEEKS = 53;

  /*
   * 单一网格承载三样东西：星期标签（第 1 列）、月份标签（第 1 行）、日期格。
   *
   * 之前是「星期列 + 图区」两段 flex，日期格宽度写死，
   * 53 列加起来只有约 800px，而面板普遍在 1200px 以上，
   * 两侧各留一大片空白 —— 点阵挤在中间，日期又小到难辨。
   *
   * 改成同一个网格后，列宽用 minmax(0, 1fr) 平分容器，
   * 格子随面板宽度放大，刻度与格子的对齐也由网格保证，
   * 不再需要在两套元素之间手工对位。
   */
  const grid = document.createElement('div');
  grid.className = 'heat-grid';

  let lastMonth = -1;
  const tooltip = document.createElement('div');
  tooltip.className = 'heat-tip';
  tooltip.hidden = true;

  /* ① 星期标签：占第 1 列，逐行排下去 */
  for (let dow = 0; dow < 7; dow++) {
    const span = document.createElement('span');
    span.className = 'heat-weekday';
    span.textContent = WEEKDAY_NAMES[dow];
    span.style.gridColumn = '1';
    span.style.gridRow = String(dow + 2);
    grid.append(span);
  }

  /* ② 日期格：逐列自上而下，行列位置显式指定 */
  for (let w = 0; w < WEEKS; w++) {
    for (let dow = 0; dow < 7; dow++) {
      const at = new Date(start);
      at.setDate(at.getDate() + w * 7 + dow);

      const cell = document.createElement('span');
      cell.className = 'heat-cell';
      cell.style.gridColumn = String(w + 2);
      cell.style.gridRow = String(dow + 2);

      /* 未来日期：占位但不参与样式，保证列对齐 */
      if (at > today) {
        cell.classList.add('is-future');
        grid.append(cell);
        continue;
      }

      const key = keyOf(at);
      const n = map.get(key) || 0;
      const lv = heatLevel(n);
      if (lv) cell.classList.add('lv' + lv);
      if (at.getTime() === today.getTime()) cell.classList.add('is-today');

      const detail = `${key} 周${WEEKDAY_NAMES[dow]} · ${n} 次提交`;
      cell.setAttribute('aria-label', detail);
      cell.dataset.tip = detail;

      /* 悬停明细：自定义浮层，比原生 title 的延迟短，且可控制在视口内 */
      cell.addEventListener('mouseenter', () => {
        tooltip.textContent = detail;
        tooltip.hidden = false;
        const r = cell.getBoundingClientRect();
        const box = tooltip.getBoundingClientRect();
        tooltip.style.left = Math.max(8, r.left + r.width / 2 - box.width / 2) + 'px';
        tooltip.style.top = (r.top - box.height - 8) + 'px';
      });
      cell.addEventListener('mouseleave', () => { tooltip.hidden = true; });

      /* 月份标签落在该月第一列上，避免同一月份重复标注 */
      if (dow === 0 && at.getMonth() !== lastMonth) {
        lastMonth = at.getMonth();
        const tag = document.createElement('span');
        tag.className = 'heat-month';
        tag.textContent = (at.getMonth() + 1) + '月';
        tag.style.gridColumn = String(w + 2);
        tag.style.gridRow = '1';
        /* 该月只剩一两列时标签会压到下一格，收窄以免覆盖 */
        if (w >= WEEKS - 1) tag.classList.add('is-tail');
        grid.append(tag);
      }

      grid.append(cell);
    }
  }

  area.append(grid);

  /* ④ 图例与本周环比 */
  const foot = document.createElement('div');
  foot.className = 'heat-foot';

  const legend = document.createElement('div');
  legend.className = 'heat-legend';
  const less = document.createElement('span');
  less.textContent = '少';
  legend.append(less);

  for (let lv = 0; lv <= 4; lv++) {
    const box = document.createElement('i');
    box.className = 'heat-cell' + (lv ? ' lv' + lv : '');
    legend.append(box);
  }
  const more = document.createElement('span');
  more.textContent = '多';
  legend.append(more);

  const hint = document.createElement('p');
  hint.className = 'heat-hint';
  hint.textContent = '一格一天，颜色越深当日提交越多。只统计判题与试运行。';

  foot.append(legend, hint);
  area.append(foot);

  /* 周环比：上周为 0 时不显示百分比，避免除零与无意义的「+∞」 */
  if (summary && typeof summary.thisWeek === 'number') {
    const delta = document.createElement('p');
    delta.className = 'heat-delta';

    const prev = summary.lastWeek || 0;
    let text = `本周 ${summary.thisWeek} 次`;

    if (prev > 0) {
      const pct = Math.round(((summary.thisWeek - prev) / prev) * 100);
      text += pct === 0
        ? ` · 与上周持平`
        : ` · 较上周 ${pct > 0 ? '+' : ''}${pct}%`;
    } else if (summary.thisWeek > 0) {
      text += ' · 上周无提交';
    }

    if (summary.thisMonth) text += ` · 本月 ${summary.thisMonth} 次`;
    delta.textContent = text;
    area.append(delta);
  }

  area.append(tooltip);
}

export function renderMistakes(rows, handlers = {}) {
  const { titles = {}, onPick = null, recommend = null } = handlers;
  const area = $('studyBody');
  area.replaceChildren();

  if (rows.length) {
    const summary = document.createElement('p');
    summary.className = 'metric';
    summary.textContent = `最近一次未通过 ${rows.length} 题`;
    area.append(summary);
  }

  // 推荐下一题：优先推还没做过的、掌握度最低专题里的那道
  if (recommend && onPick) {
    const box = document.createElement('div');
    box.className = 'recommend';

    const label = document.createElement('span');
    label.className = 'rec-label';
    label.textContent = '推荐下一题';

    const name = document.createElement('span');
    name.className = 'rec-name';
    name.textContent = `${questionCode(recommend.id)} · ${recommend.title}`;

    const meta = document.createElement('span');
    meta.className = 'rec-meta';
    meta.textContent = `${recommend.chapter || ''} · ${difficultyLabel(recommend)}`.replace(/^ · | · $/g, '');

    const go = document.createElement('button');
    go.type = 'button';
    go.className = 'tiny';
    go.textContent = '去做';
    go.addEventListener('click', () => onPick(recommend.id));

    box.append(label, name, meta, go);
    area.append(box);
  }

  if (!rows.length) {
    const empty = document.createElement('p');
    empty.className = 'note';
    empty.textContent = '没有错题。最近一次判题都通过了。';
    area.append(empty);
    return;
  }

  const tip = document.createElement('p');
  tip.className = 'note';
  tip.textContent = '这里只列「最近一次判题没通过」的题。通过之后会自动移出。';
  area.append(tip);

  const wrap = document.createElement('div');
  wrap.className = 'history-pick';

  for (const row of rows) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'history-row';

    const main = document.createElement('span');
    main.className = 'hr-main';
    main.textContent = `${questionCode(row.questionId)} · ${titles[row.questionId] || '(已删除)'}`;

    const sub = document.createElement('span');
    sub.className = 'hr-sub';
    sub.textContent = `${new Date(row.ts).toLocaleString()} · 最好 ${row.passed}/${row.total} 组`;

    const score = document.createElement('span');
    score.className = 'hr-score';
    // 用得分数值提示差多少：还差几组就全过
    score.textContent = row.total ? `${row.total - row.passed} 组未过` : '—';

    btn.append(main, sub, score);
    if (onPick) btn.addEventListener('click', () => onPick(row.questionId));
    wrap.append(btn);
  }

  area.append(wrap);
}

/**
 * 错题本。
 *
 * 四态：待订正（最近一次未通过）、等待复习（订正后安排了三日复习）、
 * 到期复习（复习时间已到）、复习已通过。
 *
 * 排序由服务端给出（due → correction → scheduled → mastered），
 * 前端只负责呈现与筛选。
 */
export function renderReviews(rows, { reasons, onPick, onReason }) {
  const area = $('studyBody');
  area.replaceChildren();

  const label = { correction: '待订正', scheduled: '等待复习', due: '到期复习', mastered: '复习已通过' };
  const order = ['due', 'correction', 'scheduled', 'mastered'];

  if (!rows.length) {
    const empty = document.createElement('p');
    empty.className = 'study-empty';
    empty.textContent = '暂无错题。做错的题会进入这里；订正通过后，三天后安排一道同专题的复习题。';
    area.append(empty);
    return;
  }

  const select = (name, options) => {
    const input = document.createElement('select');
    input.setAttribute('aria-label', name);
    for (const [value, text] of options) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = text;
      input.append(option);
    }
    return input;
  };

  /*
   * 状态筛选做成带计数的按钮，而不是下拉。
   *
   * 状态只有四个，下拉点开才知道有几项；按钮直接列出数量，
   * 「到期复习 1」这种数字比一行汇总文字更能推动人动手。
   */
  const chips = document.createElement('div');
  chips.className = 'review-chips';

  const counts = Object.fromEntries(order.map(s => [s, rows.filter(r => r.state === s).length]));

  const makeChip = (key, text, n) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'review-chip' + (key ? ' is-' + key : '');
    btn.dataset.stage = key;
    btn.setAttribute('aria-pressed', key === '' ? 'true' : 'false');
    if (key === '' && !n) btn.classList.add('is-active');
    btn.textContent = `${text} ${n}`;
    return btn;
  };

  chips.append(makeChip('', '全部', rows.length));
  for (const s of order) {
    if (!counts[s]) continue;
    chips.append(makeChip(s, label[s], counts[s]));
  }
  const toolbar = document.createElement('div');
  toolbar.className = 'review-toolbar';

  /*
   * 错因保留下拉：条目多（8 类），按钮排开会挤成两行。
   * 状态已由 chips 承担，这里不再重复给状态下拉。
   */
  const category = select('筛选错因', [['', '全部错因'], ...Object.entries(reasons)]);
  toolbar.append(chips, category);

  const list = document.createElement('div');
  list.className = 'review-list';
  area.append(toolbar, list);

  /* 当前选中的状态，空串表示全部 */
  let activeStage = '';

  const paint = () => {
    for (const chip of chips.querySelectorAll('.review-chip')) {
      const on = chip.dataset.stage === activeStage;
      chip.classList.toggle('is-active', on);
      chip.setAttribute('aria-pressed', on ? 'true' : 'false');
    }

    list.replaceChildren();

    const visible = rows.filter(row => (!activeStage || row.state === activeStage)
      && (!category.value || row.reason === category.value));

    if (!visible.length) {
      const none = document.createElement('p');
      none.className = 'study-empty';
      none.textContent = '没有符合筛选条件的题目。';
      list.append(none);
      return;
    }

    for (const row of visible) {
      const entry = document.createElement('article');
      entry.className = 'review-entry is-' + row.state;

      /* 标题行：题号 + 标题 + 状态徽标 */
      const head = document.createElement('div');
      head.className = 'review-head';

      const title = document.createElement('strong');
      title.className = 'review-title';
      title.textContent = questionCode(row.questionId) + ' · ' + row.title;

      const badge = document.createElement('span');
      badge.className = 'review-badge is-' + row.state;
      badge.textContent = label[row.state];

      head.append(title, badge);

      /* 说明行：复习题与到期时间 */
      const status = document.createElement('p');
      status.className = 'review-meta';
      const parts = [];
      if (row.state === 'due') parts.push('复习时间已到');
      else if (row.state === 'scheduled' && row.dueAt) {
        const d = new Date(row.dueAt);
        parts.push(`${d.getMonth() + 1}-${String(d.getDate()).padStart(2, '0')} 起可复习`);
      } else if (row.state === 'mastered') {
        parts.push(row.completedAt
          ? `已于 ${new Date(row.completedAt).toLocaleDateString()} 通过复习`
          : '复习已通过');
      } else if (row.verdict) {
        parts.push('最近一次：' + row.verdict);
      }
      if (row.followUpTitle) parts.push('复习题 ' + row.followUpTitle);
      status.textContent = parts.join(' · ') || label[row.state];

      /* 焦点行：按错因给出的建议关注点 */
      const focus = document.createElement('p');
      focus.className = 'review-focus';
      focus.textContent = row.focus || '';
      focus.hidden = !row.focus;

      const actions = document.createElement('div');
      actions.className = 'review-actions';

      const go = document.createElement('button');
      go.type = 'button';
      go.className = 'tiny' + (row.state === 'due' ? ' is-primary' : '');
      go.textContent = row.state === 'due' ? '开始复习' : '打开原题';
      go.addEventListener('click', () => onPick(row.state === 'due' ? row.followUpId : row.questionId));

      const reason = select('标记 ' + questionCode(row.questionId) + ' 的错因', [['', '自动识别或未标记'], ...Object.entries(reasons)]);
      reason.value = row.reason;
      reason.className = 'review-reason';
      reason.addEventListener('change', async () => {
        reason.disabled = true;
        const previous = row.reason;
        try {
          Object.assign(row, await onReason(row.questionId, reason.value));
          reason.value = row.reason;
          paint();
        } catch {
          reason.value = previous;
        } finally {
          reason.disabled = false;
        }
      });

      actions.append(go, reason);
      entry.append(head, status, focus, actions);
      list.append(entry);
    }
  };

  chips.addEventListener('click', (e) => {
    const chip = e.target.closest('.review-chip');
    if (!chip) return;
    activeStage = chip.dataset.stage || '';
    paint();
  });

  category.addEventListener('change', paint);
  paint();
}

/**
 * 我的考试记录列表，带分页。
 * @param {{exams:Array,total:number,page:number,totalPages:number}} data historyForUser 的返回
 * @param {(id:string)=>void} onPick
 * @param {(page:number)=>void} [onPage] 翻页
 * @param {string} [activeId] 当前正在看的那一场
 */
export function showExamHistory(data, onPick, onPage = null, activeId = '') {
  const area = $('results');
  const { exams = [], total = 0, page = 1, totalPages = 1 } = data || {};

  const head = document.createElement('strong');
  head.textContent = `我的考试记录（共 ${total} 场）`;

  const wrap = document.createElement('div');
  wrap.className = 'history-pick';

  for (const e of exams) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'history-row' + (e.id === activeId ? ' is-active' : '');
    row.disabled = e.status === 'active';

    const line1 = document.createElement('span');
    line1.className = 'hr-main';
    line1.textContent = e.title;

    const line2 = document.createElement('span');
    line2.className = 'hr-sub';
    const when = new Date(e.startAt).toLocaleString();
    line2.textContent = `${when} · ${e.questionCount} 题 · ${e.status === 'ended' ? '已结束' : '进行中'}`;

    const score = document.createElement('span');
    score.className = 'hr-score';
    score.textContent = `${e.score} / ${e.total}`;

    row.append(line1, line2, score);
    if (e.status !== 'active') row.addEventListener('click', () => onPick(e.id));
    wrap.append(row);
  }

  area.hidden = false;
  area.replaceChildren(head, wrap);

  if (totalPages > 1 && onPage) {
    const pager = document.createElement('div');
    pager.className = 'pager';

    const prev = document.createElement('button');
    prev.type = 'button';
    prev.className = 'tiny';
    prev.textContent = '上一页';
    prev.disabled = page <= 1;
    prev.addEventListener('click', () => onPage(page - 1));

    const info = document.createElement('span');
    info.className = 'pager-info';
    info.textContent = `${page} / ${totalPages}`;

    const next = document.createElement('button');
    next.type = 'button';
    next.className = 'tiny';
    next.textContent = '下一页';
    next.disabled = page >= totalPages;
    next.addEventListener('click', () => onPage(page + 1));

    pager.append(prev, info, next);
    area.append(pager);
  }
}

/**
 * 成绩单：总分、百分比、逐题得分与答题情况。
 * @param {object} summary
 * @param {{answersVisible?:boolean, titles?:Object, onViewAnswer?:(id:string)=>void}} [opts]
 */
export function showExamSummary(summary, opts = {}) {
  const {
    answersVisible = false,
    titles = {},
    onViewAnswer = null,
    onBack = null,
    container = 'results',
  } = opts;
  // 交卷后画到判题结果区；从考试中心进来时画到顶部那张卡片里
  const area = $(container);
  area.hidden = false;
  area.replaceChildren();

  if (onBack || opts.onExport) {
    const bar = document.createElement('div');
    bar.className = 'result-bar';

    if (onBack) {
      const back = document.createElement('button');
      back.type = 'button';
      back.className = 'tiny';
      back.textContent = '← 返回列表';
      back.addEventListener('click', onBack);
      bar.append(back);
    }

    if (opts.onExport) {
      const exp = document.createElement('button');
      exp.type = 'button';
      exp.className = 'tiny';
      exp.textContent = '导出 CSV';
      exp.addEventListener('click', async () => {
        exp.disabled = true;
        try { await opts.onExport(); } catch (err) { alert('导出失败：' + (err.message || err)); }
        finally { exp.disabled = false; }
      });
      bar.append(exp);
    }

    area.append(bar);
  }

  /*
   * 头部拆成两层：标题一行，分数一行。
   *
   * 原来是一句「模拟考试 · 0 / 120 分（0% · 通过 0/10 题）」，
   * 四种信息用 · 和括号混排，读完得回头再看一遍才知道哪个是总分。
   * 现在分数单独占一行、字号放大，扫一眼就知道考了多少。
   */
  const head = document.createElement('div');
  head.className = 'report-head';

  const h3 = document.createElement('h3');
  h3.className = 'rh-title';
  h3.textContent = summary.title || '考试成绩';

  const scoreBox = document.createElement('div');
  scoreBox.className = 'rh-score';

  const got = document.createElement('strong');
  got.className = 'rh-got';
  got.textContent = String(summary.score ?? 0);

  const total = document.createElement('span');
  total.className = 'rh-total';
  total.textContent = `/ ${summary.total} 分`;

  const pct = document.createElement('em');
  pct.className = 'rh-pct';
  pct.textContent = `${summary.percent}% · 通过 ${summary.solved} / ${summary.detail.length} 题`;
  // 满分时给个正向反馈，不然一行冷冰冰的数字
  if (summary.total > 0 && summary.score >= summary.total) pct.classList.add('is-full');

  scoreBox.append(got, total, pct);
  head.append(h3, scoreBox);
  area.append(head);

  /* 元信息：每一项独立成一个 <span>，由 CSS 插分隔点 */
  const meta = document.createElement('p');
  meta.className = 'report-meta';

  const metaItem = text => {
    const s = document.createElement('span');
    s.textContent = text;
    return s;
  };

  meta.append(metaItem(`作答 ${summary.answered} 题`));
  if (summary.deduction) meta.append(metaItem('原始得分 '+summary.rawScore+' · 监考扣分 '+summary.deduction));
  if (summary.violations) meta.append(metaItem(`违规 ${summary.violations} 次`));
  if (summary.submittedAt) {
    meta.append(metaItem(`交卷于 ${new Date(summary.submittedAt).toLocaleString()}`));
  }
  area.append(meta);

  /*
   * 每题一行，按列对齐：题号 / 标题 / 得分 / 状态 / 操作。
   *
   * 原来全挤在一行里，靠空格隔开——题号、标题、分数、状态、两个按钮
   * 六样东西同权重，看不出该先读哪个。现在用 grid 分列，
   * 状态单独做成徽标（未作答 / 未通过 / 通过），扫一列就能定位。
   */
  summary.detail.forEach(d => {
    const wrap = document.createElement('div');
    wrap.className = 'rep-item';

    const row = document.createElement('div');
    row.className = 'rep-row';

    const idEl = document.createElement('span');
    idEl.className = 'rep-id';
    idEl.textContent = questionCode(d.questionId);

    const nameEl = document.createElement('span');
    nameEl.className = 'rep-name';
    nameEl.textContent = d.title || titles[d.questionId] || '（题目已删除）';
    nameEl.title = nameEl.textContent;

    const scoreEl = document.createElement('span');
    scoreEl.className = 'rep-score';
    scoreEl.textContent = `${d.score} / ${d.max}`;

    /*
     * 状态徽标。三态分开，而不是全靠颜色 ——
     * 「0 / 10」在未作答和答错两种情况下长得一模一样，
     * 光看分数分不出「没做」和「做了没对」。
     */
    const badge = document.createElement('span');
    badge.className = 'rep-badge';
    if (d.all) {
      badge.classList.add('is-pass');
      badge.textContent = '通过';
    } else if (d.attempts) {
      badge.classList.add('is-fail');
      badge.textContent = `未通过 ${d.passed}/${d.count}`;
    } else {
      badge.classList.add('is-idle');
      badge.textContent = '未作答';
    }

    const acts = document.createElement('span');
    acts.className = 'rep-acts';

    // 「我的代码」：只有整场结束后服务端才会带 code 下来
    let codeBox = null;
    if (d.code) {
      const mineBtn = document.createElement('button');
      mineBtn.type = 'button';
      mineBtn.className = 'tiny';
      mineBtn.textContent = '我的代码';
      codeBox = document.createElement('pre');
      codeBox.className = 'log rep-code';
      codeBox.hidden = true;
      codeBox.textContent = d.code;
      mineBtn.addEventListener('click', () => {
        codeBox.hidden = !codeBox.hidden;
        mineBtn.textContent = codeBox.hidden ? '我的代码' : '收起代码';
      });
      acts.append(mineBtn);
    }

    if (answersVisible && onViewAnswer) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tiny';
      btn.textContent = '看答案';
      btn.addEventListener('click', () => onViewAnswer(d.questionId));
      acts.append(btn);
    }

    row.append(idEl, nameEl, scoreEl, badge, acts);
    wrap.append(row);
    if (codeBox) wrap.append(codeBox);
    area.append(wrap);
  });

  if (!answersVisible) {
    const tip = document.createElement('p');
    tip.className = 'note';
    tip.textContent = '考试结束后可查看正确答案。';
    area.append(tip);
  }
}

/* ---------------- 专题条横向滑动 ---------------- */

/** 按当前滚动位置更新两端渐隐提示。 */
function syncTopicFade(panel) {
  const max = panel.scrollWidth - panel.clientWidth;
  const scrollable = max > 2;
  panel.dataset.fadeLeft = scrollable && panel.scrollLeft > 2 ? '1' : '0';
  panel.dataset.fadeRight = scrollable && max - panel.scrollLeft > 2 ? '1' : '0';
}

/** 把当前选中的专题卡滚入可视区（只动专题条，不带动页面滚动）。 */
function revealActiveTopic(bar) {
  const panel = bar.querySelector('.topic-panel:not([hidden])');
  if (!panel) return;
  syncTopicFade(panel);
  const active = panel.querySelector('.topic-tab[aria-selected="true"]');
  if (!active || panel.clientWidth <= 0) return;
  const max = panel.scrollWidth - panel.clientWidth;
  if (max <= 2) return;
  const left = active.getBoundingClientRect().left - panel.getBoundingClientRect().left + panel.scrollLeft;
  const centered = left - (panel.clientWidth - active.offsetWidth) / 2;
  panel.scrollLeft = Math.max(0, Math.min(max, centered));
  syncTopicFade(panel);
}

/** 让专题条支持滚轮横向滚动与鼠标按住拖动（触屏使用原生惯性滚动）。 */
function bindTopicScroller(panel) {
  panel.addEventListener('scroll', () => syncTopicFade(panel), { passive: true });

  /* 纵向滚轮在专题条上转为横向滑动；到达首尾后不再拦截，放行页面滚动 */
  panel.addEventListener('wheel', event => {
    if (event.ctrlKey || event.metaKey) return;
    const max = panel.scrollWidth - panel.clientWidth;
    if (max <= 2) return;
    const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    if (!delta) return;
    const next = Math.max(0, Math.min(max, panel.scrollLeft + delta));
    if (next === panel.scrollLeft) return;
    event.preventDefault();
    panel.scrollLeft = next;
  }, { passive: false });

  let drag = null;
  let dragMoved = false;
  panel.addEventListener('pointerdown', event => {
    if (event.pointerType === 'touch' || event.button !== 0) return;
    if (panel.scrollWidth - panel.clientWidth <= 2) return;
    drag = { id: event.pointerId, x: event.clientX, left: panel.scrollLeft };
    dragMoved = false;
  });
  panel.addEventListener('pointermove', event => {
    if (!drag || event.pointerId !== drag.id) return;
    const dx = event.clientX - drag.x;
    if (!dragMoved) {
      if (Math.abs(dx) < 6) return;
      dragMoved = true;
      panel.classList.add('is-dragging');
      try { panel.setPointerCapture(drag.id); } catch { /* 指针已释放 */ }
    }
    event.preventDefault();
    panel.scrollLeft = drag.left - dx;
  });
  const finishDrag = event => {
    if (!drag || (event && event.pointerId !== drag.id)) return;
    drag = null;
    panel.classList.remove('is-dragging');
    syncTopicFade(panel);
    if (dragMoved) setTimeout(() => { dragMoved = false; }, 0);
  };
  panel.addEventListener('pointerup', finishDrag);
  panel.addEventListener('pointercancel', finishDrag);
  panel.addEventListener('lostpointercapture', finishDrag);
  /* 拖拽结束时吞掉落回卡片上的 click，避免松手误切专题 */
  panel.addEventListener('click', event => {
    if (!dragMoved) return;
    event.preventDefault();
    event.stopPropagation();
  }, true);
}

if (typeof window !== 'undefined') {
  window.addEventListener('resize', () => {
    for (const panel of document.querySelectorAll('.topic-panel')) {
      if (!panel.hidden) syncTopicFade(panel);
    }
  }, { passive: true });
}

/**
 * 专题导航（分层）。上层是 5 个学习领域，下层是当前领域下的专题卡片；
 * 每张专题卡仍显示专题名、题数、已通过数与进度条。
 *
 * 所有专题标签始终保留在 DOM 中（非当前领域的面板 hidden），
 * 便于搜索、脚本与快速跳题直接定位到任意专题；点击标签会自动切到它所属领域。
 * 考试期间只有一个虚拟专题时退化为单卡片。
 *
 * @param {Array} topics      专题元信息
 * @param {string} activeKey  当前专题
 * @param {Object} stats      { topicKey: { total, solved } }
 * @param {(key:string)=>void} onPick
 */
export function renderTopics(topics, activeKey, stats, onPick) {
  const bar = $('topicBar');
  if (!bar) return;
  const groups = groupTopics(topics || []);
  const activeGroup = groupOfTopic(activeKey);
  const activeGroupId = activeGroup && groups.some(g => g.id === activeGroup.id)
    ? activeGroup.id
    : groups[0]?.id || '';
  const single = (topics || []).length <= 1 && groups.length <= 1 && !activeGroup;
  bar.dataset.mode = single ? 'single' : 'grouped';
  bar.dataset.group = activeGroupId;
  bar.replaceChildren();

  const makeTab = t => {
    const s = stats[t.key] || { total: 0, solved: 0 };
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'topic-tab';
    btn.dataset.topic = t.key;
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', t.key === activeKey ? 'true' : 'false');
    btn.title = t.description || '';

    const head = document.createElement('span');
    head.className = 'tt-head';

    const name = document.createElement('span');
    name.className = 'tt-name';
    name.textContent = (t.icon ? t.icon + ' ' : '') + t.name;

    const count = document.createElement('span');
    count.className = 'tt-count';
    count.textContent = `${s.solved}/${s.total}`;

    head.append(name, count);

    const level = document.createElement('span');
    level.className = 'tt-level';
    level.textContent = t.level || '';

    const prog = document.createElement('span');
    prog.className = 'tt-progress';
    const fill = document.createElement('i');
    fill.style.width = (s.total ? (s.solved / s.total) * 100 : 0) + '%';
    prog.append(fill);

    btn.append(head, level, prog);
    btn.addEventListener('click', () => onPick(t.key));
    return btn;
  };

  if (!single) {
    const nav = document.createElement('div');
    nav.className = 'topic-groups';
    nav.setAttribute('role', 'group');
    nav.setAttribute('aria-label', '专题领域');
    for (const group of groups) {
      const s = groupProgress(group, stats || {});
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'topic-group';
      chip.dataset.group = group.id;
      chip.title = group.desc || '';
      chip.setAttribute('aria-pressed', group.id === activeGroupId ? 'true' : 'false');

      const icon = document.createElement('span');
      icon.className = 'tg-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = group.icon || '';

      const name = document.createElement('span');
      name.className = 'tg-name';
      name.textContent = group.name;

      const count = document.createElement('span');
      count.className = 'tg-count';
      count.textContent = `${s.solved}/${s.total}`;
      count.title = `领域进度：已通过 ${s.solved} / 共 ${s.total} 题`;

      chip.append(icon, name, count);
      chip.addEventListener('click', () => {
        bar.dataset.group = group.id;
        for (const item of nav.children) item.setAttribute('aria-pressed', item === chip ? 'true' : 'false');
        for (const panel of panels.children) panel.hidden = panel.dataset.group !== group.id;
        revealActiveTopic(bar);
      });
      nav.append(chip);
    }
    bar.append(nav);
  }

  const panels = document.createElement('div');
  panels.className = 'topic-panels';
  for (const group of groups) {
    const panel = document.createElement('div');
    panel.className = 'topic-panel';
    panel.dataset.group = group.id;
    panel.setAttribute('role', 'tablist');
    panel.setAttribute('aria-label', group.name);
    if (!single) panel.hidden = group.id !== activeGroupId;
    for (const topic of group.topics) panel.append(makeTab(topic));
    bindTopicScroller(panel);
    panels.append(panel);
  }
  bar.append(panels);
  /* 渲染后把选中的专题卡滚到可视区（放在下一帧，等布局完成再量宽度） */
  requestAnimationFrame(() => revealActiveTopic(bar));
}

/**
 * 题目下拉。solvedSet 决定标题前是否加勾。
 *
 * 搜索与状态筛选只影响「下拉里出现哪些选项」，不影响选项的值 ——
 * opt.value 始终是这道题在 state.questions 里的真实下标，
 * 所以上一题/下一题、题号显示、判题回填全都不用改。
 */
/**
 * 刷新题号下拉。
 *
 * @param {Array} questions 当前列表
 * @param {Set<string>} solvedSet 已通过的题号
 * @param {{examMode?:boolean}} [opts] examMode：考试期间，不理会筛选/搜索
 */
export function renderQuestionList(questions, solvedSet, opts = {}) {
  const select = $('qSelect');

  /*
   * 考试期间不理会筛选和搜索。
   *
   * 那两个控件在 applyMode 里已经被禁用，但这里也强制清掉一次 ——
   * 筛选条件在切题时会被重算，留着旧值会让列表莫名其妙变短
   * （学生看不出是「筛选」还是「题目丢了」）。
   *
   * 传进来的 solvedSet 已经是「本场考试的通过集合」，
   * 所以这里不用再管「显示不显示已通过」。
   */
  const exam = opts?.examMode === true;
  const keyword = exam ? '' : ($('qSearch')?.value || '').trim().toLowerCase();
  const mode = exam ? 'all' : ($('qFilter')?.value || 'all');

  const keep = [];
  questions.forEach((q, i) => {
    const solved = solvedSet.has(q.id);

    if (mode === 'done' && !solved) return;
    if (mode === 'todo' && solved) return;

    if (!matchesQuestion(q, keyword)) return;

    keep.push({ q, i, solved });
  });

  select.replaceChildren();

  if (!keep.length) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = '没有匹配的题目';
    opt.disabled = true;
    opt.selected = true;
    select.append(opt);
    select.disabled = true;
    return;
  }

  /*
   * 下拉保持可点 —— 考试期间也一样。
   *
   * 曾经在这里按 examMode 把它禁掉，理由是「防止跳题」。
   * 那是过度限制：考试要拦的是「离开这份题单」（换专题、换卷子、
   * 看答案），不是「在题单内移动」。
   *
   * 列表本身已经是题单（loadTopic 在考试模式下不做专题过滤），
   * 所以放开下拉不会让人跳到考纲外的题上。
   */
  select.disabled = false;
  for (const { q, i, solved } of keep) {
    const opt = document.createElement('option');
    opt.value = String(i);
    opt.textContent = optionLabel(q, i, solved);
    select.append(opt);
  }
}

/**
 * 判题约束，由 /api/health 下发。
 *
 * 学生写代码之前就该知道时限和内存上限 —— 这两项决定要不要用
 * 更快的算法、能不能开一个大数组。硬编码在前端会和后端脱节，
 * 所以这里只在拿不到时用默认值。
 */
let LIMITS = { timeoutMs: 800, memKb: 32 * 1024, pythonTimeoutMs: 900, pythonMemKb: 48 * 1024 };

/** 把毫秒说成人话：4000 → 4 s，1500 → 1.5 s。 */
function fmtMs(ms) {
  const s = ms / 1000;
  return (Number.isInteger(s) ? String(s) : s.toFixed(1)) + ' s';
}

/** 把 KB 说成人话：262144 → 256 MB。 */
function fmtMemKb(kb) {
  const mb = kb / 1024;
  return (Number.isInteger(mb) ? String(mb) : mb.toFixed(0)) + ' MB';
}

/**
 * 把带行内标记的文本写进元素。
 *
 * 逐个 createElement + textContent 拼节点，不拼 HTML 字符串 ——
 * 内容来自题库 JSON，理论上可信，但「不拼 HTML」是零成本的保险。
 */
function setRichText(id, text) {
  richTextInto($(id), text);
}

/*
 * `richTextInto` 来自 `md.js`，和学生端、后台预览共用同一份实现。
 *
 * 原来这里有一份本地副本，后台的题目预览没接上，于是预览里
 * `**注意**` 和 `` `城市数` `` 原样显示了星号和反引号 ——
 * 同一份题面在两个界面长得不一样。抽成一个模块就不会再漏。
 */

/* ---------------- 分级提示 ---------------- */

/**
 * 当前这道题的提示状态。
 *
 * `question` 也存一份：切语言时要用它重新算一遍提示，
 * 否则只能等下一次 renderQuestion（换题）才更新 ——
 * 学生切到 C 之后看到的仍是 Python 那段提示。
 */
let hintState = { levels: [], shown: 1, question: null };

/**
 * 当前编辑器语言。
 *
 * 提示要分语言：题库里有 12 道题的「思路」和「关键点」在三种语言下不同 ——
 * b01 的两数之和，Python 说「整数不会溢出」，而 C 的 `int` 真的会溢出。
 * 学生切到 C 之后还看到 Python 那句，等于被误导。
 *
 * 由 main.js 在切语言时调用 `setHintLang` + `refreshHints`。
 */
let hintLang = 'python';

export function setHintLang(lang) {
  hintLang = lang || 'python';
}

/**
 * 从 `{ python, c, cpp }` 里取当前语言那一份。
 *
 * 兼容老数据：字段是字符串时直接用（改结构之前的 questions.json）。
 */
function pickLang(value) {
  if (!value) return '';
  if (typeof value === 'string') return value;
  return value[hintLang] || value.python || value.c || value.cpp || '';
}

/**
 * 渲染到第 n 级。
 *
 * 每次重画而不是「追加」—— 换题时不需要额外清理，
 * 而且展开后再收起（比如刷新）也不会留下残余节点。
 */
function renderHintLevels(levels, shown, question = null) {
  hintState = { levels, shown, question: question || hintState.question };

  const box = $('hintLevels');
  if (!box) return;
  box.replaceChildren();

  levels.slice(0, shown).forEach((lv, i) => {
    const row = document.createElement('div');
    row.className = 'hint-level';

    const tag = document.createElement('span');
    tag.className = 'hint-tag';
    tag.textContent = `${i + 1} · ${lv.tag}`;

    const text = document.createElement('p');
    text.className = 'hint-text';
    richTextInto(text, lv.text);

    row.append(tag, text);
    box.append(row);
  });

  /* 还有下一级就挂个按钮；全部展开后按钮消失 */
  const more = $('hintMore');
  if (more) {
    const left = levels.length - shown;
    more.hidden = left <= 0;
    more.textContent = left > 0
      ? `再看一点（${shown + 1} / ${levels.length}）`
      : '';
  }
}

/** 「再看一点」按钮：每次多展开一级。 */
export function showMoreHint() {
  const { levels, shown } = hintState;
  if (!levels.length || shown >= levels.length) return;
  renderHintLevels(levels, shown + 1);
}

/**
 * 切语言后重画提示。
 *
 * 保留已经展开的级数 —— 学生看到第三级时切了语言，
 * 不该被弹回第一级重新点两次。
 */
export function refreshHints() {
  const q = hintState.question;
  if (!q) return;

  const shown = hintState.shown;
  const h = q.hints;
  const levels = [];

  if (h && typeof h === 'object') {
    const l1 = pickLang(h.l1);
    const l2 = pickLang(h.l2);
    const l3 = pickLang(h.l3);
    if (l1) levels.push({ tag: '观察', text: l1 });
    if (l2) levels.push({ tag: '思路', text: l2 });
    if (l3) levels.push({ tag: '关键', text: l3 });
  } else {
    const single = String(q.hint || '').trim();
    if (single) levels.push({ tag: '提示', text: single });
  }

  if (!levels.length) return;
  renderHintLevels(levels, Math.min(shown, levels.length), q);
}

export function renderQuestion(question, index, total, solvedSet) {
  const set = (id, text) => { $(id).textContent = text ?? ''; };

  const setRich = setRichText;

  // 当前题可能被搜索/筛选挡在列表外（比如在「已通过」筛选下翻到未通过的题）。
  // 这时临时补一条选项，保证下拉显示的是正在看的这道题，而不是列表第一项。
  const select = $('qSelect');
  const exists = Array.from(select.options).some(opt => opt.value === String(index));
  if (!exists) {
    const opt = document.createElement('option');
    opt.value = String(index);
    opt.textContent = optionLabel(question, index, solvedSet.has(question.id));
    opt.dataset.temporary = '1';
    /* 补一条临时选项并保持可点：考试期间也允许在题单内跳题 */
    select.disabled = false;
    select.append(opt);
  }
  select.value = String(index);

  /*
   * 题号只显示位置，不再挂「专题已通过 N」。
   *
   * 那个数字是「当前专题一共过了几道」，和「这是第几题」是两件事，
   * 并排放在一起容易被当成「这套卷子的进度」——它并不是。
   *
   * 真正的卷子进度在右侧的卷子标签里（真题 1 / 6 ▬▬ 0/6），
   * 那里口径明确，不需要在题号旁边再说一遍。
   */
  const idxNode = $('qIndex');
  if (idxNode) {
    idxNode.replaceChildren();

    const pos = document.createElement('span');
    pos.className = 'qi-pos';
    pos.textContent = `第 ${index + 1} 题 / 共 ${total} 题`;
    idxNode.append(pos);
  }

  set('questionCode', questionCode(question.id));
  set('qChapter', question.chapter || question.topic);
  markDifficulty($('qLevel'), question);
  set('qScore', (question.score ?? 0) + ' 分');

  // 判题约束：按题、按语言展示（C/C++ 基准与 Python 单独限制）
  const questionTime = Number(question.timeLimitMs);
  const questionMem = Number(question.memoryLimitMb);
  const questionPyTime = Number(question.pythonTimeLimitMs);
  const questionPyMem = Number(question.pythonMemoryLimitMb);
  const baseTime = Number.isFinite(questionTime) && questionTime > 0 ? questionTime : LIMITS.timeoutMs;
  const baseMemMb = Number.isFinite(questionMem) && questionMem > 0 ? questionMem : LIMITS.memKb / 1024;
  const pyTime = Number.isFinite(questionPyTime) && questionPyTime > 0
    ? questionPyTime : Math.max(baseTime, LIMITS.pythonTimeoutMs);
  const pyMemMb = Number.isFinite(questionPyMem) && questionPyMem > 0
    ? questionPyMem : Math.max(baseMemMb, LIMITS.pythonMemKb / 1024);
  set('qTimeLimit', fmtMs(baseTime) + (pyTime !== baseTime ? `（Python ${fmtMs(pyTime)}）` : ''));
  set('qMemLimit', fmtMemKb(baseMemMb * 1024) + (pyMemMb !== baseMemMb ? `（Python ${fmtMemKb(pyMemMb * 1024)}）` : ''));
  const testCount = question.testCount ?? question.tests?.length ?? 0;
  set('qTestCount', testCount ? `${testCount} 组` : '未知');

  // 这几个字段是会写成人话的，可能带 ** 强调，走富文本渲染
  $('aiPracticeResults').replaceChildren();
  if($('aiPractice').open)$('aiPractice').close();
  setRich('qTitle', question.title);
  $('questionStatement').classList.remove('has-screen-ref');
  delete $('questionStatement').dataset.mark;
  renderStatement($('questionStatement'), question, true);
  if (/^[a-f0-9]{8}$/i.test(question.screenCode)) {
    const body = $('questionStatement');
    tile(body,question.screenCode);

  }

  /*
   * 解题提示：题库里有就展示，没有就把整个折叠区藏掉。
   *
   * 考试模式下**整块隐藏** —— 提示是「怎么做」，考场上看到就等于泄题。
   * 练习模式保留，那里看提示是正常的学习行为。
   */
  const hintBox = $('hintBox');
  if (hintBox) {
    /*
     * 三级提示。
     *
     * 优先用 `hints`（l1/l2/l3）；老数据只有 `hint` 时退回单级 ——
     * 题库是构建产物，可能会有人用旧版本覆盖回去，
     * 那时整块提示不该直接消失。
     */
    const levels = [];
    const h = question.hints;

    if (h && typeof h === 'object') {
      /*
       * L1 是「输入输出什么形状」，语言无关，固定是字符串。
       * L2 / L3 可能是 `{ python, c, cpp }`，按当前语言取。
       */
      const l1 = pickLang(h.l1);
      const l2 = pickLang(h.l2);
      const l3 = pickLang(h.l3);

      if (l1) levels.push({ tag: '观察', text: l1 });
      if (l2) levels.push({ tag: '思路', text: l2 });
      if (l3) levels.push({ tag: '关键', text: l3 });
    } else {
      const single = String(question.hint || '').trim();
      if (single) levels.push({ tag: '提示', text: single });
    }

    const inExam = document.body.classList.contains('is-exam');
    hintBox.hidden = levels.length === 0 || inExam;

    if (!hintBox.hidden) {
      /*
       * 默认只展开第一级。
       *
       * 一次全摊开等于没有分级 —— 学生看到第一级就想往下瞟，
       * 而「要不要再看一点」这个动作本身就是思考的机会。
       */
      renderHintLevels(levels, 1, question);
      hintBox.open = false;   // 换题时收起，避免上一题的提示残留视线
    }
  }

  /*
   * 进度条**不在这里更新**。
   *
   * 这个函数只拿得到「当前这一道题」，画进度条需要整个列表 ——
   * 而 solvedSet 是全局已通过的题号集合（跨所有专题），
   * 拿它除以当前列表长度会算出 150%、250% 这种值。
   *
   * 交给 refreshSolvedLabels：它有完整列表，能算出真正要表达的东西。
   */
}

/**
 * 刷新题目下拉里的「已通过」标记，并更新列表进度条。
 *
 * 进度条的含义是「**当前这个列表**里过了几道」，不是「一共过了几道」：
 *   · 在 basics 专题里  → basics 过了 3 / 共 10
 *   · 在一套 6 题的卷子里 → 这套卷子过了 2 / 共 6
 *
 * 所以分子必须按 questions 过滤，不能直接用 solvedSet.size ——
 * 那是全局的，混着别的专题的通过记录。
 */
export function refreshSolvedLabels(questions, solvedSet) {
  /*
   * 「已通过」直接看传进来的集合。
   *
   * 调用方传的是 solvedForUi()：练习时是历史累计，考试时是本场通过。
   * 所以这里不需要「要不要显示」的开关 —— 集合本身就换掉了，
   * 考场上不会因为历史记录而冒出「已通过」。
   */

  // 用 option 的值取真实下标：过滤后 option 变少，按位置遍历会错位
  Array.from($('qSelect').options).forEach(opt => {
    const i = Number(opt.value);
    const q = questions[i];
    if (!q || !Number.isFinite(i)) return;
    if (opt.value !== '') opt.textContent = optionLabel(q, i, solvedSet.has(q.id));
  });

  const total = questions.length;
  const done = questions.filter(q => solvedSet.has(q.id)).length;
  const pct = total ? Math.round((done / total) * 100) : 0;

  const bar = $('progressBar');
  if (bar) bar.style.width = pct + '%';

  /*
   * 光有一根蓝条说明不了什么。旁边配一句「通过 3 / 10」，
   * 鼠标悬停时再补一份完整说明，免得又被当成「卷子进度」。
   */
  const label = $('progressLabel');
  if (label) {
    label.textContent = total ? `通过 ${done} / ${total}` : '';
    label.title = '当前题目列表里已通过的题数；切换专题或卷子会跟着变';
  }
}

export function showOutput(result) {
  $('exitCode').textContent = result.exit ?? '—';
  $('runTime').textContent = (result.ms ?? 0) + ' ms';
  $('stdout').textContent = result.out || '（空）';
  $('stderr').textContent = result.err || '（空）';
}

/** 语言 id → 界面上显示的名字。 */
const LANG_LABEL = { python: 'Python', c: 'C', cpp: 'C++' };

/**
 * 判题来源。
 *
 * 之前把「Python」写死在字符串里，切到 C 之后界面上仍然写着
 * 「服务端 Python」—— 而实际已经在用 gcc 编译了，读起来像是判题没生效。
 *
 * @param {'server'|'browser'|null} source
 * @param {string} [language] 实际使用的语言；不传则退回不显示语言
 */
export function showJudgeSource(source, language = '') {
  const node = $('judgeSource');
  if (!node) return;

  if (source === 'browser') {
    // 浏览器内只有 Pyodide，语言必然是 Python
    node.textContent = '浏览器 Pyodide';
    return;
  }

  if (source === 'server') {
    const label = LANG_LABEL[String(language || '').toLowerCase()];
    node.textContent = label ? `服务端 ${label}` : '服务端';
    return;
  }

  node.textContent = '—';
}

/**
 * 参考答案区：两种情况。
 *   solution 为空 ⇒ 锁定态，只显示「通过后开放」的说明；
 *   有 solution   ⇒ 渲染代码、复杂度与思路。
 *
 * 不在这里动 details 的 open 状态：展开动作由「懒加载」流程控制，
 * 这里改会被随后的渲染立刻合上。
 */
export function renderSolution(question, solution) {
  const box = $('solutionBox');
  if (!box) return;

  /*
   * 考试模式下一律不渲染参考答案。
   *
   * 这一层拦在 renderSolution 里，而不是每个调用点各判一次 ——
   * 调用点有 8 处（换题、切语言、判题通过回填、手动展开、恢复缓存…），
   * 漏掉任何一处都会把答案露出去。
   *
   * 用 body 上的 is-exam 判断，而不是 state：ui 层不依赖 state，
   * 而且正式考试和自测/真题卷都会挂这个类，一处判断覆盖全部场景。
   *
   * 顺带把上次练习模式残留的内容清空 —— 光靠 hidden 藏起来不够，
   * 用户打开开发者工具仍能看到 DOM 里的代码。
   */
  if (document.body.classList.contains('is-exam')) {
    box.hidden = true;
    box.open = false;
    const content = $('solutionContent');
    if (content) content.hidden = true;
    const code = $('solutionCode');
    if (code) code.textContent = '';
    const idea = $('solutionIdea');
    if (idea) idea.textContent = '';
    const meta = $('solutionMeta');
    if (meta) meta.textContent = '';
    return;
  }

  box.hidden = false;
  const sol = solution || null;

  $('solutionLock').hidden = !!sol;
  $('solutionContent').hidden = !sol;

  if (sol) {
    $('solutionMeta').textContent = sol.complexity || '';
    $('solutionCode').textContent = sol.code || '';
    // 思路说明里也可能有强调标记
  setRichText('solutionIdea', sol.idea || '');
  } else {
    $('solutionMeta').textContent = '';
    $('solutionCode').textContent = '';
    $('solutionIdea').textContent = '';
  }

  const status = $('solutionStatus');
  status.hidden = true;
  status.textContent = '';
  status.className = 'status';
}

export function solutionMessage(text, kind = '') {
  const node = $('solutionStatus');
  if (!node) return;
  node.textContent = text;
  node.className = 'status ' + kind;
  node.hidden = !text;
}

export function resetConsole() {
  $('exitCode').textContent = '—';
  $('runTime').textContent = '—';
  $('judgeSource').textContent = '—';
  $('stdout').textContent = '（尚未运行）';
  $('stderr').textContent = '（尚未运行）';
  const area = $('results');
  area.hidden = true;
  area.replaceChildren();
}

/** 失败用例的展开详情：输入 / 期望输出 / 实际输出并排。只对公开样例展开。 */
function caseDetail(c) {
  const box = document.createElement('div');
  box.className = 'case-detail';

  const grid = document.createElement('div');
  grid.className = 'case-grid';

  const cells = [
    ['输入', c.input],
    ['期望输出', c.expected],
    ['实际输出', c.stdout],
  ];
  for (const [label, text] of cells) {
    const cell = document.createElement('div');
    const head = document.createElement('div');
    head.className = 'label';
    head.textContent = label;
    const pre = document.createElement('pre');
    pre.className = 'log case-log';
    pre.textContent = text === undefined || text === null || text === '' ? '（空）' : text;
    cell.append(head, pre);
    grid.append(cell);
  }

  box.append(grid);
  return box;
}

/**
 * 判题结果：概要 + 每个测试点的状态。
 * 公开样例可展开看「输入 / 期望 / 实际」；隐藏测试按判题系统惯例只给结论与差异位置。
 */
const GROUP_LABELS = { basic: '基础档', medium: '进阶档', full: '完整档' };
function tierLabel(group) {
  return GROUP_LABELS[group] || '';
}
function tierSummary(cases) {
  const seen = new Map();
  for (const item of cases || []) {
    if (!item?.group) continue;
    if (!seen.has(item.group)) seen.set(item.group, Number(item.weight) || 0);
  }
  return [...seen].map(([group, weight]) => `${tierLabel(group) || group} ${weight}%`).join(' + ');
}

export function renderJudgeResults(result, question, modeling = null) {
  const area = $('results');
  area.hidden = false;
  area.replaceChildren();

  const summary = document.createElement('strong');
  // 只给「几组 / 共几组」：顶部状态条已经说了「全部通过」，
  // 这里再写一次「通过」会让同一屏出现两遍。
  summary.textContent = result.sampleOnly
    ? (result.all ? '公开样例通过' : '公开样例未通过')
    : `${result.passed} / ${result.total} 组`;
  area.append(summary);

  // 总耗时与峰值内存：LeetCode 结果页最常见的那两个数
  const allCases = result.cases || [];
  const totalMs = allCases.reduce((n, c) => n + (Number(c.ms) || 0), 0);
  const peakMem = allCases.reduce((n, c) => Math.max(n, Number(c.memKb) || 0), 0);
  if (totalMs || peakMem) {
    const meta = document.createElement('p');
    meta.className = 'metric';
    const pct = result.perf && typeof result.perf.msPercentile === 'number'
      ? result.perf.msPercentile
      : null;

    meta.textContent = `总耗时 ${totalMs} ms`
      + (peakMem ? ` · 峰值内存 ${formatMem(peakMem)}` : '')
      + (pct !== null ? ` · 击败 ${pct}% 的提交` : '');
    area.append(meta);
  }

  result.cases.forEach(c => {
    const wrap = document.createElement('div');
    wrap.className = 'case-item';

    const row = document.createElement('div');
    row.className = 'test';

    const name = document.createElement('span');
    /*
   * 考试模式下一律只写「测试点 N」。
   *
   * 「公开样例 / 隐藏测试」这组措辞是给练习用的 —— 它告诉学生
   * 「这条你能展开对比，那条不能」。考试里所有用例都不可见，
   * 再说「隐藏测试」等于提示「有你看不到的东西」，反而引人去翻。
   */
  const inExamMode = document.body.classList.contains('is-exam');
  const groupLabel = tierLabel(c.group);
  name.textContent = `测试点 ${c.index}`
    + (groupLabel ? ` · ${groupLabel}` : '')
    + (inExamMode ? '' : (c.visible ? ' · 公开样例' : ' · 隐藏测试'));

    const right = document.createElement('span');
    right.className = 'case-right';

    const status = document.createElement('span');
    status.className = c.passed ? 'pass' : 'fail';
    // 只用颜色区分通过与否，不加 ✓ / ✕：一行里 4 个符号太吵，
    // 而且「通过」「答案错误」这些词本身已经说清了。
    status.textContent = STATUS_TEXT[c.status] || c.status;
    right.append(status);

    // 单点耗时/内存：排查 TLE 与 MLE 时最需要的信息
    if (c.ms) {
      const cost = document.createElement('span');
      cost.className = 'case-cost';
      cost.textContent = `${c.ms} ms` + (c.memKb ? ` · ${formatMem(c.memKb)}` : '');
      right.append(cost);
    }

    /*
     * 隐藏用例只显示「结论 + 耗时」，不显示任何内容线索。
     *
     * 原来这里会渲染「第 N 个字符起不同」。已经移除：
     * 隐藏用例的意义就是只判对错，给出差异位置等于开了条侧信道；
     * 而且这个数字会把人的注意力引向「格式差一点」，
     * 真实错误却往往是算法本身。
     *
     * 需要排查时看公开样例 —— 那里有 stdout / stderr 和「对比」按钮。
     */

    // 公开样例：可展开对比
    if (!c.passed && c.visible) {
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'tiny';
      toggle.textContent = '对比';
      const detail = caseDetail(c);
      detail.hidden = true;
      toggle.addEventListener('click', () => {
        detail.hidden = !detail.hidden;
        toggle.textContent = detail.hidden ? '对比' : '收起';
      });
      right.append(toggle);
      wrap.append(row, detail);
    } else {
      wrap.append(row);
    }

    row.append(name, right);
    area.append(wrap);
  });

  /*
   * 结果下方的建议。
   *
   * 失败时默认给题库里的 hint —— 但考试模式下**不给**：
   * 那等于告诉考生「你错在哪、该怎么改」，是明确的不公平。
   * 通过时的「可以进入下一题了」没有信息量，考试里也不需要。
   */
  if (result.sampleOnly) {
    if (modeling) renderModelingReport(area, modeling);
    return;
  }

  const inExam = document.body.classList.contains('is-exam');
  if (!inExam) {
    const note = document.createElement('p');
    note.className = 'note';
    note.textContent = result.all
      // 顶部状态条已经写了「全部通过」，这里不再重复那两个字
      ? '可以进入下一题了。'
      : (question.hint || '再检查一下边界情况。');
    area.append(note);
  }

  const score = document.createElement('p');
  score.className = 'note';
  const hasGroups = (result.cases || []).some(c => c.group);
  score.textContent = `本次估算分：${result.score} / ${question.score ?? 0}`
    + (result.all ? '（全部测试点通过）'
      : hasGroups ? `（智能赋分：${tierSummary(result.cases)}，未全部通过只计已通过子任务权重）`
      : '（按测试点比例折算）');
  area.append(score);

  if (modeling) renderModelingReport(area, modeling);
}

/**
 * 面向对象 / 类设计题的建模自检卡片（仅供参考，不影响判分）。
 *
 * 判定来自共享静态分析模块 oop-analyze.js：检测封装、继承、多态与题面
 * 建模要求（类名 / 方法名 / 抽象基类 / 派生类数量 / 动态分派）。C 语言
 * 以结构体 + 函数模拟按题意视为满足，避免把合法解法误判为缺失。
 */
function renderModelingReport(area, modeling) {
  if (!modeling || modeling.applicable === false || !modeling.report) return;
  const report = modeling.report;
  const f = report.features || {};
  const card = document.createElement('section');
  card.className = 'modeling-report';
  card.dataset.status = modeling.status || 'partial';

  const head = document.createElement('div');
  head.className = 'modeling-head';
  const title = document.createElement('strong');
  title.textContent = '建模自检';
  const status = document.createElement('span');
  status.className = 'modeling-status';
  status.textContent = { pass: '符合建模要求', partial: '部分满足', fail: '未按建模要求' }[modeling.status] || '参考';
  const note = document.createElement('span');
  note.className = 'modeling-note';
  note.textContent = '仅供参考，不影响判分 · ' + (modeling.languageLabel || '');
  head.append(title, status, note);

  const chips = document.createElement('div');
  chips.className = 'modeling-chips';
  const addChip = (label, value, tone) => {
    const chip = document.createElement('span');
    chip.className = 'modeling-chip';
    chip.dataset.tone = tone || 'off';
    const key = document.createElement('span');
    key.className = 'modeling-chip-k';
    key.textContent = label;
    const val = document.createElement('span');
    val.className = 'modeling-chip-v';
    val.textContent = value;
    chip.append(key, val);
    chips.append(chip);
  };
  addChip('类/结构体', f.classDef?.detected ? `${f.classDef.count} 个` : '未检测到', f.classDef?.detected ? 'on' : 'off');
  const encLabel = { strong: '强封装（访问控制）', convention: '约定封装', behavioral: '行为封装', simulated: '结构体+函数模拟', none: '未检测到' }[f.encapsulation?.level] || '未检测到';
  addChip('封装', encLabel, f.encapsulation?.detected ? 'on' : 'off');
  let inhValue = '未检测到', inhTone = 'off';
  if (f.inheritance?.detected) {
    inhValue = `${(f.inheritance.edges || []).length} 条继承`;
    inhTone = 'on';
  } else if (f.inheritance?.simulated) {
    inhValue = '结构体组合模拟';
    inhTone = 'sim';
  }
  addChip('继承', inhValue, inhTone);
  const kindLabels = {
    virtual: '虚函数', 'pure-virtual': '纯虚函数', override: '重写', abstract: '抽象方法',
    'duck-typing': '鸭子类型', 'function-pointer': '函数指针模拟',
  };
  let polyValue = '未检测到', polyTone = 'off';
  if (f.polymorphism?.detected) {
    const kinds = (f.polymorphism.kinds || []).map(k => kindLabels[k] || k);
    polyValue = kinds.length ? kinds.slice(0, 2).join(' / ') : '已检测';
    polyTone = 'on';
  } else if (f.polymorphism?.duckTyping) {
    polyValue = '鸭子类型候选';
    polyTone = 'sim';
  } else if (f.polymorphism?.static) {
    polyValue = '仅编译期多态';
    polyTone = 'sim';
  }
  addChip('多态', polyValue, polyTone);

  const list = document.createElement('ul');
  list.className = 'modeling-checks';
  const marks = { pass: '✓', simulated: '≈', partial: '△', fail: '✗' };
  for (const check of modeling.checks || []) {
    const li = document.createElement('li');
    li.dataset.status = check.status;
    const mark = document.createElement('span');
    mark.className = 'modeling-mark';
    mark.textContent = marks[check.status] || '·';
    const text = document.createElement('span');
    text.className = 'modeling-check-text';
    const label = document.createElement('strong');
    label.textContent = check.label;
    const detail = document.createElement('span');
    detail.className = 'modeling-detail';
    detail.textContent = check.detail ? (check.status === 'simulated' ? '模拟满足 · ' + check.detail : check.detail) : '';
    text.append(label, detail);
    li.append(mark, text);
    list.append(li);
  }

  const evidence = [];
  const seenEv = new Set();
  for (const [group, items] of [
    ['封装', f.encapsulation?.evidence], ['继承', f.inheritance?.evidence], ['多态', f.polymorphism?.evidence],
  ]) {
    for (const item of items || []) {
      const line = item.text + (item.line ? `（第 ${item.line} 行）` : '');
      const key = group + '|' + line;
      if (seenEv.has(key)) continue;
      seenEv.add(key);
      evidence.push(`${group}：${line}`);
    }
  }
  const notes = [...new Set([...(modeling.notes || []), ...(report.notes || [])])];
  const details = document.createElement('details');
  details.className = 'modeling-more';
  const summary = document.createElement('summary');
  summary.textContent = '检测证据与说明';
  details.append(summary);
  if (evidence.length || notes.length) {
    const ul = document.createElement('ul');
    for (const line of evidence) { const li = document.createElement('li'); li.textContent = line; ul.append(li); }
    for (const line of notes) { const li = document.createElement('li'); li.className = 'is-note'; li.textContent = line; ul.append(li); }
    details.append(ul);
  }

  card.append(head, chips, list, details);
  area.append(card);
}

/**
 * 试运行的结果回显：本次输入 + 预期输出。
 *
 * 两个设计点：
 *
 * ① **总是显示本次输入**。
 *    输入框在「代码」页，切到「结果」页就看不到了。跑完不知道
 *    自己刚才喂的是哪组数据，只能再切回去翻 —— 这里回显一份。
 *
 * ② **只有样例输入才给预期输出**。
 *    自定义输入如果也给答案，那就成了一个标准答案查询器：
 *    枚举输入就能把整张表抄出来，硬编码过关。
 *    只给「你的程序输出了什么」，对错自己判断。
 *
 * @param {string|null} expected 样例输入对应的答案；null 表示自定义输入
 * @param {string} stdinText
 */
export function renderExpected(expected, stdinText = '') {
  const area = $('results');
  area.hidden = false;
  area.replaceChildren();

  const inLabel = document.createElement('div');
  inLabel.className = 'label';
  inLabel.textContent = '本次输入';
  const inPre = document.createElement('pre');
  inPre.className = 'log';
  inPre.textContent = stdinText === '' ? '（空）' : stdinText;
  area.append(inLabel, inPre);

  const outLabel = document.createElement('div');
  outLabel.className = 'label';

  const outPre = document.createElement('pre');
  outPre.className = 'log';

  if (expected === null || expected === undefined) {
    outLabel.textContent = '预期输出';
    outPre.textContent = '自定义输入不提供标准答案';
  } else {
    outLabel.textContent = '预期输出（样例）';
    outPre.textContent = expected;
  }

  area.append(outLabel, outPre);
}

function tinyButton(label, onClick) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'tiny';
  btn.textContent = label;
  btn.addEventListener('click', onClick);
  return btn;
}

/**
 * 历史列表。每条记录可展开源码、回填到编辑器、删除。
 * handlers: { load(id) => Promise<record>, apply(record), remove(record) }
 */
export function renderHistory(list, handlers = {}) {
  const box = $('historyList');
  box.replaceChildren();

  if (!list.length) {
    $('historyMetric').textContent = '暂无提交记录';
    const empty = document.createElement('p');
    empty.className = 'note';
    empty.textContent = '完成一次正式判题后，这里会记录结果与提交的代码。';
    box.append(empty);
    return;
  }

  const withCode = list.filter(item => item.hasCode).length;
  const passed = list.filter(item => item.all).length;

  /*
   * 练习记录和考试记录分开计数。
   *
   * 两种提交混在一个列表里时，「通过 5 条」说明不了任何事 ——
   * 学生想知道的是「练习通过多少、考试通过多少」，
   * 因为考试的通过率才反映真实水平。
   *
   * 老记录没有 scope 字段，按 practice 算（那时候只有练习会写进这里）。
   */
  const isExamRec = item => item.scope === 'exam';
  const examList = list.filter(isExamRec);
  const pracList = list.filter(item => !isExamRec(item));

  const missing = list.length - withCode;
  $('historyMetric').textContent = [
    pracList.length ? `练习 ${pracList.length} 条（通过 ${pracList.filter(i => i.all).length}）` : '',
    examList.length ? `考试 ${examList.length} 条（通过 ${examList.filter(i => i.all).length}）` : '',
    missing > 0 ? `${missing} 条缺少源码` : '',
  ].filter(Boolean).join(' · ') || '暂无提交记录';

  /* ---- 按天分组：13 条平铺时，读者分不清哪些是今天做的 ---- */

  const dayKey = ts => {
    const d = new Date(ts);
    return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  };

  const dayLabel = ts => {
    const d = new Date(ts);
    const today = new Date();
    const yest = new Date(today.getTime() - 86400000);
    if (dayKey(ts) === dayKey(today.getTime())) return '今天';
    if (dayKey(ts) === dayKey(yest.getTime())) return '昨天';
    return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日`;
  };

  /** 分组内只显示时分：日期由分组标题承担，不再每行重复。 */
  const clockTime = ts => {
    const d = new Date(ts);
    const pad = n => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  /*
   * 只默认展开最近 5 条，其余收进折叠区。
   *
   * 13 条记录平铺时，面板高度会顶掉下面的内容，而多数时候
   * 用户只关心「刚才那几次」。想翻旧记录再点展开。
   */
  const VISIBLE = 5;

  let lastDay = '';
  let extra = null;        // 第 6 条起放这里
  let hiddenCount = 0;

  /** 当前这条该往哪个容器里放。 */
  const sink = index => {
    if (index < VISIBLE) return box;

    if (!extra) {
      extra = document.createElement('div');
      extra.className = 'history-extra';
      extra.hidden = true;
      box.append(extra);
    }
    return extra;
  };

  list.forEach((item, index) => {
    const target = sink(index);
    if (target === extra) hiddenCount += 1;

    const key = dayKey(item.ts);
    if (key !== lastDay) {
      lastDay = key;
      const head = document.createElement('p');
      head.className = 'history-day';
      head.textContent = dayLabel(item.ts);
      target.append(head);
    }

    const wrap = document.createElement('div');
    wrap.className = 'history-item';

    const row = document.createElement('div');
    // 通过与否用左侧色条表达：一条竖着的绿色比一行小字更快被扫到
    row.className = 'history-row' + (item.all ? ' is-ok' : '');

    const left = document.createElement('span');
    left.className = 'h-main';
    left.textContent = questionCode(item.questionId);

    /*
     * 来源标签。
     *
     * 练习和考试混在一张列表里时，光看「3/5 通过」分不清是哪次考试留下的。
     * 给考试记录挂一个小标记，扫一眼就知道这条是卷子里做的。
     * 练习记录不加标签 —— 那是默认情况，全都标反而噪音。
     */
    if (item.scope === 'exam') {
      const tag = document.createElement('span');
      tag.className = 'h-tag-exam';
      tag.textContent = '考试';
      tag.title = '在自测卷 / 真题卷期间的提交';
      left.append(' ', tag);
    }

    /*
     * 旧版题目：这次提交基于的测试点与当前题库不同。
     * 不标出来，学生会把「当时通过」当成「按现在的题也通过」。
     */
    const currentVersion = handlers.questionVersionOf?.(item.questionId) || '';
    if (item.questionVersion && currentVersion && item.questionVersion !== currentVersion) {
      const tag = document.createElement('span');
      tag.className = 'h-tag-outdated';
      tag.textContent = '旧版题目';
      tag.title = `这次提交基于题版 ${item.questionVersion}，当前为 ${currentVersion}`;
      left.append(' ', tag);
    }

    // 第二个小块放「几 / 几组」，用等宽数字对齐，一眼能扫下来
    const score = document.createElement('span');
    score.className = 'h-score' + (item.all ? ' is-ok' : '');
    score.textContent = `${item.passed}/${item.total}`;

    const meta = document.createElement('span');
    meta.className = 'h-meta';
    /*
     * 「共 N 次」原来的说法有歧义：看起来像「一共提交了 N 次」，
     * 实际含义是「服务端把 N 次相同判题合并成了一条」。
     * 改成「重复 N 次」，并在 title 里说明。
     */
    meta.textContent = [
      item.all ? '通过' : '未通过',
      item.runs > 1 ? `重复 ${item.runs} 次` : '',
      clockTime(item.ts),
    ].filter(Boolean).join(' · ');

    if (item.runs > 1) {
      meta.title = `相同代码判了 ${item.runs} 次，服务端合并为一条记录`;
    }

    const tools = document.createElement('span');
    tools.className = 'h-tools';

    if (item.hasCode !== false) {
      const viewBtn = tinyButton('源码', async () => {
        const existing = wrap.querySelector('.history-code');
        if (existing) {
          existing.remove();
          viewBtn.textContent = '源码';
          return;
        }
        viewBtn.disabled = true;
        viewBtn.textContent = '读取中';
        try {
          const full = await handlers.load(item.id);
          const pre = document.createElement('pre');
          pre.className = 'log history-code';
          pre.textContent = full.code || '（这条记录没有保存源码）';
          wrap.append(pre);
          if (full.codeTruncated) {
            const tip = document.createElement('p');
            tip.className = 'note';
            tip.textContent = `源码原始长度 ${full.codeLength.toLocaleString()} 字符，超出 64 KiB 上限，只保存了前 64 KiB。`;
            wrap.append(tip);
          }
          viewBtn.textContent = '收起';
        } catch (err) {
          viewBtn.textContent = '读取失败';
          setTimeout(() => { viewBtn.textContent = '源码'; }, 1500);
        } finally {
          viewBtn.disabled = false;
        }
      });
      tools.append(viewBtn);

      tools.append(tinyButton('载入', async () => {
        if (!handlers.apply) return;
        try {
          const full = await handlers.load(item.id);
          if (!full.code) return;
          handlers.apply(full);
        } catch { /* 失败时保持编辑器原样 */ }
      }));
    }

    tools.append(tinyButton('删除', async () => {
      if (!handlers.remove) return;
      if (!window.confirm('删除这条记录？源码也会一起删除，无法恢复。')) return;
      await handlers.remove(item);
    }));

    row.append(left, score, meta, tools);
    wrap.append(row);
    target.append(wrap);
  });

  /* ---- 展开 / 收起 ---- */

  if (hiddenCount > 0) {
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'tiny history-more';
    toggle.textContent = `展开其余 ${hiddenCount} 条`;

    toggle.addEventListener('click', () => {
      const open = extra.hidden;
      extra.hidden = !open;
      toggle.textContent = open ? '收起旧记录' : `展开其余 ${hiddenCount} 条`;
      // 收起时把视口拉回面板顶部，否则用户会停在半空
      if (!open) box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });

    box.append(toggle);
  }
}
