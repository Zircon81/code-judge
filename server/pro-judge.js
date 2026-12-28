export function validateTestOptions(test) {
  const options={};
  if(test.checker!==undefined){
    const c=test.checker;
    if(!c||!['exact','tokens','float','unordered-lines','alternatives','custom'].includes(c.mode))throw Object.assign(Error('无效判题模式'),{status:400});
    options.checker={mode:c.mode};
    if(c.mode==='float'){
      const tolerance=Number(c.tolerance??1e-6);
      if(!Number.isFinite(tolerance)||tolerance<=0||tolerance>0.1)throw Object.assign(Error('浮点误差需在 0～0.1 之间'),{status:400});
      options.checker.tolerance=tolerance;
    }
    if(c.mode==='custom'){
      if(typeof c.code!=='string'||!c.code.trim()||c.code.length>16000)throw Object.assign(Error('自定义判题器需为 1～16000 字符 Python 代码'),{status:400});
      options.checker.code=c.code;
    }
    if(c.mode==='alternatives'){
      if(!Array.isArray(c.outputs)||c.outputs.length>20||!c.outputs.every(x=>typeof x==='string'&&x.length<=65536))throw Object.assign(Error('合法输出列表无效'),{status:400});
      options.checker.outputs=c.outputs;
    }
  }
  if(test.group!==undefined){
    if(!/^[\w-]{1,32}$/.test(test.group)||!Number.isFinite(test.weight)||test.weight<=0||test.weight>1000)throw Object.assign(Error('子任务名称或权重无效'),{status:400});
    options.group=test.group;options.weight=test.weight;
  }
  return options;
}
export function checkOutput(actual,test,normalize){
  const mode=test.checker?.mode||'exact',expected=test.expected;
  const tokens=x=>normalize(x).trim().split(/\s+/).filter(Boolean);
  if(mode==='tokens')return JSON.stringify(tokens(actual))===JSON.stringify(tokens(expected));
  if(mode==='unordered-lines')return JSON.stringify(normalize(actual).split('\n').sort())===JSON.stringify(normalize(expected).split('\n').sort());
  if(mode==='alternatives')return [expected,...test.checker.outputs].some(x=>normalize(actual)===normalize(x));
  if(mode==='float'){
    const a=tokens(actual),b=tokens(expected),tol=test.checker.tolerance;
    return a.length===b.length&&a.every((x,i)=>{const y=b[i];if(!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(x)||!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(y))return x===y;const n=Number(x),m=Number(y);return Number.isFinite(n)&&Number.isFinite(m)&&Math.abs(n-m)<=tol*Math.max(1,Math.abs(m));});
  }
  return normalize(actual)===normalize(expected);
}
export function defaultGroups(tests){
  if(!Array.isArray(tests)||tests.length<2||tests.some(t=>t.group))return tests;
  const basic=Math.max(1,Math.round(tests.length*0.4));
  return tests.map((test,i)=>({...test,group:i<basic?'basic':'full',weight:i<basic?40:60}));
}
export function scoreTests(tests,cases,score){
  const groups=new Map();
  defaultGroups(tests).forEach((test,i)=>{const key=test.group?'group:'+test.group:'case:'+i;const item=groups.get(key)||{weight:test.group?test.weight:1,passed:true};item.passed&&=Boolean(cases[i]?.passed);groups.set(key,item);});
  const total=[...groups.values()].reduce((n,x)=>n+x.weight,0);
  return total?Math.round(score*[...groups.values()].reduce((n,x)=>n+(x.passed?x.weight:0),0)/total):0;
}
