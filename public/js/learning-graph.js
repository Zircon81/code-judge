

const NS='http://www.w3.org/2000/svg';
function node(tag,text){const el=document.createElement(tag);if(text!==undefined)el.textContent=text;return el;}
function svgNode(tag,attrs={},text){const el=document.createElementNS(NS,tag);for(const [name,value] of Object.entries(attrs))el.setAttribute(name,String(value));if(text!==undefined)el.textContent=text;return el;}
export function graphLayout(graph){
 const byId=new Map(graph.nodes.map(item=>[item.topic,item]));
 const levels=new Map();
 function depth(item,visiting=new Set()){
  if(levels.has(item.topic))return levels.get(item.topic);
  if(visiting.has(item.topic))return 0;
  const next=new Set(visiting).add(item.topic),parents=(item.prerequisites||[]).filter(key=>byId.has(key));
  const result=parents.length?1+Math.max(...parents.map(key=>depth(byId.get(key),next))):0;
  levels.set(item.topic,result);return result;
 }
 const columns=new Map();
 for(const item of graph.nodes){const level=depth(item);if(!columns.has(level))columns.set(level,[]);columns.get(level).push(item);}
 const positions=new Map(),rows=Math.max(1,...[...columns.values()].map(items=>items.length));
 for(const [col,items] of columns)items.forEach((item,index)=>positions.set(item.topic,{x:20+col*200,y:20+(rows-items.length)*43+index*86}));
 return {positions,width:Math.max(1,columns.size)*200+20,height:rows*86+20};
}
export function renderLearningGraph(host,graph,{onFocus}={}){
 const layout=graphLayout(graph);const byId=new Map(graph.nodes.map(node=>[node.topic,node]));
 const toolbar=node('div');toolbar.className='knowledge-graph-toolbar';
 const query=node('input');query.type='search';query.className='filter-input';query.placeholder='搜索专题';query.setAttribute('aria-label','搜索知识图谱专题');
 const button=(label,fn)=>{const b=node('button',label);b.type='button';b.className='btn small';b.onclick=fn;return b;};
 const frame=node('div');frame.className='knowledge-graph-frame';
 const svg=svgNode('svg',{viewBox:'0 0 '+layout.width+' '+layout.height,role:'group','aria-label':'知识图谱，选择节点查看前置和后续知识'});
 const layer=svgNode('g');svg.append(layer);frame.append(svg);
 const detail=node('aside');detail.className='knowledge-graph-detail';detail.setAttribute('aria-live','polite');
 const legend=node('div');legend.className='knowledge-graph-legend';legend.textContent='绿色：较熟练　橙色：需巩固　灰色：暂无样本　箭头：前置知识';
 const edges=[];const cards=new Map();let selected='',scale=1,tx=0,ty=0;
 const transform=()=>layer.setAttribute('transform','translate('+tx+' '+ty+') scale('+scale+')');
 const zoom=amount=>{scale=Math.max(.65,Math.min(3,scale*amount));transform();};
 toolbar.append(query,button('−',()=>zoom(.85)),button('+',()=>zoom(1.18)),button('重置视图',()=>{scale=1;tx=ty=0;query.value='';filter();transform();}));
 host.append(toolbar,legend,frame,detail);
 const defs=svgNode('defs');const arrow=svgNode('marker',{id:'knowledge-arrow',markerWidth:7,markerHeight:7,refX:6,refY:3.5,orient:'auto'});arrow.append(svgNode('path',{d:'M0 0 L7 3.5 L0 7Z',class:'knowledge-edge-arrow'}));defs.append(arrow);svg.prepend(defs);
 for(const edge of graph.edges){const from=layout.positions.get(edge.from),to=layout.positions.get(edge.to);if(!from||!to)continue;
  const x1=from.x+160,y1=from.y+30,x2=to.x,y2=to.y+30,mid=(x1+x2)/2;
  const path=svgNode('path',{d:'M'+x1+' '+y1+' C'+mid+' '+y1+' '+mid+' '+y2+' '+x2+' '+y2,class:'knowledge-edge','marker-end':'url(#knowledge-arrow)'});layer.append(path);edges.push({edge,path});
 }
 function focus(id){
  selected=id;const item=byId.get(id);if(!item)return;
  detail.replaceChildren(node('h4',item.title),node('p',item.probability===null?'暂无个人练习样本':'估计掌握度 '+Math.round(item.probability*100)+'% · 已练 '+item.attempted+'/'+item.total+' 题 · 最近通过 '+item.solved+' 题'));
  const related=graph.edges.filter(e=>e.from===id||e.to===id);
  for(const [label,neighbors] of [['前置知识',related.filter(e=>e.to===id).map(e=>e.from)],['后续知识',related.filter(e=>e.from===id).map(e=>e.to)]]){
   const row=node('div');row.className='knowledge-graph-related';row.append(node('strong',label));for(const key of neighbors)row.append(button(byId.get(key)?.title||key,()=>focus(key)));if(!neighbors.length)row.append(node('small','无'));detail.append(row);
  }
  if(onFocus)detail.append(button('以此专题调整学习路径',()=>onFocus(id)));
  filter();
 }
 function filter(){
  const q=query.value.trim().toLowerCase();
  const neighbors=new Set([selected,...graph.edges.filter(e=>e.from===selected||e.to===selected).flatMap(e=>[e.from,e.to])]);
  for(const [id,card] of cards){const item=byId.get(id);card.classList.toggle('is-muted',!!q&&!item.title.toLowerCase().includes(q)&&!id.includes(q));card.classList.toggle('is-selected',id===selected);card.classList.toggle('is-related',!!selected&&neighbors.has(id));}
  for(const {edge,path} of edges)path.classList.toggle('is-selected',edge.from===selected||edge.to===selected);
 }
 for(const item of graph.nodes){
  const pos=layout.positions.get(item.topic);const g=svgNode('g',{transform:'translate('+pos.x+' '+pos.y+')',class:'knowledge-node '+(item.probability===null?'unknown':item.probability>=.75?'strong':'weak'),tabindex:0,role:'button','aria-label':item.title,'data-topic':item.topic});
  g.append(svgNode('rect',{width:160,height:60,rx:10}),svgNode('text',{x:12,y:23,class:'knowledge-node-title'},item.title.length>10?item.title.slice(0,10)+'…':item.title),svgNode('text',{x:12,y:44,class:'knowledge-node-value'},item.probability===null?'暂无样本':Math.round(item.probability*100)+'% · '+item.solved+'/'+item.attempted+' 题'));
  g.append(svgNode('title',{},item.title));g.addEventListener('click',()=>focus(item.topic));g.addEventListener('keydown',event=>{if(['Enter',' '].includes(event.key)){event.preventDefault();focus(item.topic);}});layer.append(g);cards.set(item.topic,g);
 }
 query.addEventListener('input',filter);
 let drag=null;
 svg.addEventListener('pointerdown',event=>{if(event.target.closest('.knowledge-node'))return;drag={x:event.clientX,y:event.clientY,tx,ty};svg.setPointerCapture(event.pointerId);});
 svg.addEventListener('pointermove',event=>{if(!drag)return;const rect=svg.getBoundingClientRect();tx=drag.tx+(event.clientX-drag.x)*layout.width/Math.max(1,rect.width);ty=drag.ty+(event.clientY-drag.y)*layout.height/Math.max(1,rect.height);transform();});
 for(const name of ['pointerup','pointercancel'])svg.addEventListener(name,()=>drag=null);
 svg.addEventListener('wheel',event=>{if(!event.ctrlKey)return;event.preventDefault();zoom(event.deltaY<0?1.12:.9);},{passive:false});
 detail.append(node('p','选择任意专题，查看掌握证据、前置与后续知识。'));
}

