import pathlib,subprocess,hashlib,concurrent.futures,shutil,re,sys
root=pathlib.Path(__file__).parent
files={
'9b':('unsloth/Qwen3.5-9B-GGUF/resolve/main/Qwen3.5-9B-Q4_K_M.gguf','advanced.gguf','03b74727a860a56338e042c4420bb3f04b2fec5734175f4cb9fa853daf52b7e8'),
'turbo':('mobiuslabsgmbh/faster-whisper-large-v3-turbo/resolve/main/model.bin','whisper-turbo/model.bin','e76620f83d5f5b69efd3d87e3dc180c1bd21df9fbebacfd4335e5e1efcc018da')}
def download(key):
    source,name,digest=files[key]; url='https://hf-mirror.com/'+source
    target=root/name; target.parent.mkdir(exist_ok=True)
    if target.exists():
        with target.open('rb') as f:
            if hashlib.file_digest(f,'sha256').hexdigest()==digest:return
    hdr=subprocess.check_output(['curl.exe','-fsSIL','--retry','3',url]).decode()
    size=int(re.search(r'(?i)x-linked-size: (\d+)',hdr)[1])
    def fetch(a):
        b=min(size,a+24000000); p=root/f'p1-{key}-{a}.tmp'
        for _ in range(10):
            n=p.stat().st_size if p.exists() else 0
            if n==b-a:return p
            if n>b-a:raise ValueError(p)
            with p.open('ab') as f:subprocess.run(['curl.exe','-fsSL','--max-time','120','-r',f'{a+n}-{b-1}',url],stdout=f)
        raise ValueError(p)
    with concurrent.futures.ThreadPoolExecutor(20) as pool: parts=list(pool.map(fetch,range(0,size,24000000)))
    tmp=target.with_suffix('.partial')
    with tmp.open('wb') as f:
        for p in parts:
            with p.open('rb') as g: shutil.copyfileobj(g,f)
    with tmp.open('rb') as f:
        if hashlib.file_digest(f,'sha256').hexdigest()!=digest:raise ValueError('checksum')
    tmp.replace(target)
    for p in parts:p.unlink()
    print(key,'ready',flush=True)
def auxiliary():
    assets={
        'voice/zh_CN-huayan-medium.onnx':('rhasspy/piper-voices/resolve/main/zh/zh_CN/huayan/medium/zh_CN-huayan-medium.onnx','9929917bf8cabb26fd528ea44d3a6699c11e87317a14765312420be230be0f3d'),
        'voice/zh_CN-huayan-medium.onnx.json':('rhasspy/piper-voices/resolve/main/zh/zh_CN/huayan/medium/zh_CN-huayan-medium.onnx.json','d521dc45504a8ccc99e325822b35946dd701840bfb07e3dbb31a40929ed6a82b'),
        'whisper-turbo/config.json':('mobiuslabsgmbh/faster-whisper-large-v3-turbo/resolve/main/config.json','b0253ea6c0d3beA6b1e19e91a02acfd3b53f4467362efcb5a3e6b16c9b3a9b7e'.lower()),
        'whisper-turbo/tokenizer.json':('mobiuslabsgmbh/faster-whisper-large-v3-turbo/resolve/main/tokenizer.json','297b13372ac43916285644fb9687add3cc62ee2a1adb60da3dc25cc94c1871fd'),
        'whisper-turbo/vocabulary.json':('mobiuslabsgmbh/faster-whisper-large-v3-turbo/resolve/main/vocabulary.json','c69260f2ab26d659b7c398f9a2b2b48ed0df16c3b47d7326782fd9cba71690c1'),
        'whisper-turbo/preprocessor_config.json':('mobiuslabsgmbh/faster-whisper-large-v3-turbo/resolve/main/preprocessor_config.json','7ccc62c6f2765af1f3b46c00c9b5894426835a05021c8b9c01eecb6dfb542711')}
    for name,(source,digest) in assets.items():
        target=root/name
        target.parent.mkdir(exist_ok=True)
        if target.exists() and hashlib.sha256(target.read_bytes()).hexdigest()==digest:continue
        temp=target.with_suffix('.partial')
        subprocess.run(['curl.exe','-fsSL','--retry','3','https://hf-mirror.com/'+source,'-o',str(temp)],check=True)
        if hashlib.sha256(temp.read_bytes()).hexdigest()!=digest:raise ValueError('checksum '+name)
        temp.replace(target)
for k in sys.argv[1:]:
    if k=='assets':auxiliary()
    else:download(k)
