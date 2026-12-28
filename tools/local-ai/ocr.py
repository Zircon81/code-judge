"""Local PP-OCR worker. One line of JSON per request, no image files."""
import sys,json,base64,io,re
from PIL import Image
import cv2
import numpy as np
from rapidocr import RapidOCR
cv2.setNumThreads(2)
ocr=RapidOCR(params={'Global.log_level':'error','EngineConfig.onnxruntime.intra_op_num_threads':2,'EngineConfig.onnxruntime.inter_op_num_threads':1})

HEADINGS={'题目描述','题目要求','题面描述','输入格式','输出格式','数据范围','数据规模','样例输入','输入样例','样例输出','输出样例','样例说明','建模要求','类设计'}

def read(img):
    result=ocr(img)
    txts=list(result.txts or [])
    boxes=[np.asarray(b,dtype=float).reshape(-1,2) for b in (result.boxes if result.boxes is not None else [])]
    return txts,boxes

def _norm(text):
    return re.sub(r'[\s:：\[\]【】()（）]','',text)

def linearize(txts,boxes):
    """把并排两栏（样例输入 | 样例输出）按阅读栏序拉平，供字段拆分使用。"""
    if not txts or len(txts)!=len(boxes):return '\n'.join(txts)
    rects=[(float(b[:,0].min()),float(b[:,1].min()),float(b[:,0].max()),float(b[:,1].max())) for b in boxes]
    out=[];i=0;n=len(txts)
    while i<n:
        text=txts[i];x0,y0,x1,y1=rects[i]
        if _norm(text)=='样例输入':
            j=-1
            for k in range(i+1,min(i+4,n)):
                if _norm(txts[k])=='样例输出' and abs(rects[k][1]-y0)<=max(24.0,y1-y0) and rects[k][0]>x1:
                    j=k;break
            if j>0:
                split=(x1+rects[j][0])/2
                k=j+1
                while k<n and _norm(txts[k]) not in HEADINGS:k+=1
                left=[];right=[]
                for m in range(j+1,k):
                    (left if rects[m][0]<split else right).append(txts[m])
                out.append('样例输入');out.extend(left);out.append('样例输出');out.extend(right)
                i=k;continue
        out.append(text);i+=1
    return '\n'.join(out)

def process(job):
    if job.get('warm'):
        img=np.full((100,360,3),255,np.uint8)
        cv2.putText(img,'CJ-12345678',(5,70),cv2.FONT_HERSHEY_SIMPLEX,1.3,(0,0,0),2)
        txts,_=read(img)
        if not txts:raise RuntimeError('OCR warmup failed')
        return 'ready'
    data=base64.b64decode(job['image'],validate=True)
    with Image.open(io.BytesIO(data),formats=['JPEG','PNG']) as im:
        if max(im.size)>2048:raise ValueError()
        img=cv2.cvtColor(np.asarray(im.convert('RGB')),cv2.COLOR_RGB2BGR)
    lines,boxes=read(img)
    if job.get('mark'):
        gray=cv2.cvtColor(img,cv2.COLOR_BGR2GRAY)
        h,w=gray.shape
        blur=cv2.GaussianBlur(gray,(3,3),0)
        contrast=cv2.divide(blur,cv2.GaussianBlur(blur,(0,0),10),scale=170)
        contrast=cv2.createCLAHE(3.0,(8,8)).apply(contrast)
        for angle in (-19,-13,-26):
            matrix=cv2.getRotationMatrix2D((w/2,h/2),angle,1)
            matrix[:,2]+=(w*.15,h*.15)
            rotated=cv2.warpAffine(contrast,matrix,(int(w*1.3),int(h*1.3)),borderMode=cv2.BORDER_REPLICATE)
            extra,_=read(cv2.cvtColor(rotated,cv2.COLOR_GRAY2BGR))
            lines+=extra
        codes=set()
        for line in lines:
            for s in re.findall(r'CJ([A-F0-9]{8})(?![A-Z0-9])',re.sub(r'[-\s:]+','',line.upper())):
                codes.add('CJ-'+s)
        return '\n'.join(sorted(codes))
    return linearize(lines,boxes)[:12000]

for line in sys.stdin.buffer:
    try:print(json.dumps({'answer':process(json.loads(line))}),flush=True)
    except Exception as e:
        print(type(e).__name__,file=sys.stderr)
        print('{"error":true}',flush=True)
