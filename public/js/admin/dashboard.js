/**
 * 后台 · 数据大屏（按日趋势与区间汇总）。
 */
export function createDashboard(ctx) {
  const { api, $, say, metrics, renderTable } = ctx;

  /* ---------------- 数据大屏 ---------------- */
  let dashDays = 14;
  async function loadDashboard() {
  const data = await api.adminDashboard(dashDays);
  const t = data.totals || {};
  metrics('dash', [
    ['区间提交', t.submissions ?? 0, 'all'],
    ['通过率', (t.passRate ?? 0) + '%', 'ok'],
    ['活跃用户', t.activeUsers ?? 0, 'active'],
    ['新增用户', t.newUsers ?? 0, 'time'],
    ['考试场次', t.exams ?? 0, 'time'],
  ]);
  const note = $('dashNote');
  if (note) note.textContent = `近 ${data.days} 天：提交 ${t.submissions ?? 0} 次，通过率 ${t.passRate ?? 0}%，活跃用户 ${t.activeUsers ?? 0} 人`;
  const rows = data.rows || [];
  const chart = $('dashChart');
  if (chart) {
    const maxSub = Math.max(1, ...rows.map(r => r.submissions));
    const maxActive = Math.max(1, ...rows.map(r => r.activeUsers));
    chart.replaceChildren(...rows.map(r => {
      const col = document.createElement('div');
      col.className = 'dash-col';
      col.title = `${r.date}：提交 ${r.submissions} · 通过 ${r.accepted} · 活跃 ${r.activeUsers}`;
      const bar = document.createElement('div');
      bar.className = 'dash-bar';
      const sub = document.createElement('i');
      sub.className = 'dash-sub';
      sub.style.height = Math.max(r.submissions ? 3 : 0, (r.submissions / maxSub) * 100) + '%';
      const ok = document.createElement('i');
      ok.className = 'dash-ok';
      ok.style.height = (r.accepted / maxSub) * 100 + '%';
      const active = document.createElement('i');
      active.className = 'dash-active';
      active.style.bottom = (r.activeUsers / maxActive) * 100 + '%';
      bar.append(sub, ok, active);
      const label = document.createElement('span');
      label.textContent = r.date.slice(5);
      col.append(bar, label);
      return col;
    }));
  }
  const table = $('dashTable');
  if (table) {
    table.replaceChildren();
    renderTable(table, ['日期', '提交', '通过', '通过率', '活跃用户', '新增用户', '考试'], [...rows].reverse().map(r => [
      r.date, r.submissions, r.accepted, r.passRate + '%', r.activeUsers, r.newUsers, r.exams,
    ]));
  }
  }

  function bindDashboard() {
  for (const btn of document.querySelectorAll('[data-dash-days]')) {
    btn.addEventListener('click', () => {
      dashDays = Number(btn.dataset.dashDays) || 14;
      for (const b of document.querySelectorAll('[data-dash-days]')) {
        const on = b === btn;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', String(on));
      }
      loadDashboard().catch(err => say(err.message || '加载失败', 'bad'));
    });
  }
  }

  return { loadDashboard, bindDashboard };
}
