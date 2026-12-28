import {aiQuota,aiUsageDetail,getToken} from './api.js';

let account=null,timer,resetTimer,requestVersion=0,latest=null,message='正在读取额度…',listening=false,detailsDialog=null,detailVersion=0,clockOffset=0;
const surfaces=new Set();
const periods=[['fiveHour','5 小时额度'],['weekly','每周额度']];
const number=value=>value===null?'不限':Number(value).toLocaleString('zh-CN');
const shortNumber=value=>{if(value===null||value===undefined)return '不限';const n=Math.max(0,Number(value)||0);if(n>=1e6){const v=n/1e6;return (Number.isInteger(v)?v:v.toFixed(1))+'M';}if(n>=1e3){const v=n/1e3;return (Number.isInteger(v)?v:v.toFixed(1))+'K';}return n.toLocaleString('zh-CN');};
function element(tag,text,className){
  const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(className)node.className=className;return node;
}
function validQuota(info){return info?.unlimited===true||periods.every(([key])=>info?.windows?.[key]);}
export function quotaWarning(window){
  const ratios=[[window.limitTokens,window.remainingTokens],[window.limitRequests,window.remainingRequests]].filter(([limit])=>limit>0).map(([limit,remaining])=>remaining/limit);
  const left=Math.min(1,...ratios);
  return left<=0?'exhausted':left<=.1?'critical':left<=.2?'low':'normal';
}
const warningLabels={exhausted:'已用完',critical:'即将用尽',low:'偏低'};
function quotaCard(key,label,window){
  const tone=quotaWarning(window),card=element('section',undefined,'ai-balance-card');card.dataset.period=key;card.dataset.tone=tone;
  const title=element('h3',label);if(tone!=='normal')title.append(element('span',tone==='low'?'额度偏低':warningLabels[tone],'ai-balance-warning-badge'));
  card.append(title);
  for(const [name,limit,remaining] of [['Token',window.limitTokens,window.remainingTokens],['调用次数',window.limitRequests,window.remainingRequests]]){
    const row=element('div',undefined,'ai-balance-row');const line=element('div');line.append(element('span',name+' 剩余'),element('strong',number(remaining)+(limit?' / '+number(limit):'')));row.append(line);
    if(limit){const bar=element('progress');bar.max=limit;bar.value=remaining;bar.setAttribute('aria-label',label+' '+name+' 剩余');row.append(bar);}card.append(row);
  }
  const reset=element('small',window.resetAt?'恢复时间 '+new Date(window.resetAt).toLocaleString('zh-CN',{hour12:false}):'额度已满 · 首次调用后开始计时');
  if(window.resetAt){reset.title=reset.textContent;const countdown=element('span',undefined,'ai-quota-countdown');countdown.dataset.resetAt=window.resetAt;reset.append(countdown);updateCountdown(countdown);}
  card.append(reset);
  return card;
}
function miniRow(key,label,window){
  const tone=quotaWarning(window);
  const ratios=[[window.limitTokens,window.remainingTokens],[window.limitRequests,window.remainingRequests]].filter(([limit])=>limit>0).map(([limit,remaining])=>Math.max(0,Math.min(1,remaining/limit)));
  const pct=Math.max(0,Math.min(100,Math.round(Math.min(1,...ratios)*100)));
  const row=element('button',undefined,'ai-mini-row');row.type='button';row.dataset.period=key;row.dataset.tone=tone;
  const ring=element('span',undefined,'ai-mini-ring');ring.style.setProperty('--p',String(pct));ring.setAttribute('aria-hidden','true');
  const main=element('span',undefined,'ai-mini-main');
  const top=element('span',undefined,'ai-mini-top');
  top.append(element('strong',label.replace(/额度$/,''),undefined),element('em',pct+'%','ai-mini-pct'));
  if(tone!=='normal')top.append(element('span',tone==='low'?'偏低':warningLabels[tone],'ai-mini-flag'));
  const sub=element('span',undefined,'ai-mini-sub');
  sub.textContent='Token '+shortNumber(window.remainingTokens)+' / '+shortNumber(window.limitTokens)+' · 调用 '+shortNumber(window.remainingRequests)+' / '+shortNumber(window.limitRequests);
  main.append(top,sub);
  const tip=label+'：Token 剩余 '+number(window.remainingTokens)+(window.limitTokens?' / '+number(window.limitTokens):'')+'，调用次数剩余 '+number(window.remainingRequests)+(window.limitRequests?' / '+number(window.limitRequests):'')+'；'+(window.resetAt?'恢复时间 '+new Date(window.resetAt).toLocaleString('zh-CN',{hour12:false}):'额度已满，首次调用后开始计时')+'。点击查看详细用量';
  row.title=tip;row.setAttribute('aria-label',tip);
  row.append(ring,main,element('span','›','ai-mini-chevron'));
  row.onclick=openDetails;
  return row;
}
function renderSurface(surface){
  const {content,section}=surface;
  const signature=JSON.stringify(latest?.windows||latest?.unlimited||message);if(surface.signature===signature)return;surface.signature=signature;
  content.replaceChildren();section.dataset.tone='normal';
  if(!validQuota(latest)){content.append(element('p',message,'ai-balance-message'));return;}
  if(latest.unlimited){content.append(element('div','不限额度 · 管理员账号','ai-balance-unlimited'));return;}
  if(section.classList.contains('ai-balance-mini')){
    const list=element('div',undefined,'ai-mini-list');
    list.append(...periods.map(([key,label])=>miniRow(key,label,latest.windows[key])));
    content.append(list);
    const warnings=periods.filter(([key])=>quotaWarning(latest.windows[key])!=='normal');
    if(warnings.length){const exhausted=warnings.some(([key])=>quotaWarning(latest.windows[key])==='exhausted');const critical=warnings.some(([key])=>quotaWarning(latest.windows[key])==='critical');section.dataset.tone=exhausted?'exhausted':critical?'critical':'low';}
    return;
  }
  const grid=element('div',undefined,'ai-balance-grid');grid.append(...periods.map(([key,label])=>quotaCard(key,label,latest.windows[key])));content.append(grid);
  const warnings=periods.filter(([key])=>quotaWarning(latest.windows[key])!=='normal');
  if(warnings.length){
    const exhausted=warnings.some(([key])=>quotaWarning(latest.windows[key])==='exhausted');
    const critical=warnings.some(([key])=>quotaWarning(latest.windows[key])==='critical');
    section.dataset.tone=exhausted?'exhausted':critical?'critical':'low';
    const warning=element('p',warnings.map(([key,label])=>label+warningLabels[quotaWarning(latest.windows[key])]).join('、')+'。'+(exhausted?'额度恢复后可继续调用。':'请留意剩余额度，合理安排后续调用。'),'ai-balance-notice');warning.setAttribute('role','alert');content.append(warning);
  }
}
function renderAll(){for(const surface of surfaces)renderSurface(surface);}
function isOpen(surface){return surface.container.isConnected&&(surface.container.tagName==='DIALOG'?surface.container.open:!surface.container.hidden)&&!surface.section.hidden;}
function hasOpenSurface(){return [...surfaces].some(isOpen);}
function scheduleReset(){
  clearTimeout(resetTimer);if(!latest?.windows)return;
  const next=Math.min(...Object.values(latest.windows).map(w=>w.resetAt).filter(at=>at>Date.now()));
  if(Number.isFinite(next))resetTimer=setTimeout(refreshBalance,Math.max(100,next-Date.now()+100));
}
/** Register a shared balance view in a feature modal, independent of model status. */
export function attachBalance(container,{full=false,section=null,anchor=null,before=false,mini=false}={}){
  if(!container)return null;
  const existing=[...surfaces].find(s=>s.container===container);if(existing)return existing.section;
  const panel=section||element('section');panel.className='ai-balance-surface'+(full?' ai-hub-balance':' ai-balance-compact')+(mini?' ai-balance-mini':'');panel.setAttribute('aria-label','AI 使用额度');
  const heading=element('div',undefined,'ai-balance-heading');heading.append(element('strong','AI 使用额度'));
  const actions=element('div',undefined,'ai-balance-heading-actions');
  const detail=element('button','详细用量','btn small');detail.type='button';detail.onclick=openDetails;
  const reload=element('button','刷新','btn small ai-balance-refresh');reload.type='button';reload.onclick=refreshBalance;actions.append(detail,reload);heading.append(actions);
  const content=element('div',undefined,'ai-balance-content');content.setAttribute('aria-live','polite');panel.replaceChildren(heading,content);
  if(!section){const reference=anchor||container.firstElementChild;if(reference){if(before)reference.before(panel);else reference.after(panel);}else container.append(panel);}
  const surface={container,section:panel,content,signature:null};surfaces.add(surface);renderSurface(surface);
  new MutationObserver(()=>{if(isOpen(surface)){renderSurface(surface);refreshBalance();}}).observe(container,{attributes:true,attributeFilter:[container.tagName==='DIALOG'?'open':'hidden']});
  return panel;
}
export async function refreshBalance(){
  if(!account||!getToken())return null;
  const version=++requestVersion,token=getToken();
  try{
    const info=await aiQuota();if(!validQuota(info))throw Error('额度数据无效');
    if(version===requestVersion&&token===getToken()){latest=info;clockOffset=(info.serverTime||Date.now())-Date.now();renderAll();scheduleReset();if(detailsDialog?.open)refreshDetails();}return info;
  }catch{
    if(version===requestVersion&&token===getToken()){latest=null;message='额度暂不可用，请点击刷新重试。';renderAll();}return null;
  }
}
export function mountBalance(user){
  account=user?.id;clearInterval(timer);clearTimeout(resetTimer);requestVersion++;latest=null;message=account?'正在读取额度…':'登录后可查看额度。';renderAll();
  if(!listening){listening=true;setInterval(()=>document.querySelectorAll('[data-reset-at]').forEach(updateCountdown),1000);document.addEventListener('ai-usage-change',refreshBalance);window.addEventListener('focus',()=>{if(hasOpenSurface())refreshBalance();});}
  if(!account&&detailsDialog?.open)detailsDialog.close();
  if(account){refreshBalance();timer=setInterval(()=>{if(hasOpenSurface())refreshBalance();},15000);}
}

