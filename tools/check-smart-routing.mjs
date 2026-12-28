import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,copyFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const data=await mkdtemp(path.join(os.tmpdir(),'judge-smart-route-'));
await copyFile('data/ai-config.json',path.join(data,'ai-config.json'));
const port=16882,base='http://127.0.0.1:'+port, password='deploy-model-test-1234';
const child=spawn(process.execPath,['server/index.js'],{env:{...process.env,PYEXAM_DATA_DIR:data,PORT:String(port),HOST:'127.0.0.1',HTTPS:'0',ADMIN_PASSWORD:password,PYEXAM_TEST_MODE:'',PYEXAM_AI_WARMUP:''},windowsHide:true,stdio:['ignore','pipe','pipe']});
let log='',token='';
for(const source of [child.stdout,child.stderr])source.on('data',d=>{log+=d.toString();for(const line of d.toString().split(/\r?\n/))if(/\[AI\].*(coder|assistant|vision|预热)/.test(line))console.log(line);});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function api(url,body){
 const res=await fetch(base+url,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(240000)});
 return {status:res.status,data:await res.json()};
}
try{
 let ready=false;
 for(let i=0;i<120;i++){try{ready=(await fetch(base+'/api/health')).ok}catch{}if(ready)break;await sleep(300);}
 assert.ok(ready,log.slice(-1500));
 const login=await api('/api/auth/login',{username:'administrator',password});token=login.data.token;assert.ok(token);
 let status=await api('/api/ai-management');let config=status.data.config;
 assert.ok(config.warm);
 const wanted=config.primaryTextModel;
 const started=Date.now();
 for(let i=0;i<240;i++){status=await api('/api/ai-management');if(!status.data.warming&&log.includes('[AI] coder 预热完成'))break;await sleep(1500);}
 assert.ok(log.includes('[AI] coder 预热完成 · '+wanted),log.slice(-3000));
 assert.ok(log.includes('[AI] vision 预热完成 · '+wanted),log.slice(-3000));
 assert.ok(!status.data.warming,'startup warmup still running');
 assert.equal(status.data.status.models.coder,wanted);
 assert.ok(status.data.inventory.filter(m=>['deepseek-coder-v2'].includes(m.id)).every(m=>m.installed));
 console.log('Production startup warmup and catalog:',wanted,'resident',status.data.status.active,'warmup ms',Date.now()-started);
 assert.ok(log.includes('[AI] assistant 预热完成 · '+wanted),log.slice(-3000));
 assert.ok(log.includes('[AI] DeepSeek-Coder-V2-Lite-Instruct 预热完成'),log.slice(-3000));
 const response=await fetch(base+'/api/tutor',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({task:'explain',material:'Python: x = [2, 4]; y = x; y.append(6); print(x) 解释结果。',strength:'light',model:'auto',stream:true}),signal:AbortSignal.timeout(240000)});
 assert.equal(response.status,200);
 const sse=await response.text();
 const events=sse.split(/\r?\n/).filter(line=>line.startsWith('data:')).map(line=>JSON.parse(line.slice(5).trim()));
 const done=events.find(event=>event.type==='done');assert.equal(done?.model,'advanced',sse.slice(-400));assert.ok(done.answer.includes('6'));
 const result=await api('/api/tutor',{task:'complete',material:'Python\ndef square(n):\n    return <CURSOR>',strength:'light',model:'auto'});
 assert.equal(result.status,200,JSON.stringify(result.data));assert.equal(result.data.model,'deepseek-coder-v2');
 assert.ok(result.data.answer.trim().length>0);
 const readyStatus=await api('/api/ai-management');assert.equal(readyStatus.data.status.active,'deepseek-coder-v2');
 assert.ok(readyStatus.data.recent.some(row=>row.model==='advanced'&&row.reason));
 assert.ok(readyStatus.data.recent.some(row=>row.model==='deepseek-coder-v2'&&row.reason));
 console.log('SSE automatic route, code specialist route, and route telemetry verified.',readyStatus.data.status.gpuMemory);
 const released=await api('/api/ai-management',{action:'release'});assert.equal(released.status,200);
 await sleep(2000);
 assert.equal((await api('/api/ai-management')).data.status.active,null);
 console.log('Model release verified.');
}finally{
 if(token)await api('/api/ai-management',{action:'release'}).catch(()=>{});
 child.kill();
}
