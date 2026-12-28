import '../qr/photo-filter.js';
import Tesseract from './tesseract.esm.min.js';

// Deskew and stretch the contrast of the watermark without sending photos to a server.
export async function neuralOCR(file) {
  const base=new URL('./',import.meta.url).href;
  const worker=await Tesseract.createWorker('eng',1,{
    workerPath:base+'worker.min.js',corePath:base+'tesseract-core-lstm.wasm.js',
    langPath:base.slice(0,-1),workerBlobURL:false,cacheMethod:'none'
  });
  let bitmap;
  try {
    bitmap=await createImageBitmap(file);
    await worker.setParameters({tessedit_char_whitelist:'CJ-0123456789ABCDEF',tessedit_pageseg_mode:'11'});
    const codes=new Set();
    for(const [angle,enhance] of [[.34,false],[.34,true],[0,false],[.24,true],[.44,true],[.16,true],[.52,true],[0,true]]) {
      const scale=Math.min(3,2100/Math.max(bitmap.width,bitmap.height));
      const canvas=document.createElement('canvas');
      const w=bitmap.width*scale,h=bitmap.height*scale;
      canvas.width=Math.ceil(w*Math.cos(angle)+h*Math.sin(angle))+24;
      canvas.height=Math.ceil(h*Math.cos(angle)+w*Math.sin(angle))+24;
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='white';
      ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.translate(canvas.width/2,canvas.height/2);
      ctx.rotate(angle);
      ctx.drawImage(bitmap,-w/2,-h/2,w,h);
      ctx.resetTransform();
      const image=ctx.getImageData(0,0,canvas.width,canvas.height);
      const data=image.data;
      const bins=new Uint32Array(256);
      for(let i=1;i<data.length;i+=4) bins[data[i]]++;
      const bg=bins.indexOf(Math.max(...bins));
      if(enhance) self.flattenPhoto(data,canvas.width,canvas.height,Math.round(10*scale),bg<140?'light':'dark');
      else for(let i=0;i<data.length;i+=4) {
        const v=255-Math.max(0,Math.abs(data[i+1]-bg)-4)*10;
        data[i]=data[i+1]=data[i+2]=v;
      }
      ctx.putImageData(image,0,0);
      const {data:{text}}=await worker.recognize(canvas);
      for(const m of text.replace(/[ \t-]/g,'').matchAll(/CJ([A-F0-9]{8})(?![A-F0-9])/g)) codes.add('CJ-'+m[1]);
      if(codes.size) break;
    }
    return [...codes];
  } finally {bitmap?.close();await worker.terminate();}
}
