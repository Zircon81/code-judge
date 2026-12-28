import {createHash} from 'node:crypto';
import * as ort from 'onnxruntime-node';
import {PreTrainedTokenizer} from '@huggingface/transformers';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const local=name=>fileURLToPath(new URL('weights/'+name,import.meta.url));
const tokenizer=new PreTrainedTokenizer(JSON.parse(readFileSync(local('tokenizer.json'))),{});
const session=await ort.InferenceSession.create(local('model_quantized.onnx'),{intraOpNumThreads:2,interOpNumThreads:1});
const cache=new Map();
const width=384, overlap=80;
export async function segments(code,stats){
  const all=tokenizer(code).input_ids.data.subarray(1,-1);
  const result=[];
  for(let start=0;start<all.length;start+=width-overlap) {
    // Shift the last window back so a tiny suffix cannot dominate a match.
    if(start && all.length-start<width) start=all.length-width;
    const slice=all.subarray(start,start+width);
    const key=createHash('sha256').update(slice).digest('base64');
    let vector=cache.get(key);
    if(vector) {
      cache.delete(key);
      stats.hits++;
    } else {
      vector=await encode(BigInt64Array.from([0n,...slice,2n]));
      stats.inferences++;
    }
    cache.set(key,vector);
    if(cache.size>4096) cache.delete(cache.keys().next().value);
    result.push({start:start+1,end:start+slice.length,vector});
    if(start+slice.length>=all.length) break;
  }
  return result;
}
async function encode(ids){
  const tensor=a=>new ort.Tensor('int64',a,[1,a.length]);
  const out=await session.run({input_ids:tensor(ids),attention_mask:tensor(new BigInt64Array(ids.length).fill(1n))});
  const {data,dims}=out.last_hidden_state;
  const vector=new Float32Array(dims[2]);
  for(let i=0;i<data.length;i++) vector[i%vector.length]+=data[i];
  const norm=Math.hypot(...vector)||1;
  return vector.map(v=>v/norm);
}
