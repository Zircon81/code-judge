import {semanticQuestions,adminQuestions} from './api.js';
import {questionCode} from './question-codes.js';
export function selectExamPaper(candidates,count,target=0,policy='coverage'){
 const pool=[...new Map(candidates.map(q=>[q.id,q])).values()],wanted=Math.min(count,pool.length);
 const rank=items=>{const coverage=new Set(items.map(q=>q.topic)).size;return (policy==='coverage'?coverage*10000:0)+items.reduce((sum,q)=>sum+Number(q.similarity||0),0);};
 if(!target){
  const ranked=[...pool].sort((a,b)=>Number(b.similarity||0)-Number(a.similarity||0)),selected=[],topics=new Set();
  if(policy==='coverage')for(const q of ranked)if(selected.length<wanted&&!topics.has(q.topic)){selected.push(q);topics.add(q.topic);}
  for(const q of ranked)if(selected.length<wanted&&!selected.includes(q))selected.push(q);
  return selected;
 }
 const layers=Array.from({length:wanted+1},()=>new Map());layers[0].set(0,[]);
 for(const question of pool){
  const score=Math.max(0,Math.round(Number(question.score)||0));
  for(let size=wanted;size>0;size--)for(const [total,items] of layers[size-1]){
    const next=[...items,question],sum=total+score,old=layers[size].get(sum);
    if(!old||rank(next)>rank(old))layers[size].set(sum,next);
  }
 }
 return [...layers[wanted]].sort((a,b)=>(target?Math.abs(a[0]-target)-Math.abs(b[0]-target):0)||rank(b[1])-rank(a[1]))[0]?.[1]||[];
}
const $=id=>document.getElementById(id);
function el(tag,text,cls=''){
  const n=document.createElement(tag);
  n.className=cls;
  n.textContent=text;
  return n;
}
function action(label,click){
  const b=el('button',label,'btn small');
  b.type='button'; b.onclick=click; return b;
}
function metrics(id,values){
  $(id).replaceChildren(...Object.entries(values).map(([label,value])=>{
    const n=el('div','');
    n.append(el('small',label),el('strong',value));return n;
  }));
}
const fields={editTitle:'标题',editType:'题型',editDesc:'题目描述',editInputFormat:'输入格式',editOutputFormat:'输出格式',editLimits:'数据范围',editSampleInput:'样例输入',editSampleOutput:'样例输出',editExplanation:'样例说明'};
function missing(){return Object.keys(fields).filter(k=>!$(k).value.trim());}
export function updateEdit(reset=false){
  let count='格式错误';
  try{const tests=JSON.parse($('editTests').value);if(Array.isArray(tests)) count=tests.length;}catch{}
  metrics('editMetrics',{'题面完整度':(9-missing().length)+' / 9','难度':$('editDifficulty').value+'%','分值':$('editScore').value||'—','测试点':count});
  if(reset){$('editAdvice').replaceChildren();$('findEdit').value='';for(const o of $('editPick').options)o.hidden=false;}
}
function items(){
  const arr=JSON.parse($('importBox').value||'[]');
  if(!Array.isArray(arr))throw new Error('需要 JSON 数组');
  return arr;
}
export function updateImport(){
  const out=$('importRows');
  out.replaceChildren();$('importReport').replaceChildren();
  let arr=[];
  try{arr=items();}catch(error){out.textContent='解析失败 · '+error.message;}
  const ids=new Set(),titles=new Set();
  let bad=0,total=0;
  for(const [i,q] of arr.entries()){
    const errors=[];
    const id=String(q?.id||'').trim(),title=String(q?.title||'').trim();
    if(!id||!title)errors.push('缺题号或标题');
    if(!q?.topic||!q?.chapter)errors.push('缺专题或章节');
    if(!Number.isInteger(+q?.score)||+q?.score<=0)errors.push('检查分值');
    if(ids.has(id))errors.push('题号重复');
    if(titles.has(title))errors.push('同名题');
    ids.add(id);titles.add(title);
    if(!Array.isArray(q?.tests)||!q.tests.length)errors.push('无测试点');
    else {
      total+=q.tests.length;
      if(q.tests.some(t=>!t || (t.input==null && !t.gen)||t.expected==null)) errors.push('检查测试点格式');
    }
    if(errors.length)bad++;
    if($('importIssues').checked&&!errors.length)continue;
    const row=el('div','','author-row');
    row.append(el('strong',(i+1)+' · '+(title||'未命名')),el('span',id+' · '+(errors.join('、')||q.tests.length+' 个测试点'),errors.length?'author-error':'note'));
    out.append(row);
  }
  metrics('importMetrics',{'待导入':arr.length,'需核对':bad,'测试点':total,'导入状态':'草稿'});
  if(!out.childNodes.length)out.textContent=arr.length?'未发现批内异常':'导入文件后在此查看题目与异常';
}
const rows=()=>[...$('newExamScope').querySelectorAll('.q-item')];
export function updatePaper(){
  const all=rows(),chosen=all.filter(n=>n.querySelector('.q-cb').checked);
  const qs=(chosen.length?chosen:all.filter(n=>n.question?.published!==false)).map(n=>n.question);
  const sum=k=>qs.reduce((v,q)=>v+Number(q?.[k]||0),0);
  metrics('publishMetrics',{[chosen.length?'已选题目':'默认全卷']:qs.length,'卷面分':sum('score'),'平均难度':qs.length?Math.round(sum('difficulty')/qs.length)+'%':'—','指定考生':$('newExamPeople').querySelectorAll('.people-cb:checked').length||'全体'});
}
async function run(btn,out,fn){
  btn.disabled=true;
  out.textContent='本机模型检索中…';
  try{await fn();}catch(error){out.textContent=error.message;}
  finally{btn.disabled=false;}
}
export function bindAuthoring({loadImportFile,editFromBank,scopeChanged}){
  updateImport();
  $('findEdit').oninput=e=>{
    for(const option of $('editPick').options)option.hidden=!option.textContent.toLowerCase().includes(e.target.value.trim().toLowerCase());
  };
  $('editQuickPreview').onclick=()=>{$('editProof').open=true;$('editProof').scrollIntoView({block:'center'});};
  $('editCheck').onclick=()=>{
    const out=$('editAdvice');
    out.replaceChildren(...missing().map(k=>action('补充'+fields[k],()=>$(k).focus())));
    if(!out.childElementCount)out.textContent='九项题面信息齐全，判题正确性请通过验收检查。';
  };
  $('importBox').oninput=updateImport;
  $('importIssues').onchange=updateImport;
  $('importPretty').onclick=()=>{
    try{$('importBox').value=JSON.stringify(items(),null,2);updateImport();}catch(e){$('importReport').textContent=e.message;}
  };
  const drop=$('importDrop');
  drop.ondragover=e=>{e.preventDefault();drop.classList.add('over');};
  drop.ondragleave=()=>drop.classList.remove('over');
  drop.ondrop=e=>{e.preventDefault();drop.ondragleave();const file=e.dataTransfer.files[0];if(file)loadImportFile(file);};
  $('importNear').onclick=()=>run($('importNear'),$('importReport'),async()=>{
    const raw=$('importBox').value,arr=items(),out=$('importReport');
    if(!arr.length)throw new Error('请先载入题目');
    const bank=(await adminQuestions()).questions;
    const notes=[];
    for(let i=0;i<arr.length;i+=32){
      if(raw!==$('importBox').value)return;
      out.textContent='正在核对 '+(i+1)+' / '+arr.length;
      const batch=arr.slice(i,i+32);
      const matches=await semanticQuestions(batch.map(q=>(String(q?.title||'')+' '+(q?.description||'')).trim().slice(0,320)||'未命名'));
      matches.forEach((list,j)=>{
        const hit=list.sort((a,b)=>b.similarity-a.similarity)[0];
        const q=batch[j],exact=bank.find(x=>x.id===q?.id||x.title===q?.title);
        const near=exact||bank.find(x=>x.id===hit?.id);
        if(near&&(exact||hit.similarity>=70))notes.push(el('p',(i+j+1)+' · '+q?.title+' → '+near.title+' · '+(exact?'题号或标题已存在':'语义相似 '+hit.similarity+'%')));
      });
    }
    if(raw!==$('importBox').value)return;
    out.replaceChildren(el('strong','建议复核 '+notes.length+' 题 · 未修改导入内容'),...notes);
  });
  function paperList(nodes){
    const out=$('paperResults');
    out.replaceChildren();
    for(const n of nodes){
      const cb=n.querySelector('.q-cb'),q=n.question,row=el('div','','author-row');
      const toggle=action(cb.checked?'移除':'加入试卷',()=>{
        cb.checked=!cb.checked;scopeChanged();
        if($('paperResults').firstElementChild?.tagName==='STRONG'){ $('paperReview').click();return; }
        toggle.textContent=cb.checked?'移除':'加入试卷';
      });
      row.append(el('strong',q.title),el('span',q.chapter+' · '+q.difficulty+'% · '+q.score+' 分','note'),toggle);
      out.append(row);
    }
    if(!nodes.length)out.textContent='暂无匹配试题。未勾选题目时使用全卷。';
  }
  $('paperReview').onclick=()=>{
    const chosen=rows().filter(n=>n.querySelector('.q-cb').checked);
    paperList(chosen);
    if(!chosen.length)return;
    const qs=chosen.map(n=>n.question);
    const alerts=qs.filter(q=>q.published===false||!q.testCount).length;
    const topics=new Set(qs.map(q=>q.topic));
    $('paperResults').prepend(el('strong','已选 '+qs.length+' 题 · '+topics.size+' 个专题 · 满分 '+qs.reduce((n,q)=>n+Number(q.score),0)+' · 每题约 '+(Number($('newExamDuration').value)/60000/qs.length).toFixed(1)+' 分钟'+(alerts?' · '+alerts+' 道未发布或缺测试点':'') ,alerts?'author-error':''));
  };
  $('newExamDuration').addEventListener('change',()=>$('paperResults').replaceChildren());
  $('newExamScope').addEventListener('change',()=>$('paperResults').replaceChildren());
  $('paperAI').onclick=()=>run($('paperAI'),$('paperResults'),async()=>{
    const query=$('paperIntent').value.trim(),band=+$('paperBand').value,count=Math.max(3,Math.min(10,Number($('paperAiCount').value)||6)),target=Math.max(0,Math.min(1000,Math.round(Number($('paperAiScore').value)||0))),policy=$('paperAiPolicy').value;
    if(!query)throw new Error('请输入考点或组卷要求');
    const [hits]=await semanticQuestions([query]);
    if(query!==$('paperIntent').value.trim()||band!==+$('paperBand').value||count!==Math.max(3,Math.min(10,Number($('paperAiCount').value)||6))||target!==Math.max(0,Math.min(1000,Math.round(Number($('paperAiScore').value)||0)))||policy!==$('paperAiPolicy').value)return;
    const map=new Map(rows().map(n=>[n.question.id,n]));
    const pool=hits.flatMap(h=>{const n=map.get(h.id);return n&&n.question.published!==false&&n.question.testCount>0&&(!band||band===(n.question.difficulty<40?1:n.question.difficulty<=70?2:3))?[{...n.question,similarity:h.similarity}]:[];});
    const selectedQuestions=selectExamPaper(pool,count,target,policy);
    const chosen=selectedQuestions.map(q=>map.get(q.id)),topics=new Set(selectedQuestions.map(q=>q.topic));
    paperList(chosen);
    if(chosen.length){
      const summary=el('div','','author-row');
      const total=chosen.reduce((sum,node)=>sum+Number(node.question.score||0),0);
      summary.append(el('strong','推荐 '+chosen.length+'/'+count+' 题 · '+topics.size+' 个专题 · '+total+' 分'+(target?' · 目标 '+target+' 分'+(total===target?'（已达到）':'（最接近可用组合）'):'') ));
      summary.append(action('采用推荐试卷',()=>{const selected=new Set(chosen.map(node=>node.question.id));if(rows().some(node=>node.querySelector('.q-cb').checked&&!selected.has(node.question.id))&&!confirm('用推荐题目替换当前勾选？'))return;for(const node of rows())node.querySelector('.q-cb').checked=selected.has(node.question.id);scopeChanged();$('paperReview').click();}));
      $('paperResults').prepend(summary);
    }
  });
  for(const [btn,result] of [['bankAI','bankResults'],['editNear','editAdvice']]){
    const editing=btn==='editNear',out=$(result);
    $(btn).onclick=()=>run($(btn),out,async()=>{
      const current=$('editPick').value;
      const text=()=>editing?[$('editTitle').value,$('editType').value,$('editDesc').value].join(' ').trim().slice(0,400):$('bankIntent').value.trim();
      const query=text();
      if(!query)throw new Error('请输入题意');
      const [[hits],catalog]=await Promise.all([semanticQuestions([query]),adminQuestions()]);
      if(text()!==query||editing&&current!==$('editPick').value)return;
      out.replaceChildren();
      if(editing){
        const near=hits.map(h=>catalog.questions.find(q=>q.id===h.id)).filter(q=>q&&q.id!==current&&q.difficulty).slice(0,5);
        const values=near.map(q=>Number(q.difficulty)).sort((a,b)=>a-b);
        if(values.length)out.append(el('p','相近题目难度中位数 '+values[Math.floor(values.length/2)]+'% · 仅供校准，未更改当前难度。','note'));
      }
      for(const h of hits.filter(h=>!editing||h.id!==current).slice(0,6)){
        const q=catalog.questions.find(x=>x.id===h.id);
        if(!q)continue;
        const line=el('div','','author-row');
        line.append(el('strong',q.title),el('span',q.chapter+' · 难度 '+q.difficulty+'% · 相似 '+h.similarity+'%','note'));
        if(!editing)line.append(action('编辑',()=>editFromBank(q.id)));
        else if(q.questionType) line.append(action('采用题型 · '+q.questionType,()=>{
          $('editType').value=q.questionType;
          $('editType').dispatchEvent(new Event('input',{bubbles:true}));
        }));
        out.append(line);
      }
    });
  }
  for(const [input,btn,out] of [['paperIntent','paperAI','paperResults'],['bankIntent','bankAI','bankResults']]){
    $(input).onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)$(btn).click();};
    $(input).oninput=()=>$(out).replaceChildren();
  }
  $('paperBand').onchange=()=>$('paperResults').replaceChildren();
  for(const id of ['paperAiCount','paperAiScore','paperAiPolicy'])$(id).onchange=()=>$('paperResults').replaceChildren();
}
