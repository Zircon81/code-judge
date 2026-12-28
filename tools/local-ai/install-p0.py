import pathlib,sys,subprocess,hashlib,concurrent.futures,shutil,re
root=pathlib.Path(__file__).resolve().parent
models={
 'coder':'Qwen/Qwen2.5-Coder-7B-Instruct-GGUF/resolve/main/qwen2.5-coder-7b-instruct-q4_k_m.gguf',
 'vision':'unsloth/Qwen3-VL-4B-Instruct-GGUF/resolve/main/Qwen3-VL-4B-Instruct-Q4_K_M.gguf',
 'projection':'unsloth/Qwen3-VL-4B-Instruct-GGUF/resolve/main/mmproj-F16.gguf'}
checksums={
    'coder':'509287f78cb4d4cf6b3843734733b914b2c158e43e22a7f4bf5e963800894d3c',
    'vision':'d4dcd426bfba75752a312b266b80fec8136fbaca13c62d93b7ac41fa67f0492b',
    'projection':'1b9f4e92f0fbda14d7d7b58baed86039b8a980fe503d9d6a9393f25c0028f1fc'}
def install(name):
    target=root/(name+'.gguf')
    if target.exists():
        with target.open('rb') as f:
            if hashlib.file_digest(f,'sha256').hexdigest()==checksums[name]:return
    url='https://hf-mirror.com/'+models[name]
    header=subprocess.check_output(['curl.exe','-fsSI','--retry','3',url]).decode()
    size=int(re.search(r'(?i)x-linked-size: (\d+)',header)[1])
    digest=re.search(r'(?i)x-linked-etag: "([a-f0-9]{64})"',header)[1]
    print(name,size,digest,flush=True)
    if digest!=checksums[name]:raise ValueError('unexpected release checksum')
    def fetch(a):
        b=min(size,a+8000000)
        p=root/f'{name}-{a}.tmp'
        for i in range(10):
            n=p.stat().st_size if p.exists() else 0
            if n==b-a:return p
            if n>b-a:raise ValueError(p)
            with p.open('ab') as f:
                subprocess.run(['curl.exe','-fsSL','--max-time','120','-r',f'{a+n}-{b-1}',url],stdout=f)
        raise ValueError(p)
    with concurrent.futures.ThreadPoolExecutor(24) as pool:
        parts=list(pool.map(fetch,range(0,size,8000000)))
    temp=root/(name+'.partial')
    with temp.open('wb') as f:
        for p in parts:
            with p.open('rb') as g:shutil.copyfileobj(g,f)
    with temp.open('rb') as f:
        if hashlib.file_digest(f,'sha256').hexdigest()!=digest:raise ValueError('checksum')
    temp.replace(target)
    for p in parts:p.unlink()
for key in sys.argv[1:]:install(key)
