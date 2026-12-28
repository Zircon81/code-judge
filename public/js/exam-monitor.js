import * as api from './api.js';
import { VIOLATION_LABEL } from './conduct-labels.js';
import { questionCode } from './question-codes.js';

const penalties={warn:'仅提醒',submit:'强制交卷',freeze:'暂时冻结',deduct:'自动扣分'};
const decisions = {restore:'撤销扣分并解冻',warn:'发送提醒',dismiss:'排除疑点',clear:'清零计次',confirm:'确认违规',submit:'强制交卷',reopen:'恢复作答'};
function el(tag,text='',cls='') {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = text;
  return node;
}
function button(label,fn) {
  const b = el('button',label,'btn small');
  b.type = 'button';
  b.onclick = async () => {
    b.disabled = true;
    try { await fn(); }
    catch (error) { alert(error.message); }
    finally { b.disabled = false; }
  };
  return b;
}
function select(label,options) {
  const input = el('select','','filter-input');
  input.setAttribute('aria-label',label);
  for (const [key,text] of Object.entries(options)) input.add(new Option(text,key));
  return input;
}
const time = t => t ? new Date(t).toLocaleString('zh-CN',{hour12:false}) : '时间未知';
function pending(m) {
  const last = m.decisions.at(-1);
  return m.events.some(e=>!e.cleared && e.at>(last?.at || 0));
}
// Co-occurrence is a review hint only. Never add points for the combination.
function linkedEvents(m) {
  const previous=new Map(), pairs=[];
  for(const e of m.events){
    if(!e.questionId || e.cleared) continue;
    if(['switch-away','window-blur','multi-tab','exit-fullscreen'].includes(e.kind)) previous.set(e.questionId,e);
    const first=previous.get(e.questionId);
    if(first && ['growth','burst','paste','drop'].includes(e.kind) && e.at>=first.at && e.at-first.at<=60000) {
      pairs.push([first,e]);
      previous.delete(e.questionId);
    }
  }
  return pairs;
}
export function monitorPanel(data) {
  const panel = el('details','','exam-monitor');
  const title = el('summary');
  const search = el('input','','filter-input');
  search.type = 'search';
  search.placeholder = '搜索姓名或账号';
  search.setAttribute('aria-label',search.placeholder);
  const filter = select('监考筛选',{all:'全部考生',pending:'有新线索',linked:'切屏或多标签后出现输入异常',idle:'有长时间无操作',none:'未提交过代码',forced:'强制交卷'});
  const list = el('div','','monitor-list'), detail = el('div','','monitor-detail');
  const grid = el('div','','monitor-grid');
  grid.append(list,detail);
  const toolbar = el('div','','rec-actions');
  const updated = el('span','','note');
  let uid, generation = 0;
  async function refresh() {
    const token = ++generation;
    const next = await api.adminExamResults(data.exam.id);
    if (token !== generation) return;
    data = next;
    rules();
    draw();
    if (panel.isConnected) panel.querySelector('.monitor-sim').replaceWith(similarity(data,choose));
  }
  toolbar.append(search,filter,button('刷新监考',refresh),updated);
  const settings=el('details');
  function rules() {
    const p=data.exam.policy;
    settings.replaceChildren(el('summary','判定与处罚规则 · '+(p.stages?.length?p.stages.length+' 阶段':p.limit+' 点 · '+penalties[p.action])));
    const form=el('fieldset');
    form.disabled=data.exam.status==='ended';
    const checks=el('div','','rec-actions');
    for(const [kind,name] of Object.entries(VIOLATION_LABEL)) {
      if(['idle','burst','growth'].includes(kind)) continue;
      const label=el('label'), input=el('input');
      input.type='checkbox';
      input.value=kind;
      input.checked=p.kinds.includes(kind);
      const w=el('input','','filter-input');
      Object.assign(w,{type:'number',min:1,max:10,value:p.weights?.[kind]||1,disabled:!input.checked});
      w.style.width='68px';
      w.setAttribute('aria-label',name+'权重');
      input.onchange=()=>w.disabled=!input.checked;
      label.append(input,name);
      const pair=el('span','','rec-actions');
      pair.append(label,w);
      checks.append(pair);
    }
    const controls=el('div','','rec-actions');
    function number(text,value,min,max) {
      const label=el('label',text),n=el('input','','filter-input');
      Object.assign(n,{type:'number',min,max,value});
      n.style.width='80px';
      label.append(n);
      controls.append(label);
      return n;
    }
    const limit=number('累计阈值 ',p.limit,1,30);
    const seconds=number('同类合并秒数 ',p.seconds,2,120);
    const points=number('每次扣分 ',p.points||5,1,100);
    const duration=number('冻结秒数 ',p.duration||60,1,1800);
    const action=select('达到阈值',penalties);
    const presets=el('div','','rec-actions');
    for(const [name,mode,max,map] of [
      ['日常测验','warn',3,{paste:1,drop:1}],
      ['标准机考','submit',3,{paste:1,drop:1}],
      ['阶梯扣分','deduct',4,{paste:2,drop:2,copy:1,cut:1}],
      ['限时冻结','freeze',4,{paste:2,drop:2,'multi-tab':1}]
    ]) presets.append(button(name,()=>{
      for(const input of checks.querySelectorAll('[type=checkbox]')) {
        input.checked=!!map[input.value];
        input.onchange();
        input.parentNode.nextSibling.value=map[input.value]||1;
      }
      limit.value=max; seconds.value=5; points.value=5; duration.value=60;
      toggle.checked=false;renderStages();
      action.value=mode;
      action.onchange();
    }));
    action.onchange=()=>{
      points.parentNode.hidden=action.value!=='deduct';
      duration.parentNode.hidden=action.value!=='freeze';
    };
    action.value=p.action;
    action.onchange();
    const ladder=el('div');
    const stages=structuredClone(p.stages||[]);
    const toggle=el('input');
    toggle.type='checkbox';
    toggle.checked=!!stages.length;
    const switcher=el('label',' 启用多阶段处罚');
    switcher.prepend(toggle);
    function renderStages(){
      ladder.replaceChildren();
      ladder.hidden=!toggle.checked;
      limit.parentNode.hidden=action.hidden=toggle.checked;
      points.parentNode.hidden=toggle.checked||action.value!=='deduct';
      duration.parentNode.hidden=toggle.checked||action.value!=='freeze';
      if(!toggle.checked) return;
      if(!stages.length) stages.push({limit:2,action:'warn'},{limit:2,action:'deduct',points:5},{limit:3,action:'freeze',duration:60});
      ladder.append(el('p','各阶段单独累计，触发后清零并进入下一阶段。末级重复执行，强制交卷仅能放末级。撤销单笔不会回退阶段。','note'));
      stages.forEach((s,i)=>{
        const row=el('div','','rec-actions');
        const mode=select('阶段 '+(i+1),penalties);
        mode.value=s.action;
        mode.onchange=()=>{s.action=mode.value;renderStages();};
        function field(key,max,initial,unit){
          const n=el('input','','filter-input');
          s[key]??=initial;
          Object.assign(n,{type:'number',required:true,min:1,max,value:s[key]});
          n.style.width='82px';
          n.setAttribute('aria-label','阶段 '+(i+1)+unit);
          n.oninput=()=>s[key]=+n.value;
          row.append(n,unit);
        }
        row.append(el('strong','第 '+(i+1)+' 阶段'));
        field('limit',30,2,'点');
        row.append(mode);
        if(s.action==='deduct') field('points',100,5,'分');
        if(s.action==='freeze') field('duration',1800,60,'秒');
        if(stages.length>1) row.append(button('移除',()=>{stages.splice(i,1);renderStages();}));
        ladder.append(row);
      });
      if(stages.length<8) ladder.append(button('添加阶段',()=>{stages.push({action:'warn',limit:2});renderStages();}));
    }
    toggle.onchange=renderStages;
    renderStages();
    controls.append(action,button('保存本场规则',async()=>{
      const kinds=Array.from(checks.querySelectorAll(':checked'),n=>n.value);
      const weights={};
      for(const input of checks.querySelectorAll(':checked')) {
        const w=input.parentNode.nextSibling;
        if(!w.value||!w.reportValidity()) throw new Error('权重范围 1～10');
        weights[input.value]=+w.value;
      }
      if(!points.value||!duration.value||!points.reportValidity()||!duration.reportValidity()) throw new Error('扣分范围 1～100，冻结范围 1～1800 秒');
      if(!limit.value || !seconds.value || !limit.reportValidity() || !seconds.reportValidity()) throw new Error('次数为 1～30，合并秒数为 2～120');
      if(toggle.checked && [...ladder.querySelectorAll('input')].some(n=>!n.reportValidity())) return;
      if(!confirm('新规则对后续事件生效，保留已有计次。'+'达到阈值将'+(toggle.checked?stages.map(s=>penalties[s.action]).join(' → '):penalties[action.value])+'。失焦和切屏可能误触发。')) return;
      await api.adminPolicy(data.exam.id,{stages:toggle.checked?stages:[],limit:+limit.value,seconds:+seconds.value,weights,points:+points.value,duration:+duration.value,kinds,action:action.value});
      await refresh();
      settings.open=false;
    }));
    form.append(el('legend','选择预设或自定义，保存后生效'),presets,el('p','勾选行为并设置权重（1～10 点）。扣分或冻结后累计点数清零，可再次触发。冻结期间考试继续计时。','note'),checks,switcher,ladder,controls,
      el('p','粘贴与拖入共用计次间隔，切屏、失焦与退出全屏共用间隔。清空勾选可关闭自动处罚。建议将失焦等偶发行为留给人工判断。','note'));
    settings.append(form);
  }
  rules();
  panel.append(title,settings,toolbar,grid,similarity(data,choose));
  function choose(id) {
    search.value = '';
    filter.value = 'all';
    uid = id;
    draw();
    detail.scrollIntoView({block:'nearest'});
  }
  function draw() {
    const all = data.monitoring;
    const live = data.exam.status === 'active';
    const people = all.filter(m => (m.name+' '+m.username).toLowerCase().includes(search.value.trim().toLowerCase()) &&
      ({all:true,pending:pending(m),linked:linkedEvents(m).length>0,idle:m.events.some(e=>e.kind==='idle'),none:!m.attempts,forced:m.forced})[filter.value])
      .sort((a,b)=>Number(pending(b))-Number(pending(a)) || b.strikes-a.strikes || b.events.length-a.events.length);
    title.textContent = '监考与查重  ·  '+all.filter(pending).length+' 人有新线索  ·  '+all.filter(m=>m.forced).length+' 人强制交卷';
    updated.textContent = people.length+' / '+all.length+' 人 · 展开期间请手动刷新';
    list.replaceChildren();
    detail.replaceChildren();
    const m = people.find(p=>p.uid===uid) || people[0];
    if (!m) { detail.append(el('p','当前没有符合条件的考生','note')); return; }
    uid = m.uid;
    for (const person of people) {
      const b = button(person.name,()=>{ uid=person.uid; draw(); });
      b.append(el('small',person.forced?'强制交卷':pending(person)?'有新线索':person.submitted?'已交卷':person.attempts+' 次提交'));
      b.setAttribute('aria-pressed',String(person===m));
      list.append(b);
      if (person===m) list.scrollTop = b.offsetTop;
    }
    detail.append(el('strong',m.name+' · '+m.username+'　'+(m.forced?'强制交卷':m.submitted?'已交卷':'未交卷')),
      el('p','代码提交 '+m.attempts+' 次　累计扣分设置 '+m.deduction+' 分 '+(m.frozenUntil>Date.now()?'冻结至 '+time(m.frozenUntil):'')+(m.policy?.stages?.length?'　阶段 '+(m.stage+1):'')+'　违规点数 '+m.strikes+' / '+m.limit+'　监考记录 '+m.events.length+' 条','note'));
    for(const [a,b] of linkedEvents(m).slice(-3)) {
      detail.append(el('p',questionCode(b.questionId)+' · '+time(a.at)+' '+VIOLATION_LABEL[a.kind]+'，'+Math.ceil((b.at-a.at)/1000)+' 秒后出现'+VIOLATION_LABEL[b.kind]+'。关联提示，不额外计点。','note'));
    }
    if(m.ledger?.length) {
      const ledger=el('details');
      ledger.append(el('summary','逐笔处罚 · '+m.ledger.length+' 条'));
      for(const item of m.ledger.slice().reverse()){
        const row=el('div','','rec-actions');
        row.append(el('span',time(item.at)+' · '+(item.stage?'第 '+item.stage+' 阶段 · ':'')+penalties[item.penalty]+(item.points?' '+item.points+' 分':item.until?'至 '+time(item.until):'')));
        if(item.revoked) row.append(el('small','已撤销 '+time(item.revoked)));
        else if(item.penalty!=='submit'||live&&m.forced) row.append(button('撤销此笔',async()=>{
          const reason=prompt('撤销 '+m.username+' 的此笔处罚，保留其他处罚和阶段进度。请填写理由');
          if(!reason?.trim()) return;
          await api.adminReviewConduct(data.exam.id,m.uid,'undo',reason.trim(),item.pid);
          await refresh();
        }));
        ledger.append(row);
      }
      detail.append(ledger);
    }
    const log = el('div','','monitor-log');
    for (const e of [...m.events,...m.decisions].sort((a,b)=>b.at-a.at)) {
      const row = el('div');
      row.append(el('small',time(e.at)),el('span',e.decision ?
        (e.decision==='undo'?'撤销处罚 '+e.pid:decisions[e.decision])+' · '+e.actor+' · '+e.reason :
        (VIOLATION_LABEL[e.kind] || e.kind)+(e.kind==='growth'?' · '+Math.ceil(e.elapsed/1000)+' 秒增加 '+e.delta+' 字符':'')+(e.questionId?' · '+questionCode(e.questionId):'')+
        (e.cleared?' · 已清零':e.counted?' · +'+(e.weight||1)+' 点'+(e.penalty?' · '+penalties[e.penalty]+(e.points?e.points+' 分':e.until?'至 '+time(e.until):''):''):' · 仅供复核')));
      log.append(row);
    }
    if (!log.childElementCount) log.textContent = '暂无监考记录';
    detail.append(log,el('p','计次按本场规则执行。无操作、未提交、切屏或代码相似均需人工核实。','note'));
    const actions = el('div','','rec-actions');
    for (const [key,label] of Object.entries(decisions)) {
      if (['warn','submit'].includes(key) && (!live || m.submitted)) continue;
      if (key==='restore' && !m.deduction && !(m.frozenUntil>Date.now())) continue;
      if (key==='clear' && (!live || m.submitted || !m.strikes && !m.stage)) continue;
      if (key==='reopen' && (!live || !m.forced)) continue;
      const b = button(label,async () => {
        const reason = prompt(m.name+'（'+m.username+'） · '+label+'，请填写复核依据（1～200 字）'+
          (key==='clear'||key==='reopen'?'。清零计点并回到第一阶段':key==='confirm'||key==='dismiss'?'。仅记录结论，不改变成绩或计次':''));
        if (reason===null) return;
        if (!reason.trim() || reason.trim().length>200) throw new Error('请填写 1～200 字复核依据');
        if (key==='submit' && !confirm('确认立即结束 '+m.username+' 的作答？若全员交卷，本场将结束，不能恢复。')) return;
        await api.adminReviewConduct(data.exam.id,m.uid,key,reason.trim());
        await refresh();
      });
      if (key==='submit') b.classList.add('monitor-danger');
      actions.append(b);
    }
    detail.append(actions);
  }
  search.oninput = filter.onchange = draw;
  panel.ontoggle = () => {
    if (panel.open) {
      const active = list.querySelector('[aria-pressed=true]');
      if (active) list.scrollTop = active.offsetTop;
    }
  };
  draw();
  return panel;
}

