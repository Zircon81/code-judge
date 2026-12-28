import {attachBalance} from './ai-balance.js';
import {p1Request,tutorStatus} from './api.js';
import {draft} from './scan-draft.js';
import {renderTutorMarkdown} from './tutor-markdown.js';
import {renderLearningGraph} from './learning-graph.js';
const $=id=>document.getElementById(id);
function asBase64(file){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result.split(',')[1]);
    reader.onerror=reject;reader.readAsDataURL(file);
  });
}
function joinWave(parts){
  if(parts.length===1)return parts[0];
  const chunks=[];
  let total=0,format;
  for(const bytes of parts){
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    for(let offset=12;offset+8<=view.byteLength;){
      const tag=String.fromCharCode(...bytes.slice(offset,offset+4));
      const length=view.getUint32(offset+4,true);
      if(offset+8+length>view.byteLength)throw Error('语音数据不完整');
      if(tag==='fmt ')format=bytes.slice(offset+8,offset+8+16);
      if(tag==='data'){chunks.push(bytes.slice(offset+8,offset+8+length));total+=length;}
      offset+=8+length+(length%2);
    }
  }
  if(!format||!total)throw Error('语音数据无效');
  const out=new Uint8Array(44+total),view=new DataView(out.buffer);
  const ascii=(offset,value)=>[...value].forEach((ch,i)=>out[offset+i]=ch.charCodeAt(0));
  ascii(0,'RIFF');view.setUint32(4,36+total,true);ascii(8,'WAVE');ascii(12,'fmt ');
  view.setUint32(16,16,true);out.set(format,20);ascii(36,'data');view.setUint32(40,total,true);
  let offset=44;
  for(const chunk of chunks){out.set(chunk,offset);offset+=chunk.length;}
  return out;
}
async function* audioSegments(file){
  if(file.size>128*1024*1024)throw Error('录音文件不得超过 128 MB');
  const context=new AudioContext();
  let audio;
  try{audio=await context.decodeAudioData(await file.arrayBuffer());}
  catch(e){
    if(file.size<=6*1024*1024){yield {file,start:0,total:1};return;}
    throw Error('浏览器无法解码此音频，请转换为 WAV 或 MP3');
  }finally{await context.close();}
  if(audio.duration>3600)throw Error('单次录音最多 60 分钟');
  const rate=16000,seconds=90,total=Math.ceil(audio.duration/seconds);
  const channels=Array.from({length:audio.numberOfChannels},(_,i)=>audio.getChannelData(i));
  for(let part=0;part<total;part++){
    const start=part*seconds,count=Math.min(seconds*rate,Math.ceil((audio.duration-start)*rate));
    const data=new ArrayBuffer(44+count*2),view=new DataView(data);
    const ascii=(offset,value)=>[...value].forEach((ch,i)=>view.setUint8(offset+i,ch.charCodeAt(0)));
    ascii(0,'RIFF');view.setUint32(4,36+count*2,true);ascii(8,'WAVE');ascii(12,'fmt ');
    view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);
    view.setUint32(24,rate,true);view.setUint32(28,rate*2,true);view.setUint16(32,2,true);view.setUint16(34,16,true);
    ascii(36,'data');view.setUint32(40,count*2,true);
    for(let i=0;i<count;i++){
      const position=(start+i/rate)*audio.sampleRate;
      const index=Math.min(audio.length-1,Math.floor(position));
      const next=Math.min(audio.length-1,index+1),fraction=position-index;
      const mono=channels.reduce((sum,c)=>sum+c[index]*(1-fraction)+c[next]*fraction,0)/channels.length;
      view.setInt16(44+2*i,Math.round(Math.max(-1,Math.min(1,mono))*32767),true);
    }
    yield {file:new Blob([data],{type:'audio/wav'}),start,total};
  }
}
export function mountP1(teacher,allowed,jump){
  const button=document.createElement('button');
  button.id='openP1';
  button.className='btn small';
  button.textContent=teacher?'AI 教学工具':'AI 学习工具';
  $('openTutor').after(button);
  const dialog=document.createElement('dialog');
  dialog.className='tutor-panel p1-panel';
  dialog.innerHTML=`
    <div><strong>AI ${teacher?'教学':'学习'}工具</strong><button class="btn small" id="p1Close">关闭</button></div>
    <small id="p1Status"></small><label>功能<select id="p1Task" class="filter-input">
    ${teacher?'<option value="document">文档识题与导入</option><option value="anomaly">考试异常分析</option>':'<option value="mastery">学习能力画像 · 知识图谱 · 学习路径</option><option value="learning-path">AI 个性化学习路径</option>'}
    <option value="speech">语音转文字</option><option value="voice">中文朗读</option>
    </select></label>
    <div id="p1Files" hidden><input id="p1File" type="file"><button id="p1Record" class="btn small">录音</button>
    <label id="p1Precision">识别模型<select id="p1Quality" class="filter-input"><option value="turbo">Whisper Large-v3-turbo</option></select></label><small id="p1FileHelp"></small></div>
    <label id="p1TextLabel" hidden>朗读内容（最多 6000 字）<textarea id="p1Text" rows="5" class="stdin" maxlength="6000"></textarea></label>
    <label id="p1ExamLabel" hidden>选择考试<select class="filter-input" id="p1Exam"></select></label>
    <section id="p1PathOptions" class="learning-path-options" hidden>
      <label>学习目标<select id="p1PathGoal" class="filter-input"><option value="balanced">均衡提升</option><option value="repair">薄弱项强化</option><option value="challenge">进阶挑战</option></select></label>
      <label>每日学习时长<select id="p1PathMinutes" class="filter-input"><option value="15">15 分钟</option><option value="30" selected>30 分钟</option><option value="60">60 分钟</option><option value="120">120 分钟</option></select></label>
      <label>重点专题<select id="p1PathFocus" class="filter-input"><option value="">自动推荐</option></select></label>
      <small id="p1PathUpdated" role="status">路径将根据最近练习动态调整。</small>
    </section>
    <div><button id="p1Go" class="btn primary">开始分析</button><button id="p1Apply" class="btn small" hidden></button><button id="p1Structure" class="btn small" hidden>AI 整理题目</button><button id="p1Export" class="btn small" hidden>下载文本</button></div>
    <audio id="p1Audio" controls hidden></audio>
    <div id="p1Result" role="status"></div>`;
  document.body.append(dialog);attachBalance(dialog);
  const task=$('p1Task'),output=$('p1Result'),go=$('p1Go'),apply=$('p1Apply');
  let stream,recorder,recorded,timer,version=0,audioURL,learningViewed=false,learningDirty=false;
  document.addEventListener('practice-judged',()=>{learningDirty=true;});
  function reset(){
    version++;
    if(recorder?.state==='recording')recorder.stop();
    stream?.getTracks().forEach(t=>t.stop());
    stream=null;recorded=null;clearTimeout(timer);
    $('p1Record').textContent='录音';$('p1File').value='';
    output.replaceChildren();apply.hidden=true;apply.onclick=null;$('p1Structure').hidden=true;$('p1Export').hidden=true;
    $('p1Audio').pause();$('p1Audio').hidden=true;
    if(audioURL)URL.revokeObjectURL(audioURL);
  }
  async function configure(){
    reset();
    const mode=task.value;
    $('p1Files').hidden=!['speech','document'].includes(mode);
    $('p1File').accept=mode==='speech'?'audio/*,video/webm':'.pdf,.docx';
    $('p1Record').hidden=mode!=='speech';
    $('p1Precision').hidden=mode!=='speech';
    $('p1FileHelp').textContent=mode==='speech'?'支持 60 秒即时录音，以及最多 60 分钟、128 MB 的课堂录音。较长录音分段转写。':'PDF 或 DOCX，最多 20 页 PDF，文件不超过 6 MB。扫描页将自动 OCR。';
    $('p1TextLabel').hidden=mode!=='voice';
    $('p1ExamLabel').hidden=mode!=='anomaly';
    const learning=['mastery','learning-path'].includes(mode);$('p1PathOptions').hidden=!learning;dialog.classList.toggle('p1-learning',learning);
    go.textContent={voice:'生成朗读',mastery:'生成学习能力画像','learning-path':'制定 AI 学习路径',speech:'转录文字',document:'解析文档',anomaly:'分析行为'}[mode];
    tutorStatus().then(s=>{
      if(dialog.open&&task.value===mode){
        const key=['mastery','learning-path'].includes(mode)?'knowledge':mode;
        $('p1Status').textContent='本地模型 · '+(s[key]||'等待首次加载');
      }
    }).catch(()=>{});
    if(mode==='voice')$('p1Text').value=($('qTitle')?.textContent+'\n'+$('questionStatement')?.innerText).replace(/undefined/g,'').slice(0,6000).trim();
    if(mode==='anomaly'){
      try{
        const data=await p1Request({task:'exams'});
        if(task.value!==mode||!dialog.open)return;
        $('p1Exam').replaceChildren(...data.rows.map(e=>new Option(e.title,e.id)));
      }catch(e){output.textContent=e.message;}
    }
  }
  const shortcuts=[];
  function open(mode,text){
    if(!allowed())return;
    task.value=mode;
    dialog.showModal();
    configure();
    if(['mastery','learning-path'].includes(mode)&&learningViewed&&learningDirty)go.click();
    if(mode==='voice'&&text)$('p1Text').value=text.slice(0,6000);
  }
  for(const [anchor,mode,label] of (teacher?[['importPickFile','document','文档识题'],['examExportAll','anomaly','AI 异常分析']]:
    [['aiStep','mastery','个性化训练'],['aiRelated','voice','朗读题目']])){
    const target=$(anchor);
    if(!target)continue;
    const shortcut=document.createElement('button');
    shortcut.className='btn small';
    shortcut.textContent=label;
    shortcut.onclick=()=>{if($('aiPractice')?.open)$('aiPractice').close();open(mode);};
    target.after(shortcut);
    shortcuts.push(shortcut);
  }
  function sync(){
    button.hidden=$('openTutor').hidden||!allowed();
    for(const shortcut of shortcuts)shortcut.hidden=button.hidden;
    if(button.hidden&&dialog.open)dialog.close();
  }
  sync();
  new MutationObserver(sync).observe($('openTutor'),{attributes:true,attributeFilter:['hidden']});
  button.onclick=()=>open(task.value);
  $('p1Close').onclick=()=>dialog.close();
  dialog.addEventListener('close',reset);
  task.onchange=configure;
  $('p1Record').onclick=async()=>{
    if(recorder?.state==='recording'){recorder.stop();return;}
    try{
      const currentVersion=version;
      stream=await navigator.mediaDevices.getUserMedia({audio:true});
      if(currentVersion!==version||!allowed()||!dialog.open){stream.getTracks().forEach(t=>t.stop());return;}
      recorder=new MediaRecorder(stream,{audioBitsPerSecond:32000});
      const chunks=[];
      recorder.ondataavailable=e=>chunks.push(e.data);
      recorder.onstop=()=>{
        clearTimeout(timer);
        stream?.getTracks().forEach(t=>t.stop());
        if(currentVersion!==version)return;
        recorded=new Blob(chunks,{type:recorder.mimeType});$('p1Record').textContent='重新录音';output.textContent='录音已准备好';
      };
      recorder.start();
      $('p1Record').textContent='停止录音';
      timer=setTimeout(()=>{if(recorder.state==='recording')recorder.stop();},60000);
    }catch(e){output.textContent='无法启动麦克风：'+e.message;}
  };
  function offer(label,action){
    apply.textContent=label;apply.hidden=false;apply.onclick=()=>{if(!allowed()||!dialog.open)return;try{action();}catch(e){output.textContent=e.message;}};
  }
  function renderRows(rows,kind){
    for(const row of rows){
      const section=document.createElement('div');section.className=kind==='mastery'?'learning-topic-row':'author-row';
      const text=document.createElement('strong');
      text.textContent=kind==='mastery'?row.title+' · '+(row.count?Math.round(row.probability*100)+'% · '+row.count+' 次练习':'暂无个人练习样本'):
        (row.name||row.userId)+' · '+(row.score>0?'建议复核':'常规范围')+' · 异常分 '+row.score;
      section.append(text);
      if(kind==='mastery'){
        const actions=document.createElement('div');actions.className='learning-topic-actions';section.append(actions);
        for(const q of row.questions){
          const btn=document.createElement('button');btn.className='btn small';btn.textContent=q.title+' · '+q.difficulty+'%';
          btn.onclick=()=>{if(allowed()){dialog.close();jump?.(q.id);}};
          actions.append(btn);
        }
      }else{
        const info=document.createElement('small');info.textContent=`提交 ${row.attempts} · 通过 ${row.solved} · 事件 ${row.events} · 10 秒内连续提交 ${row.bursts} · 用时 ${row.minutes} 分钟`;
        section.append(info);
      }
      output.append(section);
    }
  }
  go.onclick=async()=>{
    if(!allowed())return;
    if(recorder?.state==='recording'){output.textContent='请先停止录音';return;}
    const mode=task.value,current=++version;
    const valid=()=>current===version&&allowed()&&dialog.open;
    apply.hidden=true;go.disabled=true;output.textContent='正在使用本地模型处理…';
    try{
      const body={task:mode};
      if(['mastery','learning-path'].includes(mode))body.pathOptions={goal:$('p1PathGoal').value,minutes:Number($('p1PathMinutes').value),focus:$('p1PathFocus').value};
      if(mode==='speech'){
        const file=$('p1File').files[0]||recorded;
        if(!file)throw Error('请选择音频或先录音');
        const transcripts=[];
        for await(const part of audioSegments(file)){
          if(!valid())return;
          output.textContent='正在转写 '+(transcripts.length+1)+' / '+part.total+' 段\n'+transcripts.join('\n');
          const result=await p1Request({task:'speech',precision:'turbo',file:await asBase64(part.file)});
          if(!valid())return;
          const time=Math.floor(part.start/60)+':'+String(part.start%60).padStart(2,'0');
          transcripts.push((part.total>1?'['+time+'] ':'')+result.answer);
        }
        const text=transcripts.join('\n');
        output.textContent=text;
        offer('带入 AI 工作台',()=>{dialog.close();document.dispatchEvent(new CustomEvent('ai-studio:open',{detail:{task:'free',prefill:text.slice(0,4000)}}));});
        $('p1Export').hidden=false;
        $('p1Export').onclick=()=>{
          const url=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}));
          const link=document.createElement('a');link.href=url;link.download='录音转写.txt';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
        };
        return;
      }
      if(mode==='document'){
        const file=$('p1File').files[0];
        if(!file||file.size>6*1024*1024)throw Error('请选择不超过 6 MB 的文件');
        body.format=file.name.split('.').pop().toLowerCase();
        body.file=await asBase64(file);
      }
      if(mode==='voice'){
        const text=$('p1Text').value.trim();
        if(!text)throw Error('请输入朗读内容');
        const parts=text.match(/.{1,400}(?:[。！？\n]|$)|[\s\S]{1,400}/g)||[];
        const audio=[];
        for(const part of parts){
          if(!valid())return;
          if(!part.trim())continue;
          output.textContent='正在生成语音 '+(audio.length+1)+' / '+parts.length;
          const result=await p1Request({task:'voice',text:part});
          audio.push(Uint8Array.from(atob(result.answer),c=>c.charCodeAt(0)));
        }
        if(!valid())return;
        if(audioURL)URL.revokeObjectURL(audioURL);
        audioURL=URL.createObjectURL(new Blob([joinWave(audio)],{type:'audio/wav'}));
        $('p1Audio').src=audioURL;$('p1Audio').hidden=false;output.textContent='朗读已生成';
        return;
      }
      if(mode==='anomaly')body.examId=$('p1Exam').value;
      if(!valid())return;
      const result=await p1Request(body);
      if(!valid())return;
      output.replaceChildren();
      if(['mastery','learning-path'].includes(mode)){
        output.replaceChildren();
        const add=(tag,text,host=output)=>{const node=document.createElement(tag);node.textContent=text;host.append(node);return node;};
        if(result.profile){
          const profile=add('section','');profile.className='learning-insight learning-profile';
          add('h3','学习能力画像',profile);
          const stats=add('div','',profile);stats.className='learning-insight-metrics';
          for(const [label,value] of [['已练题目',result.profile.attempted],['最近提交通过',result.profile.solved],['有样本专题',result.profile.observed+'/'+result.profile.totalTopics]]){const card=add('div','',stats);add('strong',String(value),card);add('small',label,card);}
          const dimensions=add('div','',profile);dimensions.className='learning-graph';
          for(const dim of result.profile.dimensions||[]){const row=add('div','',dimensions);add('strong',dim.label,row);add('small',dim.probability===null?'暂无样本':Math.round(dim.probability*100)+'% · '+dim.count+' 次练习',row);if(dim.probability!==null){const bar=document.createElement('progress');bar.max=100;bar.value=Math.round(dim.probability*100);bar.setAttribute('aria-label',dim.label+'估计掌握度');row.append(bar);}}
          if(!result.profile.observed)add('p','暂无个人练习样本，掌握度暂不评级。',profile);
          const failures=Object.entries(result.profile.failures||{}).sort((a,b)=>b[1]-a[1]);if(failures.length){const labels={WA:'答案错误',TLE:'超时',RE:'运行错误',CE:'编译错误',MLE:'内存超限',UNKNOWN:'原因未记录'};add('p','错因分布 · '+failures.map(([key,count])=>(labels[key]||key)+' '+count+' 次').join(' · '),profile);}
        }
        if(result.graph){
          const graph=add('section','');graph.className='learning-insight learning-graph-card';add('h3','知识图谱 · 前置关系',graph);
          const focus=$('p1PathFocus'),previous=focus.value;
          focus.replaceChildren(new Option('自动推荐',''),...result.graph.nodes.map(item=>new Option(item.title,item.topic)));
          if([...focus.options].some(option=>option.value===previous))focus.value=previous;
          renderLearningGraph(graph,result.graph,{onFocus:key=>{focus.value=key;$('p1PathUpdated').textContent='已选重点专题，点击更新计划。';go.focus();}});
        }
        learningViewed=true;learningDirty=false;go.textContent='更新学习计划';
        $('p1PathUpdated').textContent='已根据最新记录更新 · '+new Date(result.updatedAt||Date.now()).toLocaleTimeString();
        if(result.path){const plan=add('section','');plan.className='learning-insight learning-plan';add('h3','个性化学习路径',plan);if(result.pathSettings)add('small','每日 '+result.pathSettings.minutes+' 分钟 · '+result.path.length+' 个阶段',plan);
          for(const [i,step] of result.path.entries()){const item=add('div','',plan);item.className='learning-path-step';add('strong',(i+1)+'. '+step.title,item);add('small',step.reason+' · 预计 '+step.estimatedMinutes+' 分钟 · 已练 '+step.attempted+' 题',item);for(const q of step.questions){const btn=add('button',q.title,item);btn.className='btn small';btn.onclick=()=>{if(allowed()){dialog.close();jump?.(q.id);}};}}
        }
        if(result.advice){const advice=add('section','');advice.className='learning-insight learning-advice';add('h3','AI 一周学习建议',advice);const rich=add('article',result.advice,advice);rich.className='tutor-rich';renderTutorMarkdown(result.advice).then(html=>{if(rich.isConnected)rich.innerHTML=html;}).catch(()=>{});}
        else if(result.adviceError)add('p','AI 建议暂不可用，已保留数据驱动学习路径。');
        const details=add('details','');details.className='learning-insight learning-topics';add('summary','各专题掌握度与推荐练习',details);const info=add('p',result.method+' · 估计掌握趋势'+(result.validation?' · 留出验证 '+result.validation.count+' 次预测，Brier 误差 '+result.validation.brier:''),details);info.className='learning-method';
        const start=output.children.length;renderRows(result.rows,'mastery');while(output.children.length>start)details.append(output.children[start]);
      }else if(mode==='anomaly'){
        output.textContent=result.reason||'Isolation Forest · 同场行为偏离程度，供人工复核。\n';
        renderRows(result.rows,'anomaly');
      }else{
        output.textContent=result.answer;
        if(mode==='document'){
          const append=rows=>{
          const input=$('importBox');const old=JSON.parse(input.value||'[]');
          if(!Array.isArray(old))throw Error('请先检查导入 JSON');
          input.value=JSON.stringify([...old,...rows],null,2);input.dispatchEvent(new Event('input',{bubbles:true}));
          dialog.close();location.hash='import';
          };
          const parts=result.answer.split(/\n(?=\s*(?:第\s*\d+\s*题|\d+[、．.]\s*[^0-9]))/).filter(s=>s.trim());
          offer('追加导入草稿',()=>append(parts.map(draft)));
          $('p1Structure').hidden=false;
          $('p1Structure').onclick=async()=>{
            if(!valid())return;
            $('p1Structure').disabled=true;
            try{
              if(result.answer.length>6000)throw Error('文档超过单次 AI 整理的 6000 字上限，可先按章节拆分。');
              output.textContent='正在整理题面字段…';
              const refined=await p1Request({task:'structure',text:result.answer});
              if(!valid())return;
              const {items}=JSON.parse(refined.answer);
              if(!Array.isArray(items)||!items.length)throw Error('未生成有效题目');
              const rows=items.slice(0,30).map((item,i)=>{
                const row=draft('',i);
                for(const key of ['title','description','inputFormat','outputFormat','limits','sampleInput','sampleOutput'])
                  if(typeof item[key]==='string')row[key]=item[key];
                if(row.sampleInput&&row.sampleOutput)row.tests=[{input:row.sampleInput,expected:row.sampleOutput}];
                return row;
              });
              output.textContent=JSON.stringify(rows,null,2);
              offer('追加 AI 整理草稿',()=>append(rows));
            }catch(e){if(valid())output.textContent=e.message+'\n\n'+result.answer;}
            finally{$('p1Structure').disabled=false;}
          };
        }
      }
    }catch(e){if(valid())output.textContent=e.message;}
    finally{go.disabled=false;}
  };
  return open;
}