function updateCountdown(node){
  const seconds=Math.max(0,Math.ceil((Number(node.dataset.resetAt)-Date.now()-clockOffset)/1000));
  const days=Math.floor(seconds/86400),hours=Math.floor(seconds%86400/3600),minutes=Math.floor(seconds%3600/60),secs=seconds%60;
  node.textContent=seconds?' · '+(days?days+' 天 ':'')+String(hours).padStart(2,'0')+':'+String(minutes).padStart(2,'0')+':'+String(secs).padStart(2,'0'):' · 正在恢复';
}
const TASK_NAMES={free:'自由对话',hint:'分级提示',debug:'报错诊断',cost:'复杂度分析',test:'边界用例',explain:'代码推演','code-review':'代码评审',review:'错因复习',quiz:'知识自测',learn:'概念讲解',complete:'代码补全',refactor:'代码重构',translate:'语言翻译',photo:'拍照识题',handwriting:'手写代码识别',screenshot:'错误截图分析',ocr:'文字识别',workspace:'AI 任务中心','knowledge:ask':'知识库问答','learning-path':'学习路径',mastery:'学习能力画像',speech:'语音转写',voice:'语音朗读',document:'文档理解',structure:'结构化整理','exam-summary':'考后学情报告','class-draft':'分层作业'};
const MODEL_NAMES={advanced:'Qwen3.5-9B','deepseek-coder-v2':'DeepSeek-Coder-V2-Lite-Instruct',ocr:'OCR',speech:'Whisper Large-v3-turbo','speech-turbo':'Whisper Large-v3-turbo',voice:'Piper Huayan',knowledge:'DKT',rag:'知识检索'};
function modelName(key){const text=String(key||'');if(text.startsWith('byok:'))return '个人 API · '+text.slice(5);if(text.startsWith('api:'))return text.slice(4).replace(/^([^:]+):/,'$1 · ');return MODEL_NAMES[text]||text;}
function taskName(key){const text=String(key||'');if(text.startsWith('p1:'))return TASK_NAMES[text.slice(3)]||'AI 学习工具';if(text.startsWith('prompt-test:'))return '提示词试跑';return TASK_NAMES[text]||text||'未记录';}
function table(headers,rows){const wrapper=element('div',undefined,'ai-usage-table-wrap'),table=element('table',undefined,'ai-usage-table');const head=element('thead'),tr=element('tr');for(const label of headers)tr.append(element('th',label));head.append(tr);table.append(head);const body=element('tbody');for(const row of rows){const line=element('tr');for(const cell of row)line.append(element('td',String(cell)));body.append(line);}table.append(body);wrapper.append(table);return wrapper;}
export function renderUsageDetail(host,detail){
  host.replaceChildren();if(!detail)return;
  if(detail.quota?.windows){const grid=element('div',undefined,'ai-balance-grid');grid.append(...periods.map(([key,label])=>quotaCard(key,label,detail.quota.windows[key])));host.append(grid);}
  else host.append(element('p','不限额度 · 管理员账号','ai-balance-unlimited'));
  const summary=element('section',undefined,'ai-usage-detail-section');summary.append(element('h3','最近 31 天用量'));
  const metrics=element('div',undefined,'ai-usage-detail-metrics');for(const [label,value] of [['调用次数',detail.totals.requests],['总 Token',detail.totals.tokens],['输入 Token',detail.totals.inputTokens],['输出 Token',detail.totals.outputTokens]]){const card=element('div');card.append(element('small',label),element('strong',number(value)));metrics.append(card);}summary.append(metrics);
  summary.append(element('small','Token 按文本估算。旧记录可能仅包含总量，额度重置不影响历史用量。'));host.append(summary);
  for(const [label,source,mapper] of [['按任务统计',detail.tasks,taskName],['按模型统计',detail.models,modelName]]){const rows=Object.entries(source||{}).sort((a,b)=>b[1].tokens-a[1].tokens);if(!rows.length)continue;const section=element('section',undefined,'ai-usage-detail-section');section.append(element('h3',label),table(['类型','次数','Token'],rows.map(([key,value])=>[mapper(key),number(value.requests),number(value.tokens)])));host.append(section);}
  const daily=element('section',undefined,'ai-usage-detail-section');daily.append(element('h3','每日用量'));if(detail.days.length)daily.append(table(['日期','调用次数','总 Token','输入','输出'],detail.days.map(row=>[row.date,number(row.requests),number(row.tokens),row.inputTokens===null?'—':number(row.inputTokens),row.outputTokens===null?'—':number(row.outputTokens)])));else daily.append(element('p','暂无使用记录'));host.append(daily);
  const recent=element('section',undefined,'ai-usage-detail-section');recent.append(element('h3','最近调用明细'));if(detail.recent.length)recent.append(table(['时间','任务','模型','输入','输出','总 Token'],detail.recent.map(row=>[new Date(row.at).toLocaleString('zh-CN',{hour12:false}),taskName(row.task),modelName(row.model)||'未记录',number(row.inputTokens),number(row.outputTokens),number(row.tokens)])));else recent.append(element('p','暂无逐笔调用记录'));host.append(recent);
}
async function refreshDetails(){if(!detailsDialog?.open)return;const version=++detailVersion,token=getToken();try{const result=await aiUsageDetail();if(version===detailVersion&&token===getToken()&&detailsDialog.open)renderUsageDetail(detailsDialog.querySelector('.ai-usage-detail-content'),result);}catch(error){if(version===detailVersion&&detailsDialog.open)detailsDialog.querySelector('.ai-usage-detail-content').textContent=error.message;}}
function openDetails(){
  if(!detailsDialog){detailsDialog=element('dialog',undefined,'tutor-panel ai-usage-detail-dialog');detailsDialog.setAttribute('aria-label','AI 详细用量');const head=element('div');head.append(element('strong','AI 用量与恢复时间'));const close=element('button','关闭','btn small');close.type='button';close.onclick=()=>detailsDialog.close();const refresh=element('button','刷新','btn small');refresh.type='button';refresh.onclick=refreshDetails;head.append(refresh,close);detailsDialog.append(head,element('div',undefined,'ai-usage-detail-content'));document.body.append(detailsDialog);}
  detailsDialog.showModal();detailsDialog.querySelector('.ai-usage-detail-content').textContent='正在读取详细用量…';refreshDetails();
}
