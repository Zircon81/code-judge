import qrcode from './qr/qrcode.js';

export function tile(body,code) {
  const ref = 'CJ-'+code.toUpperCase();
  body.dataset.mark=ref;
  const qr = qrcode(1,'Q');
  qr.addData(ref,'Alphanumeric');
  qr.make();
  const canvas = document.createElement('canvas');
  canvas.width=87;
  canvas.height=348;
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#fff';
  ctx.fillRect(0,0,87,87);
  ctx.fillStyle='#35495e';
  for(let y=0;y<21;y++) for(let x=0;x<21;x++)
    if(qr.isDark(y,x)) ctx.fillRect(12+x*3,12+y*3,3,3);
  body.style.setProperty('--ref-tile','url('+canvas.toDataURL()+')');
  body.classList.add('has-screen-ref');
  canvas.width=195;
  canvas.height=106;
  ctx.translate(26,78);
  ctx.rotate(-0.34);
  ctx.font='bold 16px monospace';
  ctx.fillStyle='#8095ac44';
  ctx.fillText(ref,0,0);
  body.style.setProperty('--ref-text','url('+canvas.toDataURL()+')');
  watchLayout(body);
}

// Measure actual line fragments, not the full-width paragraph boxes.
// Keep the original glyph raster and angle so existing OCR templates still work.
function layoutMarks(body) {
  body.style.removeProperty('--ref-layout');
  if(!body.classList.contains('has-screen-ref'))return;
  const box=body.getBoundingClientRect();
  const width=body.clientWidth-parseFloat(getComputedStyle(body).paddingRight);
  const height=body.clientHeight;
  const codes=[];
  for(let top=0;top+58<=height&&codes.length<80;top+=232){
    codes.push('var(--ref-tile) right '+top+'px / 58px 232px no-repeat');
  }
  body.style.setProperty('--ref-codes',codes.join(',')||'none');
  if(width<120||height<64)return;
  const blocks=[];
  const add=r=>{
    if(r.width&&r.height)blocks.push([r.left-box.left,r.top-box.top,r.right-box.left,r.bottom-box.top]);
  };
  const protectedArea='pre,button,table,img,math,svg,.katex,.statement-sample';
  for(const el of body.querySelectorAll(protectedArea))add(el.getBoundingClientRect());
  const walker=document.createTreeWalker(body,NodeFilter.SHOW_TEXT);
  const range=document.createRange();
  for(let node; (node=walker.nextNode());){
    if(!node.data.trim()||node.parentElement.closest(protectedArea))continue;
    range.selectNodeContents(node);
    for(const rect of range.getClientRects())add(rect);
  }
  const layers=[];
  // Each diagonal label occupies roughly x=22..128, y=29..82 in its tile.
  // Search nearby whitespace first. Omit a mark if this band is crowded.
  for(let y=6;y+58<=height&&layers.length<80;y+=100){
    const nearby=blocks.filter(([,t,,b])=>b>=y-6&&t<=y+100);
    for(let right=width-6;right>=114;right-=182){
      let placed=false;
      for(const dy of [16,0,32]){
        const top=y+dy;
        if(top+58>height)continue;
        for(const dx of [0,24,48,68]){
          const left=right-108-dx;
          if(left<6||nearby.some(([l,t,r,b])=>l<left+114&&r>left-6&&t<top+64&&b>top-6))continue;
          layers.push('var(--ref-text) '+(left-22)+'px '+(top-27)+'px no-repeat');
          placed=true;
          break;
        }
        if(placed)break;
      }
    }
  }
  if(layers.length)body.style.setProperty('--ref-layout',layers.join(','));
}

const observed=new WeakSet();
function watchLayout(body){
  if(!observed.has(body)){
    observed.add(body);
    let frame;
    const schedule=()=>{
      cancelAnimationFrame(frame);
      frame=requestAnimationFrame(()=>layoutMarks(body));
    };
    new ResizeObserver(schedule).observe(body);
    new MutationObserver(schedule).observe(body,{childList:true,subtree:true,characterData:true});
    document.fonts.ready.then(schedule);
  }
  layoutMarks(body);
}

