import {fork} from 'node:child_process';
let worker, tail=Promise.resolve(), pending=0, timer;
// Keep the two native ONNX sessions in separate processes on Windows.
process.once('exit',()=>worker?.kill());
export function searchQuestions(questions,queries){
  if(pending>=6) throw Object.assign(new Error('本地模型繁忙，请稍后重试'),{status:429});
  pending++;
  clearTimeout(timer);
  const job=tail.then(()=>new Promise((resolve,reject)=>{
    const w=worker??=fork(new URL('../tools/local-ai/retrieval.mjs',import.meta.url),[],{execArgv:[],windowsHide:true});
    w.ref();
    function finish(){
      w.off('message',done);w.off('error',fail);w.off('exit',exit);
    }
    function done({error,results}){
      finish();
      if(error) reject(new Error('本地语义检索失败'));
      else resolve(results);
    }
    function fail(){
      worker=null;
      finish();
      reject(new Error('本地模型不可用，请检查多语言模型文件'));
    }
    function exit(){fail();}
    w.once('message',done);w.once('error',fail);w.once('exit',exit);
    const pool=questions.map(({id,title,chapter,description})=>({id,title,chapter,description:description?.slice(0,300)}));
    w.send({pool,queries},err=>{if(err)fail();});
  })).finally(()=>{
    if(!--pending){
      worker?.unref();
      timer=setTimeout(()=>{worker?.kill();worker=null;},120000);
      timer.unref();
    }
  });
  tail=job.catch(()=>{});
  return job;
}
