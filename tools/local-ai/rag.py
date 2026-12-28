"""Offline embedding and cross-encoder retrieval. All input arrives over IPC."""
import os
os.environ["OMP_NUM_THREADS"]="3"
os.environ["OPENBLAS_NUM_THREADS"]="2"
import sys,json,base64,re,math,hashlib
from pathlib import Path
from collections import Counter,OrderedDict
import numpy as np
from tokenizers import Tokenizer
import onnxruntime as ort

ROOT=Path(__file__).parent/"rag"
models={}
cache=OrderedDict()
def model(kind):
    if kind not in models:
        folder=ROOT/kind
        options=ort.SessionOptions()
        options.intra_op_num_threads=3
        options.inter_op_num_threads=1
        session=ort.InferenceSession(str(folder/"model.onnx"),sess_options=options,providers=["CPUExecutionProvider"])
        tokenizer=Tokenizer.from_file(str(folder/"tokenizer.json"))
        tokenizer.enable_truncation(max_length=512)
        models[kind]=(session,tokenizer)
    return models[kind]

def run(kind,texts):
    session,tok=model(kind)
    encodings=tok.encode_batch(texts)
    # Right padding ensures last-token pooling uses the actual final token.
    pad=151643 if kind=="embedding" else 1
    ids=[]
    for enc in encodings:
        row=enc.ids
        if kind=="embedding" and row[-1:]!=[151643]:row=row[:511]+[151643]
        ids.append(row)
    width=max(map(len,ids))
    mask=np.array([[1]*len(row)+[0]*(width-len(row)) for row in ids],dtype=np.int64)
    vals=np.array([row+[pad]*(width-len(row)) for row in ids],dtype=np.int64)
    positions=np.maximum(np.cumsum(mask,axis=1)-1,0).astype(np.int64)
    feeds={}
    for inp in session.get_inputs():
        if inp.name=="input_ids":feeds[inp.name]=vals
        elif inp.name=="attention_mask":feeds[inp.name]=mask
        elif inp.name=="position_ids":feeds[inp.name]=positions
        elif inp.name=="token_type_ids":feeds[inp.name]=np.zeros_like(vals)
        elif inp.name.startswith("past_key_values."):
            feeds[inp.name]=np.empty((len(ids),inp.shape[1],0,inp.shape[3]),dtype=np.float32)
        else:raise ValueError("Unknown input "+inp.name)
    outputs=session.run([session.get_outputs()[0].name],feeds)
    if kind=="embedding":
        arr=outputs[0]
        if arr.ndim==3:arr=arr[np.arange(len(ids)),mask.sum(axis=1)-1]
        arr=np.asarray(arr,dtype=np.float32)
        arr/=np.maximum(np.linalg.norm(arr,axis=1,keepdims=True),1e-12)
        return arr
    return np.asarray(outputs[0]).reshape(-1)

def embed(texts):
    keys=[hashlib.sha256(t.encode()).hexdigest() for t in texts]
    missing={k:t for k,t in zip(keys,texts) if k not in cache}
    for start in range(0,len(missing),4):
        pairs=list(missing.items())[start:start+4]
        vectors=run("embedding",[t for _,t in pairs])
        for (k,_),v in zip(pairs,vectors): cache[k]=v
    result=[cache[k] for k in keys]
    for k in keys:cache.move_to_end(k)
    while len(cache)>2500:cache.popitem(last=False)
    return result

def words(text):
    text=text.lower()
    result=re.findall(r"[a-z0-9_+#]+",text)
    for segment in re.findall(r"[\u3400-\u9fff]+",text):
        result.extend(segment if len(segment)==1 else [segment[i:i+2] for i in range(len(segment)-1)])
    return result

def rank(job):
    query=job["query"]
    chunks=job["chunks"]
    if not chunks:return []
    qvec=embed(["Instruct: Retrieve relevant educational passages for the question.\nQuery: "+query])[0]
    vectors=[]
    for chunk in chunks:
        vector=None
        if chunk.get("vector"):
            try:
                vector=np.frombuffer(base64.b64decode(chunk["vector"]),dtype=np.float32)
                if vector.shape!=qvec.shape or not np.isfinite(vector).all():vector=None
            except Exception:vector=None
        vectors.append(vector)
    absent=[i for i,v in enumerate(vectors) if v is None]
    for i,v in zip(absent,embed([chunks[i]["text"] for i in absent]) if absent else []):vectors[i]=v
    terms=set(words(query))
    bag=[Counter(words(c["text"])) for c in chunks]
    df={t:sum(t in b for b in bag) for t in terms}
    avg=max(1,sum(sum(b.values()) for b in bag)/len(bag))
    semantic=np.array([float(v@qvec) for v in vectors])
    lexical=[]
    for b in bag:
        length=sum(b.values()); score=0
        for t in terms:
            f=b[t]
            if f:score+=math.log(1+(len(bag)-df[t]+.5)/(df[t]+.5))*f*2.2/(f+1.2*(.25+.75*length/avg))
        lexical.append(score)
    # Reciprocal rank fusion avoids comparing mismatched score scales.
    order1=np.argsort(-semantic)
    order2=np.argsort(-np.array(lexical))
    fused=np.zeros(len(chunks))
    for pos,i in enumerate(order1):fused[i]+=1/(30+pos)
    for pos,i in enumerate(order2):
        if lexical[i]>0:fused[i]+=1/(30+pos)
    candidates=np.argsort(-fused)[:min(10,len(chunks))]
    scores=[]
    for start in range(0,len(candidates),4):
        scores.extend(run("reranker",[(query,chunks[i]["text"]) for i in candidates[start:start+4]]))
    results=[]
    for i,score in zip(candidates,scores):
        prob=float(1/(1+math.exp(-max(-30,min(30,float(score))))))
        results.append({"index":int(i),"semantic":round(float(semantic[i]),3),"relevance":round(prob,3),"lexical":round(lexical[i],3)})
    return sorted(results,key=lambda r:r["relevance"],reverse=True)[:6]

def process(job):
    if job.get("warm"):
        embed(["程序设计与数据结构"])
        run("reranker",[("二分查找","在有序数组中折半查找")])
        return "ready"
    if job["action"]=="embed":
        return [base64.b64encode(v.tobytes()).decode() for v in embed(job["texts"])]
    if job["action"]=="rank":return rank(job)
    raise ValueError("unknown job")

for line in sys.stdin.buffer:
    try:print(json.dumps({"answer":process(json.loads(line))}),flush=True)
    except Exception as e:
        print(type(e).__name__,str(e)[:250],file=sys.stderr,flush=True)
        print('{"error":true}',flush=True)
