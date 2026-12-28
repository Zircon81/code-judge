/**
 * 管理后台「知识库」独立视图。
 *
 * 复用 /api/knowledge 的 list / get / add / remove / withdraw / restore /
 * versions / version / rollback / ask 动作，面向管理员提供资料管理与知识问答。
 * 与工作台内的知识库弹窗（public/js/knowledge.js）功能对齐，但使用独立 DOM id，
 * 以便直接在后台侧边栏进入，无需先打开「AI 工作台」。
 */
import { knowledgeRequest, adminClasses, tutorStatus } from './api.js';
import { renderTutorMarkdown } from './tutor-markdown.js';

const STRENGTH_LIMITS = { light: 700, standard: 1200, deep: 2000 };

export function mountAdminKnowledge() {
  const $ = id => document.getElementById(id);
  if (!$('kbAManage')) return { load: async () => {} };

  let documents = [];
  let classes = [];
  let editingId = '';
  let modelsLoaded = false;
  let loading = null;
  let busy = false;
  let generation = 0;
  let rawAnswer = '';

  const status = (text = '', tone = '') => {
    const el = $('kbAStatus');
    if (!el) return;
    el.textContent = text;
    if (tone) el.dataset.tone = tone;
    else delete el.dataset.tone;
  };

  function switchTab(manage) {
    $('kbAManage').hidden = !manage;
    $('kbAAsk').hidden = manage;
    $('kbATabManage').setAttribute('aria-pressed', String(manage));
    $('kbATabAsk').setAttribute('aria-pressed', String(!manage));
    if (manage) void loadClasses();
    else void loadAskModels();
  }

  async function loadClasses() {
    try {
      const list = await adminClasses();
      classes = Array.isArray(list) ? list : [];
    } catch { /* 班级读取失败时保留原列表 */ }
    renderClassPicker();
  }

  function selectedClasses() {
    return [...document.querySelectorAll('#kbAClassPicker input[type=checkbox]:checked')].map(input => input.value);
  }

  function renderClassPicker() {
    const picker = $('kbAClassPicker');
    if (!picker) return;
    const mode = $('kbAScope')?.value || 'school';
    const checked = new Set([...picker.querySelectorAll('input:checked')].map(input => input.value));
    picker.hidden = mode !== 'classes';
    if (mode !== 'classes') return;
    picker.replaceChildren();
    if (!classes.length) {
      const empty = document.createElement('small');
      empty.className = 'note';
      empty.textContent = '尚未创建班级，可先在「班级」页新建后再指定范围。';
      picker.append(empty);
      return;
    }
    for (const cls of classes) {
      const label = document.createElement('label');
      label.className = 'kb-admin-check kb-admin-class';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.value = cls.id;
      input.checked = checked.has(cls.id);
      const count = cls.memberCount ?? (Array.isArray(cls.members) ? cls.members.length : 0);
      label.append(input, document.createTextNode(' ' + (cls.name || cls.id) + (count ? `（${count} 人）` : '')));
      picker.append(label);
    }
  }

  function syncShareFields() {
    const shared = !!$('kbAShared')?.checked;
    const scope = $('kbAScope');
    const term = $('kbATerm');
    if (scope) scope.disabled = !shared;
    if (term) term.disabled = !shared;
    renderClassPicker();
  }

  function resetForm() {
    editingId = '';
    $('kbATitle').value = '';
    $('kbACategory').value = '';
    $('kbAText').value = '';
    $('kbAFile').value = '';
    $('kbAShared').checked = false;
    $('kbATerm').value = '';
    $('kbAScope').value = 'school';
    for (const input of $('kbAClassPicker')?.querySelectorAll('input') || []) input.checked = false;
    syncShareFields();
    $('kbASave').textContent = '导入并建立索引';
    $('kbACancel').hidden = true;
    if ($('kbAFormTitle')) $('kbAFormTitle').textContent = '导入资料';
  }

  function renderCategoryFilter() {
    const select = $('kbACategoryFilter');
    if (!select) return;
    const previous = select.value;
    const categories = [...new Set(documents.map(doc => doc.category || '未分类'))].sort();
    select.replaceChildren(new Option('全部分类', ''));
    for (const category of categories) select.append(new Option(category, category));
    if (categories.includes(previous)) select.value = previous;
  }

  function renderAskDocuments() {
    const select = $('kbADocument');
    if (!select) return;
    const previous = select.value;
    const options = documents.filter(doc => doc.status !== 'withdrawn');
    select.replaceChildren(new Option('不限资料', ''));
    for (const doc of options) select.append(new Option(doc.title, doc.id));
    if (options.some(doc => doc.id === previous)) select.value = previous;
  }

  function renderDocuments() {
    const list = $('kbAList');
    if (!list) return;
    const term = ($('kbAFilter')?.value || '').trim().toLowerCase();
    const category = $('kbACategoryFilter')?.value || '';
    const filtered = documents.filter(doc => {
      const hay = `${doc.title || ''} ${doc.category || '未分类'} ${doc.term || ''}`.toLowerCase();
      return (!term || hay.includes(term)) && (!category || (doc.category || '未分类') === category);
    });
    const count = $('kbACount');
    if (count) count.textContent = documents.length ? `显示 ${filtered.length} / ${documents.length} 份` : '暂无资料';
    list.replaceChildren();

    for (const doc of filtered) {
      const row = document.createElement('div');
      row.className = 'kb-admin-doc' + (doc.status === 'withdrawn' ? ' is-withdrawn' : '');
      const head = document.createElement('div');
      head.className = 'kb-admin-doc-head';
      const title = document.createElement('strong');
      title.textContent = doc.title;
      const meta = document.createElement('small');
      meta.className = 'kb-admin-doc-meta';
      const parts = [doc.shared ? '共享资料' : '个人资料'];
      if (doc.shared) {
        if (doc.scope === 'classes') {
          const names = (doc.classIds || []).map(id => classes.find(cls => cls.id === id)?.name || '').filter(Boolean);
          parts.push(names.length ? `指定班级：${names.slice(0, 2).join('、')}${names.length > 2 ? ` 等 ${names.length} 个` : ''}` : '指定班级');
        } else parts.push('全校共享');
        if (doc.term) parts.push('学期 ' + doc.term);
        parts.push('v' + (doc.version || 1));
        if (doc.status === 'withdrawn') parts.push('已撤回');
      }
      parts.push(doc.category || '未分类', `${doc.chunks || 0} 个片段`);
      meta.textContent = parts.join(' · ');
      head.append(title, meta);
      row.append(head);

      const actions = document.createElement('div');
      actions.className = 'kb-admin-doc-actions';

      const view = document.createElement('button');
      view.type = 'button';
      view.className = 'btn small';
      view.textContent = '查看';
      view.onclick = async () => {
        const existing = row.querySelector(':scope > .kb-admin-preview');
        if (existing) { existing.remove(); return; }
        try {
          const result = await knowledgeRequest({ task: 'get', id: doc.id });
          const pre = document.createElement('pre');
          pre.className = 'kb-admin-preview';
          pre.textContent = result.text;
          row.append(pre);
        } catch (error) { status(error.message, 'bad'); }
      };
      actions.append(view);

      if (doc.editable) {
        const edit = document.createElement('button');
        edit.type = 'button';
        edit.className = 'btn small';
        edit.textContent = '编辑';
        edit.onclick = async () => {
          try {
            const result = await knowledgeRequest({ task: 'get', id: doc.id });
            await loadClasses();
            editingId = doc.id;
            $('kbATitle').value = doc.title;
            $('kbACategory').value = doc.category || '';
            $('kbAText').value = result.text;
            $('kbAFile').value = '';
            $('kbAShared').checked = !!doc.shared;
            $('kbATerm').value = doc.term || '';
            $('kbAScope').value = doc.scope === 'classes' ? 'classes' : 'school';
            renderClassPicker();
            for (const input of $('kbAClassPicker')?.querySelectorAll('input') || []) {
              input.checked = (doc.classIds || []).includes(input.value);
            }
            syncShareFields();
            $('kbASave').textContent = '保存并重建索引';
            $('kbACancel').hidden = false;
            if ($('kbAFormTitle')) $('kbAFormTitle').textContent = '编辑资料';
            status(`正在编辑「${doc.title}」`, '');
            $('kbATitle')?.focus();
            $('kbATitle')?.scrollIntoView({ block: 'nearest' });
          } catch (error) { status(error.message, 'bad'); }
        };
        actions.append(edit);

        const versions = document.createElement('button');
        versions.type = 'button';
        versions.className = 'btn small';
        versions.textContent = '版本记录';
        versions.onclick = async () => {
          const existing = row.querySelector(':scope > .kb-admin-versions');
          if (existing) { existing.remove(); return; }
          try {
            const data = await knowledgeRequest({ task: 'versions', id: doc.id });
            renderVersions(row, doc, data.versions || []);
          } catch (error) { status(error.message, 'bad'); }
        };
        actions.append(versions);

        if (doc.shared) {
          const act = document.createElement('button');
          act.type = 'button';
          act.className = 'btn small';
          if (doc.status === 'withdrawn') {
            act.textContent = '恢复';
            act.onclick = async () => {
              if (!confirm(`恢复共享资料「${doc.title}」？恢复后适用范围内的学生可再次检索到。`)) return;
              try {
                await knowledgeRequest({ task: 'restore', id: doc.id });
                await loadDocuments();
                status(`已恢复共享资料「${doc.title}」`, 'ok');
              } catch (error) { status(error.message, 'bad'); }
            };
          } else {
            act.textContent = '撤回';
            act.onclick = async () => {
              if (!confirm(`撤回共享资料「${doc.title}」？撤回后学生与问答检索将不再可见，记录与版本会保留，可稍后恢复。`)) return;
              try {
                await knowledgeRequest({ task: 'withdraw', id: doc.id });
                await loadDocuments();
                status(`已撤回共享资料「${doc.title}」`, 'ok');
              } catch (error) { status(error.message, 'bad'); }
            };
          }
          actions.append(act);
        }

        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'btn small';
        remove.textContent = '移除';
        remove.onclick = async () => {
          if (!confirm(`移除资料「${doc.title}」及其索引？`)) return;
          try {
            await knowledgeRequest({ task: 'remove', id: doc.id });
            if (editingId === doc.id) resetForm();
            await loadDocuments();
            status(`已移除资料「${doc.title}」`, 'ok');
          } catch (error) { status(error.message, 'bad'); }
        };
        actions.append(remove);
      }
      row.append(actions);
      list.append(row);
    }

    if (!filtered.length) {
      const empty = document.createElement('p');
      empty.className = 'note kb-admin-empty';
      empty.textContent = documents.length
        ? '没有符合筛选条件的资料。'
        : '尚未导入资料，可在左侧粘贴正文或导入 TXT / Markdown / PDF / DOCX 建立索引。';
      list.append(empty);
    }
  }

  function renderVersions(row, doc, versions) {
    const box = document.createElement('div');
    box.className = 'kb-admin-versions';
    const head = document.createElement('div');
    head.className = 'kb-admin-versions-head';
    head.textContent = `「${doc.title}」版本记录（最多保留 8 个历史版本）`;
    box.append(head);
    for (const item of versions) {
      const line = document.createElement('div');
      line.className = 'kb-admin-version-row';
      const when = item.at ? new Date(item.at).toLocaleString('zh-CN') : '';
      const scope = item.scope === 'classes' ? `指定班级 ${item.classIds?.length || 0} 个` : '全校共享';
      const label = document.createElement('span');
      label.className = 'kb-admin-version-label';
      label.textContent = `v${item.version}${item.current ? '（当前）' : ''} · ${item.term || '未标注学期'} · ${scope}${when ? ' · ' + when : ''} · ${item.chars || 0} 字`;
      const actions = document.createElement('span');
      actions.className = 'kb-admin-version-actions';
      const view = document.createElement('button');
      view.type = 'button';
      view.className = 'btn small';
      view.textContent = '查看';
      view.onclick = async () => {
        const next = line.nextElementSibling;
        if (next?.classList.contains('kb-admin-version-preview')) { next.remove(); return; }
        try {
          const data = await knowledgeRequest({ task: 'version', id: doc.id, version: item.version });
          const pre = document.createElement('pre');
          pre.className = 'kb-admin-preview kb-admin-version-preview';
          pre.textContent = `v${data.version} · ${data.title || doc.title} · ${data.term || '未标注学期'}\n\n${data.text || ''}`;
          line.after(pre);
        } catch (error) { status(error.message, 'bad'); }
      };
      actions.append(view);
      if (!item.current) {
        const back = document.createElement('button');
        back.type = 'button';
        back.className = 'btn small';
        back.textContent = '恢复此版本';
        back.onclick = async () => {
          if (!confirm(`将「${doc.title}」恢复为 v${item.version}？当前内容会保留在版本记录中。`)) return;
          try {
            await knowledgeRequest({ task: 'rollback', id: doc.id, version: item.version });
            await loadDocuments();
            status(`已将「${doc.title}」恢复为 v${item.version} 的内容`, 'ok');
          } catch (error) { status(error.message, 'bad'); }
        };
        actions.append(back);
      }
      line.append(label, actions);
      box.append(line);
    }
    row.append(box);
  }

  async function loadDocuments() {
    try {
      const data = await knowledgeRequest({ task: 'list' });
      documents = Array.isArray(data.documents) ? data.documents : [];
      if (!documents.some(doc => doc.id === editingId)) { /* 保留正在编辑的内容，不重置表单 */ }
      renderCategoryFilter();
      renderAskDocuments();
      renderDocuments();
    } catch (error) {
      status(error.message || '读取资料失败', 'bad');
      documents = [];
      renderCategoryFilter();
      renderAskDocuments();
      renderDocuments();
    }
  }

  async function load(options = {}) {
    if (loading) return loading;
    loading = (async () => {
      if (options.force) status('');
      await loadClasses();
      await loadDocuments();
      syncShareFields();
    })().finally(() => { loading = null; });
    return loading;
  }

  async function saveDocument() {
    if (busy) return;
    busy = true;
    const wasEditing = !!editingId;
    const button = $('kbASave');
    button.disabled = true;
    status('正在提取资料并计算向量…');
    try {
      const shared = !!$('kbAShared')?.checked;
      const body = {
        task: 'add',
        title: $('kbATitle').value,
        category: $('kbACategory').value,
        text: $('kbAText').value,
        shared,
      };
      if (shared) {
        body.term = ($('kbATerm')?.value || '').trim();
        body.scope = $('kbAScope')?.value === 'classes' ? 'classes' : 'school';
        if (body.scope === 'classes') {
          body.classIds = selectedClasses();
          if (!body.classIds.length) throw Error('请选择至少一个适用班级');
        }
      }
      if (editingId) body.id = editingId;
      const file = $('kbAFile').files[0];
      if (file) {
        if (file.size > 6 * 1024 * 1024) throw Error('请选择不超过 6 MB 的文件');
        const ext = file.name.split('.').pop().toLowerCase();
        if (['txt', 'md'].includes(ext)) body.text = await file.text();
        else {
          body.format = ext;
          body.file = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result).split(',')[1]);
            reader.onerror = () => reject(Error('读取文件失败'));
            reader.readAsDataURL(file);
          });
        }
      }
      const result = await knowledgeRequest(body);
      resetForm();
      await loadDocuments();
      status(wasEditing ? '资料已保存' : (result?.document ? `资料「${result.document.title}」已建立索引（v${result.document.version || 1}）` : '资料已建立索引'), 'ok');
    } catch (error) {
      status(error.message || '保存失败', 'bad');
    } finally {
      busy = false;
      button.disabled = false;
    }
  }

  async function loadAskModels() {
    if (modelsLoaded) return;
    try {
      const info = await tutorStatus();
      const select = $('kbAModel');
      if (!select) return;
      const seen = new Set(['auto']);
      const previous = select.value || 'auto';
      select.replaceChildren(new Option('自动调度', 'auto'));
      for (const item of info.catalog || []) {
        const id = String(item.id || '');
        if (!id || seen.has(id)) continue;
        if (item.id !== 'auto' && item.installed === false) continue;
        seen.add(id);
        select.append(new Option(item.id === 'auto' ? '自动调度' : (item.label || id), id));
      }
      select.value = [...select.options].some(option => option.value === previous) ? previous : 'auto';
      modelsLoaded = true;
    } catch { /* 模型目录读取失败时保留自动调度 */ }
  }

  function readAskParams() {
    const strength = $('kbAStrength')?.value || 'standard';
    const params = { strength: STRENGTH_LIMITS[strength] ? strength : 'standard' };
    const model = $('kbAModel')?.value || 'auto';
    if (model && model !== 'auto') params.model = model;
    const tempRaw = ($('kbATemp')?.value || '').trim();
    if (tempRaw !== '') {
      const value = Number(tempRaw);
      if (!Number.isFinite(value) || value < 0 || value > 1) throw Error('温度需为 0～1 之间的数字');
      params.temperature = value;
    }
    const maxRaw = ($('kbAMax')?.value || '').trim();
    if (maxRaw !== '') {
      const value = Number(maxRaw);
      if (!Number.isFinite(value) || !Number.isInteger(value) || value < 128 || value > 3000) throw Error('最大 Token 需为 128～3000 之间的整数');
      params.maxTokens = value;
    }
    return params;
  }

  async function runAsk(searchOnly) {
    const query = ($('kbAQuery')?.value || '').trim();
    if (!query) { $('kbAQuery')?.focus(); return; }
    let params = {};
    if (!searchOnly) {
      try { params = readAskParams(); } catch (error) { status(error.message, 'bad'); return; }
    }
    const current = ++generation;
    const valid = () => current === generation && !$('kbAAsk').hidden;
    const go = $('kbAGo'), search = $('kbASearch'), copy = $('kbACopy');
    go.disabled = search.disabled = true;
    copy.hidden = true;
    rawAnswer = '';
    $('kbAAnswer').replaceChildren();
    $('kbASources').replaceChildren();
    status('正在进行语义检索与重排序…');
    try {
      const data = await knowledgeRequest({
        task: 'ask', query,
        scope: $('kbAScopeAsk').value,
        documentId: $('kbADocument').value,
        searchOnly, ...params,
      });
      if (!valid()) return;
      rawAnswer = data.answer || '';
      if (rawAnswer) {
        const answer = $('kbAAnswer');
        answer.textContent = rawAnswer;
        try {
          const html = await renderTutorMarkdown(rawAnswer);
          if (!valid()) return;
          answer.innerHTML = html;
        } catch { /* 保留原始文本 */ }
        copy.hidden = false;
      }
      renderAskSources(data.sources || []);
      const modelNames = { advanced: 'Qwen3.5-9B', vision: 'OCR + 文本模型' };
      status(`${data.sources?.length || 0} 个来源${data.model ? ' · ' + (modelNames[data.model] || data.model) : ''}${data.strength ? ' · 强度 ' + ({ light: '简洁', standard: '标准', deep: '深入' }[data.strength] || data.strength) : ''}${data.citationWarning ? ' · ' + data.citationWarning : ''}`, 'ok');
    } catch (error) {
      if (valid()) status(error.message || '问答失败', 'bad');
    } finally {
      go.disabled = search.disabled = false;
    }
  }

  function renderAskSources(items) {
    const box = $('kbASources');
    box.replaceChildren();
    for (const source of items) {
      const detail = document.createElement('details');
      detail.className = 'kb-admin-source';
      const summary = document.createElement('summary');
      summary.textContent = `[${source.number}] ${source.title} · ${source.kind} · 片段 ${source.part}`;
      const body = document.createElement('p');
      body.textContent = source.text;
      detail.append(summary, body);
      box.append(detail);
    }
  }

  // 事件绑定（仅一次）
  $('kbATabManage').onclick = () => switchTab(true);
  $('kbATabAsk').onclick = () => switchTab(false);
  $('kbARefresh').onclick = async () => {
    await load({ force: true });
    status('已刷新资料', 'ok');
  };
  $('kbAShared').addEventListener('change', syncShareFields);
  $('kbAScope').addEventListener('change', renderClassPicker);
  $('kbAFilter').addEventListener('input', renderDocuments);
  $('kbACategoryFilter').addEventListener('change', renderDocuments);
  $('kbACancel').onclick = resetForm;
  $('kbAFile').addEventListener('change', () => {
    const file = $('kbAFile').files[0];
    if (file && !$('kbATitle').value) $('kbATitle').value = file.name.replace(/\.[^.]+$/, '');
  });
  $('kbASave').onclick = saveDocument;
  $('kbAGo').onclick = () => runAsk(false);
  $('kbASearch').onclick = () => runAsk(true);
  $('kbACopy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(rawAnswer);
      status('已复制答复', 'ok');
    } catch {
      const range = document.createRange();
      range.selectNodeContents($('kbAAnswer'));
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    }
  };
  $('kbAScopeAsk')?.addEventListener('change', () => { $('kbADocument').value = ''; });
  $('kbADocument')?.addEventListener('change', () => { if ($('kbADocument').value) $('kbAScopeAsk').value = 'all'; });
  $('kbAStrength')?.addEventListener('change', () => {
    const strength = $('kbAStrength').value || 'standard';
    const limit = STRENGTH_LIMITS[strength] || 1200;
    if ($('kbAMax')) $('kbAMax').placeholder = `默认 ${limit}`;
  });

  syncShareFields();
  return { load, refresh: () => load({ force: true }) };
}
