/**
 * 主题：白天 / 黑夜 / 跟着系统。
 *
 * 三种模式循环切换，存**按账号**的设置（服务端为权威、本地做缓存）——
 * 同一台机器上开两个标签页，不会有人希望一个白一个黑；换设备登录，
 * 主题也跟着账号走。
 *
 * data-theme 上永远只写解析后的 'light' 或 'dark'：
 * 「跟着系统」在运行期折算成具体值，系统偏好一变就重算。
 * 这样 CSS 只需要一份深色变量，不必在 @media 里再复制一遍。
 *
 * 首屏不闪白靠 <head> 里的内联脚本，它按同样的规则算一次初值。
 */
import { getSetting, setSetting, onSettingsChange } from './settings.js';

const KEY = 'theme';

/** 三种模式按这个顺序循环。 */
const ORDER = ['auto', 'light', 'dark'];

const LABEL = {
  auto: '跟随系统',
  light: '白天模式',
  dark: '黑夜模式',
};

const ICON = {
  auto: '◐',
  light: '☀',
  dark: '☾',
};

/** 用户选的模式：'auto' | 'light' | 'dark'。没存过就是 auto。 */
export function currentMode() {
  const saved = getSetting(KEY, 'auto');
  return ORDER.includes(saved) ? saved : 'auto';
}

function systemTheme() {
  try {
    return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

/** 模式 → 实际生效的主题。 */
function resolve(mode) {
  return mode === 'auto' ? systemTheme() : mode;
}

function paint(mode) {
  const resolved = resolve(mode);
  document.documentElement.dataset.theme = resolved;

  const btn = document.getElementById('themeBtn');
  if (!btn) return;
  btn.textContent = ICON[mode];
  const next = ORDER[(ORDER.indexOf(mode) + 1) % ORDER.length];
  btn.title = `当前：${LABEL[mode]} · 点击切换到${LABEL[next]}`;
  btn.setAttribute('aria-label', btn.title);
  btn.dataset.mode = mode;
}

/** 设置模式并持久化。 */
export function setMode(mode) {
  const next = ORDER.includes(mode) ? mode : 'auto';
  /*
   * auto 也要落盘 —— 之前「auto 不落盘」，那是为了区分
   * 「用户没表过态」和「选了自动」。现在有服务端做权威，
   * 用得着区分；而是不落盘的话，服务端永远收不到「自动」这个值，
   * 换设备回来会变成别的模式。
   */
  setSetting(KEY, next);
  paint(next);
}

/** 按 白天 → 黑夜 → 系统 的顺序循环。 */
export function cycleMode() {
  const i = ORDER.indexOf(currentMode());
  setMode(ORDER[(i + 1) % ORDER.length]);
}

/** 绑定页头按钮，并让「跟随系统」能实时响应系统主题变化。 */
export function bindTheme() {
  paint(currentMode());

  const btn = document.getElementById('themeBtn');
  if (btn) btn.addEventListener('click', cycleMode);

  /*
   * 别的设备改了主题 → 服务端同步回来 → 重新上色。
   *
   * 不订阅的话，用户在这台机器切到深色，
   * 换到另一台设备登录还是浅色 —— 主题跟着账号走就白说了。
   */
  onSettingsChange((changed) => {
    if (changed.includes(KEY)) paint(currentMode());
  });

  try {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', () => {
      // 只在 auto 模式下跟着变；用户手动选过就尊重他的选择
      if (currentMode() === 'auto') paint('auto');
    });
  } catch { /* 老浏览器忽略 */ }
}
