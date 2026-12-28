import {prepare} from './runtime.js';
import {judge,normalize} from './judge.js';
import {readFile} from 'node:fs/promises';
import {infer,aiStatus,refreshAIResources} from './ai-engine.js';
import {promptFor,taskKindOf} from './tutor.js';
import {checkOutput} from './pro-judge.js';
const invalid=message=>Object.assign(Error(message),{status:400});
export async function differential(body,progress,run){
  const {reference,candidate,language='python'}=body;
  if(!['python','c','cpp'].includes(language)||![reference,candidate].every(s=>typeof s==='string'&&s.trim()&&s.length<=16000))throw invalid('请选择语言并填写两份程序');
  const inputs=Array.isArray(body.inputs)?[...body.inputs]:[];
  if(body.random){let seed=Number(body.seed)>>>0;const count=Math.min(30,Math.max(1,Number(body.count)||10));for(let i=0;i<count;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;const a=seed%201-100;seed=(Math.imul(seed,1664525)+1013904223)>>>0;inputs.push(`${a} ${seed%201-100}`);}}
  if(!inputs.length||inputs.length>40||!inputs.every(s=>typeof s==='string'&&s.length<=8192))throw invalid('需要 1～40 组输入，每组最多 8192 字符');
  return run(async()=>{
    const a=await prepare(language,reference,{dockerOnly:true,timeoutMs:2000});let b;
    try{b=await prepare(language,candidate,{dockerOnly:true,timeoutMs:2000});if(a.compileError||b.compileError)return {ok:false,error:'参考解或待测程序编译失败'};
      const rows=[];for(const [i,input] of inputs.entries()){progress({done:i,total:inputs.length,label:'对拍'});const x=await a.run(input,{timeoutMs:2000}),y=await b.run(input,{timeoutMs:2000});rows.push({input,reference:x.out.slice(0,4096),actual:y.out.slice(0,4096),referenceExit:x.exit,exit:y.exit,ms:y.ms,ok:x.exit===0&&y.exit===0&&!x.overMem&&!y.overMem&&checkOutput(y.out,{expected:x.out},normalize)});}progress({done:inputs.length,total:inputs.length});return {ok:rows.every(r=>r.ok),rows};
    }finally{await a.cleanup();await b?.cleanup();}
  });
}
export async function verifyCode(body,progress,run){
  const {code,language,tests}=body;if(!['python','c','cpp'].includes(language)||typeof code!=='string'||!code.trim()||code.length>16000||!Array.isArray(tests)||!tests.length||tests.length>30||!tests.every(t=>typeof t.input==='string'&&typeof t.expected==='string'&&t.input.length<=8192&&t.expected.length<=8192))throw invalid('请提供合法程序及 1～30 组输入和预期输出');
  return run(()=>judge(code,tests,{language,dockerOnly:true,timeoutMs:2000,score:100,showAll:true,onProgress:p=>progress({done:p.index||0,total:tests.length,label:p.phase})}));
}
export async function benchmark(body,progress){
  const models=body.models;if(!Array.isArray(models)||!models.length||models.length>3||!models.every(id=>aiStatus('admin').catalog.some(m=>m.id===id&&m.installed&&id!=='auto')))throw invalid('请选择已安装的模型');
  const data=JSON.parse(await readFile(new URL('../tools/eval/ai-tutor/benchmark.json',import.meta.url),'utf8'));
  const cases=data.cases.slice(0,Math.min(29,Math.max(1,Number(body.limit)||5)));const rows=[];const total=models.length*cases.length;
  for(const model of models)for(const item of cases){await progress({done:rows.length,total,label:model+' · '+item.id});const start=Date.now();const [status,result]=await infer(taskKindOf(item.task),{model,task:item.task,material:item.material,prompt:promptFor(item.task,item.material,true)});const text=String(result.answer||'');const missing=(item.must||[]).filter(rule=>rule.startsWith('re:')?!new RegExp(rule.slice(3),'i').test(text):!text.toLowerCase().includes(rule.toLowerCase()));const countFails=(item.counts||[]).filter(r=>(text.match(new RegExp(r.pattern,'gm'))||[]).length<r.min).length;const violations=(item.forbid||[]).filter(w=>text.toLowerCase().includes(w.toLowerCase()));const score=status===200&&text.trim().length>=20?Math.max(0,Math.round(70*(1-missing.length/Math.max(1,(item.must||[]).length))+30*(1-countFails/Math.max(1,(item.counts||[]).length)))-35*violations.length):0;await refreshAIResources();rows.push({model,actualModel:result.model,status,task:item.task,id:item.id,score,ms:Date.now()-start,missing,countFails,violations,gpu:aiStatus('admin').gpuMemory,answer:text.slice(0,6000)});}
  await progress({done:total,total});return {ok:rows.every(r=>r.status===200),rows};
}
