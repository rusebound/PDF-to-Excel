// Review-only ruled-table proposal using actual contiguous raster strokes.
// A detected region is not proof of the exact cell grid or surrounding text.
function runs(dark,w,h,vertical){
 const outer=vertical?w:h,inner=vertical?h:w,min=Math.max(40,Math.floor(inner*.15)),out=[];
 for(let a=0;a<outer;a++){
  let start=-1,last=-1;
  for(let b=0;b<inner;b++){
   if(dark[vertical?b*w+a:a*w+b]){
    if(start<0)start=b;last=b;
   }else if(start>=0&&b-last>2){
    if(last-start+1>=min)out.push({axis:a,lo:start,hi:last});start=last=-1;
   }
  }
  if(start>=0&&last-start+1>=min)out.push({axis:a,lo:start,hi:last});
  if(out.length>20000)return [];
 }
 // Consolidate neighboring parallel strokes with common coverage.
 const merged=[];
 for(const v of out){
  const p=merged.at(-1);
  if(p&&v.axis-p.last<=2&&Math.min(v.hi,p.hi)-Math.max(v.lo,p.lo)>=.9*Math.min(v.hi-v.lo,p.hi-p.lo)){
   p.last=v.axis;p.axis=(p.first+p.last)/2;p.lo=Math.min(v.lo,p.lo);p.hi=Math.max(v.hi,p.hi);
  }else merged.push({...v,first:v.axis,last:v.axis});
 }
 return merged;
}
export function proposeRuledRegions(data,w,h){
 if(!Number.isInteger(w)||!Number.isInteger(h)||w*h>12000000||w<100||h<100||data.length!==w*h*4)return [];
 const dark=new Uint8Array(w*h);
 for(let i=0;i<dark.length;i++){let j=i*4;dark[i]=data[j+3]>128&&(data[j]+data[j+1]+data[j+2])/3<205?1:0;}
 const hor=runs(dark,w,h,false),ver=runs(dark,w,h,true);
 if(hor.length<3||ver.length<3||hor.length*ver.length>2000000)return [];
 const parent=Array.from({length:hor.length+ver.length},(_,i)=>i),degree=new Uint16Array(parent.length);
 function root(i){while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i;}
 for(let i=0;i<hor.length;i++)for(let j=0;j<ver.length;j++){
  const a=hor[i],b=ver[j];
  if(b.axis>=a.lo-3&&b.axis<=a.hi+3&&a.axis>=b.lo-3&&a.axis<=b.hi+3){
   degree[i]++;degree[hor.length+j]++;parent[root(i)]=root(hor.length+j);
  }
 }
 const groups=new Map();
 for(let i=0;i<parent.length;i++){
  if(degree[i]<2)continue;const k=root(i);if(!groups.has(k))groups.set(k,{hor:[],ver:[]});
  (i<hor.length?groups.get(k).hor:groups.get(k).ver).push(i<hor.length?hor[i]:ver[i-hor.length]);
 }
 const out=[];
 for(const {hor:a,ver:b} of groups.values()){
  const xs=[...new Set(b.map(v=>Math.round(v.axis)))].sort((x,y)=>x-y),ys=[...new Set(a.map(v=>Math.round(v.axis)))].sort((x,y)=>x-y);
  if(xs.length<3||ys.length<3)continue;
  if(xs.at(-1)-xs[0]<w*.18||ys.at(-1)-ys[0]<h*.12)continue;
  // Reject marginal border-only components or line noise without interior axes.
  const x0=xs[0],x1=xs.at(-1),y0=ys[0],y1=ys.at(-1);
  if(!xs.some(x=>x>x0+10&&x<x1-10)||!ys.some(y=>y>y0+10&&y<y1-10))continue;
  out.push({bbox:[x0/w,y0/h,x1/w,y1/h],horizontalAxes:ys.length,verticalAxes:xs.length,kind:"ruled-review-only"});
 }
 return out.sort((a,b)=>(b.horizontalAxes*b.verticalAxes)-(a.horizontalAxes*a.verticalAxes)).slice(0,8);
}

