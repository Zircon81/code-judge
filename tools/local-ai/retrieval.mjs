import * as ort from 'onnxruntime-node';
import {PreTrainedTokenizer} from '@huggingface/transformers';
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const parentPort=process.send?{on:(event,cb)=>process.on(event,cb),postMessage:data=>process.send(data)}:null;
if(parentPort)process.once('disconnect',()=>process.exit());
const path=n=>new URL('multilingual/'+n,import.meta.url);
const json=n=>JSON.parse(readFileSync(path(n)));
const tok=new PreTrainedTokenizer(json('tokenizer.json'),json('tokenizer_config.json'));
const session=await ort.InferenceSession.create(fileURLToPath(path('model_quantized.onnx')),{intraOpNumThreads:2,interOpNumThreads:1});
const vectors=new Map(existsSync(path('index.json'))?json('index.json').map(([key,v])=>[key,new Float32Array(Uint8Array.from(Buffer.from(v,'base64')).buffer)]):[]);
async function encode(text,cache=false){
  const hash=createHash('sha256').update(text).digest('hex');
  if(vectors.has(hash)) return vectors.get(hash);
  const ids=tok(text,{truncation:true,max_length:96}).input_ids.data;
  const tensor=a=>new ort.Tensor('int64',a,[1,a.length]);
  const {last_hidden_state:out}=await session.run({input_ids:tensor(ids),attention_mask:tensor(new BigInt64Array(ids.length).fill(1n)),token_type_ids:tensor(new BigInt64Array(ids.length))});
  const vec=new Float32Array(out.dims[2]);
  for(let i=0;i<out.data.length;i++) vec[i%vec.length]+=out.data[i];
  const norm=Math.hypot(...vec)||1;
  for(let i=0;i<vec.length;i++) vec[i]/=norm;
  if(cache){
    if(vectors.size>=4096) vectors.delete(vectors.keys().next().value);
    vectors.set(hash,vec);
  }
  return vec;
}
function describe(q){
  return q.title+' '+q.chapter+' '+String(q.description||'').slice(0,300).split('**样例说明')[0].slice(0,145);
}
if(!parentPort){
  const data=JSON.parse(readFileSync(new URL('../../data/questions.json',import.meta.url)));
  vectors.clear();
  for(const q of data.questions||data) await encode(describe(q),true);
  writeFileSync(path('index.json'),JSON.stringify([...vectors].map(([k,v])=>[k,Buffer.from(v.buffer).toString('base64')])));
  console.log(vectors.size);
}else parentPort.on('message',async({pool,queries})=>{
  try{
    const matrix=[];
    for(const q of pool) matrix.push(await encode(describe(q),true));
    const results=[];
    for(const text of queries){
      const v=await encode(text);
      const words=[...new Set(text.toLowerCase().match(/[a-z0-9+#]+/g)||[])];
      for(const part of text.match(/[\u4e00-\u9fff]+/g)||[]) {
        for(let i=1;i<part.length;i++) words.push(part.slice(i-1,i+1));
      }
      const keys=[...new Set(words)].slice(0,60);
      const scores=matrix.map((row,i)=>{
        let score=0;
        for(let j=0;j<v.length;j++)score+=v[j]*row[j];
        const q=pool[i], title=q.title.toLowerCase();
        const tags=(q.chapter+' '+q.description?.split('\n')[0]).toLowerCase();
        let boost=0;
        for(const k of keys) boost+=title.includes(k)?.6:tags.includes(k)?.35:q.description?.includes(k)?.12:0;
        return {id:q.id,similarity:Math.round(score*1000)/10,rank:score+boost/Math.max(1,keys.length)+(text.toLowerCase().startsWith(title)?0.4:0)};
      });
      results.push(scores.sort((a,b)=>b.rank-a.rank).slice(0,40).map(({id,similarity})=>({id,similarity})));
    }
    parentPort.postMessage({results});
  }catch(e){parentPort.postMessage({error:e.message});}
});
