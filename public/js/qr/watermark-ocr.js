// Restricted alphabet OCR. Use the fixed CJ- prefix to locate a diagonal line,
// then compare each character with all sixteen rasterized templates.
function recognizeMark(pixels,w,h,alphabet,advance=9) {
  const gray=new Uint8Array(w*h);
  for(let i=0;i<gray.length;i++) gray[i]=pixels[i*4+1];
  const regions=Array.from({length:9},()=>[]);
  for(let y=20;y<82;y++) for(let x=19;x<133;x++) {
    const u=(x-25.5)*Math.cos(.34)-(y-77.5)*Math.sin(.34);
    const v=(x-25.5)*Math.sin(.34)+(y-77.5)*Math.cos(.34);
    if(v < -13 || v>1 || u<0 || u>=11*advance) continue;
    regions[Math.max(0,Math.floor(u/advance)-2)].push({x,y,i:y*150+x});
  }
  const ink=regions[0].filter(p=>alphabet[0][p.i]>225);
  const blank=regions[0].filter(p=>alphabet[0][p.i]<5);
  const sample=(a,n)=>Array.from({length:n},(_,i)=>a[Math.floor(i*a.length/n)]);
  const votes=new Map();
  for(const scale of [1,1.25,1.5,2,.8,.75,1.75]) {
    const offset=p=>Math.floor((p.y+.5)*scale)*w+Math.floor((p.x+.5)*scale);
    const a=sample(ink,14).map(offset), b=sample(blank,14).map(offset);
    const sets=regions.map(r=>r.map(p=>({...p,d:offset(p)})));
    let candidates=0;
    for(let y=-Math.floor(30*scale);y<h-79*scale;y++) for(let x=-Math.floor(21*scale);x<w-127*scale;x++) {
      const pos=y*w+x;
      const bg=gray[pos+b[4]], diff=gray[pos+a[6]]-bg;
      if(Math.abs(diff)<15 || Math.abs(diff)>54 || Math.abs(gray[pos+b[1]]-bg)>10) continue;
      let hits=0;
      for(let i=0;i<a.length;i++) {
        if(Math.abs(gray[pos+a[i]]-bg-diff)<13 && Math.abs(gray[pos+b[i]]-bg)<10) hits++;
      }
      if(hits<10 || ++candidates>300) continue;
      let code='', weak=0, loss=0;
      for(const region of sets.slice(1)) {
        const costs=alphabet.map((mask,index)=>{
          let error=0;
          for(const p of region) {
            const delta=(gray[pos+p.d]-bg)/diff-mask[p.i]/255;
            error+=Math.min(.6,delta*delta);
          }
          return {index,error:error/region.length};
        }).sort((a,b)=>a.error-b.error);
        if(costs[1].error-costs[0].error<.016) weak++;
        loss+=costs[0].error;
        code+=costs[0].index.toString(16);
      }
      if(loss>.85 || weak>2) continue;
      if((weak===0 && loss<.32) || votes.has(code)) return 'CJ-'+code.toUpperCase();
      votes.set(code,true);
    }
  }
  return '';
}
