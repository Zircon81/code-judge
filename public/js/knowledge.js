import {attachBalance} from './ai-balance.js';
import {knowledgeRequest,tutorStatus,adminClasses} from './api.js';
import {renderTutorMarkdown} from './tutor-markdown.js';

export function mountKnowledge(teacher,allowed,jump){
  const $=id=>document.getElementById(id);
  const launch=document.createElement('button');
  launch.id='openKnowledge';
  launch.className='btn small';
  launch.textContent='AI 知识库';
  $('openTutor').before(launch);
  const dialog=document.createElement('dialog');
  dialog.className='tutor-panel knowledge-panel';
  dialog.innerHTML=`
    <div><strong>本地知识库</strong><button class="btn small" id="kbClose">关闭</button></div>
    <div class="kb-tabs" role="group" aria-label="知识库功能"><button class="btn small" id="kbAskTab" aria-pressed="true">知识问答</button><button class="btn small" id="kbManageTab" aria-pressed="false">管理资料</button></div>
    <section id="kbAsk">
      <label>检索范围<select id="kbScope" class="filter-input"><option value="all">全部可用资料</option><option value="private">我的资料</option><option value="shared">共享资料</option><option value="notes">个人笔记与题解</option><option value="questions">已发布题目</option></select></label>
      <label>指定资料<select id="kbDocument" class="filter-input"><option value="">不限资料</option></select></label>
      <div class="kb-params" role="group" aria-label="问答参数">
        <label>模型<select id="kbModel" class="filter-input"><option value="auto">自动调度</option></select></label>
        <label>回答强度<em id="kbStrengthHint">默认 1200 Token</em><select id="kbStrength" class="filter-input"><option value="light">简洁 · 只给要点</option><option value="standard" selected>标准 · 引用与结论</option><option value="deep">深入 · 推导与扩展</option></select></label>
        <label>温度（0～1）<input id="kbTemp" class="filter-input" type="number" min="0" max="1" step="0.05" inputmode="decimal" placeholder="默认"></label>
        <label>最大 Token（128～3000）<input id="kbMax" class="filter-input" type="number" min="128" max="3000" step="64" inputmode="numeric" placeholder="默认 1200"></label>
      </div>
      <p class="note kb-param-note">强度同时影响提示词与默认长度；模型、温度与最大 Token 仅作用于本次知识问答。</p>
      <label>问题<textarea id="kbQuery" class="stdin" rows="3" maxlength="1000" placeholder="例如：教材中二分查找的边界如何处理？"></textarea></label>
      <div class="kb-actions"><button class="btn primary" id="kbGo">检索并回答</button><button class="btn small" id="kbSearch">仅检索来源</button><button class="btn small" id="kbCopy" hidden>复制答复</button></div>
      <p class="note" id="kbStatus" role="status"></p><article class="tutor-rich" id="kbAnswer"></article><div id="kbSources"></div>
    </section>
    <section id="kbManage" hidden>
      <label>资料名称<input id="kbTitle" class="filter-input" maxlength="120" placeholder="教材、讲义、题解或个人笔记"></label>
      <label>资料分类<input id="kbCategory" class="filter-input" maxlength="40" placeholder="例如：算法教材、课程讲义"></label>
      <label>资料文本<textarea id="kbText" class="stdin" rows="5" maxlength="30000" placeholder="粘贴资料正文，最多 30000 字"></textarea></label>
      <label>或导入文档<input id="kbFile" type="file" accept=".pdf,.docx,.txt,.md"></label>
      ${teacher?`<fieldset class="kb-share-fields"><legend>共享与学期</legend>
        <label class="kb-share"><input type="checkbox" id="kbShared"> 发布为共享资料（学生可在知识库检索）</label>
        <div class="kb-share-row">
          <label>学期标签<input id="kbTerm" class="filter-input" maxlength="40" placeholder="例如：2026-2027 第一学期"></label>
          <label>适用范围<select id="kbScopeMode" class="filter-input"><option value="school">全校共享</option><option value="classes">指定班级</option></select></label>
        </div>
        <div id="kbClassPicker" class="kb-class-picker" role="group" aria-label="选择适用班级" hidden></div>
        <small id="kbScopeHint">未选择范围时保持全校共享；指定班级仅该班成员与管理员可见。</small>
      </fieldset>`:''}
      <small>资料默认仅本人可用。PDF / DOCX 最大 6 MB；文档提取及向量计算均在本站完成。</small>
      <div class="kb-actions"><button class="btn primary" id="kbAdd">导入并建立索引</button><button class="btn small" id="kbCancel" hidden>取消编辑</button><button class="btn small" id="kbRefresh">刷新资料</button></div>
      <p class="note" id="kbManageStatus" role="status"></p><div class="kb-catalog-filter"><label>搜索资料<input id="kbFilter" class="filter-input" type="search" placeholder="名称或分类"></label><label>分类筛选<select id="kbCategoryFilter" class="filter-input"><option value="">全部分类</option></select></label></div><div id="kbList"></div>
    </section>`;
  document.body.append(dialog);attachBalance(dialog);
  let generation=0,rawAnswer='',documents=[],editingId='',modelsLoaded=false,kbClasses=[],classesLoaded=false;
  const KB_STRENGTH_LIMITS={light:700,standard:1200,deep:2000};
  const syncKbParamHints=()=>{
    const strength=$('kbStrength')?.value||'standard';
    const limit=KB_STRENGTH_LIMITS[strength]||1200;
    const hint=$('kbStrengthHint');if(hint)hint.textContent=`默认 ${limit} Token`;
    const max=$('kbMax');if(max)max.placeholder=`默认 ${limit}`;
  };
  async function loadKbModels(){
    if(modelsLoaded)return;
    try{
      const info=await tutorStatus();
      const select=$('kbModel');if(!select)return;
      const seen=new Set(['auto']);const previous=select.value||'auto';
      select.replaceChildren(new Option('自动调度','auto'));
      for(const item of info.catalog||[]){
        const id=String(item.id||'');
        if(!id||seen.has(id))continue;
        if(item.id!=='auto'&&item.installed===false)continue;
        seen.add(id);
        select.append(new Option(item.id==='auto'?'自动调度':(item.label||id),id));
      }
      select.value=[...select.options].some(option=>option.value===previous)?previous:'auto';
      modelsLoaded=true;
    }catch{/* 模型目录读取失败时保留自动调度 */}
  }
  function readKbParams(){
    const strength=$('kbStrength')?.value||'standard';
    const params={strength:KB_STRENGTH_LIMITS[strength]?strength:'standard'};
    const model=$('kbModel')?.value||'auto';
    if(model&&model!=='auto')params.model=model;
    const tempRaw=($('kbTemp')?.value||'').trim();
    if(tempRaw!==''){
      const temperature=Number(tempRaw);
      if(!Number.isFinite(temperature)||temperature<0||temperature>1)throw Error('温度需为 0～1 之间的数字');
      params.temperature=temperature;
    }
    const maxRaw=($('kbMax')?.value||'').trim();
    if(maxRaw!==''){
      const maxTokens=Number(maxRaw);
      if(!Number.isFinite(maxTokens)||!Number.isInteger(maxTokens)||maxTokens<128||maxTokens>3000)throw Error('最大 Token 需为 128～3000 之间的整数');
      params.maxTokens=maxTokens;
    }
    return params;
  }
  $('kbStrength').addEventListener('change',syncKbParamHints);
  syncKbParamHints();
  const ask=$('kbAsk'),manage=$('kbManage');
  const status=$('kbStatus'),answer=$('kbAnswer'),sources=$('kbSources');
  const active=()=>dialog.open&&allowed();
  function switchTab(isAsk){
    ask.hidden=!isAsk;manage.hidden=isAsk;
    $('kbAskTab').setAttribute('aria-pressed',String(isAsk));
    $('kbManageTab').setAttribute('aria-pressed',String(!isAsk));
  }
  async function loadKbClasses(){
    if(!teacher||classesLoaded)return;
    try{const list=await adminClasses();kbClasses=Array.isArray(list)?list:[];classesLoaded=true;}
    catch{kbClasses=[];}
    renderKbClassPicker();
  }
  function selectedClassIds(){
    return [...document.querySelectorAll('#kbClassPicker input[type=checkbox]:checked')].map(input=>input.value);
  }
  function renderKbClassPicker(){
    if(!teacher)return;
    const picker=$('kbClassPicker');if(!picker)return;
    const mode=$('kbScopeMode')?.value||'school';
    const checked=new Set([...picker.querySelectorAll('input:checked')].map(input=>input.value));
    picker.hidden=mode!=='classes';
    if(mode!=='classes')return;
    picker.replaceChildren();
    if(!kbClasses.length){
      const empty=document.createElement('small');empty.className='note';empty.textContent='尚未创建班级，可先在后台「班级」页新建后再指定范围。';
      picker.append(empty);return;
    }
    for(const cls of kbClasses){
      const label=document.createElement('label');label.className='kb-class-option';
      const input=document.createElement('input');input.type='checkbox';input.value=cls.id;input.checked=checked.has(cls.id);
      const count=cls.memberCount??(Array.isArray(cls.members)?cls.members.length:0);
      label.append(input,document.createTextNode(' '+(cls.name||cls.id)+(count?`（${count} 人）`:'')));
      picker.append(label);
    }
  }
  function syncShareFields(){
    if(!teacher)return;
    const shared=!!$('kbShared')?.checked;
    const mode=$('kbScopeMode'),term=$('kbTerm');
    if(mode)mode.disabled=!shared;
    if(term)term.disabled=!shared;
    renderKbClassPicker();
  }
  function resetEditor(){
    editingId='';$('kbTitle').value='';$('kbCategory').value='';$('kbText').value='';$('kbFile').value='';
    if($('kbShared'))$('kbShared').checked=false;
    if($('kbTerm'))$('kbTerm').value='';
    if($('kbScopeMode'))$('kbScopeMode').value='school';
    for(const input of $('kbClassPicker')?.querySelectorAll('input')||[])input.checked=false;
    syncShareFields();
    $('kbAdd').textContent='导入并建立索引';$('kbCancel').hidden=true;
  }
  async function refresh(){
    try{
      const data=await knowledgeRequest({task:'list'});
      if(!active())return;
      documents=data.documents;
      const selected=$('kbDocument').value;
      $('kbDocument').replaceChildren(new Option('不限资料',''),...documents.map(doc=>new Option(doc.title,doc.id)));
      if(documents.some(d=>d.id===selected))$('kbDocument').value=selected;
      const category=$('kbCategoryFilter');const oldCategory=category.value;
      category.replaceChildren(new Option('全部分类',''),...[...new Set(documents.map(doc=>doc.category||'未分类'))].sort().map(value=>new Option(value,value)));
      if([...category.options].some(option=>option.value===oldCategory))category.value=oldCategory;
      renderDocuments();
    }catch(e){if(active())$('kbManageStatus').textContent=e.message;}
  }
  function renderDocuments(){
      const list=$('kbList');list.replaceChildren();
      const term=$('kbFilter').value.trim().toLowerCase();const category=$('kbCategoryFilter').value;
      const filtered=documents.filter(doc=>(!term||(doc.title+' '+(doc.category||'未分类')).toLowerCase().includes(term))&&(!category||(doc.category||'未分类')===category));
      for(const doc of filtered){
        const row=document.createElement('div');row.className='kb-doc';
        const title=document.createElement('strong');title.textContent=doc.title;
        const info=document.createElement('small');info.className='kb-doc-meta';
        const meta=[doc.shared?'共享资料':'个人资料'];
        if(doc.shared){
          if(doc.scope==='classes'){
            const names=(doc.classIds||[]).map(id=>kbClasses.find(cls=>cls.id===id)?.name||'').filter(Boolean);
            meta.push(names.length?`指定班级：${names.slice(0,2).join('、')}${names.length>2?` 等 ${names.length} 个`:''}`:'指定班级');
          }else meta.push('全校共享');
          if(doc.term)meta.push('学期 '+doc.term);
          meta.push('v'+(doc.version||1));
          if(doc.status==='withdrawn')meta.push('已撤回');
        }
        meta.push(doc.category||'未分类',(doc.chunks||0)+' 个片段');
        info.textContent=meta.join(' · ');
        if(doc.status==='withdrawn')row.classList.add('is-withdrawn');
        row.append(title,info);
        const view=document.createElement('button');view.className='btn small';view.textContent='查看';
        view.onclick=async()=>{
          const previous=row.querySelector('pre');
          if(previous){previous.remove();return;}
          try{
            const result=await knowledgeRequest({task:'get',id:doc.id});
            if(!active()||!row.isConnected)return;
            const pre=document.createElement('pre');pre.className='kb-preview';pre.textContent=result.text;row.append(pre);
          }catch(e){$('kbManageStatus').textContent=e.message;}
        };
        row.append(view);
        if(doc.editable){
          const edit=document.createElement('button');edit.className='btn small';edit.textContent='编辑';
          edit.onclick=async()=>{
            try{
              const result=await knowledgeRequest({task:'get',id:doc.id});
              if(!active())return;
              editingId=doc.id;$('kbTitle').value=doc.title;$('kbCategory').value=doc.category||'';$('kbText').value=result.text;$('kbFile').value='';
              if($('kbShared'))$('kbShared').checked=!!doc.shared;
              if($('kbTerm'))$('kbTerm').value=doc.term||'';
              if($('kbScopeMode'))$('kbScopeMode').value=doc.scope==='classes'?'classes':'school';
              if(teacher&&doc.shared&&doc.scope==='classes')await loadKbClasses();
              renderKbClassPicker();
              for(const input of $('kbClassPicker')?.querySelectorAll('input')||[])input.checked=(doc.classIds||[]).includes(input.value);
              syncShareFields();
              $('kbAdd').textContent='保存并重建索引';$('kbCancel').hidden=false;
              $('kbTitle').focus();
            }catch(e){$('kbManageStatus').textContent=e.message;}
          };
          row.append(edit);
          const versions=document.createElement('button');versions.className='btn small';versions.textContent='版本记录';
          versions.onclick=async()=>{
            const existing=row.querySelector(':scope > .kb-versions');
            if(existing){existing.remove();return;}
            try{
              const data=await knowledgeRequest({task:'versions',id:doc.id});
              if(!active()||!row.isConnected)return;
              renderVersions(row,doc,data.versions||[]);
            }catch(e){$('kbManageStatus').textContent=e.message;}
          };
          row.append(versions);
          if(doc.shared){
            const act=document.createElement('button');act.className='btn small';
            if(doc.status==='withdrawn'){
              act.textContent='恢复';
              act.onclick=async()=>{
                if(!active()||!confirm('恢复共享资料「'+doc.title+'」？恢复后适用范围内的学生可再次检索到。'))return;
                try{
                  await knowledgeRequest({task:'restore',id:doc.id});
                  if(!active())return;
                  await refresh();
                  $('kbManageStatus').textContent='已恢复共享资料';
                }catch(e){$('kbManageStatus').textContent=e.message;}
              };
            }else{
              act.textContent='撤回';
              act.onclick=async()=>{
                if(!active()||!confirm('撤回共享资料「'+doc.title+'」？撤回后学生与问答检索将不再可见，记录与版本会保留，可稍后恢复。'))return;
                try{
                  await knowledgeRequest({task:'withdraw',id:doc.id});
                  if(!active())return;
                  await refresh();
                  $('kbManageStatus').textContent='已撤回共享资料';
                }catch(e){$('kbManageStatus').textContent=e.message;}
              };
            }
            row.append(act);
          }
          const remove=document.createElement('button');remove.className='btn small';
          remove.textContent='移除';
          remove.onclick=async()=>{
            if(!active()||!confirm('移除资料「'+doc.title+'」及其索引？'))return;
            try{await knowledgeRequest({task:'remove',id:doc.id});if(editingId===doc.id)resetEditor();await refresh();}
            catch(e){$('kbManageStatus').textContent=e.message;}
          };
          row.append(remove);
        }
        list.append(row);
      }
      if(!filtered.length)list.textContent=documents.length?'没有符合筛选条件的资料。':'尚未导入资料，可直接检索个人笔记及已发布题目。';
  }
  function renderVersions(row,doc,versions){
    const box=document.createElement('div');box.className='kb-versions';
    const head=document.createElement('div');head.className='kb-versions-head';
    head.textContent='「'+doc.title+'」版本记录（最多保留 8 个历史版本）';
    box.append(head);
    const list=document.createElement('div');list.className='kb-version-list';
    for(const item of versions){
      const line=document.createElement('div');line.className='kb-version-row';
      const label=document.createElement('span');label.className='kb-version-label';
      const when=item.at?new Date(item.at).toLocaleString('zh-CN'):'';
      const scope=item.scope==='classes'?`指定班级 ${item.classIds?.length||0} 个`:'全校共享';
      label.textContent=`v${item.version}${item.current?'（当前）':''} · ${item.term||'未标注学期'} · ${scope}${when?' · '+when:''} · ${item.chars||0} 字`;
      const actions=document.createElement('span');actions.className='kb-version-actions';
      const view=document.createElement('button');view.type='button';view.className='btn small';view.textContent='查看';
      view.onclick=async()=>{
        const next=line.nextElementSibling;
        if(next?.classList.contains('kb-version-preview')){next.remove();return;}
        try{
          const data=await knowledgeRequest({task:'version',id:doc.id,version:item.version});
          if(!active()||!box.isConnected)return;
          const pre=document.createElement('pre');pre.className='kb-preview kb-version-preview';
          pre.textContent=`v${data.version} · ${data.title||doc.title} · ${data.term||'未标注学期'}\n\n${data.text||''}`;
          line.after(pre);
        }catch(e){$('kbManageStatus').textContent=e.message;}
      };
      actions.append(view);
      if(!item.current){
        const back=document.createElement('button');back.type='button';back.className='btn small';back.textContent='恢复此版本';
        back.onclick=async()=>{
          if(!active()||!confirm('将「'+doc.title+'」恢复为 v'+item.version+'？当前内容会保留在版本记录中。'))return;
          try{
            await knowledgeRequest({task:'rollback',id:doc.id,version:item.version});
            if(!active())return;
            await refresh();
            $('kbManageStatus').textContent='已恢复为 v'+item.version+' 的内容';
          }catch(e){$('kbManageStatus').textContent=e.message;}
        };
        actions.append(back);
      }
      line.append(label,actions);
      list.append(line);
    }
    box.append(list);
    row.append(box);
  }
  function sync(){
    launch.hidden=$('openTutor').hidden||!allowed();
    if(launch.hidden&&dialog.open)dialog.close();
  }
  sync();
  new MutationObserver(sync).observe($('openTutor'),{attributes:true,attributeFilter:['hidden']});
  async function open(query=''){
    if(!allowed())return;
    dialog.showModal();switchTab(true);
    if(typeof query==='string'&&query.trim())$('kbQuery').value=query.trim().slice(0,1000);
    syncKbParamHints();
    void loadKbModels();
    if(teacher)await loadKbClasses();
    syncShareFields();
    await refresh();
  }
  launch.onclick=()=>open();
  $('kbClose').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{generation++;rawAnswer='';answer.replaceChildren();sources.replaceChildren();status.textContent='';$('kbCopy').hidden=true;});
  $('kbAskTab').onclick=()=>switchTab(true);
  $('kbManageTab').onclick=()=>{switchTab(false);if(teacher)void loadKbClasses();};
  $('kbRefresh').onclick=async()=>{if(teacher)await loadKbClasses();await refresh();};
  $('kbShared')?.addEventListener('change',syncShareFields);
  $('kbScopeMode')?.addEventListener('change',renderKbClassPicker);
  $('kbFilter').oninput=renderDocuments;
  $('kbCategoryFilter').onchange=renderDocuments;
  $('kbCancel').onclick=resetEditor;
  $('kbScope').onchange=()=>{$('kbDocument').value='';};
  $('kbDocument').onchange=()=>{if($('kbDocument').value)$('kbScope').value='all';};
  $('kbFile').onchange=()=>{const f=$('kbFile').files[0];if(f&&!$('kbTitle').value)$('kbTitle').value=f.name.replace(/\.[^.]+$/,'');};
  $('kbAdd').onclick=async()=>{
    if(!active())return;
    const button=$('kbAdd'),info=$('kbManageStatus');
    button.disabled=true;info.textContent='正在提取资料并计算向量…';
    try{
      const body={task:'add',title:$('kbTitle').value,category:$('kbCategory').value,text:$('kbText').value,shared:!!$('kbShared')?.checked};
      if(teacher&&body.shared){
        body.term=($('kbTerm')?.value||'').trim();
        body.scope=$('kbScopeMode')?.value==='classes'?'classes':'school';
        if(body.scope==='classes'){
          body.classIds=selectedClassIds();
          if(!body.classIds.length)throw Error('请选择至少一个适用班级');
        }
      }
      if(editingId)body.id=editingId;
      const f=$('kbFile').files[0];
      if(f){
        if(f.size>6*1024*1024)throw Error('请选择不超过 6 MB 的文件');
        const ext=f.name.split('.').pop().toLowerCase();
        if(['txt','md'].includes(ext))body.text=await f.text();
        else{
          body.format=ext;
          body.file=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=reject;reader.readAsDataURL(f);});
        }
      }
      if(!active())return;
      await knowledgeRequest(body);
      if(!active())return;
      info.textContent='资料已建立索引';
      resetEditor();
      await refresh();
    }catch(e){if(active())info.textContent=e.message;}
    finally{button.disabled=false;}
  };
  function renderSources(items){
    sources.replaceChildren();
    for(const source of items){
      const detail=document.createElement('details');detail.className='kb-source';
      const heading=document.createElement('summary');heading.textContent='['+source.number+'] '+source.title+' · '+source.kind+' · 片段 '+source.part;
      const body=document.createElement('p');body.textContent=source.text;
      detail.append(heading,body);
      if(source.questionId&&jump){
        const btn=document.createElement('button');btn.className='btn small';btn.textContent='查看题目';btn.onclick=()=>{if(active()){dialog.close();jump(source.questionId);}};
        detail.append(btn);
      }
      sources.append(detail);
    }
  }
  async function run(searchOnly){
    if(!active())return;
    const query=$('kbQuery').value.trim();if(!query){$('kbQuery').focus();return;}
    let params={};
    if(!searchOnly){
      try{params=readKbParams();}catch(error){status.textContent=error.message;return;}
    }
    const current=++generation,valid=()=>current===generation&&active();
    $('kbGo').disabled=$('kbSearch').disabled=true;$('kbCopy').hidden=true;
    rawAnswer='';answer.replaceChildren();sources.replaceChildren();status.textContent='正在进行语义检索与重排序…';
    try{
      const data=await knowledgeRequest({task:'ask',query,scope:$('kbScope').value,documentId:$('kbDocument').value,searchOnly,...params});
      if(!valid())return;
      rawAnswer=data.answer||'';
      if(rawAnswer){
        answer.textContent=rawAnswer;
        try{const html=await renderTutorMarkdown(rawAnswer);if(valid())answer.innerHTML=html;}catch{}
        if(!valid())return;
        $('kbCopy').hidden=false;
      }
      renderSources(data.sources||[]);
      const modelNames={advanced:'Qwen3.5-9B',vision:'OCR + 文本模型'};
      status.textContent=(data.sources?.length||0)+' 个来源'+(data.model?' · '+(modelNames[data.model]||data.model):'')+
        (data.strength?' · 强度 '+({light:'简洁',standard:'标准',deep:'深入'}[data.strength]||data.strength):'')+
        (data.citationWarning?' · '+data.citationWarning:'');
    }catch(e){if(valid())status.textContent=e.message;}
    finally{$('kbGo').disabled=$('kbSearch').disabled=false;}
  }
  $('kbGo').onclick=()=>run(false);
  $('kbSearch').onclick=()=>run(true);
  $('kbCopy').onclick=async()=>{try{await navigator.clipboard.writeText(rawAnswer);status.textContent='已复制原始答复';}catch{window.getSelection().selectAllChildren(answer);}};
  return open;
}
