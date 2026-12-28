import concurrent.futures,hashlib,pathlib,subprocess,shutil
root=pathlib.Path(__file__).parent
url='https://hf-mirror.com/Qwen/Qwen3-4B-GGUF/resolve/main/Qwen3-4B-Q4_K_M.gguf'
size=104053344
def fetch(job):
    a,b=job
    path=root/f'tutor-{a}.tmp'
    for retry in range(6):
        n=path.stat().st_size if path.exists() else 0
        if n==b-a:return path
        if n>b-a:raise ValueError(path)
        with path.open('ab') as stream:
            subprocess.run(['curl.exe','-fsSL','--max-time','90','-r',f'{a+n}-{b-1}',url],stdout=stream)
    if path.stat().st_size!=b-a:raise ValueError(path)
    return path
total=size*24
jobs=[(a,min(a+12000000,total)) for a in range(0,total,12000000)]
with concurrent.futures.ThreadPoolExecutor(8) as pool:
    paths=list(pool.map(fetch,jobs))
out=root/'assistant.tmp'
with out.open('wb') as f:
    for path in paths:
        with path.open('rb') as g:shutil.copyfileobj(g,f)
with out.open('rb') as f:
    if hashlib.file_digest(f,'sha256').hexdigest()!='7485fe6f11af29433bc51cab58009521f205840f5b4ae3a32fa7f92e8534fdf5':raise ValueError('checksum mismatch')
out.replace(root/'assistant.gguf')
for path in paths:path.unlink()
