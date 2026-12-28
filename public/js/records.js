import {scanScreenshot} from './screen-mark.js';
import * as api from './api.js';
import { questionCode } from './question-codes.js';

const $ = id => document.getElementById(id);
function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function button(label, action, cls = 'tiny') {
  const b = el('button', label, cls);
  b.type = 'button';
  b.onclick = action;
  return b;
}

export function badge(text, tone) {
  return el('span', text, 'rec-badge ' + tone);
}

const icons = {
  all:'M3 4h18v16H3z M3 9h18 M8 9v11',
  active:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M10 8l6 4-6 4z',
  time:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 6v6l4 2',
  ok:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M8 12l3 3 6-6',
  fail:'M12 3L2 21h20z M12 9v5 M12 16v2',
};
export function metrics(key, items) {
  const root = $(key+'Metrics');
  root.replaceChildren(...items.map(([label, value, icon, select, selected]) => {
    const b = select ? button('', select, 'bank-metric') : el('div', '', 'bank-metric');
    if (select && selected != null) b.setAttribute('aria-pressed', String(selected));
    b.dataset.tone = icon;
    b.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path/></svg>';
    b.querySelector('path').setAttribute('d', icons[icon]);
    b.append(el('span', label), el('strong', value));
    return b;
  }));
}

export function pager(key, page, next, total) {
  $(key+'Previous').disabled = !page;
  $(key+'Next').disabled = !next;
  $(key+'Page').textContent = '第 ' + (page + 1) + (total ? ' / ' + total : '') + ' 页';
  $(key+'Page').parentElement.hidden = !page && !next;
}

export function draw(key, render, headers, rows) {
  const host = $(key+'Table');
  render(host, headers, rows);
  if (!rows.length) {
    host.firstElementChild.textContent = '暂无符合条件的记录';
    host.firstElementChild.append(button('清空筛选', () => $(key+'Reset').click()));
  }
  host.querySelectorAll('tbody tr').forEach(tr => {
    [...tr.cells].forEach((cell,i) => { cell.dataset.label = typeof headers[i] === 'string' ? headers[i] : '选择'; });
  });
}

// 考试与作业使用已加载的完整列表，切换布局和翻页无需重新请求。
export function catalog(key, render) {
  const exam = key === 'exam';
  const host = $(key+'Table');
  const state = $(key+'State'), search = $(key+'Filter'), sort = $(key+'Sort');
  const tabs = exam
    ? [['','全部考试','all'],['active','进行中','active'],['pending','未开始','time'],['ended','已结束','ok']]
    : [['','全部作业','all'],['active','进行中','active'],['soon','48 小时内截止','time'],['ended','已截止','ok']];
  let entries = [], page = 0, headers;
  function paint(reset = false) {
    if (!headers) return;
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    const pool = entries.filter(e => words.every(w => e.text.includes(w)));
    metrics(key, tabs.map(([id,label,icon]) => [
      label, pool.filter(e => !id || e.states.includes(id)).length, icon,
      () => { state.value = id; paint(true); }, state.value === id,
    ]));
    const list = pool.filter(e => !state.value || e.states.includes(state.value));
    if (sort.value === 'time') list.sort((a,b) => exam ? b.time-a.time : a.time-b.time);
    if (sort.value === 'size') list.sort((a,b) => b.size-a.size);
    const pages = Math.max(1, Math.ceil(list.length / 12));
    page = reset ? 0 : Math.min(page,pages-1);
    $(key+'Count').textContent = list.length + ' / ' + entries.length + ' 条';
    draw(key,render,headers,list.slice(page*12,page*12+12).map(e => e.row));
    pager(key,page,page+1<pages,pages);
  }
  search.oninput = state.onchange = sort.onchange = () => paint(true);
  $(key+'Reset').onclick = () => { search.value = state.value = sort.value = ''; paint(true); };
  $(key+'Layout').onclick = event => {
    const compact = host.classList.toggle('compact');
    event.target.setAttribute('aria-pressed', String(compact));
    event.target.textContent = compact ? '卡片视图' : '紧凑表格';
  };
  for (const [side,delta] of [['Previous',-1],['Next',1]]) {
    $(key+side).onclick = () => {
      page += delta;
      paint();
      search.scrollIntoView({block:'center'});
    };
  }
  return (labels, data) => { headers = labels; entries = data; paint(); };
}