function similarity(data,choose) {
  const id=data.exam.id;
  const events=new Map(data.monitoring.map(m=>[m.uid,m.events]));
  const focus=select('复核范围',{all:'全部匹配',mixed:'仅跨语言',repeat:'同一对考生多题命中',recent:'提交前有异常记录',close:'提交相隔 60 秒以内'});
  const question=select('按题查重',{'':'全卷查重'});
  for(const qid of data.exam.questionIds) question.add(new Option(questionCode(qid),qid));
  const key=p=>JSON.stringify([p.a,p.b].sort());
  function before(uid,at,qid){
    return (events.get(uid)||[]).filter(e=>e.questionId===qid&&!e.cleared&&e.at<=at&&at-e.at<=120000&&
      ['switch-away','window-blur','exit-fullscreen','multi-tab','burst','growth','drop','paste'].includes(e.kind));
  }
  const box = el('section','','monitor-sim');
  const row = el('div','','rec-actions');
  const threshold = select('相似度下限',{'0.85':'≥ 85%','0.95':'≥ 95%','0.75':'≥ 75%','0.65':'≥ 65%（宽松）'});
  const include = el('input');
  include.type = 'checkbox';
  const label = el('label',' 包含短代码与少量重合');
  label.prepend(include);
  const output = el('div');
  let pairs;
  const semantic=el('input');
  semantic.type='checkbox';
  const semanticLabel=el('label',' AI 语义查重（本机）');
  semanticLabel.prepend(semantic);
  const cross=el('input');
  cross.type='checkbox';
  const crossLabel=el('label',' 跨语言（自动启用 AI）');
  crossLabel.prepend(cross);
  let task,stats;
  const stop=button('停止查重',()=>task?.abort());
  stop.hidden=true;
  const partial=el('input');
  partial.type='checkbox';
  const partialLabel=el('label',' 检查局部复用（至少 35 段重合）');
  partialLabel.prepend(partial);
  const history=el('input');
  history.type='checkbox';
  const historyLabel=el('label',' 加查最近 5 次提交');
  historyLabel.prepend(history);
  const scan = button('开始查重',async () => {
    task=new AbortController();
    stop.hidden=false;
    question.disabled=cross.disabled=semantic.disabled=partial.disabled=history.disabled=threshold.disabled = true;
    output.textContent = '正在比较作答…';
    pairs = null;
    try {
      const response=await api.adminSimilarity(id,threshold.value,history.checked,partial.checked,semantic.checked,cross.checked,task.signal,question.value);
      pairs=response.pairs;
      stats=response.stats;
      const counts=new Map();
      for(const p of pairs) counts.set(key(p),(counts.get(key(p))||0)+1);
      for(const p of pairs){
        p.repeats=counts.get(key(p));
        p.recent=[before(p.a,p.ta,p.questionId),before(p.b,p.tb,p.questionId)];
      }
      render();
    } catch (error) { output.textContent = task.signal.aborted?'已停止查重':error.message; }
    finally { stop.hidden=true; question.disabled=cross.disabled=semantic.disabled=partial.disabled=history.disabled=threshold.disabled = false; }
  });
  row.append(el('strong','代码查重'),question,threshold,semanticLabel,crossLabel,historyLabel,partialLabel,label,scan,stop);
  semantic.onchange=partial.onchange=history.onchange=threshold.onchange = () => { pairs=null; output.replaceChildren(); };
  cross.onchange=()=>{if(cross.checked) semantic.checked=true;threshold.onchange();};
  semantic.onchange=()=>{if(!semantic.checked) cross.checked=false;threshold.onchange();};
  question.onchange=threshold.onchange;
  focus.onchange=include.onchange=render;
  box.append(row,focus,el('p','同题跨语言只看语义，同语言取结构和语义较高值。长程序分段重叠比较，显示最高分片段的模型词元位置。相似度仅供复核。加查时每对考生每题保留一组，优先展示较长代码中的最高相似结果。短程序与公共模板容易重合，请结合原文和提交时间核实。','note'),output);
  function render() {
    if (!pairs) return;
    const shown=pairs.filter(p=>(include.checked||!p.short)&&({
      all:true,mixed:p.mixed,repeat:p.repeats>1,recent:p.recent.some(a=>a.length),
      close:p.ta&&p.tb&&Math.abs(p.ta-p.tb)<=60000
    })[focus.value]);
    output.replaceChildren(el('p','显示 '+shown.length+' 组 · 已折叠 '+(pairs.length-shown.length)+' 组'));
    if(stats) output.append(el('small','共命中 '+stats.matched+' 组'+(stats.matched>pairs.length?'，仅保留前 '+pairs.length+' 组（优先非短代码）':'')+' · '+stats.questions+' 题 · '+(stats.versions||0)+' 份作答 · AST 解析 '+(stats.astParsed||0)+' 份，语法回退 '+(stats.astFallback||0)+' 份 · '+(stats.ms/1000).toFixed(1)+' 秒'+(semantic.checked?' · 推理 '+(stats.inferences||0)+' 段 · 缓存复用 '+(stats.hits||0)+' 段 · 去重 '+(stats.duplicates||0)+' 份':'')));
    let offset = 0;
    function more() {
      for (const p of shown.slice(offset,offset+20)) {
        const item = el('div','','monitor-pair'), head = el('div','','rec-actions');
        const code = el('div','','monitor-code');
        const compare = button('对照代码',async () => {
          if (code.childElementCount) { code.replaceChildren(); compare.textContent='对照代码'; return; }
          const rows = await api.adminComparison(id,p);
          rows.forEach((r,i)=>{
            const col = el('div');
            col.append(el('strong',(i?p.bName:p.aName)+' · '+time(r.at)));
            const pre=el('pre','','similarity-lines');
            const ranges=[...(p.lineEvidence||[]),...(p.astEvidence||[])].map(pair=>pair[i]);
            r.code.split('\n').forEach((line,index)=>{
              const number=index+1;
              const row=el('span','','similarity-line'+(ranges.some(range=>number>=range[0]&&number<=range[1])?' is-match':''));
              row.append(el('span',String(number),'similarity-line-no'),el('span',line||' '));pre.append(row);
            });
            col.append(pre);
            code.append(col);
          });
          compare.textContent='收起代码';
        });
        head.append(el('strong',p.similarity+'% · '+questionCode(p.questionId)+' · '+p.language),
          button(p.aName,()=>choose(p.a)),button(p.bName,()=>choose(p.b)),
          el('small',(p.ast!=null?'AST '+p.ast+'% · ':'')+(p.semantic!=null?'语义 '+p.semantic+'% · ':'')+(p.mixed?'跨语言':('整体 '+p.overall+'% · 较短代码覆盖 '+p.coverage+'% · '+p.common+' 段重合'))+(p.match?' · 词元 '+p.match.map(r=>r.join('–')).join(' ↔ '):'')+(p.ta&&p.tb?' · 提交相隔 '+Math.round(Math.abs(p.ta-p.tb)/1000)+' 秒':'')+(p.short?' · 样本较短':'')),compare);
        item.append(head);
        if(p.lineEvidence?.length||p.astEvidence?.length) item.append(el('small','结构重合行已标记，展开对照可查看对应位置。','note'));
        if(p.repeats>1) item.append(el('small','本次返回结果中，两人有 '+p.repeats+' 道题命中。'));
        p.recent.forEach((list,i)=>{
          if(!list.length) return;
          const label=i?p.bName:p.aName;
          item.append(el('p',label+' · 提交前 2 分钟内（仅供复核） '+list.slice(-4).map(e=>time(e.at)+' '+VIOLATION_LABEL[e.kind]).join('，'),'note'));
        });
        item.append(code);
        output.append(item);
      }
      offset+=20;
      if (offset<shown.length) {
        const next = button('再显示 20 组',()=>{ next.remove(); more(); });
        output.append(next);
      }
    }
    more();
  }
  return box;
}
