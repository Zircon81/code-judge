"""Offline speech, document and statistical model worker."""
import os
os.environ["OMP_NUM_THREADS"]="2"
os.environ["OPENBLAS_NUM_THREADS"]="2"
import sys,json,base64,io,wave,zipfile,hashlib
from pathlib import Path
import numpy as np
root=Path(__file__).parent
models={}
dkt_cache={}
def model(kind):
    if kind not in models:
        if kind in ("speech","speech-turbo"):
            from faster_whisper import WhisperModel
            directory="whisper-turbo"
            models[kind]=WhisperModel(str(root/directory),device="cpu",compute_type="int8",cpu_threads=4,local_files_only=True)
        elif kind=="voice":
            from piper_tts.voice import PiperVoice
            models[kind]=PiperVoice.load(root/"voice/zh_CN-huayan-medium.onnx")
        elif kind=="document":
            from rapidocr import RapidOCR
            models[kind]=RapidOCR(params={"Global.log_level":"error","EngineConfig.onnxruntime.intra_op_num_threads":2})
    return models.get(kind)
def knowledge(job):
    n=job["topics"]
    seqs=job["sequences"]
    own=job["own"]
    # Recurrent DKT, one interaction at a time; train next response prediction with truncated BPTT.
    rng=np.random.default_rng(42)
    embedding=rng.normal(0,.08,(2*n,24))
    recurrent=rng.normal(0,.04,(24,24))
    output=rng.normal(0,.08,(24,n))
    bias=np.zeros(n)
    def sigmoid(x):return 1/(1+np.exp(-np.clip(x,-30,30)))
    enough=len(seqs)>=5 and sum(max(0,len(s)-1) for s in seqs)>=100
    key=hashlib.sha256(json.dumps([n,seqs],separators=(',',':')).encode()).hexdigest()
    cached=dkt_cache.get(key)
    validation=None
    if cached:
        embedding,recurrent,output,bias,validation=cached
    elif enough:
        splits=[max(1,int(len(s)*.8)) for s in seqs]
        for epoch in range(5):
            for index in rng.permutation(len(seqs)):
                seq=seqs[index][:splits[index]]; h=np.zeros(24); past=[]
                for (topic,correct),(target,label) in zip(seq,seq[1:]):
                    old=h; token=2*topic+correct
                    h=np.tanh(embedding[token]+old@recurrent)
                    past.append((token,old,h));past=past[-8:]
                    error=float(sigmoid(h@output[:,target]+bias[target])-label)
                    gradient=error*output[:,target].copy()
                    output[:,target]-=.025*error*h; bias[target]-=.025*error
                    for t,prev,hidden in reversed(past):
                        delta=np.clip(gradient*(1-hidden**2),-1,1)
                        gradient=delta@recurrent.T
                        embedding[t]-=.025*delta
                        recurrent-=.025*np.outer(prev,delta)
        errors=[]
        for seq,split in zip(seqs,splits):
            hidden=np.zeros(24)
            for i,((topic,correct),(target,label)) in enumerate(zip(seq,seq[1:]),start=1):
                hidden=np.tanh(embedding[2*topic+correct]+hidden@recurrent)
                if i>=split:
                    errors.append(float((sigmoid(hidden@output[:,target]+bias[target])-label)**2))
        if errors:validation={"count":len(errors),"brier":round(float(np.mean(errors)),3)}
        dkt_cache.clear()
        dkt_cache[key]=(embedding,recurrent,output,bias,validation)
    h=np.zeros(24); counts=np.zeros(n); successes=np.zeros(n)
    for t,c in own:
        h=np.tanh(embedding[2*t+c]+h@recurrent)
        counts[t]+=1;successes[t]+=c
    empirical=(successes+2)/(counts+4)
    predicted=sigmoid(h@output+bias)
    estimates=np.where(counts>0,.6*predicted+.4*empirical, predicted) if enough and own else empirical
    return {"method":"DKT" if enough and own else "历史尝试估计（冷启动）","probabilities":estimates.round(3).tolist(),"counts":counts.astype(int).tolist(),"validation":validation}
def anomaly(rows):
    if len(rows)<8:return {"scores":[],"reason":"至少需要 8 位有作答的考生"}
    from sklearn.ensemble import IsolationForest
    x=np.array(rows,dtype=float)
    model=IsolationForest(n_estimators=100,random_state=42,contamination="auto",n_jobs=1).fit(x)
    return {"scores":(-model.decision_function(x)).round(4).tolist()}