// Render a local alphabet using the same browser font and rotation as the watermark.
function alphabet() {
  const canvas=document.createElement('canvas');
  canvas.width=150; canvas.height=90;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  const masks=Array.from('0123456789ABCDEF',char=>{
    ctx.resetTransform();
    ctx.clearRect(0,0,150,90);
    ctx.translate(26,78);
    ctx.rotate(-0.34);
    ctx.font='bold 16px monospace';
    ctx.fillText('CJ-'+char.repeat(8),0,0);
    const data=ctx.getImageData(0,0,150,90).data;
    return Uint8Array.from({length:13500},(_,i)=>data[i*4+3]);
  });
  return {alphabet:masks,advance:ctx.measureText('C').width};
}
function readPhoto(pixels,w,h) {
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./qr/scan.js',import.meta.url));
    const stop = value => {clearTimeout(timer);worker.terminate();resolve(value);};
    const timer=setTimeout(()=>stop(''),12000);
    worker.onmessage=e=>stop(e.data);
    worker.onerror=e=>{clearTimeout(timer);worker.terminate();reject(new Error(e.message || '图片识别组件加载失败'));};
    worker.postMessage({pixels,w,h,...alphabet()},[pixels.buffer]);
  });
}

// A printed account reference, not an authentication token. Two complementary rows
// and a check byte reject partially cropped or blurred screenshots.
const width = 120, height = 16;
function check(bytes) {
  return bytes.reduce((n,b) => (n * 31 + b) & 255, 71);
}
export function stamp(code) {
  const tag = document.createElement('span');
  tag.className = 'screen-stamp';
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.setAttribute('aria-hidden','true');
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#117e99';
  ctx.fillRect(0,0,width,4);
  const bytes = code.match(/../g).map(pair => parseInt(pair,16));
  bytes.push(check(bytes));
  for (let i=0;i<40;i++) {
    const bit = (bytes[i>>3] >> (7-i%8)) & 1;
    for (let row=0;row<2;row++) {
      ctx.fillStyle = bit === row ? '#203044' : '#ffffff';
      ctx.fillRect(i*3,4+row*6,3,6);
    }
  }
  tag.append(canvas,'CJ-'+code.slice(0,4).toUpperCase()+'-'+code.slice(4).toUpperCase());
  return tag;
}

export async function scanScreenshot(file) {
  if (file.size > 12*1024*1024) throw new Error('请选择 12 MB 以内的截图');
  const bitmap = await createImageBitmap(file);
  const {width:w,height:h} = bitmap;
  const canvas = document.createElement('canvas');
  try {
    if (w*h > 20000000) throw new Error('图片过大，请裁剪至题面区域');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d').drawImage(bitmap,0,0);
  } finally { bitmap.close(); }
  const pixels = canvas.getContext('2d').getImageData(0,0,w,h).data;
  const teal = p => Math.abs(pixels[p]-17)<48 && Math.abs(pixels[p+1]-126)<35 &&
    Math.abs(pixels[p+2]-153)<35 && pixels[p+1]-pixels[p]>62 && pixels[p+3]>200;
  const found = new Set();
  for (let y=0;y<h;y++) {
    for (let x=0;x<w;) {
      if (!teal(4*(w*y+x))) { x++; continue; }
      const start=x;
      while (x<w && teal(4*(w*y+x))) x++;
      const scale=(x-start)/width;
      if (scale < 0.65 || y+13*scale >= h) continue;
      const bytes = [0,0,0,0,0];
      let ok=true;
      for (let i=0;i<40;i++) {
        const sample = dy => pixels[4*(Math.floor(y+dy*scale)*w+Math.floor(start+(3*i+1.5)*scale))+1];
        const a=sample(6), b=sample(12);
        if (Math.abs(a-b)<85) { ok=false; break; }
        bytes[i>>3] = (bytes[i>>3]<<1) | Number(a>b);
      }
      if (ok && bytes.pop() === check(bytes)) {
        found.add('CJ-'+bytes.map(v => v.toString(16).padStart(2,'0')).join('').toUpperCase());
      }
    }
  }
  if (!found.size) {
    // Limit the decoder's working set on high-resolution phone photos.
    if (Math.max(w,h)>2400) {
      const scale=2400/Math.max(w,h);
      const preview=document.createElement('canvas');
      preview.width=Math.round(w*scale);
      preview.height=Math.round(h*scale);
      const ctx=preview.getContext('2d');
      ctx.drawImage(canvas,0,0,preview.width,preview.height);
      const code=await readPhoto(ctx.getImageData(0,0,preview.width,preview.height).data,preview.width,preview.height);
      if (/^CJ-[A-F0-9]{8}$/.test(code)) found.add(code);
    }
    if (!found.size && w*h<=9000000) {
      const code=await readPhoto(pixels,w,h);
      if (/^CJ-[A-F0-9]{8}$/.test(code)) found.add(code);
    }
  }
  return [...found];
}
