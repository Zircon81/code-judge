import concurrent.futures,hashlib,pathlib,subprocess,shutil,sys
root=pathlib.Path(__file__).parent
models={
 "embedding":("Qwen3-Embedding-0.6B-ONNX",613527631,"87cd124e0ef1fd1f223ebc283efccbaeac386d0b08344701c46975d0657b591f"),
 "reranker":("bge-reranker-v2-m3-ONNX",570727094,"912fc1215c2dbff6499700534bd8d31253af01573861abbfc43afd1fab6cce5d")
}
def install(name):
    repo,size,digest=models[name]; folder=root/"rag"/name;folder.mkdir(parents=True,exist_ok=True)
    base="https://hf-mirror.com/onnx-community/"+repo+"/resolve/main/"
    for f in ["tokenizer.json","tokenizer_config.json","config.json"]:
        if not (folder/f).exists():subprocess.run(["curl.exe","-fsSL","--retry","3",base+f,"-o",str(folder/f)],check=True)
    target=folder/"model.onnx"
    if target.exists():
        with target.open("rb") as f:
            if hashlib.file_digest(f,"sha256").hexdigest()==digest:return
    def fetch(a):
        b=min(size,a+8000000);p=folder/f"part-{a}.tmp"
        for _ in range(10):
            n=p.stat().st_size if p.exists() else 0
            if n==b-a:return p
            if n>b-a:raise ValueError(p)
            with p.open("ab") as f:subprocess.run(["curl.exe","-fsSL","--max-time","120","-r",f"{a+n}-{b-1}",base+"onnx/model_quantized.onnx"],stdout=f)
        raise ValueError(p)
    with concurrent.futures.ThreadPoolExecutor(20) as pool:parts=list(pool.map(fetch,range(0,size,8000000)))
    tmp=folder/"model.partial"
    with tmp.open("wb") as f:
        for p in parts:
            with p.open("rb") as g:shutil.copyfileobj(g,f)
    with tmp.open("rb") as f:
        if hashlib.file_digest(f,"sha256").hexdigest()!=digest:raise ValueError("checksum")
    tmp.replace(target)
    for p in parts:p.unlink()
    print(name,"ready",flush=True)
for name in sys.argv[1:] or models:install(name)
