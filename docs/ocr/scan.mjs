import Tesseract from "./tesseract.mjs";
const here=new URL("./",import.meta.url);
const fail=m=>{throw new Error("OCR: "+m)};
const check=s=>{if(s?.aborted)throw new DOMException("Cancelled","AbortError")};
function bands(values,min){
 const a=[];for(let i=0;i<values.length;i++)if(values[i]>=min){
  const last=a.at(-1);if(last&&last[1]===i-1)last[1]=i;else a.push([i,i]);
 }return a;
}
export function detectGrid(data,w,h,{threshold=110,allowMerges=false,longRuns=false,axesOnly=false}={}){
 if(w*h>12000000||w<100||h<100)fail("unsupported image dimensions");
 const dark=new Uint8Array(w*h),xs=new Uint32Array(w),ys=new Uint32Array(h);
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const i=y*w+x,p=i*4;
  if((data[p]*299+data[p+1]*587+data[p+2]*114)/1000<threshold&&data[p+3]>128){dark[i]=1;xs[x]++;ys[y]++;}
 }
 // A projection alone can confuse aligned letters with physical rules.
 // For the weak-rule fallback, demand a long contiguous stroke as well.
 if(longRuns){
  const minX=Math.max(24,Math.ceil(h*.18)),minY=Math.max(24,Math.ceil(w*.18));
  for(let x=0;x<w;x++){
   if(xs[x]<h*.26)continue;
   let run=0,best=0;
   for(let y=0;y<h;y++){run=dark[y*w+x]?run+1:0;best=Math.max(best,run);}
   if(best<minX)xs[x]=0;
  }
  for(let y=0;y<h;y++){
   if(ys[y]<w*.35)continue;
   let run=0,best=0;
   for(let x=0;x<w;x++){run=dark[y*w+x]?run+1:0;best=Math.max(best,run);}
   if(best<minY)ys[y]=0;
  }
 }
 const xb=bands(xs,Math.ceil(h*.26)),yb=bands(ys,Math.ceil(w*.35));
 if(axesOnly)return {xb,yb};
 if(xb.length<3||yb.length<3||xb.length>65||yb.length>501||(xb.length-1)*(yb.length-1)>500)fail("no unambiguous complete rectangular grid");
 const center=b=>Math.round((b[0]+b[1])/2),xx=xb.map(center),yy=yb.map(center);
 if(xx.some((v,i)=>i&&v-xx[i-1]<24)||yy.some((v,i)=>i&&v-yy[i-1]<24))fail("grid cells too small");
 const nr=yy.length-1,nc=xx.length-1;
 const horiz=(r,c)=>{let n=0;for(let x=xx[c]+3;x<=xx[c+1]-3;x++)n+=dark[yy[r]*w+x];return n/Math.max(1,xx[c+1]-xx[c]-5);};
 const vert=(r,c)=>{let n=0;for(let y=yy[r]+3;y<=yy[r+1]-3;y++)n+=dark[y*w+xx[c]];return n/Math.max(1,yy[r+1]-yy[r]-5);};
 const merges=[];
 if(!allowMerges){
  for(let r=0;r<=nr;r++)for(let c=0;c<nc;c++)if(horiz(r,c)<.95)fail("incomplete horizontal rule segment");
  for(let r=0;r<nr;r++)for(let c=0;c<=nc;c++)if(vert(r,c)<.95)fail("incomplete vertical rule segment");
  for(const y of yy){let n=0;for(let x=xx[0];x<=xx.at(-1);x++)n+=dark[y*w+x];if(n/(xx.at(-1)-xx[0]+1)<.95)fail("incomplete horizontal rule");}
  for(const x of xx){let n=0;for(let y=yy[0];y<=yy.at(-1);y++)n+=dark[y*w+x];if(n/(yy.at(-1)-yy[0]+1)<.95)fail("incomplete vertical rule");}
 }else{
  // A merge is allowed only for a fully absent seam, never a damaged
  // partial seam. Every outside segment and every retained seam is proved.
  const state=v=>v>=.95?1:v<=.01?0:-1;
  const H=Array.from({length:nr+1},(_,r)=>Array.from({length:nc},(_,c)=>state(horiz(r,c))));
  const V=Array.from({length:nr},(_,r)=>Array.from({length:nc+1},(_,c)=>state(vert(r,c))));
  if(H.some(row=>row.includes(-1))||V.some(row=>row.includes(-1)))fail("partial raster rule; review required");
  if(H[0].includes(0)||H[nr].includes(0)||V.some(row=>!row[0]||!row[nc]))fail("incomplete outer raster border");
  for(let r=1;r<nr;r++)if(H[r].includes(0)&&H[r].filter(Boolean).length<2)fail("insufficient horizontal seam evidence");
  for(let c=1;c<nc;c++)if(V.some(row=>!row[c])&&V.filter(row=>row[c]).length<2)fail("insufficient vertical seam evidence");
  const parent=Array.from({length:nr*nc},(_,i)=>i);
  const root=i=>{while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i;};
  const union=(a,b)=>{parent[root(a)]=root(b);};
  for(let r=0;r<nr;r++)for(let c=0;c<nc;c++){
   if(r+1<nr&&!H[r+1][c])union(r*nc+c,(r+1)*nc+c);
   if(c+1<nc&&!V[r][c+1])union(r*nc+c,r*nc+c+1);
  }
  const groups=new Map();
  for(let r=0;r<nr;r++)for(let c=0;c<nc;c++){const k=root(r*nc+c);if(!groups.has(k))groups.set(k,[]);groups.get(k).push([r,c]);}
  for(const cells of groups.values()){
   if(cells.length===1)continue;
   const rr=cells.map(v=>v[0]),cc=cells.map(v=>v[1]),r0=Math.min(...rr),r1=Math.max(...rr),c0=Math.min(...cc),c1=Math.max(...cc);
   if(cells.length!==(r1-r0+1)*(c1-c0+1))fail("nonrectangular raster merge");
   for(let r=r0;r<=r1;r++)for(let c=c0;c<=c1;c++){
    if(r<r1&&H[r+1][c]||c<c1&&V[r][c+1])fail("contradictory interior raster seam");
   }
   merges.push([r0,c0,r1,c1]);
  }
  if(!merges.length)fail("no proved raster merge");
 }
 let outside=0;for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  if(x<xb[0][0]-3||x>xb.at(-1)[1]+3||y<yb[0][0]-3||y>yb.at(-1)[1]+3)outside+=dark[y*w+x];
 }
 if(outside>8)fail("ink outside table; review required");
 return {xb,yb,xx,yy,merges};
}
function crop(canvas,x0,y0,x1,y1,threshold){
 const w=x1-x0,h=y1-y0,pad=18,out=document.createElement("canvas");out.width=w+pad*2;out.height=h+pad*2;
 const ctx=out.getContext("2d",{willReadFrequently:true});ctx.fillStyle="#fff";ctx.fillRect(0,0,out.width,out.height);
 ctx.drawImage(canvas,x0,y0,w,h,pad,pad,w,h);
 const im=ctx.getImageData(pad,pad,w,h);let ink=0;
 for(let i=0;i<im.data.length;i+=4){
  const g=(im.data[i]*299+im.data[i+1]*587+im.data[i+2]*114)/1000;
  if(g<250)ink++;
  if(threshold){const v=g<190?0:255;im.data[i]=im.data[i+1]=im.data[i+2]=v;}
 }
 if(threshold)ctx.putImageData(im,pad,pad);
 return {out,ink};
}
function reading(data){
 const text=(data.text||"").replace(/\r\n/g,"\n").trim();
 const words=(data.blocks||[]).flatMap(b=>(b.paragraphs||[]).flatMap(p=>(p.lines||[]).flatMap(l=>l.words||[])));
 if(!text||!words.length||words.some(w=>!Number.isFinite(w.confidence)))fail("empty or unsupported OCR evidence");
 return {text,confidence:Math.min(data.confidence,...words.map(w=>w.confidence))};
}
function deskewCandidate(canvas){
 const w=canvas.width,h=canvas.height,im=canvas.getContext("2d").getImageData(0,0,w,h).data;
 const stride=Math.max(2,Math.ceil(Math.sqrt(w*h/1000000))),cap=Math.ceil(w/stride)*Math.ceil(h/stride),px=new Float32Array(cap),py=new Float32Array(cap);let count=0;
 for(let y=0;y<h;y+=stride)for(let x=0;x<w;x+=stride){const i=(y*w+x)*4;
  if(im[i]+im[i+1]+im[i+2]<240&&im[i+3]>128){px[count]=x-w/2;py[count]=y-h/2;count++;}
 }
 if(count<1000||count>cap*.5)return null;
 const radius=Math.ceil(Math.hypot(w,h)/2)+4,n=radius*2+4;
 function score(deg){
  const t=deg*Math.PI/180,c=Math.cos(t),s=Math.sin(t),xs=new Uint32Array(n),ys=new Uint32Array(n);
  for(let i=0;i<count;i++){const x=px[i],y=py[i];xs[Math.round(c*x-s*y)+radius]++;ys[Math.round(s*x+c*y)+radius]++;}
  let v=0;for(const a of [xs,ys])for(const k of a)v+=k*k;return v;
 }
 const base=score(0),candidates=[];
 for(let i=-24;i<=24;i++){const angle=i/8;candidates.push([score(angle),angle]);}
 candidates.sort((a,b)=>b[0]-a[0]);const [best,angle]=candidates[0];
 if(Math.abs(angle)<.375||Math.abs(angle)>=3||best<base*1.20)return null;
 const runner=candidates.find(v=>Math.abs(v[1]-angle)>=.5);
 if(runner&&best<runner[0]*1.04)return null;
 return angle;
}
function rotated(canvas,angle){
 const t=angle*Math.PI/180,c=Math.abs(Math.cos(t)),s=Math.abs(Math.sin(t));
 const w=Math.ceil(canvas.width*c+canvas.height*s)+4,h=Math.ceil(canvas.height*c+canvas.width*s)+4;
 if(w*h>12000000)fail("deskew exceeds raster budget");
 const out=document.createElement("canvas");out.width=w;out.height=h;
 const ctx=out.getContext("2d",{willReadFrequently:true});ctx.fillStyle="white";ctx.fillRect(0,0,w,h);
 ctx.translate(w/2,h/2);ctx.rotate(t);ctx.drawImage(canvas,-canvas.width/2,-canvas.height/2);
 return out;
}
export function findProvedGrid(canvas){
 const w=canvas.width,h=canvas.height,data=canvas.getContext("2d").getImageData(0,0,w,h).data;
 let initial;
 const weak=detectGrid(data,w,h,{threshold:180,longRuns:true,axesOnly:true});
 function consistent(g){
  const covers=(bands,observed)=>observed.every(([a,b])=>bands.some(([x,y])=>x<=b+1&&a<=y+1));
  if(!covers(g.xb,weak.xb)||!covers(g.yb,weak.yb))return false;
  // A dark-only candidate must not treat a weak internal seam as absent.
  const ink=(x,y)=>{const i=(y*w+x)*4;return (data[i]*299+data[i+1]*587+data[i+2]*114)/1000<180&&data[i+3]>128;};
  for(const [r0,c0,r1,c1] of g.merges){
   for(let r=r0;r<r1;r++)for(let c=c0;c<=c1;c++){
    let n=0,total=0;for(let x=g.xx[c]+3;x<=g.xx[c+1]-3;x++){total++;if(ink(x,g.yy[r+1]))n++;}
    if(n>total*.01)return false;
   }
   for(let c=c0;c<c1;c++)for(let r=r0;r<=r1;r++){
    let n=0,total=0;for(let y=g.yy[r]+3;y<=g.yy[r+1]-3;y++){total++;if(ink(g.xx[c+1],y))n++;}
    if(n>total*.01)return false;
   }
  }
  return true;
 }
 try{const g=detectGrid(data,w,h);if(consistent(g))return g;initial=new Error("OCR: weak-rule geometry conflict");}catch(error){initial=error;}
 try{const g=detectGrid(data,w,h,{allowMerges:true});if(consistent(g))return g;}catch{}
 const hist=new Uint32Array(256);
 for(let i=0;i<data.length;i+=16){if(data[i+3]>128)hist[Math.round((data[i]*299+data[i+1]*587+data[i+2]*114)/1000)]++;}
 const total=hist.reduce((a,b)=>a+b,0);
 const quantile=q=>{let n=0;for(let i=0;i<256;i++){n+=hist[i];if(n>=total*q)return i;}return 255;};
 const low=quantile(.002),high=quantile(.95);
 // Do not amplify very faint scans, colored backgrounds, or single-pixel noise.
 if(low>=110&&low<=170&&high>=245&&high-low>=85){
  const threshold=Math.min(180,Math.round(low+(high-low)*.35));
  try{const g=detectGrid(data,w,h,{threshold});if(consistent(g))return g;}catch{}
  try{const g=detectGrid(data,w,h,{threshold,allowMerges:true});if(consistent(g))return g;}catch{}
 }
 // A mix of dark and light rules is common in rasterized source tables.
 // Accept only a unique, independently repeated geometry, without weakening
 // the segment-coverage, outside-ink, or merge ownership checks.
 const candidates=new Map();
 for(const threshold of [135,150,165,180]){
  for(const allowMerges of [false,true]){
   try{
    const g=detectGrid(data,w,h,{threshold,allowMerges,longRuns:true});
    if(!consistent(g))continue;
    const signature=JSON.stringify([g.xx,g.yy,g.merges]);
    if(!candidates.has(signature))candidates.set(signature,{grid:g,levels:new Set()});
    candidates.get(signature).levels.add(threshold);
   }catch{}
  }
 }
 if(candidates.size===1){
  const [{grid,levels}]=candidates.values();
  if(levels.size>=2)return grid;
 }
 throw initial;
}
async function recognizeBorderless(canvas,worker,signal,progress){
 const w=canvas.width,h=canvas.height,pixels=canvas.getContext("2d").getImageData(0,0,w,h).data;
 // Never reinterpret a damaged or faint ruled table as borderless.
 const axes=detectGrid(pixels,w,h,{threshold:245,longRuns:true,axesOnly:true});
 if(axes.xb.length||axes.yb.length)fail("physical rules conflict with borderless OCR");
 const {borderlessGeometry,assertInkOwnership}=await import("./borderless-grid.mjs?v=stage116-single-sheet.1");
 const data=(await worker.recognize(canvas,{}, {text:true,blocks:true})).data;
 check(signal);
 const words=(data.blocks||[]).flatMap(b=>(b.paragraphs||[]).flatMap(p=>(p.lines||[]).flatMap(l=>l.words||[])));
 const {xs,ys,cells,words:bounds}=borderlessGeometry(words,w,h);
 assertInkOwnership(pixels,w,h,bounds);
 const rows=[],proof=[];
 for(let r=0;r<cells.length;r++){
  const row=[],checks=[];
  for(let c=0;c<cells[r].length;c++){
   check(signal);
   const a=crop(canvas,xs[c],ys[r],xs[c+1],ys[r+1],false);
   try{
    if(!cells[r][c]){
     if(a.ink!==0)fail("unrecognized borderless ink");
     row.push("");checks.push({blank:true});continue;
    }
    const b=crop(canvas,xs[c],ys[r],xs[c+1],ys[r+1],true);
    try{
     const first=reading((await worker.recognize(a.out,{}, {text:true,blocks:true})).data);check(signal);
     const second=reading((await worker.recognize(b.out,{}, {text:true,blocks:true})).data);check(signal);
     const min_conf=Math.min(first.confidence,second.confidence);
     if(first.text!==second.text||first.text.replace(/\s+/g," ")!==cells[r][c]||!Number.isFinite(min_conf)||min_conf<85)fail("uncertain borderless cell");
     row.push(first.text);checks.push({second:second.text,min_conf,whole:cells[r][c]});
    }finally{b.out.width=b.out.height=0;}
   }finally{a.out.width=a.out.height=0;progress(r*cells[r].length+c+1,cells.length*cells[r].length);}
  }
  rows.push(row);proof.push(checks);
 }
 return {xs:xs.map(x=>x/w),ys:ys.map(y=>y/h),rows,proof,merges:[],layout:"borderless"};
}
// Keep the established normal path. Retry only after a failed extraction,
 // and only when the independent whole-page orientation scores are decisive.
