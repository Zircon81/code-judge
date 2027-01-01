export function mountModes(input, thinking) {
  const panel=document.createElement('div');
  panel.className='ai-modes';
  panel.innerHTML='<button type="button" aria-pressed="false" data-deep>深度思考</button>'+
    '<button type="button" aria-pressed="false" data-search>智能搜索</button>'+
    '<div hidden data-scope><select aria-label="检索范围"><option value="local">本地知识库</option></select>'+
    '<select aria-label="检索深度" data-depth hidden><option value="">标准检索</option><option value="deep">深入检索 · 多角度验证</option></select>'+
    '<small hidden>自动提取关键词并发送至公开搜索引擎，整合网页、官方文档、视频/图片/音频等来源并交叉核对；请勿输入敏感信息。</small></div>';
  const wrap=input.closest('.studio-input-wrap');
  if(wrap)wrap.before(panel);
  else input.closest('label').after(panel);
  const deep=panel.querySelector('[data-deep]'),search=panel.querySelector('[data-search]');
  const scope=panel.querySelector('[data-scope]'),select=scope.querySelector('select'),depth=scope.querySelector('[data-depth]');
  search.title='智能搜索：整合本地知识库与公开网页，自动提取关键词、多来源交叉核对；请勿输入敏感信息';
  select.title='检索范围';
  depth.title='检索深度：深入检索会进行多轮查询与多角度验证';
  const active=button=>button.getAttribute('aria-pressed')==='true';
  const set=(button,on)=>button.setAttribute('aria-pressed',String(on));
  const sync=()=>{
    set(deep,thinking.value==='high'&&!deep.hidden&&!deep.disabled);
    scope.hidden=!active(search);
    const web=select.value==='web';
    depth.hidden=!web;
    scope.querySelector('small').hidden=!web;
    panel.hidden=deep.hidden&&search.hidden;

  };
  deep.onclick=()=>{
    set(deep,!active(deep));
    thinking.value=active(deep)?'high':'off';
  };
  thinking.addEventListener('change',()=>set(deep,thinking.value==='high'));
  search.onclick=()=>{set(search,!active(search));sync();};
  select.onchange=sync;

  const update=access=>{
    deep.hidden=thinking.closest('label').hidden=!access?.allowDeep;
    thinking.closest('label').style.display=deep.hidden?'none':'';
    search.hidden=!access?.allowSearch;
    if(wrap&&access){
      for(const button of [deep,search]){
        button.disabled=button.hidden;
        button.dataset.locked=String(button.disabled);
        button.title=button.disabled?'管理员尚未开放此功能':'';
        button.hidden=false;
      }
    }
    if(deep.hidden||deep.disabled){thinking.value='';set(deep,false);}
    if(search.hidden||search.disabled)set(search,false);
    if(access?.allowWeb&&select.length===1)select.add(new Option('知识库 + 联网','web'));
    if(!access?.allowWeb&&select.length>1)select.remove(1);
    sync();
  };
  update(null);
  return {update,read(){
    set(deep,thinking.value==='high');
    const result={};
    if(!deep.hidden&&!deep.disabled&&active(deep))result.deep=true;
    if(!search.hidden&&!search.disabled&&active(search)){
      result.search=select.value;
      if(select.value==='web'&&depth.value)result.searchDepth=depth.value;
    }
    return result;
  }};
}

