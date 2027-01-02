import {mountModes,displaySearch,citeSources} from './ai-modes.js';
import {traceControl,showTrace} from './ai-trace.js';
import {removeReasoning,upsertReasoning} from './ai-reasoning.js';
import {attachBalance} from './ai-balance.js';
import {mountAIWorkspace} from './ai-workspace.js';
import {installP0} from './p0.js';
import {mountP1} from './p1.js';
import {renderTutorMarkdown} from './tutor-markdown.js';
import {enhanceCodeBlocks} from './ai-code.js';
import {mountKnowledge} from './knowledge.js';
import {mountChat} from './conversation.js';
import {mountAIManagement} from './ai-management.js';
import {mountAIStudio} from './ai-studio.js';

export function mountTutor(teacher,allowed,getEditor,jump,getContext,startPaper){
  const $=id=>document.getElementById(id);
  const launch=document.createElement('button');
  launch.type='button';
  launch.id='openTutor';
  launch.className='btn small';
  launch.textContent=teacher?'AI 备课':'AI 助教';
  /*
   * 学生端挂在页头操作组末尾（「退出」已移入账号详情弹层）；
   * 管理后台仍以页头「退出」按钮为锚点（AI 备课入口插在它前面）。
   */
  const nav=document.querySelector('.practice-navigation');
  if(nav)nav.append(launch);
  else if($('logoutBtn'))$('logoutBtn').before(launch);
  else if($('studyBtn'))$('studyBtn').after(launch);
  else document.body.append(launch);
  const css=document.createElement('link');
  css.rel='stylesheet';
  css.href=new URL('../css/tutor.css',import.meta.url).href;
  document.head.append(css);
  const box=document.createElement('dialog');
  box.className='tutor-panel tutor-assistant';
  box.setAttribute('aria-labelledby','tutorTitle');
  box.innerHTML=`
    <header class="tp-head">
      <div class="tp-head-main">
        <span class="tp-mark" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 16l.9 2.1L22 19l-2.1.9L19 22l-.9-2.1L16 19l2.1-.9z"/></svg></span>
        <div class="tp-titles">
          <span class="tp-kicker">AI ASSISTANT</span>
          <strong id="tutorTitle">${teacher?'本地 AI 备课':'本地 AI 助教'}</strong>
          <small class="tp-sub">${teacher?'本地模型 · 教案生成、题面校对、分层作业与学情分析':'本地模型 · 分级提示、报错诊断、代码推演与错因复习'}</small>
        </div>
      </div>
      <div class="tp-head-actions">
        <button type="button" class="tp-close" id="tutorClose" aria-label="关闭" title="关闭（Esc）"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
      </div>
    </header>
    <section class="tp-body">
      <div class="tp-config">
        <label class="tp-field tp-field-task"><span class="tp-field-label">选择任务<em>决定回答方式</em></span><select class="filter-input" id="tutorTask"></select></label>
        <label class="tp-field"><span class="tp-field-label">回答模型<em>默认自动调度</em></span><select class="filter-input" id="tutorModel"><option value="auto">自动调度</option></select></label>
        <label class="tp-field"><span class="tp-field-label">回答强度<em id="tutorStrengthHint">默认 1200 Token</em></span><select class="filter-input" id="tutorStrength"><option value="light">简洁 · 只给要点</option><option value="standard" selected>标准 · 讲解与步骤</option><option value="deep">深入 · 原理与扩展</option></select></label>
        <label class="tp-field"><span class="tp-field-label">温度<em>0～1</em></span><input class="filter-input" id="tutorTemperature" type="number" min="0" max="1" step="0.05" inputmode="decimal" placeholder="默认"></label>
        <label class="tp-field"><span class="tp-field-label">思考强度</span><select id="tutorThinking" class="filter-input"><option value="">继承默认</option><option value="auto">自动</option><option value="off">关闭</option><option value="low">低</option><option value="medium">中</option><option value="high">高</option></select></label><label class="tp-field"><span class="tp-field-label">上下文长度</span><select id="tutorContext" class="filter-input"><option value="">自动</option><option value="4096">4K</option><option value="6144">6K</option><option value="8192">8K</option><option value="12288">12K</option><option value="16384">16K</option></select></label><label class="tp-field"><span class="tp-field-label">最大 Token<em>128～8192</em></span><input class="filter-input" id="tutorMaxTokens" type="number" min="128" max="8192" step="64" inputmode="numeric" placeholder="默认 1200"></label>
        <div class="tp-param-note"><strong>参数说明</strong><span>强度同时影响提示词与默认长度；模型、温度与最大 Token 仅作用于本次文本生成，图片识别使用固定视觉 / OCR 模型。</span></div>
      </div>
      <section class="tp-material" aria-label="参考材料与问题">
        <div class="tp-card-head">
          <div class="tp-card-title"><span class="tp-card-dot" aria-hidden="true"></span><strong id="tpMaterialTitle">参考材料与问题</strong></div>
          <span class="tp-hint" id="tpMaterialHint">仅发送框内内容至本地模型</span>
        </div>
        <div id="tutorTools" class="tp-chips" role="group" aria-label="快捷插入参考材料"></div>
        <label class="tp-input">
          <span class="tp-field-label">问题与参考材料<small id="tutorCount" class="tp-count">0 / 4000</small></span>
          <textarea rows="7" class="stdin" id="tutorText" maxlength="4000" placeholder="输入问题或选择上方材料。学情统计请先匿名化。"></textarea>
        </label>
        <p class="tp-footnote">联网搜索会自动提取当前问题的关键词。生成内容需核实。</p>
      </section>
      <section class="tp-result" aria-label="生成结果">
        <div class="tp-card-head">
          <div class="tp-card-title"><span class="tp-card-dot is-result" aria-hidden="true"></span><strong>生成结果</strong><small id="tutorUsedModel" role="status"></small></div>
          <div class="tp-result-actions"><button class="btn small" id="tutorCopy" type="button" hidden>复制答复</button>${teacher?'<button class="btn small" id="tutorVerifyCode" type="button" hidden>执行验证代码</button>':''}</div>
        </div>
        <section tabindex="0" id="tutorAnswer" role="status" aria-label="AI 生成内容"></section>
      </section>
    </section>
    <footer class="tp-foot">
      <div class="tp-foot-actions">
        <button class="btn primary tp-send" id="tutorSend" type="button"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/></svg><span>生成建议</span></button>
        <button class="btn small" id="tutorStop" type="button" hidden>停止</button>
      </div>
      <small class="tp-foot-note">生成内容请自行核对</small>
    </footer>`;
  document.body.append(box);attachBalance(box,{anchor:box.querySelector('.tp-head')});
  const modes=mountModes($('tutorText'),$('tutorThinking'));
  const updateTrace=traceControl($('tutorThinking'));
  let lastTrace;
  $('tutorThinking').closest('label').nextElementSibling.querySelector('select').onchange=()=>{
    if(lastTrace?.trace)showTrace(answer,{...lastTrace,trace:updateTrace()});
  };
  const input=$('tutorText'),answer=$('tutorAnswer'),send=$('tutorSend'),copy=$('tutorCopy');
  const count=$('tutorCount');
  const syncCount=()=>{if(count)count.textContent=`${input.value.length} / 4000`;};
  input.addEventListener('input',syncCount);
  $('tutorTools').addEventListener('click',()=>setTimeout(syncCount,0));
  const TUTOR_STRENGTHS={light:{label:'简洁',limit:700},standard:{label:'标准',limit:1200},deep:{label:'深入',limit:2000}};
  const syncTutorParams=()=>{
    const strength=$('tutorStrength')?.value||'standard';
    const info=TUTOR_STRENGTHS[strength]||TUTOR_STRENGTHS.standard;
    const hint=$('tutorStrengthHint');if(hint)hint.textContent=`默认 ${info.limit} Token`;
    const max=$('tutorMaxTokens');if(max)max.placeholder=`默认 ${info.limit}`;
  };
  function readTutorParams(){
    const imageMode=$('aiImages')&&!$('aiImages').hidden;
    if(imageMode)return {};
    const strength=$('tutorStrength')?.value||'standard';
    const params={strength:TUTOR_STRENGTHS[strength]?strength:'standard'};
    const model=$('tutorModel')?.value||'auto';
    if(model&&model!=='auto')params.model=model;
    const tempRaw=($('tutorTemperature')?.value||'').trim();
    if(tempRaw!==''){
      const temperature=Number(tempRaw);
      if(!Number.isFinite(temperature)||temperature<0||temperature>1)throw Error('温度需为 0～1 之间的数字');
      params.temperature=temperature;
    }
    const maxRaw=($('tutorMaxTokens')?.value||'').trim();
    if(maxRaw!==''){
      const maxTokens=Number(maxRaw);
      if(!Number.isFinite(maxTokens)||!Number.isInteger(maxTokens)||maxTokens<128||maxTokens>8192)throw Error('最大 Token 需为 128～8192 之间的整数');
      params.maxTokens=maxTokens;
    }
    if($('tutorContext').value)params.context=Number($('tutorContext').value);
    Object.assign(params,modes.read());
    params.trace=updateTrace();
    if($('tutorThinking').value)params.thinking=$('tutorThinking').value;
    return params;
  }
  syncTutorParams();
  const tasks={...(teacher?{lesson:'课堂教案',proof:'题面校对',draft:'原创命题',assignment:'分层作业',rubric:'评分细则',report:'学情分析'}:{}),
    hint:'分级提示',debug:'报错诊断',cost:'复杂度分析',test:'边界用例',explain:'代码推演','code-review':'AI 代码评审',review:'错因复习',quiz:'知识自测',learn:'概念讲解'};
  const teachingKeys=new Set(['lesson','proof','draft','assignment','rubric','report']);
  const groups={learning:document.createElement('optgroup'),teaching:document.createElement('optgroup')};
  groups.learning.label='编程与学习辅导';groups.teaching.label='教师备课与评测';
  for(const [key,name] of Object.entries(tasks))groups[teachingKeys.has(key)?'teaching':'learning'].append(new Option(name,key));
  for(const group of Object.values(groups))if(group.children.length)$('tutorTask').append(group);
  const sources=teacher?{'编辑中的题面':['editTitle','editDesc','editInputFormat','editOutputFormat','editSampleInput','editSampleOutput'],
    '全站提交趋势':['ovSubs','ovRate','ovTrendSum','ovTrendDelta'],'题库概况':['ovBank']}:
    {'当前题面':['qTitle','qDesc'],'代码':['source'],'运行记录':['stdin','stdout','stderr'],'笔记':['noteInput'],'练习统计':['qStats']};
  for(const [title,ids] of Object.entries({...sources,'清空':[]})){
    const b=document.createElement('button');
    b.className='btn small'+(ids.length?'':' tp-chip-clear');
    b.textContent=title;
    b.onclick=()=>{
      if(!ids.length){input.value=answer.textContent='';copy.hidden=true;return;}
      const text=ids.map(id=>$(id)?.value??$(id)?.textContent).filter(Boolean).join('\n').replace(/[\u200b-\u200d]/g,'');
      const next=[input.value,title+'\n'+text].filter(Boolean).join('\n');
      if(!text.trim()||next.length>4000){
        answer.textContent=text?'材料合计超过 4000 字，请手动粘贴关键部分。':'暂无可用材料';
        copy.hidden=true;
      }else input.value=next;
      input.focus();
    };
    $('tutorTools').append(b);
  }
  let version=0;
  let rawAnswer='';
  function sync(){
    launch.hidden=!allowed();
    if(launch.hidden&&box.open)box.close();
  }
  sync();
  const observer=new MutationObserver(sync);
  observer.observe(document.body,{attributes:true,attributeFilter:['class']});
  for(const id of ['userBadge','aiPractice','authGate','modeBadge']){
    if($(id))observer.observe($(id),{attributes:true});
  }
  launch.onclick=()=>{sync();if(!launch.hidden){box.showModal(); import('./api.js').then(m=>m.tutorStatus()).then(info=>{updateTrace(info.access);modes.update(info.access);}).catch(()=>{updateTrace(null);modes.update(null);});syncCount();syncTutorParams();setTimeout(syncCount,0);}};
  $('tutorClose').onclick=()=>box.close();
  box.onclose=()=>{displaySearch(answer,null);removeReasoning(answer);lastTrace=null;showTrace(answer,null);version++;input.value=answer.textContent='';$('tutorUsedModel').textContent='';copy.hidden=true;setTimeout(syncCount,0);};
  copy.onclick=async()=>{
    try{await navigator.clipboard.writeText(rawAnswer);copy.textContent='已复制';}
    catch{
      const field=document.createElement('textarea');
      field.value=rawAnswer;
      field.setAttribute('aria-label','原始答复');
      box.append(field);
      field.select();
      if(document.execCommand('copy')){field.remove();copy.textContent='已复制';}
      else field.addEventListener('blur',()=>field.remove(),{once:true});
    }
  };
  const run=installP0(teacher,box,allowed,getEditor);
  const openP1=mountP1(teacher,allowed,jump);
  const openWorkspace=mountAIWorkspace(teacher,allowed);
  const openKnowledge=mountKnowledge(teacher,allowed,jump);
  const openChat=mountChat(teacher,allowed);
  if(teacher)mountAIManagement();
  /* 唯一可见入口「AI 工作台」：全屏 ChatGPT 式多轮工作台，覆盖全部 AI 功能 */
  const studio=mountAIStudio({teacher,allowed,getEditor,jump,getContext,startPaper:typeof startPaper==='function'?startPaper:null});
  const hubButton=document.createElement('button');
  hubButton.id='openAIHub';hubButton.type='button';hubButton.className='btn small ai-hub-launch';hubButton.textContent='AI 工作台';
  launch.before(hubButton);
  for(const id of ['openTutor','openP1','openKnowledge','openAIChat'])$(id).classList.add('ai-internal-entry');
  if(teacher){const bench=$('openBenchmark');if(bench)bench.onclick=()=>studio.open({task:'benchmark'});}
  const hub=document.createElement('dialog');
  hub.className='tutor-panel ai-hub';
  hub.setAttribute('aria-labelledby','aiHubTitle');
  const roleLabel=teacher?'教师端':'学生端';
  hub.innerHTML=`<div class="ai-hub-shell">
    <header class="ai-hub-head">
      <div class="ai-hub-identity">
        <span class="ai-hub-mark" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 16l.9 2.1L22 19l-2.1.9L19 22l-.9-2.1L16 19l2.1-.9z"/></svg></span>
        <div class="ai-hub-titles">
          <span class="ai-hub-kicker">AI WORKBENCH</span>
          <strong id="aiHubTitle">AI 工作台</strong>
          <small id="aiHubSubtitle">${roleLabel} · ${teacher?'教学备课、命题分析与系统管理':'本地模型辅助编程学习与知识检索'}</small>
        </div>
      </div>
      <div class="ai-hub-head-right">
        <div id="aiHubStatus" class="ai-hub-status" role="status" aria-live="polite"><span class="ai-hub-status-chip">正在读取模型状态…</span></div>
        <button type="button" class="ai-hub-close" id="aiHubClose" aria-label="关闭 AI 工作台" title="关闭（Esc）"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
      </div>
    </header>
    <section id="aiHubBalance" class="ai-hub-balance" aria-label="AI 使用额度"><p>正在读取额度…</p></section>
    <div class="ai-hub-toolbar">
      <label class="ai-hub-search">
        <svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="11" cy="11" r="6"/><path d="M20 20l-4.2-4.2"/></svg>
        <input id="aiHubSearch" type="search" placeholder="搜索功能、场景或关键词，例如：拍照识题、多轮对话、查重" autocomplete="off" aria-label="搜索 AI 功能">
        <button type="button" id="aiHubClear" class="ai-hub-clear" aria-label="清空搜索" title="清空搜索" hidden><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
      </label>
      <span id="aiHubCount" class="ai-hub-count" role="status" aria-live="polite"></span>
    </div>
    <div id="aiHubFilters" class="ai-hub-filters" role="group" aria-label="按类别筛选功能"></div>
    <div class="ai-hub-body">
      <div class="ai-hub-empty" id="aiHubEmpty" hidden>
        <span class="ai-hub-empty-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6"/><path d="M20 20l-4.2-4.2M8.5 11h5"/></svg></span>
        <strong>没有找到匹配的 AI 功能</strong>
        <small>试试更短的关键词，或切换到其他分类。</small>
        <button class="btn small" id="aiHubReset" type="button">显示全部功能</button>
      </div>
      <div class="ai-hub-grid" id="aiHubGrid"></div>
    </div>
    <footer class="ai-hub-foot">
      <span class="ai-hub-keys"><kbd>↑</kbd><kbd>↓</kbd> 选择 <kbd>Enter</kbd> 打开 <kbd>Esc</kbd> 关闭</span>
      <span class="ai-hub-foot-note">本地模型运行 · 生成内容仅供参考</span>
    </footer>
  </div>`;
  document.body.append(hub);attachBalance(hub,{full:true,section:$('aiHubBalance')});

  const HUB_ICONS={
    tutor:'<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 16l.9 2.1L22 19l-2.1.9L19 22l-.9-2.1L16 19l2.1-.9z"/>',
    chat:'<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/>',
    code:'<path d="M8 8l-4 4 4 4M16 8l4 4-4 4M13.5 6l-3 12"/>',
    vision:'<path d="M3 8h4l2-3h6l2 3h4v11H3z"/><circle cx="12" cy="13" r="3"/>',
    knowledge:'<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5z"/><path d="M4 5.5v16M8 7h8M8 11h6"/>',
    practice:'<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.2-4.2"/>',
    learning:'<path d="M3 12h4l3-7 4 14 3-7h4"/>',
    author:'<path d="M4 20h4l11-11-4-4L4 16z"/><path d="M13 5l4 4"/>',
    monitor:'<rect x="7" y="7" width="10" height="10" rx="2"/><path d="M9 3v4M15 3v4M9 17v4M15 17v4M3 9h4M3 15h4M17 9h4M17 15h4"/>',
  };
  const hubGroups=teacher?[
    {id:'teach',label:'教学与命题',tools:[
      {id:'tutor',title:'AI 备课',desc:'分级提示、题面校对、教案、分层作业与评分细则',tags:['教学任务'],tone:'brand',keywords:'备课 教案 题面 校对 提示 作业 评分 细则 学情',action:()=>launch.click()},
      {id:'author',title:'命题与验收',desc:'生成参考解、测试点与错误解，辅助原创命题与验收',tags:['出题辅助'],tone:'amber',keywords:'命题 原创 验收 参考解 测试点 错误解 生成 草稿',action:()=>{location.hash='edit';}},
      {id:'vision',title:'视觉识别',desc:'拍照识题、手写代码转录与截图报错分析',tags:['多模态'],tone:'violet',keywords:'拍照 图片 识别 OCR 手写 截图 报错 视觉',action:()=>{launch.click();$('tutorTask').value='photo';$('tutorTask').dispatchEvent(new Event('change'));}},
    ]},
    {id:'search',label:'对话与检索',tools:[
      {id:'chat',title:'AI 多轮对话',desc:'历史会话、引用消息、重新生成、模型与参数选择',tags:['流式生成'],tone:'cyan',keywords:'对话 聊天 历史 引用 重新生成 模型 参数 温度 提示词',action:()=>openChat()},
      {id:'workspace',title:'AI 任务中心',desc:'多模型协作、文档理解、结构化输出与学习记忆',tags:['异步任务'],tone:'teal',keywords:'任务 协作 文档 记忆 结构化 基准',action:()=>openWorkspace()},
      {id:'knowledge',title:'知识库与 RAG',desc:'导入资料、检索来源、基于本地资料引用问答',tags:['RAG'],tone:'teal',keywords:'知识库 资料 检索 引用 RAG 文档 上传 问答',action:()=>openKnowledge()},
    ]},
    {id:'system',label:'效率与系统',tools:[
      {id:'learning',title:'教学工具',desc:'知识追踪、语音转写、题目朗读与文档解析',tags:['掌握度 · 语音'],tone:'green',keywords:'教学工具 知识追踪 DKT 语音 转写 朗读 文档 解析 掌握度',action:()=>openP1('document')},
      {id:'monitor',title:'模型管理',desc:'查看模型状态、调度参数、提示词工作台与用量',tags:['系统配置'],tone:'brand',keywords:'模型 管理 参数 资源 目录 调度 提示词 用量 预热 释放',action:()=>{location.hash='system';}},
    ]},
  ]:[
    {id:'learn',label:'学习辅导',tools:[
      {id:'tutor',title:'AI 助教',desc:'分级提示、报错诊断、复杂度分析、边界用例与代码推演',tags:['带题面分析'],tone:'brand',keywords:'助教 提示 报错 诊断 复杂度 边界 用例 推演 讲解 自测 错因 复习 概念',action:()=>launch.click()},
      {id:'code',title:'编程助手',desc:'代码补全、选区重构、跨语言翻译与 AI 代码评审',tags:['补全 · 重构'],tone:'amber',keywords:'代码 补全 重构 翻译 跨语言 编程 选区 语言 评审 审查',action:()=>{launch.click();$('tutorTask').value='complete';$('tutorTask').dispatchEvent(new Event('change'));}},
      {id:'vision',title:'视觉识别',desc:'拍照识题、手写代码转录与截图报错分析',tags:['多模态'],tone:'violet',keywords:'拍照 识题 图片 OCR 手写 代码 截图 报错 识别 视觉',action:()=>{launch.click();$('tutorTask').value='photo';$('tutorTask').dispatchEvent(new Event('change'));}},
    ]},
    {id:'search',label:'对话与检索',tools:[
      {id:'chat',title:'AI 多轮对话',desc:'历史会话、引用消息、重新生成，支持图片、语音与知识库',tags:['流式 · 多轮'],tone:'cyan',keywords:'对话 聊天 历史 引用 重新生成 图片 语音 朗读 知识库 模型 参数',action:()=>openChat()},
      {id:'workspace',title:'AI 任务中心',desc:'多模型协作、文档理解、结构化输出与学习记忆',tags:['异步任务'],tone:'teal',keywords:'任务 协作 文档 记忆 结构化 基准',action:()=>openWorkspace()},
      {id:'knowledge',title:'知识库与 RAG',desc:'导入资料、检索来源、基于预置或个人资料引用问答',tags:['本地资料'],tone:'teal',keywords:'知识库 资料 检索 引用 RAG 文档 上传 问答 搜索',action:()=>openKnowledge()},
      {id:'practice',title:'智能找题 · 相似练习',desc:'用自然语言描述想练的内容，按语义搜索题目与进阶题',tags:['语义搜题'],tone:'green',keywords:'找题 搜题 语义 相似题 进阶 推荐 练习 组卷 编程题',action:()=>{$('aiPractice').showModal();$('aiQuery').focus();}},
    ]},
    {id:'tools',label:'学习工具',tools:[
      {id:'learning',title:'学习画像与路径',desc:'能力画像、知识图谱、个性化学习路径与训练推荐',tags:['知识追踪 · 路径'],tone:'orange',keywords:'学习工具 知识追踪 掌握度 DKT 知识图谱 能力画像 学习路径 语音 转写 朗读 文档 解析',action:()=>openP1('mastery')},
    ]},
  ];
  const hubGrid=$('aiHubGrid');
  let hubGroup='all';
  for(const group of hubGroups){
    const section=document.createElement('section');
    section.className='ai-hub-group';
    section.dataset.group=group.id;
    const head=document.createElement('div');
    head.className='ai-hub-group-head';
    const title=document.createElement('h3');title.textContent=group.label;
    const count=document.createElement('span');count.textContent=`${group.tools.length} 项`;
    head.append(title,count);
    const cards=document.createElement('div');cards.className='ai-hub-group-grid';
    for(const tool of group.tools){
      const button=document.createElement('button');
      button.type='button';button.className='ai-tool-card';
      button.dataset.tool=tool.id;button.dataset.group=group.id;button.dataset.tone=tool.tone||'brand';
      button.dataset.keywords=`${group.label} ${tool.title} ${tool.desc} ${(tool.tags||[]).join(' ')} ${tool.keywords||''}`;
      button.innerHTML=`<span class="ai-tool-icon" aria-hidden="true"><svg viewBox="0 0 24 24">${HUB_ICONS[tool.id]||HUB_ICONS.tutor}</svg></span>
        <span class="ai-tool-body">
          <strong>${tool.title}</strong>
          <small>${tool.desc}</small>
          <span class="ai-tool-tags">${(tool.tags||[]).map(tag=>`<span>${tag}</span>`).join('')}</span>
        </span>
        <span class="ai-tool-arrow" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg></span>`;
      button.onclick=()=>{if(allowed()){hub.close();tool.action();}};
      cards.append(button);
    }
    section.append(head,cards);hubGrid.append(section);
  }
  const hubFilters=$('aiHubFilters');
  const filterItems=[{id:'all',label:'全部功能',count:hubGroups.reduce((sum,group)=>sum+group.tools.length,0)},...hubGroups.map(group=>({id:group.id,label:group.label,count:group.tools.length}))];
  for(const item of filterItems){
    const button=document.createElement('button');
    button.type='button';button.className='ai-hub-filter';button.dataset.groupFilter=item.id;
    button.setAttribute('aria-pressed','false');
    button.innerHTML=`${item.label}<span>${item.count}</span>`;
    button.onclick=()=>{hubGroup=item.id;applyHubFilter();};
    hubFilters.append(button);
  }
  function visibleHubCards(){return [...hubGrid.querySelectorAll('.ai-tool-card')].filter(card=>!card.hidden);}
  function applyHubFilter(){
    const query=($('aiHubSearch').value||'').trim().toLowerCase();
    if($('aiHubClear'))$('aiHubClear').hidden=!query;
    let visibleTotal=0;
    for(const section of hubGrid.querySelectorAll('.ai-hub-group')){
      let count=0;
      for(const card of section.querySelectorAll('.ai-tool-card')){
        const inGroup=hubGroup==='all'||card.dataset.group===hubGroup;
        const haystack=(card.dataset.keywords||'').toLowerCase();
        const match=inGroup&&(!query||haystack.includes(query));
        card.hidden=!match;if(match)count++;
      }
      section.hidden=count===0;
      const badge=section.querySelector('.ai-hub-group-head span');
      if(badge)badge.textContent=`${count} 项`;
      visibleTotal+=count;
    }
    for(const button of hubFilters.querySelectorAll('.ai-hub-filter')){
      button.setAttribute('aria-pressed',String(button.dataset.groupFilter===hubGroup));
    }
    const total=hubGrid.querySelectorAll('.ai-tool-card').length;
    $('aiHubCount').textContent=query||hubGroup!=='all'?`找到 ${visibleTotal} / ${total} 项`:`共 ${total} 项功能`;
    $('aiHubEmpty').hidden=visibleTotal>0;
    hubGrid.hidden=visibleTotal===0;
  }
  function focusHubCard(step){
    const cards=visibleHubCards();if(!cards.length)return;
    const current=cards.indexOf(document.activeElement);
    const next=current<0?(step>0?0:cards.length-1):(current+step+cards.length)%cards.length;
    cards[next].focus();
  }
  function renderHubStatus(status){
    const box=$('aiHubStatus');if(!box)return;box.replaceChildren();
    const active=status?.active;
    const modelLabel=status?.catalog?.find(item=>item.id===active)?.label||(active==='vision'?'OCR + 文本模型':active?String(active):'待命');
    const queue=Object.values(status?.queue||{}).reduce((a,b)=>a+b,0);
    const chips=[
      ['本地运行','就绪','ok'],
      ['驻留模型',modelLabel,active?'':'muted'],
      ['排队',`${queue} 项`,''],
    ];
    for(const [label,value,tone] of chips){
      const chip=document.createElement('span');chip.className='ai-hub-status-chip'+(tone?' is-'+tone:'');
      const em=document.createElement('em');em.textContent=label;
      const b=document.createElement('b');b.textContent=value;
      chip.append(em,b);box.append(chip);
    }
    box.setAttribute('aria-label',`本地模型就绪，当前驻留 ${modelLabel}，排队 ${queue} 项`);
  }
  async function showHub(){
    if(!allowed()||launch.hidden)return;
    hub.showModal();
    hubGroup='all';
    $('aiHubSearch').value='';
    $('aiHubStatus').innerHTML='<span class="ai-hub-status-chip">正在读取模型状态…</span>';
    applyHubFilter();
    requestAnimationFrame(()=>$('aiHubSearch')?.focus());
    try{
      const status=await (await import('./api.js')).tutorStatus();
      if(hub.open)renderHubStatus(status);
    }catch{
      if(hub.open)$('aiHubStatus').innerHTML='<span class="ai-hub-status-chip is-muted">模型状态暂不可用</span>';
    }
  }
  hubButton.onclick=()=>{sync();if(!launch.hidden&&allowed())studio.open();};
  $('aiHubClose').onclick=()=>hub.close();
  $('aiHubSearch').oninput=applyHubFilter;
  $('aiHubSearch').addEventListener('keydown',event=>{
    if(event.key==='ArrowDown'){event.preventDefault();event.stopPropagation();focusHubCard(1);}
    else if(event.key==='ArrowUp'){event.preventDefault();event.stopPropagation();focusHubCard(-1);}
    else if(event.key==='Enter'){const cards=visibleHubCards();if(cards.length){event.preventDefault();event.stopPropagation();cards[0].click();}}
  });
  $('aiHubClear').onclick=()=>{$('aiHubSearch').value='';applyHubFilter();$('aiHubSearch').focus();};
  $('aiHubReset').onclick=()=>{$('aiHubSearch').value='';hubGroup='all';applyHubFilter();$('aiHubSearch').focus();};
  hub.addEventListener('keydown',event=>{
    if(event.key==='Escape'){event.preventDefault();hub.close();return;}
    const cards=visibleHubCards();
    const index=cards.indexOf(document.activeElement);
    if(index>=0&&['ArrowDown','ArrowUp','ArrowLeft','ArrowRight','Home','End'].includes(event.key)){
      event.preventDefault();
      const next=event.key==='Home'?0:event.key==='End'?cards.length-1:(index+(event.key==='ArrowDown'||event.key==='ArrowRight'?1:-1)+cards.length)%cards.length;
      cards[next].focus();
    }else if(event.key==='/'&&!/^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName||'')){
      event.preventDefault();$('aiHubSearch').focus();
    }
  });
  hub.addEventListener('click',event=>{
    if(event.target!==hub)return;
    const rect=hub.getBoundingClientRect();
    if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)hub.close();
  });
  function syncHub(){hubButton.hidden=launch.hidden;if(launch.hidden){if(hub.open)hub.close();if(studio)studio.close();if($('aiPractice')?.open)$('aiPractice').close();}}
  syncHub();new MutationObserver(syncHub).observe(launch,{attributes:true,attributeFilter:['hidden']});
  for(const panel of document.querySelectorAll('.tutor-panel:not(.ai-hub)')){
    const back=document.createElement('button');back.type='button';back.className='btn small ai-workbench-back';back.textContent='返回工作台';
    back.onclick=()=>{panel.close();showHub();};
    const host=panel.firstElementChild;
    const closeBtn=panel.querySelector('button[id$="Close"]')||host?.querySelector('button');
    if(closeBtn)closeBtn.before(back);else host?.append(back);
  }
  const knowledgeButton=document.createElement('button');
  knowledgeButton.type='button';
  knowledgeButton.className='btn small tp-chip-knowledge';
  knowledgeButton.textContent='结合知识库';
  knowledgeButton.onclick=()=>{
    if(!allowed())return;
    const material=input.value;
    box.close();
    openKnowledge(material);
  };
  $('tutorTools').append(knowledgeButton);
  const listen=document.createElement('button');
  listen.type='button';
  listen.className='btn small';
  listen.textContent='朗读答复';
  listen.hidden=true;
  copy.after(listen);
  new MutationObserver(()=>{listen.hidden=copy.hidden;}).observe(copy,{attributes:true,attributeFilter:['hidden']});
  listen.onclick=()=>{
    if(!allowed()||copy.hidden)return;
    const text=rawAnswer;
    box.close();
    openP1('voice',text);
  };
  $('tutorTask').addEventListener('change',()=>{version++;setTimeout(syncCount,0);});
  $('tutorStrength').addEventListener('change',syncTutorParams);
  let abortController=null;
  $('tutorStop').onclick=()=>{if(abortController)abortController.abort();};
  send.onclick=async()=>{
    if(!allowed()||($('aiImages').hidden&&!input.value.trim())){input.focus();return;}
    if(send.disabled)return;
    let params;
    try{params=readTutorParams();}catch(error){
      const warn=$('tutorUsedModel');if(warn)warn.textContent='';
      $('tutorCopy').hidden=true;
      answer.setAttribute('aria-busy','false');
      answer.classList.remove('tutor-rich');
      answer.textContent=error.message;
      rawAnswer='';
      return;
    }
    const current=++version;
    const mode=$('tutorTask').value;
    copy.hidden=true;
    if($('tutorVerifyCode'))$('tutorVerifyCode').hidden=true;
    send.disabled=true;
    $('tutorStop').hidden=false;
    const controller=new AbortController();
    abortController=controller;
    let streamed='',reasoningText='',reasoningStart=0,reasoningEnd=0;
    answer.setAttribute('aria-busy','true');
    answer.classList.remove('tutor-rich');
    $('tutorUsedModel').textContent='';
    rawAnswer='';
    lastTrace=null;displaySearch(answer,null);removeReasoning(answer);showTrace(answer,null);
    answer.textContent='正在本地生成，首次加载模型需要一些时间…';
    try{
      const response=await run(mode,input.value,{stream:$('aiImages').hidden,strength:params.strength,model:params.model,temperature:params.temperature,maxTokens:params.maxTokens,context:params.context,thinking:params.thinking,trace:params.trace,deep:params.deep,search:params.search,onProgress:event=>{if(current===version){answer.textContent=event.label;if(event.search)displaySearch(answer,event);}},signal:controller.signal,onReasoning:chunk=>{if(current!==version||!chunk)return;if(!reasoningStart)reasoningStart=Date.now();reasoningText+=chunk;upsertReasoning(answer,{text:reasoningText,ms:0,streaming:true,hasAnswer:!!streamed});},onDelta:chunk=>{if(current===version&&reasoningText&&!reasoningEnd){reasoningEnd=Date.now();upsertReasoning(answer,{text:reasoningText,ms:reasoningEnd-reasoningStart,streaming:true,hasAnswer:true});}streamed+=chunk;if(current===version&&allowed())answer.textContent=streamed;}});
      if(!response||current!==version||!allowed())return;
      rawAnswer=String(response.answer??'');
      if(teacher&&$('tutorVerifyCode')){
        const match=rawAnswer.match(/```(python|py|cpp|c\+\+|c)\s*\n([\s\S]*?)```/i);
        let code=match?.[2]||'',language=({py:'python','c++':'cpp'})[match?.[1]?.toLowerCase()]||match?.[1]?.toLowerCase();
        if(mode==='generate'){try{const pack=JSON.parse(rawAnswer);if(typeof pack.reference==='string'){code=pack.reference;language='python';}}catch{}}
        const verify=$('tutorVerifyCode');verify.hidden=!code||!['python','c','cpp'].includes(language);
        verify.onclick=()=>{box.close();document.dispatchEvent(new CustomEvent('judge-lab:verify',{detail:{code,language}}));};
      }
      const modelNames={advanced:'Qwen3.5-9B',ocr:'PP-OCRv6'};
      const detail=[];
      if(response.model)detail.push('实际模型 · '+(modelNames[response.model]||response.model));
      if(params.strength&&TUTOR_STRENGTHS[params.strength])detail.push('强度 '+TUTOR_STRENGTHS[params.strength].label);
      if(Number.isFinite(params.temperature))detail.push('温度 '+params.temperature);
      if(response.thinking){const t=response.thinking;detail.push('思考 '+({off:'关闭',low:'低',medium:'中',high:'高'}[t.level]||'自动')+(t.native&&t.enabled?' · 预算 '+t.budget:t.guide?' · 指令引导':''));}
      if(Number.isFinite(response.context))detail.push('上下文 '+response.context/1024+'K');
      if(Number.isFinite(params.maxTokens))detail.push('最大 Token '+params.maxTokens);
      $('tutorUsedModel').textContent=detail.join(' · ');
      answer.textContent=rawAnswer;displaySearch(answer,response.search);const finalReasoning=reasoningText||response.reasoning||'';if(finalReasoning)upsertReasoning(answer,{text:finalReasoning,ms:response.reasoningMs??(reasoningEnd&&reasoningStart?reasoningEnd-reasoningStart:0),streaming:false,hasAnswer:true});lastTrace=response;showTrace(answer,{...response,trace:response.trace && updateTrace()});
      const plain=['complete','refactor','translate','generate','batch','mark','ocr','handwriting'].includes(mode);
      if(!plain){
        try{
          const html=await renderTutorMarkdown(rawAnswer);
          if(current!==version||!allowed())return;
          answer.innerHTML=html;
          if(response.search)citeSources(answer,response.search.sources);
          answer.classList.add('tutor-rich');
          enhanceCodeBlocks(answer);
        }catch(error){console.warn('AI Markdown rendering failed',error);}
      }
      if(current!==version||!allowed())return;
      copy.hidden=false;
      copy.textContent='复制答复';
      answer.focus();
    }catch(e){
      if(current!==version||!allowed())return;
      if((e?.name==='AbortError'||controller.signal.aborted)&&streamed){
        rawAnswer=streamed;
        /* 停止生成同样要结束思考块，否则会一直停在「正在深度思考…」的脉动状态 */
        if(reasoningText)upsertReasoning(answer,{text:reasoningText,ms:reasoningEnd&&reasoningStart?reasoningEnd-reasoningStart:0,streaming:false,hasAnswer:true});
        answer.textContent=streamed;copy.hidden=false;copy.textContent='复制答复';
      }
      else answer.textContent=e.message;
    }
    finally{send.disabled=false;answer.setAttribute('aria-busy','false');$('tutorStop').hidden=true;if(abortController===controller)abortController=null;}
  };
}
