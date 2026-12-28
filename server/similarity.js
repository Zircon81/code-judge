import {Worker} from 'node:worker_threads';

// Serialize heavy scans. Only one question's source text crosses the worker boundary.
let active=false, worker, idle;
function release(){
  const old=worker;
  worker=null;
  return old?.terminate();
}
function run(job,signal){
  signal?.throwIfAborted();
  worker??=new Worker(new URL('./similarity-worker.js',import.meta.url),{execArgv:[]});
  const w=worker;
  return new Promise((resolve,reject)=>{
    function clean(){
      w.off('message',done);
      w.off('error',fail);
      w.off('exit',exit);
      signal?.removeEventListener('abort',cancel);
    }
    function done(data){
      clean();
      if(data.error) reject(new Error(data.error));
      else resolve(data);
    }
    function fail(error){clean();worker=null;reject(error);}
    function exit(){fail(new Error('查重进程退出'));}
    function cancel(){clean();release();reject(new Error('查重已取消'));}
    w.once('message',done);w.once('error',fail);w.once('exit',exit);
    signal?.addEventListener('abort',cancel,{once:true});
    if(signal?.aborted)cancel();
    else w.postMessage(job);
  });
}
export async function warmSimilarity(){
  if(active)return;
  active=true;
  clearTimeout(idle);
  try{await run({warm:true});}
  finally{
    active=false;
    worker?.unref();
    idle=setTimeout(release,120000);
    idle.unref();
  }
}
export async function scanExam(exam,opts,open,signal){
  if(active) throw Object.assign(new Error('已有查重任务运行中，请稍后再试'),{status:409});
  active=true;
  clearTimeout(idle);
  const pairs=[],stats={questions:0,matched:0},start=Date.now();
  try {
    const users=Object.entries(exam.answers||{});
    for(const qid of opts.qid?[opts.qid]:exam.questionIds||[]){
      signal?.throwIfAborted();
      const groups=[];
      for(const [userId,bucket] of users){
        const ans=bucket?.[qid];
        if(!ans) continue;
        const seen=new Set(),versions=[];
        for(const item of [ans,...(opts.history?(ans.history||[]).slice(-5):[])]){
          const at=item.submittedAt||item.at;
          if(!item.code||seen.has(at)) continue;
          seen.add(at);
          versions.push({at,language:item.language||ans.language||exam.language||'python',plain:open(item.code)});
        }
        if(versions.length) groups.push({userId,versions});
      }
      if(groups.length<2) continue;
      worker?.ref();
      const result=await run({groups,qid,opts},signal);
      stats.questions++;
      for(const [key,n] of Object.entries(result.stats)) stats[key]=(stats[key]||0)+n;
      pairs.push(...result.pairs);
      pairs.sort((a,b)=>Number(a.short)-Number(b.short)||b.similarity-a.similarity||b.common-a.common);
      if(pairs.length>2000) pairs.length=2000;
    }
    stats.ms=Date.now()-start;
    return {examId:exam.id,threshold:opts.threshold,pairs,stats};
  } finally {
    active=false;
    worker?.unref();
    idle=setTimeout(release,120000);
    idle.unref();
  }
}
