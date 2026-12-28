importScripts('./dist/jsQR.js','./photo-filter.js');
importScripts('./watermark-ocr.js');
onmessage = ({data:{pixels,w,h,alphabet,advance}}) => {
  const result = jsQR(pixels,w,h,{inversionAttempts:'dontInvert'});
  if(/^CJ-[A-F0-9]{8}$/.test(result?.data)) return postMessage(result.data);
  // Try overlapping crops to isolate one intact mark from glare or repeated QR codes.
  if(w*h>500000) {
    const side=Math.min(900,Math.max(w,h));
    const src=new OffscreenCanvas(w,h);
    src.getContext('2d').putImageData(new ImageData(pixels,w,h),0,0);
    const sw=Math.min(w,side),sh=Math.min(h,side);
    const ctx=new OffscreenCanvas(sw,sh).getContext('2d',{willReadFrequently:true});
    const nx=Math.ceil((w-sw)/(.8*sw)),ny=Math.ceil((h-sh)/(.8*sh));
    for(let col=nx;col>=0;col--) for(let row=0;row<=ny;row++){
      const x=Math.round(col*(w-sw)/(nx||1)),y=Math.round(row*(h-sh)/(ny||1));
      ctx.drawImage(src,-x,-y);
      const tile=ctx.getImageData(0,0,sw,sh);
      const raw=jsQR(tile.data,sw,sh,{inversionAttempts:'dontInvert'});
      if(/^CJ-[A-F0-9]{8}$/.test(raw?.data)) return postMessage(raw.data);
      flattenPhoto(tile.data,sw,sh);
      const enhanced=jsQR(tile.data,sw,sh,{inversionAttempts:'dontInvert'});
      if(/^CJ-[A-F0-9]{8}$/.test(enhanced?.data)) return postMessage(enhanced.data);
    }
  } else {
    const copy=pixels.slice();
    flattenPhoto(copy,w,h);
    const enhanced=jsQR(copy,w,h);
    if(/^CJ-[A-F0-9]{8}$/.test(enhanced?.data)) return postMessage(enhanced.data);
  }
  // Camera sensor patterns are often smaller than a QR module. Average them
  // out before local thresholding, keeping a separate full resolution pass.
  const source=new OffscreenCanvas(w,h);
  source.getContext('2d').putImageData(new ImageData(pixels,w,h),0,0);
  for(const ratio of [.5,.34,.75]) {
    const tw=Math.floor(w*ratio),th=Math.floor(h*ratio);
    if(Math.min(tw,th)<60) continue;
    const resized=new OffscreenCanvas(tw,th).getContext('2d');
    resized.imageSmoothingQuality='high';
    resized.drawImage(source,0,0,tw,th);
    const scaled=resized.getImageData(0,0,tw,th);
    for(const radius of [0,9,18]){
      const rgba=scaled.data.slice();
      if(radius) flattenPhoto(rgba,tw,th,radius);
      const candidate=jsQR(rgba,tw,th,{inversionAttempts:'dontInvert'});
      if(/^CJ-[A-F0-9]{8}$/.test(candidate?.data)) return postMessage(candidate.data);
    }
  }
  const text=recognizeMark(pixels,w,h,alphabet,advance);
  if(text || w*h>600000) return postMessage(text);
  const ctx=new OffscreenCanvas(w*3,h*3).getContext('2d');
  ctx.drawImage(source,0,0,w*3,h*3);
  const large=ctx.getImageData(0,0,w*3,h*3);
  postMessage(jsQR(large.data,w*3,h*3)?.data || '');
};