export async function recognizeGrid(canvas,worker,signal,progress=()=>{}){
 try{return await recognizeGridUpright(canvas,worker,signal,progress);}
 catch(original){
  check(signal);
  const {probeOrientation,rotateQuarter}=await import("./scan-regions.mjs?v=stage116-single-sheet.1");
  let probe;
  try{probe=await probeOrientation(canvas,worker,()=>check(signal));}catch(e){check(signal);throw original;}
  const best=probe.chosen;
  if(!best||!best.angle)throw original;
  const corrected=rotateQuarter(canvas,best.angle);
  try{
   const result=await recognizeGridUpright(corrected,worker,signal,progress);
   result.rotation_degrees=best.angle;
   result.orientation_proof={score:best.score,runner_score:best.runner_score,alpha:best.alpha,chars:best.chars};
   return result;
  }finally{corrected.width=corrected.height=0;}
 }
}
async function recognizeGridUpright(canvas,worker,signal,progress=()=>{}){
 check(signal);
 let corrected=null,angle=0,grid=null;
 try{
  try{grid=findProvedGrid(canvas);}
  catch(error){
   const estimate=deskewCandidate(canvas);
   if(estimate===null){
    try{return await recognizeBorderless(canvas,worker,signal,progress);}catch(e){check(signal);throw error;}
   }
   corrected=rotated(canvas,estimate);angle=estimate;grid=findProvedGrid(corrected);
  }
  const result=await recognizeAlignedGrid(corrected||canvas,worker,signal,progress,grid);
  if(angle)result.deskew_degrees=angle;
  return result;
 }finally{if(corrected)corrected.width=corrected.height=0;}
}
async function recognizeAlignedGrid(canvas,worker,signal,progress=()=>{},grid=null){
 const w=canvas.width,h=canvas.height;
 let pixels=canvas.getContext("2d").getImageData(0,0,w,h).data;
 const original=grid||detectGrid(pixels,w,h),{xx,yy,merges}=original,rows=[],proof=[];
 // A blurred rule may have a faint continuous halo. Include only strips
 // with >90% line-span ink, bounded to six pixels, not isolated marks.
 const gray=(x,y)=>{const i=(y*w+x)*4;return (pixels[i]+pixels[i+1]+pixels[i+2])/3;};
 function expand(bands,vertical){
  const lo=vertical?yy[0]:xx[0],hi=vertical?yy.at(-1):xx.at(-1),limit=vertical?w:h;
  const supported=v=>{let n=0;for(let u=lo;u<=hi;u++)if((vertical?gray(v,u):gray(u,v))<250)n++;return n/(hi-lo+1)>.90;};
  return bands.map(([a,b])=>{let x=a,y=b;while(x>0&&a-x<6&&supported(x-1))x--;while(y+1<limit&&y-b<6&&supported(y+1))y++;return [x,y];});
 }
 const xb=expand(original.xb,true),yb=expand(original.yb,false);
 const owner=new Map();
 for(const [r0,c0,r1,c1] of merges)for(let r=r0;r<=r1;r++)for(let c=c0;c<=c1;c++)owner.set(r+":"+c,[r0,c0,r1,c1]);
 const region=(r,c)=>owner.get(r+":"+c)||[r,c,r,c];

 if(xb.some((b,i)=>i&&b[0]-xb[i-1][1]<20)||yb.some((b,i)=>i&&b[0]-yb[i-1][1]<20))fail("ambiguous rule halo");

 // Even faint marks outside the grid or in an excluded cell margin are not
 // silently dropped. Line bands themselves are excluded as physical rules.
 let faintOutside=0;
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  if(x>=xb[0][0]-3&&x<=xb.at(-1)[1]+3&&y>=yb[0][0]-3&&y<=yb.at(-1)[1]+3)continue;
  const i=(y*w+x)*4;if((pixels[i]+pixels[i+1]+pixels[i+2])/3<245&&pixels[i+3]>128)faintOutside++;
 }
 if(faintOutside>8)fail("faint ink outside table; review required");
 // Ink that touches a removed crop margin is ambiguous, not a blank.
 for(let r=0;r<yb.length-1;r++)for(let c=0;c<xb.length-1;c++){
  const [r0,c0,r1,c1]=region(r,c);
  if(r!==r0||c!==c0)continue;
  const x0=xb[c0][1]+1,x1=xb[c1+1][0]-1,y0=yb[r0][1]+1,y1=yb[r1+1][0]-1;
  const ink=(x,y)=>{const i=(y*w+x)*4;return pixels[i]+pixels[i+1]+pixels[i+2]<240&&pixels[i+3]>128;};
  for(let x=x0;x<=x1;x++)if(ink(x,y0)||ink(x,y1))fail("ink touches horizontal crop margin");
  for(let y=y0;y<=y1;y++)if(ink(x0,y)||ink(x1,y))fail("ink touches vertical crop margin");
 }
 pixels=null;
 for(let r=0;r<yb.length-1;r++){
  const row=[],checks=[];
  for(let c=0;c<xb.length-1;c++){
   check(signal);
   const [r0,c0,r1,c1]=region(r,c);
   if(r!==r0||c!==c0){row.push("");checks.push({covered:[r0,c0]});progress(r*(xb.length-1)+c+1,(yb.length-1)*(xb.length-1));continue;}
   const coords=[xb[c0][1]+2,yb[r0][1]+2,xb[c1+1][0]-1,yb[r1+1][0]-1],a=crop(canvas,...coords,false);
   try{
    if(a.ink===0){row.push("");checks.push({blank:true});continue;}
    const b=crop(canvas,...coords,true);
    try{
     const first=reading((await worker.recognize(a.out,{}, {text:true,blocks:true})).data);check(signal);
     const second=reading((await worker.recognize(b.out,{}, {text:true,blocks:true})).data);check(signal);
     const min_conf=Math.min(first.confidence,second.confidence);
     if(first.text!==second.text||!Number.isFinite(min_conf)||min_conf<85)fail("uncertain cell R"+(r+1)+" C"+(c+1)+"; no workbook generated");
     row.push(first.text);checks.push({second:second.text,min_conf});
    }catch(error){fail("R"+(r+1)+" C"+(c+1)+": "+String(error?.message||error));}
    finally{b.out.width=b.out.height=0;}
   }finally{a.out.width=a.out.height=0;progress(r*(xb.length-1)+c+1,(yb.length-1)*(xb.length-1));}
  }
  rows.push(row);proof.push(checks);
 }
 return {xs:xx.map(x=>x/w),ys:yy.map(y=>y/h),rows,proof,merges};
}
export async function recognizeScannedPages(file,pages,{signal,progress=()=>{},pdfjs=globalThis.pdfjsLib}={}){
 check(signal);
 if(!pdfjs||!(file instanceof Blob)||!Array.isArray(pages)||pages.length>100||!pages.length)fail("unsupported scan batch");
 let task,worker;
 const abort=()=>{if(worker)worker.terminate().catch(()=>{});if(task)task.destroy().catch(()=>{});};
 signal?.addEventListener("abort",abort,{once:true});
 try{
  class LocalRange extends pdfjs.PDFDataRangeTransport{
   requestDataRange(begin,end){file.slice(begin,end).arrayBuffer().then(b=>{if(!signal?.aborted)this.onDataRange(begin,new Uint8Array(b));}).catch(()=>task?.destroy());}
  }
  const range=new LocalRange(file.size,new Uint8Array(await file.slice(0,65536).arrayBuffer()));
  task=pdfjs.getDocument({range,length:file.size,disableAutoFetch:true,disableStream:true,isEvalSupported:false,useSystemFonts:false});
  const pdf=await task.promise;check(signal);
  worker=await Tesseract.createWorker(["tur","eng"],1,{workerPath:new URL("worker.min.js",here).href,corePath:here.href,langPath:here.href,workerBlobURL:false,cacheMethod:"none",gzip:true});
  check(signal);await worker.setParameters({tessedit_pageseg_mode:"6",preserve_interword_spaces:"1"});
  const result={};
  for(const n of pages){
   check(signal);if(!Number.isInteger(n)||n<1||n>pdf.numPages||result[n])fail("invalid scan page");
   const page=await pdf.getPage(n),v=page.getViewport({scale:1}),scale=Math.min(300/72,Math.sqrt(12000000/(v.width*v.height)));
   if(scale<2)fail("page exceeds OCR raster budget");
   const viewport=page.getViewport({scale}),canvas=document.createElement("canvas");
   canvas.width=Math.floor(viewport.width);canvas.height=Math.floor(viewport.height);
   try{
    await page.render({canvasContext:canvas.getContext("2d",{willReadFrequently:true}),viewport}).promise;
    result[n]=await recognizeGrid(canvas,worker,signal,(i,total)=>progress(n,i,total));
   }finally{canvas.width=canvas.height=0;page.cleanup();}
  }
  return result;
 }finally{
  signal?.removeEventListener("abort",abort);
  if(worker)await worker.terminate().catch(()=>{});
  if(task)await task.destroy().catch(()=>{});
 }
}