export function dateRange(key) {
  const start = $(key+'Since').value, end = $(key+'Until').value;
  if (start && end && start > end) throw new Error('结束日期不能早于起始日期');
  const until = end && new Date(end+'T00:00:00');
  if (until) until.setDate(until.getDate()+1);
  return { since: start ? new Date(start+'T00:00:00').getTime() : '', until: until ? until.getTime() : '' };
}

export function subRow(x, fmtTime, filter) {
  const code = questionCode(x.questionId);
  const result = el('div');
  result.append(badge(x.all ? '通过' : '未通过', x.all ? 'ok' : 'fail'));
  if (!x.all && x.verdict) result.append(el('small',x.verdict));
  const progress = el('div', x.passed + '/' + x.total, 'rec-progress');
  const bar = el('progress');
  bar.max = x.total || 1;
  bar.value = x.passed;
  bar.setAttribute('aria-label','通过测试点');
  progress.append(bar);
  const info = el('details');
  const proof = el('span','','note');
  const verify = button('校验签名', async () => {
    verify.disabled = true;
    try {
      const r = await api.adminVerifySubmission(x.id);
      proof.textContent = r.ok ? '签名有效' : ({legacy:'历史记录未签名','no-key':'缺少公钥',mismatch:'签名不匹配'})[r.reason] || '无法验证';
    } catch (err) { proof.textContent = err.message; }
    finally { verify.disabled = false; }
  });
  info.append(el('summary','详情'),el('small', [x.id, x.ms != null ? x.ms+' ms' : '', x.questionVersion].filter(Boolean).join(' · ')),verify,proof);
  return [x.nickname || x.username || '匿名',button(code,() => filter(code),'rec-link'),progress,result,
    x.scope === 'exam' ? '考试' : '练习',fmtTime(x.ts),info];
}

export function auditRow(e, label, fmtTime) {
  const detail = el('details');
  detail.append(el('summary','详情'),el('small',e.detail || '无补充说明'),el('small','IP · '+(e.ip || '未知')),el('small',e.id));
  return [fmtTime(e.ts),e.actorName || e.actorId || '未知',el('b',label(e.action)),e.target || '—',
    badge(e.ok ? '成功' : '失败',e.ok ? 'ok' : 'fail'),detail];
}

