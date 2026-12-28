/**
 * 免责声明确认闸门。
 *
 * 首次访问（或条款版本更新后）必须明确同意才能使用。
 *
 * 几个刻意的设计：
 *
 *   · **不提供关闭按钮**。不同意就只能停在这一屏 ——
 *     如果给了「稍后再说」，实际上等于没有同意这一步。
 *
 *   · **同意按钮默认禁用**，必须勾选复选框才可用。
 *     直接摆一个可点的「同意」，很多人看都不看就点了。
 *
 *   · 记录里带上**版本号和时间**。条款改了版本号，旧记录自动失效，
 *     用户会再被问一次 —— 否则「同意过」会变成永久有效。
 *
 *   · 存在 localStorage 而不是 cookie：它不会被随请求发往服务端，
 *     这个选择只影响本机展示逻辑，没必要让服务端知道。
 */

const KEY = 'pyexam:terms';

/**
 * 条款版本。免责声明的内容一经变更，必须同步递增此值。
 *
 * 已同意的记录带版本号，版本不符即视为未同意，使用者会被重新询问一次。
 * 不递增的话，修改后的条款对既存使用者不会生效。
 */
import { DISCLAIMER_VERSION } from './site-info.js';

export const TERMS_VERSION = DISCLAIMER_VERSION;

/** 这个用户（这台设备）是否已经同意当前版本的条款。 */
export function hasAcceptedTerms() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return false;

    const rec = JSON.parse(raw);
    return !!rec && rec.version === TERMS_VERSION;
  } catch {
    /* 存储被禁用或内容损坏 → 按未同意处理，宁可多问一次 */
    return false;
  }
}

function rememberAcceptance() {
  try {
    localStorage.setItem(KEY, JSON.stringify({
      version: TERMS_VERSION,
      at: Date.now(),
    }));
  } catch { /* 无痕模式下写不进去，本次会话内仍然放行 */ }
}

/**
 * 显示同意闸门，直到用户同意为止。
 *
 * @returns {Promise<void>} 同意后 resolve
 */
export function requireTerms() {
  const gate = document.getElementById('termsGate');
  if (!gate) return Promise.resolve();

  /* 正文从页脚弹窗内的同一份声明克隆：条款只写一份，避免两处措辞不一致 */
  const body = document.getElementById('termsBody');
  const src = document.getElementById('disclaimerCol');
  if (body && src) {
    const title = src.querySelector('.footer-title');
    const list = src.querySelector('.disclaimer-list');
    const foot = src.querySelector('.disclaimer-foot');

    body.replaceChildren();
    if (title) body.append(title.cloneNode(true));
    if (list) body.append(list.cloneNode(true));
    if (foot) body.append(foot.cloneNode(true));
  }

  gate.hidden = false;
  document.body.classList.add('terms-open');

  const agree = document.getElementById('termsAgree');
  const accept = document.getElementById('termsAccept');
  const decline = document.getElementById('termsDecline');
  const tip = document.getElementById('termsTip');

  /* 勾选后才允许同意 */
  agree?.addEventListener('change', () => {
    if (accept) accept.disabled = !agree.checked;
  });

  return new Promise(resolve => {
    accept?.addEventListener('click', () => {
      if (!agree?.checked) return;

      rememberAcceptance();
      gate.hidden = true;
      document.body.classList.remove('terms-open');
      resolve();
    });

    decline?.addEventListener('click', () => {
      /*
       * 不同意时不关闭 —— 只把话说明白。
       *
       * 给一个「返回」按钮反而让人以为可以绕过，
       * 而实际上除了这一屏他没有别的地方可去。
       */
      if (tip) {
        tip.textContent = '未同意条款无法使用本平台。如需使用，请勾选后点击「同意并继续」。';
        tip.classList.add('is-warn');
      }
    });
  });
}