// Repeated horizontal rules plus numerical word evidence. Review only, because
// missing vertical separators do not prove column or merged-cell ownership.
export function proposeSemiRuledRegions(data,w,h,words){
 if(!Array.isArray(words)||words.length>12000||!Number.isInteger(w)||!Number.isInteger(h)||w*h>12000000||w<100||h<100||data.length!==w*h*4)return [];
 const dark=new Uint8Array(w*h);
 for(let i=0;i<dark.length;i++){let j=i*4;dark[i]=data[j+3]>128&&(data[j]+data[j+1]+data[j+2])/3<185?1:0;}
 const lines=runs(dark,w,h,false).filter(v=>v.hi-v.lo>w*.4&&v.axis>h*.03&&v.axis<h*.97&&v.lo>w*.015&&v.hi<w*.985);
 const groups=[];
 for(const v of lines){
  let a=groups.find(g=>Math.abs(v.lo-g.lo)<w*.035&&Math.abs(v.hi-g.hi)<w*.035&&v.axis-g.items.at(-1).axis<h*.17);
  if(!a){a={lo:v.lo,hi:v.hi,items:[]};groups.push(a);}
  a.items.push(v);
 }
 const results=[];
 for(const g of groups){
  const ys=[...new Set(g.items.map(v=>Math.round(v.axis)))];
  if(ys.length<4||ys.at(-1)-ys[0]<h*.15)continue;
  const lo=Math.max(0,g.lo-w*.02),hi=Math.min(w,g.hi+w*.02),top=Math.max(0,ys[0]-h*.04),bottom=Math.min(h,ys.at(-1)+h*.04);
  const inside=words.filter(v=>v.bbox&&Number.isFinite(v.confidence)&&v.confidence>=55&&typeof v.text==="string"&&/^[+\-]?(?:[$\u20ac\u20ba\u00a3])?\d[\d.,:/%]*(?:[A-Za-z])?$/.test(v.text.trim())&&v.bbox.x0>=lo&&v.bbox.x1<=hi&&v.bbox.y0>=top&&v.bbox.y1<=bottom);
  const levels=[];
  for(const v of inside.sort((a,b)=>a.bbox.y0-b.bbox.y0)){
   const cy=(v.bbox.y0+v.bbox.y1)/2,H=v.bbox.y1-v.bbox.y0;
   const last=levels.at(-1);if(last&&Math.abs(last.cy-cy)<=Math.max(3,H*.55))last.n++;else levels.push({cy,n:1});
  }
  if(levels.filter(v=>v.n>=2).length<3)continue;
  results.push({bbox:[lo/w,top/h,hi/w,bottom/h],horizontalAxes:ys.length,numericRows:levels.filter(v=>v.n>=2).length,kind:"semi-ruled-review-only"});
 }
 return results.sort((a,b)=>b.horizontalAxes-a.horizontalAxes).slice(0,8);
}
// Only produce a separate analysis preview. Never pass these pixels to the
// final cell extractor: a real dot or accent can be unrecognized by OCR.
export function previewIsolatedNoise(data,w,h,words){
 if(!Number.isInteger(w)||!Number.isInteger(h)||w*h>12000000||data.length!==w*h*4||!Array.isArray(words)||words.length>12000)return null;
 const copy=new Uint8ClampedArray(data),dark=new Uint8Array(w*h),protectedPixels=new Uint8Array(w*h);
 for(let i=0;i<dark.length;i++){let j=i*4;dark[i]=data[j+3]>128&&(data[j]+data[j+1]+data[j+2])/3<200?1:0;}
 for(const v of words){
  const b=v.bbox;if(!b||!["x0","y0","x1","y1"].every(k=>Number.isFinite(b[k])))continue;
  const x0=Math.max(0,Math.floor(b.x0)-5),x1=Math.min(w,Math.ceil(b.x1)+5),y0=Math.max(0,Math.floor(b.y0)-5),y1=Math.min(h,Math.ceil(b.y1)+5);
  if(x0>=x1||y0>=y1)continue;
  for(let y=y0;y<y1;y++)protectedPixels.fill(1,y*w+x0,y*w+x1);
 }
 let removed=0,protectedMarks=0;
 for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
  const i=y*w+x;
  if(!dark[i]||dark[i-1]||dark[i+1]||dark[i-w-1]||dark[i-w]||dark[i-w+1]||dark[i+w-1]||dark[i+w]||dark[i+w+1])continue;
  if(protectedPixels[i]){protectedMarks++;continue;}
  copy[i*4]=copy[i*4+1]=copy[i*4+2]=255;removed++;
 }
 return {data:copy,removed,protectedMarks};
}

// Nearby table fragments interrupted by section headings can be one review
// candidate. Keep originals as separate alternatives; do not join cell data.
export function combineRegionFragments(regions,maxGap=.025){
 const valid=regions.filter(r=>Array.isArray(r.bbox)&&r.bbox.length===4&&r.bbox.every(v=>Number.isFinite(v)&&v>=0&&v<=1)&&r.bbox[0]<r.bbox[2]&&r.bbox[1]<r.bbox[3]);
 const groups=[];
 for(const r of [...valid].sort((a,b)=>a.bbox[1]-b.bbox[1])){
  const b=r.bbox;
  const match=groups.find(g=>{
   const a=g.bbox,overlap=Math.max(0,Math.min(a[2],b[2])-Math.max(a[0],b[0]));
   return b[1]<=a[3]+maxGap&&b[3]>=a[1]&&overlap>=.75*Math.min(a[2]-a[0],b[2]-b[0]);
  });
  if(match){const a=match.bbox;match.bbox=[Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[2],b[2]),Math.max(a[3],b[3])];match.fragments++;}
  else groups.push({bbox:[...b],fragments:1,kind:"combined-review-only"});
 }
 return groups.filter(g=>g.fragments>1);
}
