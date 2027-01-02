/**
 * 后台 · 定时任务视图。
 *
 * 与 admin.js 解耦：只通过 ctx 注入页面公共能力（请求、提示、表格、指标卡），
 * 由 admin.js 在启动时调用 createScheduler(ctx) 并接入视图加载器。
 */
const STATUS_TEXT = { pending: '待执行', running: '执行中', done: '已完成', failed: '已失败', cancelled: '已取消' };
const KIND_TEXT = { publish: '定时发布', end: '定时收卷' };

function fmtDateTime(ms) {
  if (!ms) return '—';
  return new Date(ms).toLocaleString('zh-CN', { hour12: false });
}

function toLocalInput(ms) {
  const d = new Date(ms);
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function createScheduler(ctx) {
  const { api, $, say, metrics, renderTable, tinyBtn, canWrite } = ctx;
  let state = { items: [], summary: {}, exams: [] };

  function examTitle(id) {
    const hit = state.exams.find(e => e.id === id);
    return hit ? hit.title : id;
  }

  function render() {
    const box = $('taskTable');
    if (!box) return;
    const status = $('taskStatus')?.value || '';
    const kind = $('taskKind')?.value || '';
    const rows = state.items.filter(t => (!status || t.status === status) && (!kind || t.kind === kind));
    const count = $('taskCount');
    if (count) count.textContent = `显示 ${rows.length} / ${state.items.length} 条`;

    const cells = rows.map(task => {
      const type = document.createElement('span');
      type.textContent = KIND_TEXT[task.kind] || task.kind;

      const target = document.createElement('div');
      const strong = document.createElement('strong');
      strong.textContent = task.kind === 'publish'
        ? (task.payload?.title || '未命名考试')
        : examTitle(task.payload?.examId || '');
      target.append(strong);
      if (task.kind === 'publish') {
        const detail = document.createElement('div');
        detail.className = 'note';
        detail.textContent = `${(task.payload?.questionIds || []).length} 题 · ${Math.round((task.payload?.durationMs || 0) / 60000)} 分钟`
          + (task.templateName ? ` · 模板「${task.templateName}」` : '')
          + (task.payload?.startAt ? ` · 开考 ${fmtDateTime(task.payload.startAt)}` : '');
        target.append(detail);
      }

      const badge = document.createElement('span');
      badge.className = `task-status is-${task.status}`;
      badge.textContent = STATUS_TEXT[task.status] || task.status;

      const result = document.createElement('div');
      if (task.status === 'failed') {
        result.className = 'task-error';
        result.textContent = task.error || '执行失败';
      } else if (task.status === 'done') {
        result.textContent = task.kind === 'publish'
          ? `已创建：${task.result?.title || ''}`
          : `已收卷：${task.result?.title || ''}`;
      } else if (task.status === 'cancelled') {
        result.className = 'note';
        result.textContent = task.cancelledBy ? `由 ${task.cancelledBy} 取消` : '已取消';
      } else {
        result.className = 'note';
        result.textContent = '等待到点执行';
      }

      const ops = document.createElement('span');
      ops.className = 'h-tools';
      if (task.status === 'pending' && canWrite('exams')) {
        ops.append(tinyBtn('取消任务', async () => {
          if (!window.confirm(`取消这条${KIND_TEXT[task.kind] || ''}任务？`)) return;
          try {
            await api.adminCancelTask(task.id);
            say('已取消任务', 'ok');
            await loadTasks();
          } catch (err) {
            say(err.message || '取消失败', 'bad');
          }
        }, 'tiny btn-quiet'));
      }

      return [type, target, fmtDateTime(task.at), badge, fmtDateTime(task.executedAt), task.createdBy || '—', result, ops];
    });

    box.replaceChildren();
    renderTable(box, ['类型', '目标', '计划时间', '状态', '执行时间', '创建人', '结果', '操作'], cells);
  }

  async function loadTasks() {
    const [data, exams] = await Promise.all([
      api.adminTasks(200),
      api.adminListExams().catch(() => []),
    ]);
    state = {
      items: data.items || [],
      summary: data.summary || {},
      exams: Array.isArray(exams) ? exams : [],
    };
    const s = state.summary;
    metrics('task', [
      ['待执行', s.pending ?? 0, 'time'],
      ['已完成', s.done ?? 0, 'ok'],
      ['已失败', s.failed ?? 0, 'fail'],
      ['已取消', s.cancelled ?? 0, 'all'],
    ]);

    const sel = $('taskExam');
    if (sel) {
      const current = sel.value;
      const options = state.exams
        .filter(e => !e.unlimited && e.status !== 'ended')
        .map(e => new Option(`${e.title}（${e.status === 'active' ? '进行中' : '未开始'}）`, e.id));
      sel.replaceChildren(new Option('选择要收卷的考试…', ''), ...options);
      if ([...sel.options].some(o => o.value === current)) sel.value = current;
    }
    render();
  }

  async function createEndTask() {
    const examId = $('taskExam')?.value || '';
    const raw = $('taskAt')?.value || '';
    const status = $('taskCreateStatus');
    const setStatus = (text, cls = 'note') => {
      if (!status) return;
      status.className = cls;
      status.textContent = text;
    };
    if (!examId) return setStatus('请先选择考试', 'task-error');
    const at = raw ? new Date(raw).getTime() : NaN;
    if (!Number.isFinite(at)) return setStatus('请选择收卷时间', 'task-error');
    if (at <= Date.now()) return setStatus('收卷时间必须晚于当前时间', 'task-error');
    const btn = $('taskCreateEnd');
    btn.disabled = true;
    try {
      await api.adminCreateTask({ kind: 'end', at, payload: { examId } });
      setStatus('已排定定时收卷', 'note');
      await loadTasks();
    } catch (err) {
      setStatus(err.message || '创建失败', 'task-error');
    } finally {
      btn.disabled = false;
    }
  }

  function bindScheduler() {
    $('taskRefresh')?.addEventListener('click', () => {
      loadTasks().then(() => say('定时任务已刷新', 'ok')).catch(err => say(err.message || '刷新失败', 'bad'));
    });
    $('taskStatus')?.addEventListener('change', render);
    $('taskKind')?.addEventListener('change', render);
    $('taskReset')?.addEventListener('click', () => {
      for (const id of ['taskStatus', 'taskKind', 'taskExam', 'taskAt']) {
        const el = $(id);
        if (el) el.value = '';
      }
      render();
    });
    $('taskCreateEnd')?.addEventListener('click', createEndTask);
    /* 默认填一个最近的整点后时间，省得手输日期 */
    const at = $('taskAt');
    if (at && !at.value) at.value = toLocalInput(Date.now() + 30 * 60000);
  }

  return { loadTasks, bindScheduler, render };
}
