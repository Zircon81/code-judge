import {mountModes,displaySearch,citeSources} from './ai-modes.js';
import {traceControl,showTrace} from './ai-trace.js';
import {renderReasoning,upsertReasoning} from './ai-reasoning.js';
import {attachBalance} from './ai-balance.js';
import { chatRequest, tutorStatus, streamChatRequest, p1Request } from './api.js';
import { renderTutorMarkdown } from './tutor-markdown.js';
import { enhanceCodeBlocks } from './ai-code.js';

/**
 * AI 多轮对话面板：流式输出与停止、历史会话（搜索/置顶/重命名/导出）、引用消息、
 * 重新生成、编辑重发、图片识题、语音输入、回答朗读、知识库引用与模型参数。
 * 会话保存在服务端（/api/chat、/api/chat-stream），刷新后可继续。
 */
export function mountChat(teacher, allowed) {
  const $ = id => document.getElementById(id);
  const launch = document.createElement('button');
  launch.id = 'openAIChat';
  launch.type = 'button';
  launch.className = 'btn small';
  launch.textContent = 'AI 对话';
  ($('openKnowledge') || $('openTutor')).before(launch);

  const dialog = document.createElement('dialog');
  dialog.className = 'tutor-panel chat-panel';
  dialog.setAttribute('aria-label', 'AI 多轮对话');
  dialog.innerHTML = `
    <div><strong>AI 多轮对话</strong><button class="btn small" id="chatClose">关闭</button></div>
    <div class="chat-bar">
      <label>筛选历史<input id="chatSearch" class="filter-input" type="search" placeholder="按标题筛选"></label>
      <label>历史对话<select id="chatList" class="filter-input"><option value="">新对话</option></select></label>
      <button class="btn small" type="button" id="chatNew">新建</button>
      <button class="btn small" type="button" id="chatRename">重命名</button>
      <button class="btn small" type="button" id="chatPin">置顶</button>
      <button class="btn small" type="button" id="chatExport">导出</button>
      <button class="btn small" type="button" id="chatDelete">删除</button>
    </div>
    <div class="chat-options">
      <label>任务<select id="chatTask" class="filter-input"></select></label>
      <label>模型<select id="chatModel" class="filter-input"><option value="auto">自动调度</option></select></label>
      <label>强度<select id="chatStrength" class="filter-input"><option value="light">简洁</option><option value="standard" selected>标准</option><option value="deep">深入</option></select></label>
      <label>温度<input id="chatTemp" class="filter-input" type="number" min="0" max="1" step="0.05" placeholder="默认"></label>
      <label>思考强度<select id="chatThinking" class="filter-input"><option value="">继承默认</option><option value="auto">自动</option><option value="off">关闭</option><option value="low">低</option><option value="medium">中</option><option value="high">高</option></select></label><label>上下文长度<select id="chatContext" class="filter-input"><option value="">自动</option><option value="4096">4K</option><option value="6144">6K</option><option value="8192">8K</option><option value="12288">12K</option><option value="16384">16K</option></select></label><label>最大 Token<input id="chatMax" class="filter-input" type="number" min="128" max="8192" step="64" placeholder="默认"></label>
      <label class="chat-check"><input type="checkbox" id="chatUseKnowledge"> 结合知识库</label>
    </div>
    <div id="chatThread" class="chat-thread" role="log" aria-live="polite"></div>
    <div id="chatQuote" class="chat-quote" hidden><span id="chatQuoteText"></span><button type="button" class="btn small" id="chatQuoteClear">取消引用</button></div>
    <div class="chat-attach">
      <input id="chatImageFile" type="file" accept="image/png,image/jpeg,image/webp" hidden>
      <button class="btn small" type="button" id="chatImageBtn">添加图片</button>
      <button class="btn small" type="button" id="chatVoice">语音输入</button>
      <button class="btn small" type="button" id="chatImageClear" hidden>移除图片</button>
      <img id="chatImagePreview" class="chat-image-preview" alt="待发送图片" hidden>
      <small id="chatAttachNote"></small>
    </div>
    <label>消息<textarea id="chatText" class="stdin" rows="3" maxlength="4000" placeholder="输入问题；Ctrl + Enter 发送，Shift + Enter 换行"></textarea></label>
    <div class="chat-submit"><button class="btn primary" id="chatSend">发送</button><button class="btn small" id="chatStop" type="button" hidden>停止</button><small id="chatStatus" role="status"></small></div>`;
  document.body.append(dialog);attachBalance(dialog);

  const thread = $('chatThread'), status = $('chatStatus'), input = $('chatText');
  const taskNames = { free: '自由对话', hint: '分级提示', debug: '报错诊断', cost: '复杂度分析', test: '边界用例', explain: '代码推演', 'code-review': 'AI 代码评审', review: '错因复习', quiz: '知识自测', learn: '概念讲解' };
  const teacherNames = teacher ? { lesson: '课堂教案', proof: '题面校对', draft: '原创命题', assignment: '分层作业', rubric: '评分细则', report: '学情分析' } : {};
  const names = { ...taskNames, ...teacherNames };
  for (const [key, label] of Object.entries(names)) $('chatTask').append(new Option(label, key));

  let chatId = '', messages = [], chats = [], chatMeta = null, quote = null, pendingImage = null, editingId = '';
  let busy = false, renderSeq = 0, sendSeq = 0, loadSeq = 0, modelsLoaded = false, abortController = null, recorder = null, chunks = [];

  async function jpegBase64(file) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 16 * 1024 * 1024) throw Error('请选择 16 MB 以内的 PNG、JPEG 或 WebP 图片');
    const bitmap = await createImageBitmap(file);
    try {
      const canvas = document.createElement('canvas');
      for (const max of [1600, 1200, 900, 700]) {
        const ratio = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
        canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
        canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = 'white'; ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const data = canvas.toDataURL('image/jpeg', 0.85).split(',')[1];
        if (data.length <= 1000000) return data;
      }
      throw Error('图片过大，请裁剪后重试');
    } finally { bitmap.close(); }
  }
  const blobToBase64 = blob => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(Error('读取录音失败'));
    reader.readAsDataURL(blob);
  });

  function renderQuote() {
    const bar = $('chatQuote');
    bar.hidden = !quote;
    if (quote) $('chatQuoteText').textContent = '引用' + (quote.role === 'assistant' ? '助手' : '用户') + '：' + quote.text.replace(/\s+/g, ' ').slice(0, 120);
  }
  function showImage() {
    $('chatImageClear').hidden = false;
    $('chatAttachNote').textContent = '已选图片：' + pendingImage.name;
    $('chatImagePreview').src = 'data:image/jpeg;base64,' + pendingImage.data;
    $('chatImagePreview').hidden = false;
  }
  function clearImage() {
    pendingImage = null;
    $('chatImageClear').hidden = true;
    $('chatAttachNote').textContent = '';
    $('chatImagePreview').hidden = true;
    $('chatImagePreview').removeAttribute('src');
  }
  const modes=mountModes($('chatText'),$('chatThinking'));
  const updateTrace=traceControl($('chatThinking'));
  $('chatThinking').closest('label').nextElementSibling.querySelector('select').onchange=renderThread;
  function contextText(ctx) {
    if (!ctx) return '';
    const parts = [];
    if(ctx.thinking)parts.push('思考 '+({off:'关闭',low:'低',medium:'中',high:'高'}[ctx.thinking.level]||'自动')+(ctx.thinking.guide?' · 指令引导':''));
    if(ctx.contextLength)parts.push(ctx.contextLength/1024+'K 窗口');
    if (ctx.history) parts.push('历史 ' + ctx.history + ' 条');
    if (ctx.summary) parts.push('摘要');
    if (ctx.quote) parts.push('引用');
    if (ctx.knowledge) parts.push('知识库 ' + ctx.knowledge + ' 条');
    if (ctx.image) parts.push('图片');
    if (ctx.dkt) parts.push('学习者画像');
    return parts.length ? '带入上下文：' + parts.join(' · ') : '';
  }

  async function speak(text, button) {
    const snippet = text.replace(/\s+/g, ' ').trim().slice(0, 400);
    if (!snippet) return;
    const label = button.textContent;
    button.disabled = true; button.textContent = '生成中…';
    try {
      const data = await p1Request({ task: 'voice', text: snippet });
      const bytes = Uint8Array.from(atob(data.answer), c => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }));
      const audio = new Audio(url);
      audio.onended = () => URL.revokeObjectURL(url);
      await audio.play().catch(() => {});
      button.textContent = label;
    } catch (e) { button.textContent = label; status.textContent = e.message; }
    finally { button.disabled = false; }
  }

  function actionButton(label, handler, cls = 'btn small') {
    const button = document.createElement('button');
    button.type = 'button'; button.className = cls; button.textContent = label;
    button.onclick = handler;
    return button;
  }

  async function renderThread() {
    const seq = ++renderSeq;
    thread.replaceChildren();
    if (chatMeta?.hasSummary) {
      const note = document.createElement('p');
      note.className = 'note';
      note.textContent = '较早的 ' + (chatMeta.summaryCount || 0) + ' 条消息已压缩为摘要，随后续提问带入。';
      thread.append(note);
    }
    if (!messages.length) {
      const note = document.createElement('p');
      note.className = 'note';
      note.textContent = '还没有消息。可添加图片或语音，选择任务与参数后发送；对话会自动保存，刷新后可继续。';
      thread.append(note);
      return;
    }
    const lastAssistant = [...messages].reverse().find(m => m.role === 'assistant' && !String(m.id).startsWith('pending-'));
    for (const msg of messages) {
      const item = document.createElement('article');
      item.className = 'chat-msg ' + msg.role;
      item.dataset.msg = msg.id;
      const head = document.createElement('div');
      head.className = 'chat-msg-head';
      const who = document.createElement('strong');
      who.textContent = (msg.role === 'assistant' ? '助手' : '我') + (msg.task && names[msg.task] ? ' · ' + names[msg.task] : '') + (msg.stopped ? ' · 已停止' : '');
      const time = document.createElement('small');
      time.textContent = new Date(msg.at).toLocaleString();
      head.append(who, time);
      const pending = String(msg.id).startsWith('pending-');
      if (!pending && !busy) {
        head.append(actionButton('引用', () => { quote = { id: msg.id, role: msg.role, text: msg.text }; renderQuote(); input.focus(); }));
        head.append(actionButton('创建分支', async event => {
          const button = event.currentTarget;
          button.disabled = true;
          try {
            const result = await chatRequest({ action: 'branch', id: chatId, messageId: msg.id });
            await refreshList();
            await loadChat(result.chat.id);
            status.textContent = '已创建独立对话分支';
          } catch (error) { status.textContent = error.message; }
          finally { button.disabled = false; }
        }));
        if (msg.role === 'assistant' && msg.text) head.append(actionButton('朗读', event => speak(msg.text, event.currentTarget)));
        if (msg.role === 'user') head.append(actionButton('编辑重发', () => {
          if (busy) return;
          editingId = msg.id; input.value = msg.text; quote = null; renderQuote();
          status.textContent = '编辑后点击发送，将替换这条消息及其后的回复'; input.focus();
        }));
        if (msg.role === 'assistant' && lastAssistant && msg.id === lastAssistant.id) head.append(actionButton('重新生成', () => {
          if (busy) return;
          run({ regenerateId: msg.id });
        }));
      }
      const body = document.createElement('div');
      body.className = 'chat-msg-body';
      if (msg.quote) {
        const block = document.createElement('blockquote');
        block.className = 'chat-quote-block';
        block.textContent = '引用' + (msg.quote.role === 'assistant' ? '助手' : '用户') + '：' + msg.quote.text.replace(/\s+/g, ' ').slice(0, 120);
        body.append(block);
      }
      if (msg.image) {
        const details = document.createElement('details');
        details.className = 'chat-image-note';
        const summary = document.createElement('summary');
        summary.textContent = '含图片（OCR 文字）';
        const pre = document.createElement('pre');
        pre.textContent = msg.imageText || '';
        details.append(summary, pre);
        body.append(details);
      }
      const content = document.createElement('div');
      content.className = 'chat-msg-text';
      content.textContent = msg.text || (msg.streaming ? '正在生成…' : '');
      body.append(content);
      if(msg.role==="assistant")renderReasoning(content,msg);
      if(msg.role==="assistant")showTrace(content,{...msg.ctx,sources:msg.sources,trace:msg.ctx?.trace && updateTrace()});
      if (msg.role === 'assistant') {
        const meta = contextText(msg.ctx);
        if (meta) {
          const small = document.createElement('small');
          small.className = 'chat-ctx';
          small.textContent = meta;
          body.append(small);
        }
        if(msg.ctx?.searchLabel)displaySearch(content,{label:msg.ctx.searchLabel,sources:msg.sources,events:msg.searchEvents});
        else if (msg.sources?.length) {
          const details = document.createElement('details');
          details.className = 'kb-source';
          const summary = document.createElement('summary');
          summary.textContent = '知识库引用 ' + msg.sources.length + ' 条';
          details.append(summary);
          for (const source of msg.sources) {
            const block = document.createElement('p');
            block.textContent = '[' + source.part + '] ' + source.title + ' · ' + source.kind + '\n' + (source.snippet || '');
            details.append(block);
          }
          body.append(details);
        }
      }
      item.append(head, body);
      thread.append(item);
      if (msg.role === 'assistant' && msg.text && !msg.streaming) {
        renderTutorMarkdown(msg.text).then(html => {
          if (seq === renderSeq && item.isConnected) {
            content.innerHTML = html;
            if(msg.ctx?.searchLabel)citeSources(content,msg.sources);
            content.classList.add('tutor-rich');
            enhanceCodeBlocks(content);
          }
        }).catch(() => {});
      }
    }
    thread.scrollTop = thread.scrollHeight;
  }

  function fillList() {
    const select = $('chatList');
    const term = ($('chatSearch').value || '').trim().toLowerCase();
    select.replaceChildren(new Option('新对话', ''));
    for (const item of chats) {
      if (term && !item.title.toLowerCase().includes(term)) continue;
      select.add(new Option((item.pinned ? '📌 ' : '') + item.title + (item.count ? '（' + item.count + ' 条）' : ''), item.id));
    }
    select.value = chatId && chats.some(item => item.id === chatId) ? chatId : '';
  }
  async function refreshList() {
    try {
      const data = await chatRequest({ action: 'list' });
      chats = data.chats || [];
      fillList();
    } catch (e) { status.textContent = e.message; }
  }

  function applySettings(settings) {
    if (!settings) return;
    const task = settings.task && names[settings.task] ? settings.task : 'free';
    $('chatTask').value = task;
    const modelSel = $('chatModel');
    if (settings.model && [...modelSel.options].some(o => o.value === settings.model)) modelSel.value = settings.model;
    if (['light', 'standard', 'deep'].includes(settings.strength)) $('chatStrength').value = settings.strength;
    $('chatTemp').value = settings.temperature ?? '';
    $('chatMax').value = settings.maxTokens ?? '';
    $('chatContext').value=settings.context??'';
    $('chatThinking').value=settings.thinking??'';
    $('chatThinking').dispatchEvent(new Event('change'));
  }

  async function loadChat(id) {
    const request = ++loadSeq;
    if (!id) {
      chatId = ''; messages = []; chatMeta = null; quote = null; editingId = ''; clearImage(); renderQuote(); await renderThread();
      if (chats.length) status.textContent = '';
      return;
    }
    status.textContent = '正在读取对话…';
    try {
      const data = await chatRequest({ action: 'get', id });
      if (request !== loadSeq || busy) return;
      clearImage();
      chatId = data.chat.id; messages = data.chat.messages; chatMeta = data.chat; quote = null; editingId = '';
      applySettings(data.chat.settings);
      renderQuote();
      await renderThread();
      status.textContent = '已载入 ' + messages.length + ' 条消息';
    } catch (e) { status.textContent = e.message; }
  }

  async function loadModels() {
    updateTrace(null);modes.update(null);
    try {
      const info = await tutorStatus(); updateTrace(info.access); modes.update(info.access); await renderThread();
      if(modelsLoaded)return;
      const select = $('chatModel');
      const seen = new Set(['auto']);
      for (const model of info.catalog || []) {
        if (seen.has(model.id) || model.installed === false) continue;
        seen.add(model.id);
        select.add(new Option(model.label, model.id));
      }

      modelsLoaded = true;
    } catch { /* 模型列表读取失败时保留默认“自动调度” */ }
  }

  async function run({ regenerateId = null } = {}) {
    if (!allowed() || busy) return;
    const draft = input.value;
    const text = draft.trim();
    if (!regenerateId && !text && !pendingImage) { input.focus(); return; }
    if (editingId && !text) { input.focus(); return; }
    let modeOptions;
    try{modeOptions=modes.read();}catch(error){status.textContent=error.message;return;}
    const before = [...messages];
    const token = ++sendSeq;
    const controller = new AbortController();
    abortController = controller;
    busy = true; $('chatSend').disabled = true; $('chatStop').hidden = false;
    status.textContent = '正在本地生成…';
    const task = $('chatTask').value, strength = $('chatStrength').value, model = $('chatModel').value;
    if (regenerateId) {
      messages = messages.filter(m => m.id !== regenerateId);
    } else {
      if (editingId) {
        const index = messages.findIndex(m => m.id === editingId);
        if (index >= 0) messages = messages.slice(0, index);
      }
      messages = [...messages, {
        id: 'pending-u-' + token, role: 'user', at: Date.now(), task,
        text: pendingImage ? (text ? text + '\n\n' : '') + '【图片：' + pendingImage.name + '】' : text,
        quote: quote ? { ...quote } : null, image: !!pendingImage,
      }];
    }
    const sentImage = pendingImage, sentQuote = quote, sentEdit = editingId;
    if (!regenerateId) {
      input.value = '';
      quote = null;
      editingId = '';
      clearImage();
      renderQuote();
    }
    const pendingAssistant = { id: 'pending-a-' + token, role: 'assistant', text: '', reasoning: '', reasoningStarted: 0, reasoningEnded: 0, at: Date.now(), task, model, streaming: true, ctx: null, sources: [] };
    messages = [...messages, pendingAssistant];
    await renderThread();

    const body = { ...modeOptions, task, strength, model, useKnowledge: $('chatUseKnowledge').checked };
    if (chatId) body.chatId = chatId;
    if (text || !sentImage) body.text = text;
    if (sentEdit) body.editFromId = sentEdit;
    if (regenerateId) body.regenerateOf = regenerateId;
    if (sentQuote && !sentEdit && !regenerateId) body.quoteId = sentQuote.id;
    const temperature = $('chatTemp').value.trim();
    if (temperature !== '') body.temperature = Number(temperature);
    const maxTokens = $('chatMax').value.trim();
    if (maxTokens !== '') body.maxTokens = Number(maxTokens);
    if($('chatContext').value)body.context=Number($('chatContext').value);
    body.trace=updateTrace();
    if($('chatThinking').value)body.thinking=$('chatThinking').value;
    if (sentImage) body.image = sentImage.data;

    try {
      const done = await streamChatRequest(body, {
        signal: controller.signal,
        onProgress: event=>{if(token===sendSeq)status.textContent=event.label;},
        onStart: meta => { if (!chatId && meta?.chatId) chatId = meta.chatId; },
        onReasoning: chunk => {
          if (token !== sendSeq || !chunk) return;
          if (!pendingAssistant.reasoningStarted) pendingAssistant.reasoningStarted = Date.now();
          pendingAssistant.reasoning += chunk;
          const element = thread.querySelector('[data-msg="' + pendingAssistant.id + '"] .chat-msg-text');
          if (element) {
            upsertReasoning(element, { text: pendingAssistant.reasoning, ms: 0, streaming: true, hasAnswer: !!pendingAssistant.text });
            thread.scrollTop = thread.scrollHeight;
          }
        },
        onDelta: chunk => {
          if (token !== sendSeq) return;
          if (pendingAssistant.reasoning && !pendingAssistant.reasoningEnded && pendingAssistant.reasoningStarted) {
            pendingAssistant.reasoningEnded = Date.now();
            const element = thread.querySelector('[data-msg="' + pendingAssistant.id + '"] .chat-msg-text');
            if (element) upsertReasoning(element, { text: pendingAssistant.reasoning, ms: pendingAssistant.reasoningEnded - pendingAssistant.reasoningStarted, streaming: true, hasAnswer: true });
          }
          pendingAssistant.text += chunk;
          const element = thread.querySelector('[data-msg="' + pendingAssistant.id + '"] .chat-msg-text');
          if (element) { element.textContent = pendingAssistant.text; thread.scrollTop = thread.scrollHeight; }
        },
      });
      if (token !== sendSeq) return;
      chatId = done.chat.id; messages = done.chat.messages; chatMeta = done.chat;
      await renderThread();
      const modelNames = { advanced: 'Qwen3.5-9B' };
      status.textContent = (done.stopped ? '已停止生成，已保留片段' : '已保存到历史对话') +
        (done.model ? ' · 实际模型 ' + (modelNames[done.model] || done.model) : '') +
        (messages.at(-1)?.ctx?.searchLabel ? ' · '+messages.at(-1).ctx.searchLabel : done.sources?.length ? ' · 知识库引用 ' + done.sources.length + ' 条' : '');
      await refreshList();
    } catch (error) {
      if (token !== sendSeq) return;
      if (error?.name === 'AbortError' || controller.signal.aborted) {
        await new Promise(resolve => setTimeout(resolve, 500));
        try {
          if (chatId) {
            const data = await chatRequest({ action: 'get', id: chatId });
            messages = data.chat.messages; chatMeta = data.chat;
            await renderThread();
            await refreshList();
          } else {
            messages = before; await renderThread();
          }
        } catch { messages = before; await renderThread(); }
        status.textContent = '已停止生成';
      } else {
        messages = before;
        if (!regenerateId && !input.value && !pendingImage && !quote && !editingId) {
          input.value = draft;
          quote = sentQuote;
          editingId = sentEdit;
          pendingImage = sentImage;
          if (pendingImage) showImage();
          renderQuote();
        }
        await renderThread();
        status.textContent = error.message;
      }
    } finally {
      if (token === sendSeq) {
        busy = false; abortController = null; $('chatSend').disabled = false; $('chatStop').hidden = true;
        if(dialog.open) await renderThread();
      }
    }
  }

  function sync() {
    launch.hidden = $('openTutor').hidden || !allowed();
    if (launch.hidden && dialog.open) dialog.close();
  }
  sync();
  new MutationObserver(sync).observe($('openTutor'), { attributes: true, attributeFilter: ['hidden'] });

  async function open() {
    if (!allowed()) return;
    dialog.showModal();
    await loadModels();
    await refreshList();
    if (chatId && chats.some(item => item.id === chatId)) await loadChat(chatId);
    else { chatId = ''; messages = []; chatMeta = null; quote = null; renderQuote(); await renderThread(); }
    input.focus();
  }

  launch.onclick = open;
  $('chatClose').onclick = () => dialog.close();
  $('chatSearch').oninput = fillList;
  $('chatList').onchange = event => { if (!busy) loadChat(event.target.value); else event.target.value = chatId; };
  $('chatNew').onclick = () => {
    if (busy) return;
    chatId = ''; messages = []; chatMeta = null; quote = null; editingId = ''; clearImage();
    status.textContent = '已新建对话，发送第一条消息后才会保存。';
    $('chatList').value = ''; renderQuote(); renderThread(); input.focus();
  };
  $('chatRename').onclick = async () => {
    if (busy || !chatId) { status.textContent = '当前没有已保存的对话'; return; }
    const title = (prompt('重命名对话（1～30 字）', chatMeta?.title || '') || '').trim();
    if (!title) return;
    if (title.length > 30) { status.textContent = '标题最多 30 字'; return; }
    try {
      await chatRequest({ action: 'rename', id: chatId, title });
      await refreshList();
      if (chatMeta) chatMeta.title = title;
      status.textContent = '已重命名';
    } catch (e) { status.textContent = e.message; }
  };
  $('chatPin').onclick = async () => {
    if (busy || !chatId) { status.textContent = '当前没有已保存的对话'; return; }
    try {
      const pinned = !chatMeta?.pinned;
      await chatRequest({ action: 'pin', id: chatId, pinned });
      if (chatMeta) chatMeta.pinned = pinned;
      await refreshList();
      status.textContent = pinned ? '已置顶' : '已取消置顶';
    } catch (e) { status.textContent = e.message; }
  };
  $('chatExport').onclick = () => {
    if (!messages.length) { status.textContent = '当前没有可导出的消息'; return; }
    const lines = ['# ' + (chatMeta?.title || 'AI 对话'), ''];
    for (const m of messages) {
      if (String(m.id).startsWith('pending-')) continue;
      lines.push((m.role === 'assistant' ? '**助手**' : '**我**') + '：\n\n' + m.text, '');
    }
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = (chatMeta?.title || 'ai-chat').replace(/[\\/:*?"<>|]/g, '_') + '.md';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    status.textContent = '已导出 Markdown';
  };
  $('chatDelete').onclick = async () => {
    if (busy || !chatId) { if (!chatId) status.textContent = '当前没有已保存的对话'; return; }
    if (!confirm('删除当前对话及其全部消息？此操作不可恢复。')) return;
    try {
      await chatRequest({ action: 'remove', id: chatId });
      chatId = ''; messages = []; chatMeta = null; quote = null; renderQuote(); renderThread();
      await refreshList();
      status.textContent = '对话已删除';
    } catch (e) { status.textContent = e.message; }
  };
  $('chatQuoteClear').onclick = () => { quote = null; renderQuote(); };
  $('chatSend').onclick = () => run();
  $('chatStop').onclick = () => { if (abortController) abortController.abort(); };
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && event.ctrlKey) { event.preventDefault(); run(); }
  });

  $('chatImageBtn').onclick = () => $('chatImageFile').click();
  $('chatImageFile').onchange = async event => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      pendingImage = { data: await jpegBase64(file), name: file.name.slice(0, 30) };
      showImage();
    } catch (e) { status.textContent = e.message; }
    finally { event.target.value = ''; }
  };
  $('chatImageClear').onclick = () => clearImage();
  $('chatVoice').onclick = async () => {
    if (!allowed() || busy) return;
    if (recorder?.state === 'recording') { recorder.stop(); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      chunks = [];
      recorder = new MediaRecorder(stream);
      recorder.ondataavailable = event => chunks.push(event.data);
      recorder.onstop = async () => {
        stream.getTracks().forEach(track => track.stop());
        $('chatVoice').textContent = '语音输入';
        try {
          const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
          if (blob.size > 8 * 1024 * 1024) throw Error('录音过长');
          status.textContent = '正在转写…';
          const data = await p1Request({ task: 'speech', precision: 'turbo', file: await blobToBase64(blob) });
          const transcript = String(data.answer || '').trim();
          if (transcript) input.value = (input.value ? input.value + '\n' : '') + transcript;
          status.textContent = transcript ? '语音已转写，可继续编辑后发送' : '未识别到有效语音';
        } catch (e) { status.textContent = e.message; }
        finally { recorder = null; }
      };
      recorder.start();
      $('chatVoice').textContent = '停止录音';
      setTimeout(() => { if (recorder?.state === 'recording') recorder.stop(); }, 30000);
    } catch (e) { status.textContent = '无法使用麦克风：' + e.message; }
  };

  dialog.addEventListener('close', () => {
    sendSeq++;
    if (abortController) abortController.abort();
    busy = false; $('chatSend').disabled = false; $('chatStop').hidden = true;
    if (recorder?.state === 'recording') recorder.stop();
  });
  return open;
}
