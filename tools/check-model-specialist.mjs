import {mkdtempSync,writeFileSync,readFileSync,existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {alignPythonRefactor,normalizePythonSelection} from '../public/js/p0.js';
import os from 'node:os';
import {IMAGES} from '../server/docker.js';
import path from 'node:path';
process.env.PYEXAM_DATA_DIR=mkdtempSync(path.join(os.tmpdir(),'judge-specialist-'));
const {infer,manageAI,aiManagement,refreshAIResources,aiStatus}=await import('../server/ai-engine.js');
const {promptFor}=await import('../server/tutor.js');
const cfg=aiManagement().config;
const customModels=[];
customModels.push({id:'mellum-21',label:'JetBrains Mellum 2.1',file:'Mellum2.1-12B-A2.5B-Instruct-MXFP4_MOE.gguf'});
customModels.push({id:'mellum-thinking',label:'JetBrains Mellum 2.1 Thinking',file:'Mellum2.1-12B-A2.5B-Thinking-MXFP4_MOE.gguf'});
customModels.push({id:'devstral-24b',label:'Mistral Devstral Small 2 24B',file:'Devstral-Small-2-24B-Instruct-2512-Q3_K_M.gguf'});
customModels.push({id:'qwen3-coder-30b',label:'Qwen3-Coder-30B-A3B-Instruct',file:'Qwen3-Coder-30B-A3B-Instruct-Q3_K_M.gguf'},{id:'deepseek-coder-v2',label:'DeepSeek-Coder-V2-Lite-Instruct',file:'DeepSeek-Coder-V2-Lite-Instruct-Q4_K_M.gguf'});
const [status]=await manageAI({action:'save',config:{...cfg,customModels,textKV:'q8_0',primaryTextModel:'advanced'}});
if(status!==200)throw Error('config');
const tests=[
 {task:'complete',material:'Python\ndef count_even(nums):\n    return <CURSOR>',source:a=>{const prefix='def count_even(nums):\n    return ';return prefix+normalizePythonSelection(a,prefix,prefix.length,'complete')+'\n';},test:'assert count_even([])==0\nassert count_even([-2,0,1,4,5])==3\nassert count_even([1,3,7])==0'},
 {task:'refactor',material:'Python\ndef total_positive(nums):\n<START>    total = 0\n    for value in nums:\n        if value > 0:\n            total += value\n    return total<END>\n',source:a=>{const original='def total_positive(nums):\n    total = 0\n    for value in nums:\n        if value > 0:\n            total += value\n    return total';return 'def total_positive(nums):\n'+alignPythonRefactor(normalizePythonSelection(a,original,original.indexOf('    total'),'refactor'),original,original.indexOf('    total'))+'\n';},test:'assert total_positive([])==0\nassert total_positive([-3,2,0,4])==6\nassert total_positive([-5,-1])==0'},
 {task:'translate',material:'目标语言：Python\n#include <iostream>\nusing namespace std;\nint main(){ int n; cin >> n; long long ans=0,x; for(int i=0;i<n;++i){cin>>x; if(x%2==0)ans+=x;} cout<<ans<<"\\n"; }',source:a=>a,test:null}
];
function isolated(source,test){
 const program=test?source+'\n'+test+'\nprint("PASS")':source;
 const args=['run','--rm','--network','none','--read-only','--memory','128m','--pids-limit','32','-i',IMAGES.python,'python','-I','-'];
 if(!test){
  // Use python -c to keep input separate from generated source.
  args[args.length-1]='-c';args.push(program);
 }
 const result=spawnSync('docker',args,{input:test?program:'5\n-2 0 3 4 9\n',encoding:'utf8',timeout:25000,windowsHide:true});
 return {passed:result.status===0&&(test?result.stdout.trim()==='PASS':result.stdout.trim()==='2'),error:result.stderr?.slice(0,200)};
}
const reportPath=process.env.CODER_SPECIALIST_REPORT||'tools/local-ai/model-comparison-specialist.json';
const reports=existsSync(reportPath)?JSON.parse(readFileSync(reportPath,'utf8')):[];
const retry=process.argv.includes('--retry-failed');
const selected=process.argv.slice(2).filter(id=>id!=='--retry-failed').length?process.argv.slice(2).filter(id=>id!=='--retry-failed'):['deepseek-coder-v2'];
try{
 for(const model of selected.filter(id=>retry||!reports.some(row=>row.model===id&&row.rows.length===tests.length))){
  const previous=reports.find(row=>row.model===model);
  const rows=retry&&previous?previous.rows.filter(row=>row.passed):[];
  for(const item of tests.filter(item=>!rows.some(row=>row.task===item.task))){
   const began=Date.now();
   const [status,result]=await infer('coder',{model,task:item.task,material:item.material,prompt:promptFor(item.task,item.material,true),temperature:0,maxTokens:model==='mellum-thinking'?1800:700,reasoning:model==='mellum-thinking'});
   const ms=Date.now()-began;let answer=String(result.answer||'').trim().replace(/^\x60\x60\x60(?:python)?\s*|\s*\x60\x60\x60$/gi,'');
   const grade=status===200&&result.model===model?isolated(item.source(answer),item.test):{passed:false,error:result.error};
   await refreshAIResources();
   rows.push({task:item.task,status,actual:result.model,ms,gpu:aiStatus().gpuMemory,answer,...grade});
   console.log(model,item.task,grade.passed,ms,aiStatus().gpuMemory?.used,grade.error||'');
  }
  if(previous)reports.splice(reports.indexOf(previous),1);
  reports.push({model,rows});writeFileSync(reportPath,JSON.stringify(reports,null,2));
 }
}finally{await manageAI({action:'release'});}

