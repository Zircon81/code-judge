/**
 * 后台 · 题库质量分析（通过率、尝试次数、偏难/偏易识别与 CSV 导出）。
 */
export function createQuality(ctx) {
  const { api, $, say, metrics, renderTable, downloadText, fmtTime } = ctx;

  /* ---------------- 题库质量 ---------------- */
  let qualityState = null;
  let qualityPage = 0;
  const QUALITY_PAGE_SIZE = 50;
  async function loadQuality() {
  qualityState = await api.adminQuality();
  const s = qualityState.summary || {};
  const topicSel = $('qualityTopic');
  if (topicSel) {
    const current = topicSel.value;
    const topics = [...new Set(qualityState.rows.map(r => r.topic).filter(Boolean))].sort();
    topicSel.replaceChildren(new Option('全部专题', ''), ...topics.map(t => new Option(t, t)));
    if (topics.includes(current)) topicSel.value = current;
  }
  metrics('quality', [
    ['题库总题数', s.total ?? 0, 'all'],
    ['已作答', s.attempted ?? 0, 'active'],
    ['偏难题', s.hard ?? 0, 'fail'],
    ['偏易题', s.easy ?? 0, 'ok'],
    ['无人作答', s.unattempted ?? 0, 'time'],
  ]);
  qualityPage = 0;
  renderQuality();
  }

  function qualityFiltered() {
  if (!qualityState) return [];
  const key = ($('qualityFilter')?.value || '').trim().toLowerCase();
  const topic = $('qualityTopic')?.value || '';
  const status = $('qualityStatus')?.value || '';
  const sort = $('qualitySort')?.value || 'attempts';
  const rows = qualityState.rows.filter(r => (
    (!topic || r.topic === topic)
    && (!status || r.status === status)
    && (!key || (r.code + ' ' + r.title).toLowerCase().includes(key))
  ));
  const sorters = {
    attempts: (a, b) => b.attempts - a.attempts || b.accepted - a.accepted,
    passAsc: (a, b) => a.passRate - b.passRate || b.attempts - a.attempts,
    passDesc: (a, b) => b.passRate - a.passRate || b.attempts - a.attempts,
    code: (a, b) => a.code.localeCompare(b.code),
  };
  return [...rows].sort(sorters[sort] || sorters.attempts);
  }

  function renderQuality() {
  const box = $('qualityTable');
  if (!box) return;
  const rows = qualityFiltered();
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / QUALITY_PAGE_SIZE));
  if (qualityPage >= pages) qualityPage = pages - 1;
  const pageRows = rows.slice(qualityPage * QUALITY_PAGE_SIZE, (qualityPage + 1) * QUALITY_PAGE_SIZE);
  const count = $('qualityCount');
  if (count) count.textContent = `显示 ${total} / ${qualityState?.rows.length || 0} 题`;
  const statusLabels = { hard: '偏难', easy: '偏易', unattempted: '无人作答', normal: '正常' };

  const cells = pageRows.map(r => {
    const title = document.createElement('div');
    title.className = 'qcell';
    const code = document.createElement('span');
    code.className = 'qcode';
    code.textContent = r.code;
    const name = document.createElement('span');
    name.className = 'qname';
    name.textContent = r.title;
    title.append(code, name);

    const rate = document.createElement('div');
    rate.className = 'rate';
    const track = document.createElement('span');
    track.className = 'rate-track';
    const fill = document.createElement('i');
    fill.style.width = Math.round(r.passRate * 100) + '%';
    track.append(fill);
    const value = document.createElement('b');
    value.textContent = Math.round(r.passRate * 100) + '%';
    rate.append(track, value);

    const tag = document.createElement('span');
    tag.className = 'qstatus is-' + r.status;
    tag.textContent = statusLabels[r.status] || r.status;
    return [
      title, r.topic || '—', r.level || '—',
      r.attempts, `${r.solvedUsers} / ${r.learners}`, rate,
      r.avgAttempts ? String(r.avgAttempts) : '—', tag,
    ];
  });

  box.replaceChildren();
  renderTable(box, ['题目', '专题', '难度', '提交', '通过 / 作答人数', '通过率', '通过者平均尝试', '状态'], cells);

  const pagerEl = document.createElement('div');
  pagerEl.className = 'rec-pages';
  const prev = document.createElement('button');
  prev.type = 'button';
  prev.className = 'btn small';
  prev.textContent = '上一页';
  prev.disabled = qualityPage <= 0;
  prev.addEventListener('click', () => { qualityPage -= 1; renderQuality(); });
  const next = document.createElement('button');
  next.type = 'button';
  next.className = 'btn small';
  next.textContent = '下一页';
  next.disabled = qualityPage >= pages - 1;
  next.addEventListener('click', () => { qualityPage += 1; renderQuality(); });
  const label = document.createElement('span');
  label.textContent = `第 ${qualityPage + 1} / ${pages} 页`;
  pagerEl.append(prev, label, next);
  box.append(pagerEl);
  }

  function exportQualityCsv() {
  if (!qualityState) return;
  const rows = qualityFiltered();
  const esc = v => {
    const s = String(v ?? '');
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  /* 公式注入防护：题面/标题以 = + - @ 开头时前面补单引号 */
  const safe = v => {
    const s = String(v ?? '');
    return /^[=+\-@]/.test(s) ? "'" + s : s;
  };
  const lines = [['题号', '标题', '专题', '难度', '已发布', '提交次数', '通过次数', '通过率%', '作答人数', '通过人数', '通过者平均尝试', '最近提交', '状态']];
  for (const r of rows) {
    lines.push([
      r.code, r.title, r.topic, r.level, r.published ? '是' : '否',
      r.attempts, r.accepted, Math.round(r.passRate * 100),
      r.learners, r.solvedUsers, r.avgAttempts,
      r.lastAt ? fmtTime(r.lastAt) : '', r.status,
    ]);
  }
  const csv = '\ufeff' + lines.map(row => row.map(cell => esc(safe(cell))).join(',')).join('\r\n');
  const stamp = new Date().toLocaleDateString('sv-SE');
  downloadText(`题库质量-${stamp}.csv`, csv, 'text/csv;charset=utf-8');
  }

  function bindQuality() {
  for (const id of ['qualityFilter', 'qualityStatus', 'qualitySort']) {
    $(id)?.addEventListener(id === 'qualityFilter' ? 'input' : 'change', () => { qualityPage = 0; renderQuality(); });
  }
  $('qualityTopic')?.addEventListener('change', () => { qualityPage = 0; renderQuality(); });
  $('qualityReset')?.addEventListener('click', () => {
    if ($('qualityFilter')) $('qualityFilter').value = '';
    if ($('qualityTopic')) $('qualityTopic').value = '';
    if ($('qualityStatus')) $('qualityStatus').value = '';
    if ($('qualitySort')) $('qualitySort').value = 'attempts';
    qualityPage = 0;
    renderQuality();
  });
  $('qualityExport')?.addEventListener('click', exportQualityCsv);
  }

  return { loadQuality, renderQuality, exportQualityCsv, bindQuality };
}