// Some chat and HTML exports escape invisible characters. Only restore complete frames.
function decodeMarks(text) {
  return text.replace(/(?:\\u200d|&#8205;|&#x200d;)(?:\\u200[bc]|&#820[34];|&#x200[bc];){32}(?:\\u200d|&#8205;|&#x200d;)/gi,
    frame => frame.replace(/\\u200([bcd])|&#820([345]);|&#x200([bcd]);/gi,
      (_,unicode,decimal,hex) => String.fromCharCode(decimal ? Number('820'+decimal) : parseInt('200'+(unicode || hex),16))));
}

export function bindWatermark({submissions}) {
  const input = $('wmText'), result = $('wmResult'), resolve = $('wmResolveBtn');
  let version = 0;
  const update = () => {
    version++;
    result.replaceChildren();
    const text = decodeMarks(input.value);
    const copies = (text.match(/\u200d[\u200b\u200c]{32}\u200d/g) || []).length;
    const printed = text.match(/\bCJ[- ]?[a-f0-9]{4}[- ]?[a-f0-9]{4}\b/gi)?.length;
    const partial = /[\u200b\u200c]{8}/.test(text);
    $('wmCount').textContent = !text ? '等待输入' : text.length + ' 字符 · ' +
      (printed ? printed+' 个截图码' : copies ? copies+' 处完整水印' : partial ? '水印可能残缺，将同时查题' : '未见完整水印，可按内容查题');
    resolve.disabled = !text.trim();
    resolve.textContent = '开始反查';
  };
  input.oninput = update;
  input.onkeydown = e => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      resolve.click();
    }
  };
  $('wmClearBtn').onclick = () => { input.value = ''; update(); input.focus(); };
  $('wmImport').onclick = () => $('wmFile').click();
  $('wmPaste').onclick = async () => {
    const before = version;
    try {
      if (navigator.clipboard?.read) {
        const items = await navigator.clipboard.read();
        if (before !== version) return;
        for (const item of items) {
          const mime = item.types.find(t => t.startsWith('image/'));
          if (mime) {
            const file = await item.getType(mime);
            if (before === version) await importFile(file);
            return;
          }
        }
      }
      const text = await navigator.clipboard.readText();
      if (before !== version) return;
      if (!text) throw new Error();
      input.value = text;
      update();
    } catch {
      if (before !== version) return;
      result.textContent = '无法读取剪贴板，请按 Ctrl + V 粘贴截图或文本。';
    }
    input.focus();
  };
  const panel = $('wmPanel');
  document.addEventListener('paste',event => {
    if (!panel.getClientRects().length) return;
    const image = [...(event.clipboardData?.files || [])].find(f => f.type.startsWith('image/'));
    if (image) { event.preventDefault(); importFile(image); }
  });
  panel.ondragover = event => { event.preventDefault(); panel.classList.add('is-drop'); };
  panel.ondragleave = () => panel.classList.remove('is-drop');
  panel.ondrop = event => {
    event.preventDefault();
    panel.classList.remove('is-drop');
    importFile(event.dataTransfer.files[0]);
  };
  $('wmFile').onchange = e => {
    const file = e.target.files[0];
    e.target.value = '';
    importFile(file);
  };
  async function importFile(file) {
    if (!file) return;
    update();
    const current = version;
    try {
      if (file.type.startsWith('image/')) {
        result.textContent = '正在本机识别截图…';
        resolve.disabled = true;
        let codes = await scanScreenshot(file);
        if(!codes.length && current===version) {
          result.textContent='正在本机校正倾斜、抑制条纹与不均匀光照，并进行 OCR 识别…';
          const {neuralOCR}=await import('./ocr/recognize.js');
          codes=await neuralOCR(file);
        }
        if (current !== version) return;
        input.value = codes.join('\n');
        update();
        result.textContent = codes.length ? '已在本机识别候选码，请核对字符后点击反查。模糊斜纹可能误识别。' :
          '未识别到完整短码。请裁出一枚二维码并保留白边，或避开反光区域重新对焦拍摄。也可手输 CJ 短码或题号核查。';
        return;
      }
      if (!/\.(txt|md|py|c|cpp|csv)$/i.test(file.name)) throw new Error('请选择 .txt、.md、.py、.c、.cpp 或 .csv 文本文件');
      if (file.size > 512 * 1024) throw new Error('请选择 512 KB 以内的 UTF-8 文本文件');
      const text = new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
      if (current !== version) return;
      input.value = text;
      update();
      input.focus();
    } catch (err) {
      if (current === version) {
        update();
        result.textContent = '导入失败，' + (err instanceof TypeError ? '请使用 UTF-8 编码' : err.message);
      }
    }
  }
  function copy(label, text) {
    return button(label,async event => {
      const b = event.currentTarget;
      try { await navigator.clipboard.writeText(text); b.textContent = '已复制'; }
      catch {
        const area = el('textarea');
        area.readOnly = true;
        area.value = text;
        b.replaceWith(area);
        area.select();
      }
    });
  }
  function render(data) {
    const {matches,unknown,evidence,clean} = data;
    if (!evidence.length) {
      result.append(el('p','没有完整指纹，无法直接匹配账号。请粘贴含完整条纹的截图，或输入旁边的 CJ 码。','wm-miss'));
    }
    const total = evidence.reduce((n,item) => n+item.copies,0);
    const lines = [total+' 处水印 · '+evidence.length+' 种指纹 · '+new Set(matches.map(m => m.id)).size+' 个候选账号 · '+unknown.length+' 个未知指纹'];
    if (evidence.length) result.append(el('p',lines[0],'wm-hit'));
    const byFp = new Map();
    for (const m of matches) {
      if (!byFp.has(m.fp)) byFp.set(m.fp,[]);
      byFp.get(m.fp).push(m);
    }
    for (const item of evidence) {
      const users = byFp.get(item.fp) || [];
      const row = el('div',null,'wm-evidence');
      const meta = item.fp+' · '+item.copies+' 次 · 第 '+item.lines.join('、')+' 行';
      const title = users.length === 0 ? '未知指纹' : users.length > 1 ? '多个候选账号' : '已匹配';
      row.append(el('b',title),el('code',meta));
      lines.push(title+' '+meta);
      for (const m of users) {
        const label = m.nickname+'（'+m.username+'）';
        lines.push(label);
        const account = el('div',null,'rec-actions');
        const history = el('div',null,'wm-history');
        history.hidden = true;
        const trace = button('近期访题',async () => {
          history.hidden = !history.hidden;
          trace.setAttribute('aria-expanded',String(!history.hidden));
          if (history.hidden || history.childElementCount) return;
          trace.disabled = true;
          history.textContent = '正在查询…';
          try {
            const data = await api.adminTrace({userId:m.id,kind:'detail',limit:20});
            const items = data.rows.filter(r => r.userId === m.id);
            history.textContent = items.length ? '最近访问的题目（最多 20 条）' : '暂无题目访问记录';
            for (const r of items) {
              const time = new Date(r.lastAt || r.ts).toLocaleString();
              history.append(el('div',time+' · '+questionCode(r.target)+' · '+(r.count || 1)+' 次'));
            }
          } catch (err) { history.textContent = err.message; }
          finally { trace.disabled = false; }
        });
        account.append(el('strong',label),button('查看提交',() => submissions(m)),trace,history);
        row.append(account);
      }
      result.append(row);
    }
    const sources = data.sources || [];
    if (sources.length) result.append(el('h3','可能相关的题目'));
    else if (evidence.some(item=>item.fp.startsWith('CJ-'))) result.append(el('p','截图码对应账号。可点“近期访题”核对，或在输入框另起一行补充题号再查。','note'));
    else result.append(el('p','未定位到题目。试试完整题名、代号，或至少 12 个连续的题干文字。','note'));
    if (data.truncatedSearch) result.append(el('p','查题使用前 24000 个字符，指纹检测覆盖全文。','note'));
    for (const source of sources) {
      const block = el('div',null,'wm-source');
      const name = source.title+' · '+source.code;
      lines.push('相关题目 '+name);
      const visits = el('div',null,'wm-history');
      visits.hidden = true;
      const show = button('查看访题记录',async () => {
        visits.hidden = !visits.hidden;
        show.setAttribute('aria-expanded',String(!visits.hidden));
        show.textContent = visits.hidden ? '查看访题记录' : '收起访题记录';
        if (visits.hidden || visits.childElementCount) return;
        show.disabled = true;
        visits.textContent = '正在查询…';
        try {
          const {rows} = await api.adminTraceViewers(source.id);
          visits.textContent = rows.length ? '最近访问过该题的账号（最多 100 人）' : '保留范围内未找到该题的访问记录。';
          for (const r of rows) {
            const row = el('div',null,'rec-actions');
            row.append(el('b',r.username || '未知账号'),el('span',new Date(r.lastAt).toLocaleString()+' · '+r.times+' 次'));
            if (matches.some(m => m.id === r.userId)) row.append(badge('指纹匹配','ok'));
            row.append(button('查看提交',() => submissions({...r,questionId:source.code})));
            visits.append(row);
          }
        } catch (err) { visits.textContent = err.message; }
        finally { show.disabled = false; }
      });
      block.append(el('strong',name),el('span',source.exact ? '题名或题号完全一致' : '特有片段「'+source.snippet+'」','note'),show,visits);
      result.append(block);
    }
    const caution = '截图码可能被移用，指纹和访题记录仅提供核对线索。访问过题目不能证明传播行为，历史记录也可能不完整。';
    result.append(el('p',caution,'note'),copy('复制反查摘要',[...lines,caution].join('\n')));
    if (!evidence.some(e => !e.fp.startsWith('CJ-'))) return;
    const details = el('details',null,'wm-clean');
    details.append(el('summary','查看去除水印后的文本'),el('pre',clean),copy('复制文本',clean));
    result.append(details);
  }
  resolve.onclick = async () => {
    if (resolve.disabled) return;
    const current = ++version;
    result.replaceChildren();
    resolve.disabled = true;
    resolve.textContent = '反查中…';
    try {
      const data = await api.adminResolveWatermark(decodeMarks(input.value));
      if (current === version) render(data);

    } catch (err) {
      if (current === version) result.textContent = '反查失败 · ' + err.message;
    } finally {
      if (current === version) {
        resolve.disabled = false;
        resolve.textContent = '开始反查';
      }
    }
  };
  update();
}
