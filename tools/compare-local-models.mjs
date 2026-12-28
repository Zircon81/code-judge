import {spawn,execFileSync} from 'node:child_process';
import {writeFileSync,existsSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import path from 'node:path';
const root=path.resolve('tools/local-ai');
const models=process.argv.slice(2);
const tuned=process.env.MODEL_PROFILE==='tuned';
const profile=tuned?'tuned':'default';
const cases=[
 ['算法推理','长度为 6 的序列 1 2 3 4 5 6 中，和为 3 倍数的连续非空区间有多少个？仅输出整数。',s=>s.trim()==='11'],
 ['边界条件','Python 表达式 -7//3 和 -7%3 的值分别是多少？仅返回 JSON，键 q 和 r。',s=>{try{const j=JSON.parse(s);return j.q===-3&&j.r===2}catch{return false}}],
 ['代码理解','Python 代码 a=[1,2]; b=a; a=a+[3]; b.append(4); print(a,b) 的输出是什么？仅输出两列表。',s=>s.replace(/\s/g,'')==='[1,2,3][1,2,4]'],
 ['数学推理','一个有 7 个顶点的无向完全图有多少条边？仅输出整数。',s=>s.trim()==='21'],
 ['结构化输出','将“张三提交了3次，通过2次”转换为 JSON 对象，键 name, attempts, accepted，值为精确类型。',s=>{try{const j=JSON.parse(s);return j.name==='张三'&&j.attempts===3&&j.accepted===2}catch{return false}}],
 ['代码生成','编写 Python 函数 longest(s)，返回最长无重复字符子串长度。仅输出函数代码，不要 Markdown。',s=>/def\s+longest\s*\(/.test(s)&&/return/.test(s)],
 ['中文教学','用中文简要说明为什么哈希表可以将两数之和的时间复杂度从 O(n²) 降至 O(n)，以及空间复杂度。',s=>/哈希/.test(s)&&/空间/.test(s)&&/O\s*\(n\)/i.test(s)]
];
const port=16719,base='http://127.0.0.1:'+port;
const output=[];
for(const name of models){
 if(!existsSync(path.join(root,name)))continue;
 const started=Date.now();let log='';
 const child=spawn(path.join(root,'engine/llama-server.exe'),['-m',name,'--host','127.0.0.1','--port',String(port),'--offline','--no-slots','--no-webui','-ngl','auto','--fit','on','--fit-target','768','--cache-ram','256','-c','6144','-np','1','-t','4',...(tuned?['--device','Vulkan1','-fa','on','-ctk','q8_0','-ctv','q8_0']:[])],{cwd:root,windowsHide:true,stdio:['ignore','ignore','pipe']});
 child.stderr.on('data',data=>{log=(log+data).slice(-12000)});
 const record={name,profile,cases:[]};
 try{
 let ready=false;for(let i=0;i<360;i++){if(child.exitCode!==null)break;try{if((await fetch(base+'/health',{signal:AbortSignal.timeout(1000)})).ok){ready=true;break;}}catch{}await sleep(250)}
 if(!ready)throw Error('启动失败 '+log.slice(-1200));
 record.coldMs=Date.now()-started;
 for(const [label,prompt,grade] of cases){
 const began=Date.now();
 const response=await fetch(base+'/v1/chat/completions',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({messages:[{role:'user',content:prompt}],temperature:0,max_tokens:tuned?1024:512,chat_template_kwargs:{enable_thinking:tuned&&['算法推理','数学推理','代码理解'].includes(label)},...(tuned&&['边界条件','结构化输出'].includes(label)?{response_format:{type:'json_object'}}:{})}),signal:AbortSignal.timeout(150000)});
 const result=await response.json();if(!response.ok)throw Error(JSON.stringify(result));
 const answer=result.choices[0].message.content||'';
 const gpu=execFileSync('nvidia-smi',['--query-gpu=memory.used','--format=csv,noheader,nounits'],{encoding:'utf8',windowsHide:true}).trim();
 record.cases.push({label,answer,passed:grade(answer),ms:Date.now()-began,tokensPerSecond:result.timings?.predicted_per_second,gpuMiB:Number(gpu)});
 console.log(name,label,record.cases.at(-1).passed,record.cases.at(-1).ms,Number(gpu));
 }
 record.score=record.cases.filter(c=>c.passed).length;
 }catch(e){record.error=e.message}
 finally{child.kill();await new Promise(r=>{if(child.exitCode!==null)r();else child.once('exit',r)});await sleep(1000)}
 output.push(record);writeFileSync(path.resolve('tools/local-ai/model-comparison-'+(tuned?'tuned-':'')+(models[0]||'none').replace(/[^a-zA-Z0-9.-]/g,'')+'.json'),JSON.stringify(output,null,2));
 console.log(JSON.stringify({name,score:record.score,coldMs:record.coldMs,error:record.error}));
}
