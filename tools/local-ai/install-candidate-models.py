import concurrent.futures as cf, hashlib, pathlib, subprocess, sys
root=pathlib.Path(__file__).resolve().parent
models={
'granite':('ibm-granite/granite-4.2-8b-GGUF','granite-4.2-8b-Q4_K_M.gguf',5347917952,'16a9369d0805f80b7377d25d87f937a90c05dc04ad79173a52001e42c9aab311'),
'gemma':('ggml-org/gemma-4-12B-it-GGUF','gemma-4-12B-it-Q4_0.gguf',7219673216,'3712b9bd32cae83a22f67ee7a4466d8d7a4f21646ac8a07d19bf9418e8767a70')}
models['gemma-qat']=('google/gemma-4-12B-it-qat-q4_0-gguf','gemma-4-12b-it-qat-q4_0.gguf',6975879296,'93567e57a8fe10b23569b9d9ec38cd005deedf71e29477c421a4b83f418a538b')
models['coder']=('Qwen/Qwen2.5-Coder-7B-Instruct-GGUF','qwen2.5-coder-7b-instruct-q4_k_m.gguf',4683073536,'509287f78cb4d4cf6b3843734733b914b2c158e43e22a7f4bf5e963800894d3c')
models['mellum']=('JetBrains/Mellum2.1-12B-A2.5B-Instruct-GGUF','Mellum2.1-12B-A2.5B-Instruct-MXFP4_MOE.gguf',7029535840,'aa9cd4212c79106e2652697cdc957fc317b2740afb87017a167b42683ad3c2a1')
models['gemma-mtp']=('unsloth/gemma-4-12B-it-qat-GGUF','mtp-gemma-4-12B-it-Q4_0.gguf',253708800,'fcb35dea42c71333db904cee11baac525c9ef872818ee3753f6cb156f3c6f4f6')
models['mellum-thinking']=('JetBrains/Mellum2.1-12B-A2.5B-Thinking-GGUF','Mellum2.1-12B-A2.5B-Thinking-MXFP4_MOE.gguf',7029537056,'cf09584a30423f6f80b0c9fe2f42e152520dabf08fecd1cad641ce21a7588166')
models['devstral']=('unsloth/Devstral-Small-2-24B-Instruct-2512-GGUF','Devstral-Small-2-24B-Instruct-2512-Q3_K_M.gguf',11474619552,'53466aa3e486e6f0068c2593d12aeb15fb079c1dfe443ab922c468c39761bd16')
models['qwen3-coder']=('unsloth/Qwen3-Coder-30B-A3B-Instruct-GGUF','Qwen3-Coder-30B-A3B-Instruct-Q3_K_M.gguf',14711850144,'30c83da425db2324444b6a6cecaf4c410038a2ec73a78de2436879dc0316a371')
models['deepseek-coder']=('bartowski/DeepSeek-Coder-V2-Lite-Instruct-GGUF','DeepSeek-Coder-V2-Lite-Instruct-Q4_K_M.gguf',10364416768,'603bd3f8a0281d16571da7c08bd661ee17ff0d1be6fcbd1b42242da257ef0bb8')
for model in sys.argv[1:]:
 repo,name,size,expected=models[model]
 target=root/name
 url=(f'https://www.modelscope.cn/api/v1/models/{repo}/repo?Revision=master&FilePath={name}' if model in ('gemma-qat','granite','coder','mellum','gemma-mtp','mellum-thinking','devstral','qwen3-coder','deepseek-coder') else f'https://hf-mirror.com/{repo}/resolve/main/{name}')
 if model=='gemma-mtp':url=url.replace('FilePath=','FilePath=MTP/')
 if target.exists():
  with target.open('rb') as f: assert hashlib.file_digest(f,'sha256').hexdigest()==expected
  continue
 chunks=root/(name+'.chunks');chunks.mkdir(exist_ok=True)
 block=32*1024*1024
 def fetch(offset):
  end=min(size,offset+block)
  part=chunks/str(offset)
  for retry in range(5):
   length=part.stat().st_size if part.exists() else 0
   if length==end-offset:return part
   if length>end-offset:part.unlink();length=0
   with part.open('ab') as out:
    subprocess.run(['curl.exe','-fsSL','--max-time','100','-r',f'{offset+length}-{end-1}',url],stdout=out)
  if part.stat().st_size!=end-offset:raise RuntimeError(f'Failed offset {offset}')
  return part
 offsets=list(range(0,size,block))
 with cf.ThreadPoolExecutor(max_workers=8 if model in ('gemma-qat','granite','coder','mellum','gemma-mtp','mellum-thinking','devstral','qwen3-coder','deepseek-coder') else 16) as pool:
  futures=[pool.submit(fetch,o) for o in offsets]
  for i,future in enumerate(cf.as_completed(futures),1):
   future.result()
   if i%10==0 or i==len(offsets):print(f'{model}: {i}/{len(offsets)} blocks complete',flush=True)
 temp=root/(name+'.verified.tmp')
 digest=hashlib.sha256()
 with temp.open('wb') as out:
  for offset in offsets:
   data=(chunks/str(offset)).read_bytes();digest.update(data);out.write(data)
 if digest.hexdigest()!=expected:raise RuntimeError('SHA256 mismatch')
 temp.replace(target)
 for offset in offsets:(chunks/str(offset)).unlink()
 chunks.rmdir()
 print('Verified',target,flush=True)