def speech(job):
    m=model(job["kind"])
    if job.get("warm"):
        audio=np.zeros(16000,dtype=np.float32)
    else:
        import av
        resampler=av.AudioResampler(format="s16",layout="mono",rate=16000)
        chunks=[]
        count=0
        with av.open(io.BytesIO(base64.b64decode(job["file"])),mode="r") as container:
            for frame in container.decode(audio=0):
                for converted in resampler.resample(frame):
                    buffer=converted.to_ndarray().flatten()
                    count+=len(buffer)
                    if count>16000*180:raise ValueError("音频超过 3 分钟")
                    chunks.append(buffer)
        for converted in resampler.resample(None):
            buffer=converted.to_ndarray().flatten()
            count+=len(buffer)
            if count>16000*180:raise ValueError("音频超过 3 分钟")
            chunks.append(buffer)
        if not chunks:raise ValueError("空音频")
        audio=np.concatenate(chunks).astype(np.float32)/32768
        if float(np.max(np.abs(audio)))<0.003:return ""
    segments,_=m.transcribe(audio,language=job.get("language") or None,beam_size=5,vad_filter=False,
        initial_prompt="程序设计课程，编程、算法、数据结构、函数、变量、整数、输入输出、Python、C、C++。")
    return "".join(s.text for s in segments).strip()
def voice(job):
    out=io.BytesIO()
    with wave.open(out,"wb") as w:model("voice").synthesize_wav(job.get("text","你好，程序设计。"),w)
    return base64.b64encode(out.getvalue()).decode()
def document(job):
    if job.get("warm"):model("document");return "ready"
    raw=base64.b64decode(job["file"])
    if job["format"]=="docx":
        from docx import Document
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            if sum(i.file_size for i in z.infolist())>32*1024*1024:raise ValueError("DOCX 解压后过大")
        from docx.text.paragraph import Paragraph
        doc=Document(io.BytesIO(raw))
        lines=[]
        for item in doc.iter_inner_content():
            if isinstance(item,Paragraph):lines.append(item.text)
            else:lines.extend(" | ".join(c.text for c in row.cells) for row in item.rows)
        return "\n".join(lines)[:30000]
    import pymupdf as fitz
    lines=[]
    with fitz.open(stream=raw,filetype="pdf") as doc:
        if len(doc)>20:raise ValueError("最多 20 页")
        for page in doc:
            text=page.get_text(sort=True).strip()
            if not text or (len(text)<30 and page.get_images()):
                if page.rect.width*page.rect.height*1.7**2>12000000:raise ValueError("页面过大")
                pix=page.get_pixmap(matrix=fitz.Matrix(1.7,1.7),alpha=False)
                if pix.width*pix.height>12000000:raise ValueError("页面过大")
                img=np.frombuffer(pix.samples,dtype=np.uint8).reshape(pix.height,pix.width,3)
                recognized="\n".join(model("document")(img).txts or [])
                text=recognized or text
            elif page.get_images():
                # Mixed pages can include screenshots and handwritten sample blocks.
                for info in page.get_image_info()[:8]:
                    rect=fitz.Rect(info["bbox"]) & page.rect
                    if rect.width<100 or rect.height<40 or rect.width*rect.height*1.7**2>12000000:continue
                    pix=page.get_pixmap(matrix=fitz.Matrix(1.7,1.7),clip=rect,alpha=False)
                    img=np.frombuffer(pix.samples,dtype=np.uint8).reshape(pix.height,pix.width,3)
                    recognized="\n".join(model("document")(img).txts or [])
                    if recognized and recognized not in text:text+="\n"+recognized
            lines.append(text)
    return "\n\n".join(lines)[:30000]
def process(job):
    kind=job["kind"]
    if kind=="knowledge":return knowledge(job)
    if kind=="anomaly":return anomaly(job["rows"])
    result={"speech":speech,"speech-turbo":speech,"voice":voice,"document":document}[kind](job)
    return "ready" if job.get("warm") else result
for line in sys.stdin.buffer:
    try:print(json.dumps({"answer":process(json.loads(line))},ensure_ascii=True),flush=True)
    except Exception as e:
        print(type(e).__name__,str(e)[:200],file=sys.stderr,flush=True)
        if isinstance(e,zipfile.BadZipFile):
            print(json.dumps({"error":"无法解析 Word 文档，请检查文件是否损坏","status":400}),flush=True)
        elif isinstance(e,ValueError) and str(e) in ("音频超过 3 分钟","空音频","DOCX 解压后过大","最多 20 页","页面过大"):
            print(json.dumps({"error":str(e),"status":400}),flush=True)
        else:print('{"error":true}',flush=True)
