import {mkdtempSync,writeFileSync,readFileSync,existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
process.env.PYEXAM_DATA_DIR=mkdtempSync(path.join(os.tmpdir(),'judge-model-eval-'));
const {infer,manageAI,aiManagement,refreshAIResources,aiStatus}=await import('../server/ai-engine.js');
const config=aiManagement().config;
const customModels=[];
customModels.push({id:'mellum-21',label:'JetBrains Mellum 2.1',file:'Mellum2.1-12B-A2.5B-Instruct-MXFP4_MOE.gguf'});
customModels.push({id:'mellum-thinking',label:'JetBrains Mellum 2.1 Thinking',file:'Mellum2.1-12B-A2.5B-Thinking-MXFP4_MOE.gguf'});
customModels.push({id:'devstral-24b',label:'Mistral Devstral Small 2 24B',file:'Devstral-Small-2-24B-Instruct-2512-Q3_K_M.gguf'});
customModels.push({id:'qwen3-coder-30b',label:'Qwen3-Coder-30B-A3B-Instruct',file:'Qwen3-Coder-30B-A3B-Instruct-Q3_K_M.gguf'},{id:'deepseek-coder-v2',label:'DeepSeek-Coder-V2-Lite-Instruct',file:'DeepSeek-Coder-V2-Lite-Instruct-Q4_K_M.gguf'});
const [saved]=await manageAI({action:'save',config:{...config,customModels,textKV:'q8_0'}});
if(saved!==200)throw Error('Configuration failed');
const problems=[
 {name:'前缀和计数',prompt:'实现 Python 函数 count_intervals(a,k)，返回非空连续区间的和为 k 的倍数的数量。a 可以含负数，长度最大 100000，k 为正整数。必须 O(n) 时间。仅输出完整 Python 代码。',test:`
import random
random.seed(31)
for n in range(1,25):
 for k in range(1,9):
  a=[random.randrange(-9,10) for _ in range(n)]
  assert count_intervals(a,k)==sum(sum(a[l:r])%k==0 for l in range(n) for r in range(l+1,n+1))
assert count_intervals([0]*100000,1)==5000050000
`},
 {name:'八方向迷宫',prompt:'实现 Python 函数 can_reach(grid)，grid 是正方形二维列表，0 可走、1 障碍、2 宝藏，从 (0,0) 出发可向八方向移动，允许斜穿两个障碍的角，返回 bool。允许起点就是宝藏，输入保证仅一个宝藏。仅输出完整 Python 代码。',test:`
assert can_reach([[2]]) is True
assert can_reach([[0,1],[1,2]]) is True
assert can_reach([[0,1,1],[1,1,1],[1,1,2]]) is False
assert can_reach([[0,0,1],[1,0,1],[1,1,2]]) is True
assert can_reach([[0,1,2],[0,1,1],[0,0,0]]) is False
`},
 {name:'面向对象借阅',prompt:'实现 Python 类 Library，构造函数无需参数。add(code,count) 增加已有或新书的库存总量和可借量，返回 None，count 必须为正否则抛 ValueError。borrow(code) 库存可借量足够时减1并返回 True，否则 False。give_back(code) 仅已借出至少一本时归还并返回 True，否则 False。available(code) 返回可借数量，未知书为0。仅输出完整 Python 类代码。',test:`
x=Library()
assert x.available('A')==0 and x.borrow('A') is False and x.give_back('A') is False
assert x.add('A',2) is None
assert x.borrow('A') is True and x.borrow('A') is True and x.borrow('A') is False
assert x.give_back('A') is True and x.available('A')==1
x.add('A',3)
assert x.available('A')==4 and x.give_back('A') is True and x.give_back('A') is False
try:
 x.add('B',0)
 raise AssertionError('should reject')
except ValueError: pass
assert x.available('B')==0
`}
];
const reportFile=process.env.CODER_PROJECT_REPORT||'tools/local-ai/model-comparison-project.json';
const reports=existsSync(reportFile)?JSON.parse(readFileSync(reportFile,'utf8')):[];
const regrade=process.argv.includes('--regrade');
if(regrade){
 for(const record of reports){
  for(const row of record.cases){
   if(row.passed||row.status!==200||row.actual!==record.model||!/docker API|daemon is running|npipe:|dockerDesktopLinuxEngine/i.test(row.error||''))continue;
   const problem=problems.find(item=>item.name===row.name);
   const source=String(row.answer||'').trim().replace(/^\x60\x60\x60(?:python)?\s*|\s*\x60\x60\x60$/gi,'');
   const run=spawnSync('docker',['run','--rm','--network','none','--read-only','--memory','128m','--pids-limit','32','-i','docker.m.daocloud.io/library/python:3.12-alpine','python','-I','-'],{input:source+'\n'+problem.test+'\nprint("PASS")',encoding:'utf8',timeout:25000,windowsHide:true});
   row.passed=run.status===0&&run.stdout.includes('PASS');
   row.error=run.stderr?.slice(0,200);
   console.log(record.model,row.name,row.passed,row.error||'');
  }
 }
 writeFileSync(reportFile,JSON.stringify(reports,null,2));
}
const retryFailed=process.argv.includes('--retry-failed');
const requested=process.argv.slice(2).filter(x=>x!=='--retry-failed');
const models=regrade?[]:requested.length?requested:['advanced','deepseek-coder-v2'];
try{
 for(const model of models.filter(id=>retryFailed||!reports.some(row=>row.model===id&&row.cases.length===problems.length))){
  const previous=reports.find(row=>row.model===model);
  const record={model,cases:retryFailed&&previous?previous.cases.filter(row=>row.passed):[]};
  for(const problem of problems.filter(problem=>!record.cases.some(row=>row.name===problem.name))){
   const time=Date.now();
   const [status,result]=await infer('coder',{model,prompt:problem.prompt+'\nReturn only the complete executable code. No explanation, examples, demo invocation, or markdown.',temperature:0,maxTokens:model==='mellum-thinking'?2200:1300,reasoning:model==='mellum-thinking'});
   const elapsed=Date.now()-time;
   const raw=String(result.answer||'').trim();const source=(raw.match(/```(?:python)?\s*\n([\s\S]*?)```/i)?.[1]||raw).replace(/^\x60\x60\x60(?:python)?\s*|\s*\x60\x60\x60$/gi,'');
   const run=status===200&&result.model===model?spawnSync('docker',['run','--rm','--network','none','--read-only','--memory','128m','--pids-limit','32','-i','docker.m.daocloud.io/library/python:3.12-alpine','python','-I','-'],{input:source+'\n'+problem.test+'\nprint("PASS")',encoding:'utf8',timeout:25000,windowsHide:true}):null;
   await refreshAIResources();
   const passed=run?.status===0&&run.stdout.includes('PASS');
   record.cases.push({name:problem.name,passed,status,actual:result.model,elapsed,gpu:aiStatus().gpuMemory,answer:result.answer,error:run?.stderr?.slice(0,200)});
   console.log(model,problem.name,passed,elapsed,aiStatus().gpuMemory?.used);
  }
  if(previous)reports.splice(reports.indexOf(previous),1);
  reports.push(record);
  writeFileSync(reportFile,JSON.stringify(reports,null,2));
 }
}finally{await manageAI({action:'release'});}


