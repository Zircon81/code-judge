/**
 * 后台 · 反作弊复核工作台（按视图拆分模块）。
 * 由 admin.js 以 ctx 注入公共能力（api / DOM / 提示 / 指标）。
 */
import { VIOLATION_LABEL } from '../conduct-labels.js';

export function createProctorReview(ctx) {
  const { api, $, say, fmtTime, metrics } = ctx;

  let proctorState = null;
  let proctorSeq = 0;

  const REVIEW_STATUS_TEXT = { pending: '待复核', confirmed: '确认违规', dismissed: '排除误报' };

  function proctorKindLabel(kind) {
    return VIOLATION_LABEL[kind] || String(kind || '异常线索');
  }

  /** 保留当前选择的前提下重建下拉选项（筛选值变化后仍能保持选中） */
  function setProctorSelect(select, entries, placeholder) {
    if (!select) return;
    const current = select.value;
    select.replaceChildren(new Option(placeholder, ''));
    for (const [value, label] of entries) select.append(new Option(label, value));
    if ([...select.options].some(option => option.value === current)) select.value = current;
  }

  async function loadProctorReview() {
    const seq = ++proctorSeq;
    const params = { limit: 300 };
    const status = $('proctorStatus')?.value || '';
    const kind = $('proctorKind')?.value || '';
    const examId = $('proctorExam')?.value || '';
    const term = ($('proctorQuery')?.value || '').trim();
    if (status) params.status = status;
    if (kind) params.kind = kind;
    if (examId) params.examId = examId;
    if (term) params.q = term;

    const data = await api.adminProctorReview(params);
    if (seq !== proctorSeq) return;
    proctorState = data;

    const summary = data.summary || {};
    metrics('proctor', [
      ['线索总数', summary.total ?? 0, 'all'],
      ['待复核', summary.pending ?? 0, 'time'],
      ['确认违规', summary.confirmed ?? 0, 'fail'],
      ['排除误报', summary.dismissed ?? 0, 'ok'],
    ]);

    setProctorSelect($('proctorExam'),
      (data.examOptions || []).map(item => [item.id, item.title]), '全部考试');
    const kinds = Object.entries(summary.byKind || {})
      .sort((a, b) => b[1] - a[1])
      .map(([value, count]) => [value, `${proctorKindLabel(value)}（${count}）`]);
    setProctorSelect($('proctorKind'), kinds, '全部类型');

    const count = $('proctorCount');
    if (count) {
      count.textContent = `显示 ${data.items?.length || 0} / 命中 ${data.total ?? 0} 条`
        + (summary.total && data.total !== summary.total ? `（共 ${summary.total} 条线索）` : '');
    }
    renderProctorReview();
  }

  function renderProctorReview() {
    const box = $('proctorList');
    if (!box) return;
    const items = proctorState?.items || [];
    if (!items.length) {
      const empty = document.createElement('p');
      empty.className = 'rv-empty';
      empty.textContent = (proctorState?.summary?.total || 0) > 0
        ? '当前筛选下没有线索，可调整筛选或点击「重置」'
        : '还没有监考异常线索';
      box.replaceChildren(empty);
      return;
    }
    box.replaceChildren(...items.map(item => proctorCard(item)));
  }

  function proctorPenaltyText(item) {
    if (!item.penalty) return '';
    if (item.penalty === 'deduct') return item.points != null ? `扣分 ${item.points} 分` : '扣分';
    return ({ warn: '警告', freeze: '冻结', submit: '强制交卷' })[item.penalty] || item.penalty;
  }

  function proctorCard(item) {
    const card = document.createElement('article');
    card.className = `rv-item is-${item.status}`;
    card.dataset.id = item.id;

    const head = document.createElement('div');
    head.className = 'rv-head';
    const kind = document.createElement('span');
    kind.className = 'rv-kind';
    kind.textContent = proctorKindLabel(item.kind);
    const status = document.createElement('span');
    status.className = `rv-status is-${item.status}`;
    status.textContent = REVIEW_STATUS_TEXT[item.status] || item.status;
    const time = document.createElement('time');
    time.className = 'rv-time';
    time.textContent = fmtTime(item.at);
    head.append(kind, status, time);

    const who = document.createElement('p');
    who.className = 'rv-who';
    const name = document.createElement('strong');
    name.textContent = item.nickname || '(未知考生)';
    const account = document.createElement('span');
    account.className = 'rv-account';
    account.textContent = item.username ? '@' + item.username : '';
    who.append(name, account);

    const meta = document.createElement('p');
    meta.className = 'rv-meta';
    const flags = [];
    flags.push(item.counted ? `计入监考计次${item.weight ? '（权重 ' + item.weight + '）' : ''}` : '仅供复核（未计次）');
    if (item.penalty) flags.push('处罚：' + proctorPenaltyText(item));
    if (item.cleared) flags.push('已清除');
    if (item.submitted) flags.push('已交卷');
    if (!item.userExists) flags.push('账号已删除');
    meta.textContent = `${item.examTitle || item.examId} · ${flags.join(' · ')}`;

    const review = document.createElement('p');
    review.className = 'rv-review' + (item.review ? '' : ' is-empty');
    review.textContent = item.review
      ? `${item.review.actor || '—'} 于 ${fmtTime(item.review.reviewedAt)} ${REVIEW_STATUS_TEXT[item.review.status] || item.review.status}：${item.review.note || ''}`
      : '尚未复核';

    const input = document.createElement('textarea');
    input.className = 'rv-input';
    input.rows = 2;
    input.maxLength = 200;
    input.placeholder = '复核依据（1～200 字；确认或排除时必填）';
    input.setAttribute('aria-label', `${item.nickname || item.username || item.uid} · ${proctorKindLabel(item.kind)} 的复核依据`);
    if (item.review?.note) input.value = item.review.note;

    const error = document.createElement('p');
    error.className = 'rv-error';
    error.hidden = true;
    error.setAttribute('role', 'alert');

    const actions = document.createElement('div');
    actions.className = 'rv-actions';
    const action = (label, nextStatus, cls) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn small ' + cls;
      btn.textContent = label;
      btn.addEventListener('click', () => submitProctorReview(item, nextStatus, input, error, actions));
      return btn;
    };
    actions.append(
      action('确认违规', 'confirmed', 'rv-confirm'),
      action('排除误报', 'dismissed', 'rv-dismiss'),
      action('恢复待复核', 'pending', 'btn-quiet'),
    );

    card.append(head, who, meta, review, input, error, actions);
    return card;
  }

  async function submitProctorReview(item, nextStatus, input, error, actions) {
    const note = input.value.trim();
    if (nextStatus !== 'pending' && !note) {
      error.textContent = '确认或排除需要填写复核依据（1～200 字）';
      error.hidden = false;
      input.focus();
      return;
    }
    if (note.length > 200) {
      error.textContent = '复核依据不能超过 200 字';
      error.hidden = false;
      return;
    }
    error.hidden = true;
    const buttons = [...actions.querySelectorAll('button')];
    for (const btn of buttons) btn.disabled = true;
    try {
      await api.adminProctorDecision({
        examId: item.examId, uid: item.uid, kind: item.kind, at: item.at,
        status: nextStatus, note,
      });
      say(nextStatus === 'pending' ? '已恢复为待复核'
        : nextStatus === 'confirmed' ? '已确认违规并记录依据' : '已排除为误报', 'ok');
      await loadProctorReview();
    } catch (err) {
      error.textContent = err.message || '保存失败';
      error.hidden = false;
      for (const btn of buttons) btn.disabled = false;
    }
  }

  function bindProctorReview() {
    const reload = () => loadProctorReview().catch(err => say(err.message || '加载复核队列失败', 'bad'));
    $('proctorRefresh')?.addEventListener('click', () => {
      loadProctorReview().then(() => say('复核队列已刷新', 'ok')).catch(err => say(err.message || '刷新失败', 'bad'));
    });
    for (const id of ['proctorExam', 'proctorKind', 'proctorStatus']) {
      $(id)?.addEventListener('change', reload);
    }
    let timer = null;
    $('proctorQuery')?.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(reload, 300);
    });
    $('proctorReset')?.addEventListener('click', () => {
      for (const id of ['proctorExam', 'proctorKind', 'proctorStatus', 'proctorQuery']) {
        const el = $(id);
        if (el) el.value = '';
      }
      reload();
    });
  }

  return { loadProctorReview, renderProctorReview, submitProctorReview, bindProctorReview };
}
