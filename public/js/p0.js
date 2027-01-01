import {askTutor,validateTutor,tutorStatus,streamTutorRequest} from './api.js';
import {draft} from './scan-draft.js';
import {state} from './state.js';
import {checkModeling,extractModelingRequirement,formatModelingForPrompt} from './oop-analyze.js';

export {draft};

const $=id=>document.getElementById(id);
const write=(id,text)=>{
  $(id).value=text;
  $(id).dispatchEvent(new Event('input',{bubbles:true}));
};
async function jpeg(file){
  if(!/^image\/(jpeg|png|webp)$/.test(file.type)||file.size>16*1024*1024)throw Error('请选择 16 MB 以内的 PNG、JPEG 或 WebP 图片');
  const bitmap=await createImageBitmap(file);
  try{
    const c=document.createElement('canvas');
    for(const max of [1800,1400,1000,720]){
      const r=Math.min(1,max/Math.max(bitmap.width,bitmap.height));
      c.width=Math.max(1,Math.round(bitmap.width*r));c.height=Math.max(1,Math.round(bitmap.height*r));
      const ctx=c.getContext('2d');
      ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);
      ctx.drawImage(bitmap,0,0,c.width,c.height);
      const data=c.toDataURL('image/jpeg',.88).split(',')[1];
      if(data.length<=1000000)return data;
    }
    throw Error('图片过大，请裁剪后重试');
  }finally{bitmap.close();}
}
/** Recover a repeated Python function wrapper only when it exactly matches the surrounding declaration. */
export function normalizePythonSelection(answer,source,start,mode,end=source.length){
  const prefix=source.slice(0,start);const declarations=[...prefix.matchAll(/^([ \t]*)(?:async )?def [^\n]+:[ \t]*$/gm)];const declaration=declarations.at(-1);
  if(!declaration)return answer;
  const lines=answer.trim().split('\n');if(lines.length<2||lines[0].trim()!==declaration[0].trim())return answer;
  const body=lines.slice(1).filter(line=>line.trim());if(!body.length||body.some(line=>!/^\s/.test(line)))return answer;
  if(mode==='complete'&&/\breturn\s+$/.test(prefix)&&body.length===1&&/^\s+return\s+/.test(body[0]))return body[0].replace(/^\s+return\s+/,'');
  if(mode==='refactor'&&!prefix.slice(declaration.index+declaration[0].length).trim()&&!source.slice(end).split('\n').find(line=>line.trim())?.match(/^\s+/)){
    const localIndent=body[0].match(/^\s*/)[0];return lines.slice(1).map(line=>line.startsWith(localIndent)?line.slice(localIndent.length):line).join('\n');
  }
  return answer;
}
export function alignPythonRefactor(answer,source,start){
  const lineStart=source.lastIndexOf('\n',start-1)+1;
  const before=source.slice(lineStart,start);
  if(!/^[ \t]*$/.test(before))return answer;
  const originalIndent=source.slice(lineStart).match(/^[ \t]*/)[0];
  const lines=answer.split('\n');
  if(!originalIndent)return answer;
  if(lines.length===1)return originalIndent.slice(before.length)+answer.trimStart();
  const actual=lines[0].match(/^[ \t]*/)[0];
  const remaining=lines.slice(1).filter(line=>line.trim());
  const firstIsBlock=lines[0].trimEnd().endsWith(':');
  // Models often omit the first line's indentation while returning absolute
  // indentation on later statements. Restore that missing prefix only.
  if(!actual&&!firstIsBlock&&remaining.length&&remaining.every(line=>line.startsWith(originalIndent))){
    lines[0]=originalIndent+lines[0];
  }else if(!actual&&originalIndent){
    for(let i=0;i<lines.length;i++)if(lines[i].trim())lines[i]=originalIndent+lines[i];
  }else if(actual!==originalIndent&&remaining.every(line=>line.startsWith(actual))){
    for(let i=0;i<lines.length;i++)if(lines[i].trim())lines[i]=originalIndent+lines[i].slice(actual.length);
  }
  if(before&&lines[0].startsWith(before))lines[0]=lines[0].slice(before.length);
  return lines.join('\n');
}
export function reviewMaterial({language,title,code,userId,questionId,judgement,description='',maxLength=4000}){
  const evidence=judgement&&judgement.userId===userId&&judgement.questionId===questionId&&judgement.language===language&&judgement.code===code?judgement.result:null;
  let context='暂无与当前代码完全匹配的判题记录，仅进行静态评审。';
  if(evidence){
    const labels={AC:'通过',WA:'答案错误',RE:'运行错误',CE:'编译错误',TLE:'超时',MLE:'内存超限'};
    const counts={};
    for(const item of evidence.cases||[]){const key=labels[item.status]||item.status||'未记录';counts[key]=(counts[key]||0)+1;}
    context=(evidence.sampleOnly?'浏览器公开样例':'本次实际判题')+'：'+evidence.passed+'/'+evidence.total+' 组通过；'+Object.entries(counts).map(([k,v])=>k+' '+v).join('、')+(evidence.error?'；错误摘要：'+evidence.error:'');
  }
  const requirement=description?extractModelingRequirement(description):'';
  const modeling=description?checkModeling(code,language,{description,questionId}):null;
  const modelingText=modeling&&modeling.applicable?formatModelingForPrompt(modeling,{compact:true}):'';
  const parts=['语言：'+language,'题目：'+title,'判题依据：'+context];
  if(requirement)parts.push('建模要求：'+requirement.slice(0,360));
  if(modelingText)parts.push(modelingText);
  const header=parts.join('\n')+'\n代码：\n';
  return header+code.slice(0,Math.max(0,maxLength-header.length));
}
export function installP0(teacher,box,allowed,getEditor){
  const task=$('tutorTask'),input=$('tutorText'),answer=$('tutorAnswer'),send=$('tutorSend');
  const names=teacher?{generate:'生成参考解与反例 · Docker 验收',batch:'批量识题 · 每图一题',mark:'水印增强识别'}:
    {complete:'光标补全',refactor:'选区重构',translate:'语言翻译'};
  const group=document.createElement('optgroup');
  group.label='代码与图像实验室';
  for(const [id,label] of Object.entries({...names,photo:'拍照识题',handwriting:'手写代码转录',screenshot:'截图报错分析',ocr:'中文文字识别'}))group.append(new Option(label,id));
  task.prepend(group);
  task.value=teacher?'lesson':'hint';
  const panel=document.createElement('section');
  panel.className='p0-tools';
  panel.innerHTML=`<div id="aiImages" hidden>
    <input id="aiFiles" type="file" accept="image/png,image/jpeg,image/webp" aria-label="选择要识别的图片">
    <p>点击生成后，所选图片将压缩并发送到本站判题服务器进行本地识别。请遮盖个人信息。</p></div>
    <label id="aiTarget" hidden>目标语言<select id="aiLanguage" class="filter-input"><option>Python</option><option>C++</option><option>C</option></select></label>
    <p id="aiHelp"></p><small id="aiModel"></small>`;
  $('tutorTools').before(panel);
  const apply=document.createElement('button');
  apply.className='btn small';apply.hidden=true;
  send.after(apply);
  let snapshot,version=0;
  const active=()=>box.open&&allowed();
  function reset(){
    version++;apply.hidden=true;apply.onclick=null;
    $('tutorCopy').hidden=true;answer.textContent='';
    $('aiFiles').value='';
  }
  const imageTask=()=>['photo','handwriting','screenshot','ocr','batch','mark'].includes(task.value);
  function prepare(){
    reset();
    const mode=task.value,pic=imageTask();
    $('aiImages').hidden=!pic;
    $('aiFiles').multiple=mode==='batch';
    $('aiTarget').hidden=mode!=='translate';
    $('tutorTools').hidden=pic;
    input.parentElement.hidden=pic;
    const cardTitle=$('tpMaterialTitle'),cardHint=$('tpMaterialHint');
    if(cardTitle)cardTitle.textContent=pic?'图片与识别任务':'参考材料与问题';
    if(cardHint)cardHint.textContent=pic?'图片只在本地服务器处理':'仅发送框内内容至本地模型';
    $('aiHelp').textContent=({
      complete:'光标处插入，选中的内容将被替换。先预览再应用。',
      refactor:'请先在编辑器选中代码。应用前会检查原文是否变化。',
      translate:'保留原始程序。翻译结果可复制到对应语言编辑器。',
      generate:'将生成 Python 参考解、错误解与测试点，并在 Docker 中运行两份程序。通过后可填入编辑区，请人工核对题意与答案。',
      batch:'最多 8 张，每张一题。结果可追加至导入预览，需补齐标题、专题、章节和测试点。',
      mark:'使用 PP-OCR 多角度提取候选码，请人工确认后再反查。'
    })[mode]||'';
    if(['complete','refactor','translate'].includes(mode)){
      const editor=getEditor(),[a,b]=editor.selectionOffsets(),s=editor.getValue();
      const lang=$('langSelect').value;
      snapshot={a,b,s,lang,question:$('questionCode').textContent};
      const code=mode==='translate'?s:s.slice(0,a)+(mode==='refactor'?'<START>'+s.slice(a,b)+'<END>':'<CURSOR>')+s.slice(b);
      input.value=lang+'\n'+code;
    }
    if(mode==='generate'){
      snapshot={title:$('editTitle').value,tests:$('editTests').value,ref:$('editReference').value,id:$('editPick').value};
      input.value=['editTitle','editDesc','editModel','editInputFormat','editOutputFormat','editLimits','editSampleInput','editSampleOutput']
        .map(id=>$(id).value?$(id).labels[0]?.textContent+'：'+$(id).value:'').filter(Boolean).join('\n');
    }
  }
  task.addEventListener('change',prepare);
  box.addEventListener('close',()=>{reset();snapshot=null;task.value=teacher?'lesson':'hint';prepare();});
  function open(mode){
    $('openTutor').click();
    if(!active())return;
    task.value=mode;prepare();
  }
  if(!teacher){
    const b=document.createElement('button');
    b.type='button';b.className='tiny';b.textContent='AI';
    b.title='光标补全或选区重构（Alt + /）';
    b.setAttribute('aria-label',b.title);
    b.onclick=()=>{
      if(!allowed())return;
      const [a,z]=getEditor().selectionOffsets();
      open(a===z?'complete':'refactor');
    };
    $('completeBtn').after(b);
    const diagnose=document.createElement('button');
    diagnose.type='button';diagnose.className='tiny';diagnose.textContent='诊断';
    diagnose.title='分析当前代码和最近运行错误';
    diagnose.onclick=()=>{
      if(!allowed())return;
      open('debug');
      const code=getEditor().getValue();
      const runtime=['stdin','stdout','stderr'].map(id=>$(id)?.value??$(id)?.textContent??'').join('\n');
      write('tutorText',('语言：'+$('langSelect').value+'\n代码：\n'+code.slice(0,3000)+'\n运行记录：\n'+runtime.slice(0,850)).slice(0,4000));
      input.focus();
    };
    const complexity=document.createElement('button');
    complexity.type='button';complexity.className='tiny';complexity.textContent='复杂度';
    complexity.title='分析当前代码的时间与空间复杂度';
    complexity.onclick=()=>{
      if(!allowed())return;
      open('cost');
      write('tutorText',('语言：'+$('langSelect').value+'\n代码：\n'+getEditor().getValue()).slice(0,4000));
      input.focus();
    };
    const review=document.createElement('button');review.type='button';review.className='tiny';review.id='reviewCodeBtn';review.textContent='评审';review.title='AI 代码评审（匹配时附带实际判题结果）';
    review.onclick=()=>{if(!allowed())return;open('code-review');write('tutorText',reviewMaterial({language:$('langSelect').value,title:$('qTitle')?.textContent||'',code:getEditor().getValue(),userId:state.user?.id,questionId:state.questions[state.current]?.id,judgement:state.judgeReview,description:state.questions[state.current]?.description||''}));input.focus();};
    b.after(diagnose,complexity,review);
    const syncVisibility=()=>{b.hidden=diagnose.hidden=complexity.hidden=review.hidden=true;};
    syncVisibility();
    new MutationObserver(syncVisibility).observe($('openTutor'),{attributes:true,attributeFilter:['hidden']});
    /* AI 功能统一由顶部「AI 工作台」进入：编辑器内的 AI 快捷按钮与 Alt+/ 快捷键不再单独提供 */
  }
  if(teacher)for(const [id,mode,text] of [['editNear','generate','AI 生成与试跑'],['importFile','batch','图片批量识题'],['wmResolveBtn','mark','服务器 OCR']]){
    const b=document.createElement('button');
    b.type='button';b.className='btn small';b.textContent=text;
    b.onclick=()=>{
      if(mode==='batch'){open(mode);return;}
      if(mode==='generate'){
        const material=['editTitle','editDesc','editInputFormat','editOutputFormat','editSampleInput','editSampleOutput']
          .map(id=>{const node=$(id);const value=(node?.value??'').trim();return value?'【'+id+'】\n'+value:'';})
          .filter(Boolean).join('\n').slice(0,2400);
        document.dispatchEvent(new CustomEvent('ai-studio:open',{detail:{task:'generate',prefill:'请为当前页面提供的题面生成 Python 参考解、错误解与测试点。',page:{view:'admin-edit',extraText:material,contextLabel:'编辑中的题面'}}}));
        return;
      }
      document.dispatchEvent(new CustomEvent('ai-studio:open',{detail:{task:mode}}));
    };
    $(id).after(b);
  }
  function fillTutorModelOptions(catalog){
    const select=$('tutorModel');if(!select)return;
    const list=Array.isArray(catalog)?catalog:[];
    if(!list.length)return;
    const sig=JSON.stringify(list.map(item=>[item.id,item.label,item.installed===false,!!item.custom]));
    if(select.dataset.sig===sig)return;
    select.dataset.sig=sig;
    const previous=select.value||'auto';
    const seen=new Set();
    select.replaceChildren();
    for(const item of list){
      const id=String(item.id||'');
      if(!id||seen.has(id))continue;
      if(id!=='auto'&&item.installed===false)continue;
      seen.add(id);
      select.append(new Option(id==='auto'?'自动调度':(item.label||id),id));
    }
    select.value=[...select.options].some(option=>option.value===previous)?previous:'auto';
  }
  $('openTutor').addEventListener('click',async()=>{
    const el=$('aiModel');
    try{
      const s=await tutorStatus();
      fillTutorModelOptions(s.catalog);
      if(!el)return;
      const names={assistant:'Qwen3.5-9B',coder:'编程专用模型',vision:'OCR + 文本模型',advanced:'Qwen3.5-9B'};
      const rows=[['assistant','通用','assistant'],['coder','代码','coder'],['ocr','OCR',''],['vision','视觉','vision']];
      el.innerHTML=rows.map(([key,label,modelKey])=>{
        const name=key==='ocr'?'PP-OCRv6':(names[s.models?.[modelKey]||modelKey]||names[modelKey]||s.models?.[modelKey]||modelKey);
        const state=s[key]||'待加载';
        const tone=/失败|未部署/.test(state)?' is-bad':/预热|就绪/.test(state)?' is-ok':'';
        return `<span class="tp-model${tone}"><em>${label}</em><b>${name}</b><i>${state}</i></span>`;
      }).join('');
    }catch{if(el)el.textContent='';}
  });
  function offer(label,fn){
    apply.textContent=label;apply.hidden=false;
    apply.onclick=()=>{
      if(!active())return;
      try{fn();box.close();}catch(e){$('aiHelp').textContent=e.message;}
    };
  }
  return async function run(mode,material,opts={}){
    const token=++version,valid=()=>token===version&&active()&&mode===task.value;
    apply.hidden=true;
    if(imageTask()){
      const files=Array.from($('aiFiles').files);
      if(!files.length||files.length>8)throw Error('请选择 1～8 张图片');
      const results=[];
      for(const file of files){
        if(!valid())return;
        answer.textContent='正在识别 '+(results.length+1)+' / '+files.length;
        const image=await jpeg(file);
        if(!valid())return;
        const result=await askTutor(mode==='batch'?'ocr':mode,'',image);
        results.push(result.answer);
      }
      if(!valid())return;
      if(mode==='batch'){
        const rows=results.map(draft);
        offer('追加到导入预览',()=>{
          const arr=JSON.parse($('importBox').value.trim()||'[]');
          if(!Array.isArray(arr))throw Error('请先检查原导入 JSON');
          write('importBox',JSON.stringify([...arr,...rows],null,2));
        });
        return {answer:JSON.stringify(rows,null,2)};
      }
      if(mode==='mark')offer('带入反查',()=>write('wmText',results[0]));
      return {answer:results[0]};
    }
    if(mode==='refactor'&&snapshot.a===snapshot.b)throw Error('请关闭窗口，在代码编辑器中选中需要重构的片段');
    if(mode==='translate')material='目标语言：'+$('aiLanguage').value+'\n'+material;
    if(mode==='generate'&&$('editReferenceLanguage').value!=='python')throw Error('请先切换到 Python 参考解，避免覆盖其他语言的代码。');
    let result;
    if(opts.stream&&mode!=='generate'){
      result=await streamTutorRequest(mode,material,{onDelta:opts.onDelta,onReasoning:opts.onReasoning,signal:opts.signal,strength:opts.strength,model:opts.model,temperature:opts.temperature,maxTokens:opts.maxTokens,context:opts.context,thinking:opts.thinking,trace:opts.trace,deep:opts.deep,search:opts.search,onProgress:opts.onProgress});
    }else{
      result=await askTutor(mode,material,undefined,{strength:opts.strength,model:opts.model,temperature:opts.temperature,maxTokens:opts.maxTokens,context:opts.context,thinking:opts.thinking,trace:opts.trace,deep:opts.deep,search:opts.search,onProgress:opts.onProgress});
    }
    if(!valid())return;
    if(['complete','refactor','translate'].includes(mode)){
      result.answer=result.answer.replace(/^```[^\n]*\n/,'').replace(/\n```\s*$/,'');
    }
    if(mode==='complete'||mode==='refactor'){
      const {s,a,lang}=snapshot;
      if(lang==='python')result.answer=normalizePythonSelection(result.answer,s,a,mode,snapshot.b);
      if(mode==='refactor'&&lang==='python')result.answer=alignPythonRefactor(result.answer,s,a);
      const line=s.slice(s.lastIndexOf('\n',a-1)+1,a);
      const indent=line.match(/^[ \t]*/)[0];
      const lines=result.answer.split('\n');
      if(!(mode==='refactor'&&lang==='python')&&lines.length>1&&indent&&lines.slice(1).filter(l=>l.trim()).every(l=>!l.startsWith(indent))){
        result.answer=lines.map((l,i)=>i&&l.trim()?indent+l:l).join('\n');
      }
      const code=result.answer;
      if(!code.trim()||/<(?:CURSOR|START|END)>|```/.test(code)) throw Error('生成内容包含无效代码标记，请重新生成');
      offer('应用到编辑器',()=>{
        const {a,b,s,lang,question}=snapshot,editor=getEditor();
        if(editor.getValue()!==s||$('langSelect').value!==lang||$('questionCode').textContent!==question)throw Error('代码或题目已变化，请重新生成');
        editor.applySuggestion(a,b,code);
      });
    }
    if(mode==='generate'){
      let pack;
      try{
        pack=JSON.parse(result.answer);
        const sample=$('editSampleInput').value,expected=$('editSampleOutput').value;
        if(expected.trim())pack.tests.unshift({input:sample,expected});
        const unique=new Map();
        for(const test of pack.tests){
          const old=unique.get(test.input);
          if(old&&old.expected.trim()!==test.expected.trim())throw Error('相同输入对应不同的预期输出，请核对题面与样例');
          unique.set(test.input,test);
        }
        pack.tests=[...unique.values()];
        answer.textContent='正在 Docker 中独立运行参考解和错误解…';
        const report=await validateTutor(pack);
        if(!valid())return;
        if(report.ok)offer('填入参考解并追加测试',()=>{
          if(snapshot.id!==$('editPick').value||snapshot.title!==$('editTitle').value||snapshot.ref!==$('editReference').value||snapshot.tests!==$('editTests').value)
            throw Error('编辑区已变化，请重新生成');
          const tests=JSON.parse(snapshot.tests.trim()||'[]');
          if(snapshot.ref.trim()&&!confirm('替换编辑区已有参考解？尚不会保存到题库。'))throw Error('已取消替换');
          for(const t of pack.tests)if(!tests.some(v=>v.input===t.input&&v.expected===t.expected))tests.push(t);
          $('editReference').closest('details').open=true;
          write('editTests',JSON.stringify(tests,null,2));write('editReferenceLanguage','python');write('editReference',pack.reference);
        });
        return {answer:(report.ok?'试跑通过':'试跑未通过')+'\n参考解 '+report.reference.join(' · ')+'\n错误解 '+report.wrong.join(' · ')+'\n'+JSON.stringify(pack,null,2)};
      }catch(e){return {answer:'未完成验收 · '+e.message+'\n'+result.answer};}
    }
    return result;
  };
}
