import {mkdtempSync,copyFileSync} from 'node:fs';import os from 'node:os';import path from 'node:path';import assert from 'node:assert/strict';import {setTimeout as sleep} from 'node:timers/promises';
const dir=mkdtempSync(path.join(os.tmpdir(),'judge-collaboration-'));
copyFileSync('data/ai-config.json',path.join(dir,'ai-config.json'));process.env.PYEXAM_DATA_DIR=dir;
const {workspace}=await import('../server/ai-workspace.js');const {aiStatus,manageAI}=await import('../server/ai-engine.js');
const user={id:'collaboration-test-admin',role:'admin',username:'collaboration-test'};
try{
 const {job}=await workspace(user,{action:'start',kind:'collaborate',models:['deepseek-coder-v2','advanced'],text:'编写完整 Python 程序，从标准输入读取两个整数 a、b，输出较大值。最终只输出代码。',validation:{language:'python',tests:[{input:'-7 -2\n',expected:'-2\n'},{input:'4 4\n',expected:'4\n'},{input:'10 3\n',expected:'10\n'}]}});
 let result;
 for(let i=0;i<240;i++){const state=await workspace(user,{action:'get',id:job.id});result=state.job;if(['done','failed','cancelled'].includes(result.status))break;if(i%10===0)console.log(result.status,result.progress?.label);await sleep(1000);}
 assert.equal(result.status,'done',JSON.stringify(result));assert.equal(result.result.stages.length,3);assert.equal(result.result.stages[0].model,'deepseek-coder-v2');assert.equal(result.result.stages[1].label,'独立核查');assert.equal(result.result.stages[2].model,'advanced');assert.equal(result.result.verification.all,true,JSON.stringify(result.result.verification));
 console.log('Three-stage independent collaboration and 3/3 sandbox validation passed.');
}finally{await manageAI({action:'release'});}
