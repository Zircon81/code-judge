import { renderTutorMarkdown } from './tutor-markdown.js';

/**
 * 深度思考过程展示（参考 DeepSeek 的思考块）：
 *   · 流式阶段实时逐段显示模型 reasoning_content 增量，带「正在深度思考…」状态与脉动点；
 *   · 作答开始 / 完成后显示「已深度思考（用时 X 秒）」，可折叠；
 *   · 历史消息回放时用 Markdown 渲染，保持段落、列表与公式的可读性；
 *   · 全部使用 textContent / 本地 Markdown 渲染器，不把模型输出当 HTML 注入。
 */

function seconds(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const value = ms / 1000;
  return (value < 10 ? value.toFixed(1) : String(Math.round(value))) + ' 秒';
}

/** 生成思考块标题：正在深度思考 / 已深度思考（用时 X 秒）。 */
export function reasoningStatus({ streaming = false, ms = 0, hasAnswer = false } = {}) {
  const time = seconds(ms);
  if (streaming && !hasAnswer) return '正在深度思考…';
  if (streaming) return '已深度思考' + (time ? '（用时 ' + time + '）' : '') + ' · 正在作答…';
  return '已深度思考' + (time ? '（用时 ' + time + '）' : '');
}

function createBlock() {
  const details = document.createElement('details');
  details.className = 'ai-reasoning';
  details.open = false;
  const summary = document.createElement('summary');
  summary.className = 'ai-reasoning-summary';
  const label = document.createElement('span');
  label.className = 'ai-reasoning-label';
  summary.append(label);
  const body = document.createElement('div');
  body.className = 'ai-reasoning-body';
  details.append(summary, body);
  return details;
}

function paintPlain(body, text) {
  const paragraphs = String(text || '').split(/\n+/).map(line => line.trim()).filter(Boolean);
  if (!paragraphs.length) { body.replaceChildren(); return; }
  const fragment = document.createDocumentFragment();
  for (const line of paragraphs) {
    const p = document.createElement('p');
    p.textContent = line;
    fragment.append(p);
  }
  body.replaceChildren(fragment);
}

function findBlock(content) {
  const host = content?.parentElement;
  if (!host) return null;
  for (const child of host.children) if (child.classList?.contains('ai-reasoning')) return child;
  return null;
}

/** 从消息正文容器中移除思考块（重新生成 / 清空时使用）。 */
export function removeReasoning(content) {
  const block = findBlock(content);
  if (block) block.remove();
}

/**
 * 创建或更新 message content 上方的思考块。
 * state: { text, ms, streaming, hasAnswer }
 */
export function upsertReasoning(content, state = {}) {
  if (!content) return null;
  const text = String(state.text ?? '');
  if (!text.trim()) { removeReasoning(content); return null; }
  let block = findBlock(content);
  if (!block) {
    block = createBlock();
    // 流式阶段展开实时展示；历史回放或直接完成的消息默认折叠。
    block.open = !!state.streaming;
    const previous = content.previousElementSibling;
    const anchor = previous?.matches('.ai-trace') ? previous : content;
    (anchor.parentElement || content.parentElement).insertBefore(block, anchor);
  }
  const label = block.querySelector('.ai-reasoning-label');
  if (label) label.textContent = reasoningStatus(state);
  const thinking = !!state.streaming && !state.hasAnswer;
  const wasStreaming = block.dataset.state === 'thinking' || block.dataset.state === 'answering';
  block.classList.toggle('is-thinking', thinking);
  block.classList.toggle('is-streaming', !!state.streaming);
  block.dataset.state = thinking ? 'thinking' : state.streaming ? 'answering' : 'done';
  // 对话全部输出完成后自动折叠思考过程（用户仍可手动展开回看）。
  if (!state.streaming && wasStreaming) block.open = false;
  const body = block.querySelector('.ai-reasoning-body');
  if (!body) return block;
  if (state.streaming) {
    // 流式增量：纯文本分段，保证每个 token 到达都能立即绘制。
    body.dataset.version = String((Number(body.dataset.version) || 0) + 1);
    paintPlain(body, text);
    if (thinking) body.scrollTop = body.scrollHeight;
    return block;
  }
  const version = String((Number(body.dataset.version) || 0) + 1);
  body.dataset.version = version;
  paintPlain(body, text);
  renderTutorMarkdown(text).then(html => {
    if (block.isConnected && body.dataset.version === version) body.innerHTML = html;
  }).catch(() => { /* 渲染失败保留纯文本段落 */ });
  return block;
}

/** 历史/完成消息渲染：msg.reasoning + msg.reasoningMs。 */
export function renderReasoning(content, info) {
  if (!info || typeof info.reasoning !== 'string' || !info.reasoning.trim()) return null;
  return upsertReasoning(content, {
    text: info.reasoning,
    ms: Number(info.reasoningMs) || 0,
    streaming: false,
    hasAnswer: true,
  });
}
