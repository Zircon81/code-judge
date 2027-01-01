/** 展示用的小格式化函数。 */

export function difficultyLabel(q) {
  const d = q.difficulty;
  if (!Number.isInteger(d) || d < 1 || d > 100) return q.level || '';
  const label = d >= 60 && d <= 70 ? '中等偏难' : q.level;
  return label + ' ' + d + '%';
}

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** 时间戳 → “3 分钟前” / “昨天 14:20” / “2026-11-09 14:20”。 */
export function formatTime(ts) {
  if (!ts) return '—';
  const now = Date.now();
  const date = new Date(ts);
  const diff = now - ts;
  if (diff < MINUTE) return '刚刚';
  if (diff < HOUR) return Math.floor(diff / MINUTE) + ' 分钟前';
  if (diff < DAY) return Math.floor(diff / HOUR) + ' 小时前';
  const nowDate = new Date(now);
  const startOfDay = d => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOfDay(nowDate) - startOfDay(date)) / DAY);
  if (days === 1 || days === 2) {
    const clock = date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
    return (days === 1 ? '昨天 ' : '前天 ') + clock;
  }
  return date.toLocaleString('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  });
}

export function formatMs(ms) {
  if (ms === null || ms === undefined) return '—';
  return ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(2) + ' s';
}