export function displaySearch(content, result, options = {}) {
  const previous=content.parentElement?.querySelector('.ai-search-result');
  if(previous)previous.remove();
  if(!result?.label)return;
  const panel=document.createElement('details');
  panel.className='ai-search-result';
  const title=document.createElement('summary');
  const events=result.events||[];
  const web=events.some(event=>event.stage==='query')||result.sources?.some(source=>source.url);
  title.textContent=(web?'联网搜索':'知识库检索')+' · '+result.label;
  panel.append(title);
  // 检索进行中展开显示轨迹；检索完成或历史回放时默认折叠，只保留摘要行。
  const live = options.open ?? (!!result.stage && result.stage !== 'done');
  panel.open = live ? (previous?.open ?? true) : false;
  const sources=result.sources||[];
  const timeline=document.createElement('ol');
  timeline.className='ai-activity';
  for(const event of events){
    if(event.stage==='done')continue;
    const row=document.createElement('li');
    row.dataset.stage=event.stage;
    if(event.tool)row.dataset.tool=event.tool;
    row.textContent=event.label;
    if(event.page&&/^https:\/\//i.test(event.page)){
      const link=document.createElement('a');
      link.href=event.page;
      link.target='_blank';
      link.rel='noopener noreferrer';
      link.textContent=(sources.find(source=>source.url===event.page)?.title||new URL(event.page).hostname)+' ↗';
      row.append(' ',link);
    }
    timeline.append(row);
  }
  if(timeline.childElementCount)panel.append(timeline);
  const refs=document.createElement('details');
  refs.className='ai-search-sources';
  const label=document.createElement('summary');
  label.textContent='查看来源 · '+sources.length+' 条';
  refs.append(label);
  refs.open=previous?.querySelector('.ai-search-sources')?.open??false;
  if(sources.length)panel.append(refs);
  const mediaLabel={video:'视频',image:'图片',audio:'音频'};
  const trustLabel={official:'官方文档',authoritative:'权威资料',community:'技术社区',knowledge:'平台知识库',general:'一般网页'};
  for(const source of result.sources||[]){
    const row=document.createElement('p');
    const link=document.createElement(String(source.url||'').startsWith('https://')?'a':'strong');
    const tags=[];
    if(source.mediaType&&mediaLabel[source.mediaType])tags.push(mediaLabel[source.mediaType]);
    if(source.trust&&trustLabel[source.trust])tags.push(trustLabel[source.trust]);
    if(source.publishedAt)tags.push(source.publishedAt);
    link.textContent=(source.number?'['+source.number+'] ':'')+source.title+' · '+source.kind+(tags.length?' · '+tags.join(' · '):'');
    if(link.tagName==='A'){
      link.href=source.url;
      link.target='_blank';
      link.rel='noopener noreferrer';
    }
    row.append(link,document.createElement('br'),document.createTextNode(source.snippet||source.text||source.part||''));
    if(source.mediaUrl&&String(source.mediaUrl).startsWith('https://')){
      const mediaLink=document.createElement('a');
      mediaLink.href=source.mediaUrl;
      mediaLink.target='_blank';
      mediaLink.rel='noopener noreferrer';
      mediaLink.textContent=(mediaLabel[source.mediaType]||'媒体')+'直达 ↗';
      row.append(document.createElement('br'),mediaLink);
    }
    refs.append(row);
  }
  const trace=content.previousElementSibling;
  if(trace?.matches('.ai-trace'))trace.before(panel);
  else content.before(panel);
}

export function citeSources(content,sources){
  if(!sources?.length)return;
  const walker=document.createTreeWalker(content,NodeFilter.SHOW_TEXT);
  const nodes=[];
  while(walker.nextNode()){
    const node=walker.currentNode;
    if(!node.parentElement.closest('a,code,pre,.katex,.ai-code,.cm-editor')&&/\[\d+\]/.test(node.data))nodes.push(node);
  }
  for(const node of nodes){
    const fragment=document.createDocumentFragment();
    for(const part of node.data.split(/(\[\d+\])/g)){
      const source=sources.find(s=>s.number===Number(part.slice(1,-1)));
      if(!source||!/^\[\d+\]$/.test(part)){fragment.append(part);continue;}
      const link=document.createElement(/^https:\/\//i.test(source.url)?'a':'button');
      link.className='ai-citation';
      link.title=source.title;
      link.textContent=part;
      if(link.tagName==='A'){link.href=source.url;link.target='_blank';link.rel='noopener noreferrer';}
      else {
        link.type='button';
        link.onclick=()=>{
          const details=content.parentElement.querySelector('.ai-search-result');
          if(details){details.open=true;const refs=details.querySelector('.ai-search-sources');if(refs)refs.open=true;details.scrollIntoView({block:'nearest'});}
        };
      }
      fragment.append(link);
    }
    node.replaceWith(fragment);
  }
}
