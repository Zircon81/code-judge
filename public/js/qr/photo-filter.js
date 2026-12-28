// Compare a smoothed signal against its local background. Sliding sums keep
// work linear even with a broad window for uneven illumination.
function flattenPhoto(data,w,h,radius=12,mode='qr') {
  const gray=new Uint8ClampedArray(w*h),tmp=new Uint8ClampedArray(w*h);
  for(let i=0;i<gray.length;i++) gray[i]=(data[4*i]+2*data[4*i+1]+data[4*i+2])/4;
  function blur(src,r) {
    for(let y=0;y<h;y++){
      const row=y*w;
      let sum=0;
      for(let x=-r;x<w;x++){
        if(x+r<w) sum+=src[row+x+r];
        if(x>r) sum-=src[row+x-r-1];
        if(x>=0) tmp[row+x]=sum/(Math.min(x+r,w-1)-Math.max(0,x-r)+1);
      }
    }
    const out=new Uint8ClampedArray(w*h);
    for(let x=0;x<w;x++){
      let sum=0;
      for(let y=-r;y<h;y++){
        if(y+r<h) sum+=tmp[(y+r)*w+x];
        if(y>r) sum-=tmp[(y-r-1)*w+x];
        if(y>=0) out[y*w+x]=sum/(Math.min(y+r,h-1)-Math.max(0,y-r)+1);
      }
    }
    return out;
  }
  const fine=blur(gray,1),background=blur(fine,radius);
  for(let i=0;i<gray.length;i++){
    const delta=fine[i]-background[i]+.35*(gray[i]-fine[i]);
    const value=mode==='qr'?150+delta*4:255-20*Math.max(0,(mode==='light'?delta:-delta)-2);
    data[i*4]=data[i*4+1]=data[i*4+2]=value;
  }
}

self.flattenPhoto=flattenPhoto;
