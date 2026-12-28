import {parentPort} from 'node:worker_threads';
import {parser as pythonParser} from '@lezer/python';
import {parser as cppParser} from '@lezer/cpp';
import {createHash} from 'node:crypto';
const KEEP_WORDS = new Set([
  'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break',
  'class', 'continue', 'def', 'del', 'elif', 'else', 'except', 'finally', 'for',
  'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not',
  'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield',
  'print', 'input', 'range', 'len', 'int', 'str', 'float', 'list', 'dict',
  'set', 'tuple', 'map', 'sum', 'min', 'max', 'abs', 'sorted', 'enumerate',
  'zip', 'reversed', 'open', 'format', 'join', 'split', 'append',
]);

/**
 * 代码归一化：去注释、压空白、把变量名换成占位符。
 *
 * 不做变量名归一化的话，改个变量名相似度就掉到 0 —— 那查重就没意义了。
 * 反过来也不能太激进，否则「两个人都写 for i in range(n)」会被误判成抄袭，
 * 所以关键字与常用内建保留原样。
 */
for (const word of 'auto bool char const double long short unsigned void struct case switch do sizeof include main return scanf printf cout cin std using namespace vector string endl true false'.split(' ')) KEEP_WORDS.add(word);

// 按语言跳过注释，保留字面量、运算符和同一变量的重复引用。
function features(code, language) {
  const py = language === 'python';
  const pattern = py
    ? /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|#[^\n]*|[\p{L}_][\p{L}\p{N}_]*|\d+|\/\/|==|!=|<=|>=|\S/gu
    : /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\/\/[^\n]*|\/\*[\s\S]*?\*\/|[\p{L}_][\p{L}\p{N}_]*|\d+|<<|>>|==|!=|<=|>=|\S/gu;
  const names = new Map(), grams = new Set(), positions = new Map(), window = [], lines = [];
  let line = 1, cursor = 0;
  let tokens = 0;
  for (const match of code.matchAll(pattern)) {
    const raw = match[0];
    for (let i=cursor;i<match.index;i++) if (code[i] === '\n') line++;
    cursor = match.index;
    if (py ? raw.startsWith('#') : /^\/[/*]/.test(raw)) continue;
    let token = raw;
    if (/^[\p{L}_]/u.test(raw) && !KEEP_WORDS.has(raw)) {
      if (!names.has(raw)) names.set(raw,'@'+names.size);
      token = names.get(raw);
    }
    tokens++;
    window.push(token);
    lines.push(line);
    if (window.length > 7) { window.shift(); lines.shift(); }
    if (window.length === 7) {
      const gram=JSON.stringify(window);
      grams.add(gram);
      if(!positions.has(gram))positions.set(gram,[lines[0],line]);
    }
  }
  if (tokens && !grams.size) grams.add(JSON.stringify(window));
  return {language,grams,tokens,positions};
}


// Parse the complete grammar tree, and fingerprint nested expressions/statements
// without formatting or identifier spelling. Syntax-error trees are excluded.
function syntaxFeatures(code, language) {
  const tree = (language === 'python' ? pythonParser : cppParser).parse(code);
  const breaks = [0];
  for (let i=0;i<code.length;i++) if(code[i]==='\n')breaks.push(i+1);
  const lineOf = offset => {
    let lo=0,hi=breaks.length;
    while(lo+1<hi){const mid=(lo+hi)>>1;if(breaks[mid]<=offset)lo=mid;else hi=mid;}
    return lo+1;
  };
  const fragments=new Map();
  let errors=0,nodes=0;
  function visit(node,depth=0){
    if(depth>256){errors++;return {hash:'depth',size:1};}
    if(node.type.isError){errors++;return {hash:'error',size:1};}
    if(/Comment/.test(node.name))return null;
    const children=[];
    for(let child=node.firstChild;child;child=child.nextSibling){const item=visit(child,depth+1);if(item)children.push(item);}
    const size=1+children.reduce((n,item)=>n+item.size,0);
    nodes++;
    let label=node.name;
    if(!children.length && !/^(Identifier|VariableName|PropertyName|TypeIdentifier|FieldIdentifier)$/.test(label))label+=':'+code.slice(node.from,node.to);
    const hash=createHash('sha256').update(JSON.stringify([label,...children.map(item=>item.hash)])).digest('hex').slice(0,24);
    if(size>=5 && children.length && !/^(Script|Program|Body|CompoundStatement)$/.test(node.name)){
      if(!fragments.has(hash))fragments.set(hash,[lineOf(node.from),lineOf(Math.max(node.from,node.to-1))]);
    }
    return {hash,size};
  }
  visit(tree.topNode);
  return {fragments:errors?new Map():fragments,nodes,errors};
}
function syntaxCompare(x,y){
  const a=x.syntax.fragments,b=y.syntax.fragments;
  if(!a.size||!b.size)return {score:0,common:0};
  let common=0;
  for(const key of a.keys())if(b.has(key))common++;
  return {score:common/(a.size+b.size-common),common};
}


function compare(x,y,opts) {
  const {semantic,cross,threshold,partial}=opts;
  const mixed=x.language!==y.language;
  if((mixed&&!cross)||!x.tokens||!y.tokens) return;
  const [small,big]=x.grams.size<y.grams.size?[x.grams,y.grams]:[y.grams,x.grams];
  let common=0, cosine=0, match=null;
  const ast=mixed?{score:0,common:0}:syntaxCompare(x,y);
  const astScore=ast.common>=8?ast.score:0;
  if(semantic) {
    for(const a of x.segments) for(const b of y.segments){
      const u=a.vector,v=b.vector;
      let dot=u===v?1:0;
      if(u!==v) for(let i=0;i<u.length;i++) dot+=u[i]*v[i];
      if(dot>cosine) {
        cosine=Math.min(1,dot);
        match=[[a.start,a.end],[b.start,b.end]];
      }
    }
  }
  if(Math.max(cosine,astScore)<threshold && (mixed || ((!partial||small.size<35)&&small.size<threshold*big.size))) return;
  if(!mixed) {
    if(small===big) common=small.size;
    else for(const g of small) if(big.has(g)) common++;
  }
  const overall=common/(small.size+big.size-common),coverage=common/small.size;
  const score=Math.max(cosine,astScore,partial&&common>=35?coverage:overall);
  if(score<threshold) return;
  return {ta:x.at,tb:y.at,similarity:Math.round(score*100),mixed,
    language:mixed?x.language+' ↔ '+y.language:x.language,
    semantic:semantic?Math.round(cosine*100):null,match,common,
    ast:!mixed&&x.syntax.fragments.size&&y.syntax.fragments.size?Math.round(ast.score*100):null,astCommon:ast.common,
    overall:Math.round(overall*100),coverage:Math.round(coverage*100),
    tokens:[x.tokens,y.tokens],short:Math.min(x.tokens,y.tokens)<30||(common<12&&ast.common<8&&cosine<threshold)};
}

const order=(a,b)=>Number(a.short)-Number(b.short)||b.similarity-a.similarity||b.common-a.common;
async function scan({qid,groups,opts}){
  const stats={hits:0,inferences:0,duplicates:0,versions:0,segments:0,matched:0,astParsed:0,astFallback:0};
  const unique=new Map(), pairs=[];
  const model=opts.semantic?await import('../tools/local-ai/embed.mjs'):null;
  for(const group of groups){
    const seen=new Set();
    group.items=[];
    for(const {plain,language,at} of group.versions){
      const key=language+'\0'+plain;
      if(seen.has(key)) continue;
      seen.add(key);
      let item=unique.get(key);
      if(!item){
        item=features(plain,language);
        item.syntax=syntaxFeatures(plain,language);
        stats[item.syntax.errors?'astFallback':'astParsed']++;
        if(model && item.tokens) item.segments=await model.segments(plain,stats);
        unique.set(key,item);
      } else stats.duplicates++;
      stats.versions++;
      stats.segments+=item.segments?.length||0;
      group.items.push({...item,at});
    }
    delete group.versions;
  }
  unique.clear();
  for(let i=0;i<groups.length;i++) for(let j=i+1;j<groups.length;j++){
    const a=groups[i],b=groups[j];
    let best, bestSources;
    for(const x of a.items) for(const y of b.items){
      const hit=compare(x,y,opts);
      if(hit&&(!best||order(hit,best)<0)) { best=hit; bestSources=[x,y]; }
    }
    if(!best) continue;
    if(!best.mixed && best.common){
      const [x,y]=bestSources;
      const evidence=[];
      for(const [gram,range] of x.positions){
        const other=y.positions.get(gram);
        if(other && !evidence.some(row=>row[0][0]===range[0]&&row[1][0]===other[0])) evidence.push([range,other]);
        if(evidence.length>=12)break;
      }
      best.lineEvidence=evidence;
    }
    if(best.astCommon){
      const [x,y]=bestSources;const evidence=[];
      for(const [key,range] of x.syntax.fragments){const other=y.syntax.fragments.get(key);if(other)evidence.push([range,other]);if(evidence.length>=12)break;}
      best.astEvidence=evidence;
    }
    stats.matched++;
    pairs.push({...best,questionId:qid,a:a.userId,b:b.userId});
    if(pairs.length>=4000) pairs.sort(order).length=2000;
  }
  return {stats,pairs:pairs.sort(order).slice(0,2000)};
}
parentPort.on('message', async job=>{
  try {
    if(job.warm){
      const model=await import('../tools/local-ai/embed.mjs');
      await model.segments('print(sum([1,2]))',{hits:0,inferences:0});
      parentPort.postMessage({ready:true});
    }else parentPort.postMessage(await scan(job));
  }
  catch(error){parentPort.postMessage({error:error.message});}
});
