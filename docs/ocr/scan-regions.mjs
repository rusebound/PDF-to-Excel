// Geometry/orientation diagnostics. Region proposals never authorize discarding
// page content. Quarter-turn recovery uses original pixels, not altered text.
export function wordBoxes(data){
 return (data.blocks||[]).flatMap(b=>(b.paragraphs||[]).flatMap(p=>(p.lines||[]).flatMap(l=>l.words||[])));
}
export function orientationEvidence(words){
 let score=0,alpha=0,chars=0;
 for(const w of words){
  if(typeof w.text!=="string"||!Number.isFinite(w.confidence)||w.confidence<75||w.confidence>100)continue;
  const n=(w.text.match(/\p{L}/gu)||[]).length;
  if(n<2)continue;
  alpha++;chars+=n;score+=Math.min(n,12)*w.confidence/100;
 }
 return {score,alpha,chars};
}
export function chooseOrientation(candidates){
 const ranked=[...candidates].filter(c=>[0,90,180,270].includes(c.angle)&&Number.isFinite(c.score)&&c.score>=0&&Number.isInteger(c.alpha)&&Number.isInteger(c.chars)).sort((a,b)=>b.score-a.score);
 if(ranked.length!==4||new Set(ranked.map(c=>c.angle)).size!==4)return null;
 const [best,next]=ranked;
 if(best.alpha<3||best.chars<8||best.score<7||best.score<1.4*next.score+2)return null;
 return {...best,runner_score:next.score};
}
export function rotateQuarter(canvas,angle){
 if(![0,90,180,270].includes(angle))throw Error("Invalid quarter turn");
 const w=canvas.width,h=canvas.height;
 if(w*h>12000000||!w||!h)throw Error("Raster budget exceeded");
 const out=document.createElement("canvas");
 out.width=angle%180?h:w;out.height=angle%180?w:h;
 const ctx=out.getContext("2d",{willReadFrequently:true});
 ctx.imageSmoothingEnabled=false;
 if(angle===90)ctx.setTransform(0,1,-1,0,h,0);
 else if(angle===180)ctx.setTransform(-1,0,0,-1,w,h);
 else if(angle===270)ctx.setTransform(0,-1,1,0,0,w);
 ctx.drawImage(canvas,0,0);
 return out;
}
export async function probeOrientation(canvas,worker,check=()=>{}){
 const max=1600000,scale=Math.min(1,Math.sqrt(max/(canvas.width*canvas.height)));
 const preview=document.createElement("canvas");
 preview.width=Math.max(1,Math.round(canvas.width*scale));preview.height=Math.max(1,Math.round(canvas.height*scale));
 preview.getContext("2d").drawImage(canvas,0,0,preview.width,preview.height);
 const candidates=[];
 try{
  for(const angle of [0,90,180,270]){
   check();const out=rotateQuarter(preview,angle);
   try{const data=(await worker.recognize(out,{}, {text:true,blocks:true})).data;check();
    candidates.push({angle,...orientationEvidence(wordBoxes(data))});
   }finally{out.width=out.height=0;}
  }
  return {chosen:chooseOrientation(candidates),candidates};
 }finally{preview.width=preview.height=0;}
}
const median=a=>{const b=[...a].sort((x,y)=>x-y);return b[Math.floor(b.length/2)];};
const numeric=s=>/^[+\-]?(?:[$\u20ac\u20ba\u00a3])?\d[\d.,:/%]*(?:[A-Za-z])?$/.test(s);
// Locate repeated aligned numeric columns. Bounding regions are candidates,
// not validated cells. Never discard surrounding text or assign missing cells.
export function proposeTableRegions(words,w,h){
 if(!Number.isFinite(w)||!Number.isFinite(h)||w<=0||h<=0||!Array.isArray(words)||words.length>12000)return [];
 const clean=[];
 for(const v of words){
  const b=v.bbox;
  if(!b||!["x0","y0","x1","y1"].every(k=>Number.isFinite(b[k]))||b.x0<0||b.y0<0||b.x1>w||b.y1>h||b.x0>=b.x1||b.y0>=b.y1||typeof v.text!=="string"||!v.text.trim()||!Number.isFinite(v.confidence)||v.confidence<55||v.confidence>100)continue;
  clean.push({...b,text:v.text.trim(),cy:(b.y0+b.y1)/2});
 }
 if(clean.length<12)return [];
 const H=median(clean.map(b=>b.y1-b.y0));if(H<3)return [];
 const lines=[];
 for(const v of clean.sort((a,b)=>a.cy-b.cy||a.x0-b.x0)){
  const prev=lines.at(-1);
  if(prev&&Math.abs(v.cy-prev.cy)<=H*.55)prev.words.push(v);
  else lines.push({cy:v.cy,words:[v]});
 }
 // Repeated numerical evidence separates ordinary prose from likely tables.
 const regions=[],runs=[];let run=[];
 for(const row of lines){
  const numbers=row.words.filter(v=>numeric(v.text));
  if(numbers.length>=2){
   if(run.length&&row.cy-run.at(-1).cy>H*3.2){runs.push(run);run=[];}
   run.push({...row,numbers});
  }else if(run.length){runs.push(run);run=[];}
 }
 if(run.length)runs.push(run);
 for(const group of runs){
  if(group.length<3)continue;
  const anchors=[];
  for(let r=0;r<group.length;r++)for(const v of group[r].numbers){
   // Both edges supported: avoid assuming numeric columns are centered.
   for(const side of ["x0","x1"]){
    let a=anchors.find(a=>a.side===side&&Math.abs(a.x-v[side])<=H*.7);
    if(!a){a={side,x:v[side],rows:new Set()};anchors.push(a);}
    a.rows.add(r);
   }
  }
  const stable=anchors.filter(a=>a.rows.size>=Math.max(3,Math.ceil(group.length*.6))).sort((a,b)=>a.x-b.x);
  const columns=[];
  for(const a of stable)if(!columns.length||a.x-columns.at(-1)>H*2)columns.push(a.x);
  if(columns.length<2)continue;
  const cells=group.flatMap(r=>r.words);
  const box=[Math.max(0,Math.min(...cells.map(v=>v.x0))-H),Math.max(0,Math.min(...cells.map(v=>v.y0))-H),Math.min(w,Math.max(...cells.map(v=>v.x1))+H),Math.min(h,Math.max(...cells.map(v=>v.y1))+H)];
  if((box[2]-box[0])*(box[3]-box[1])/(w*h)<.005)continue;
  regions.push({bbox:box.map((v,i)=>v/(i%2?h:w)),rows:group.length,numericAnchors:columns.length,kind:"review-only"});
 }
 return regions.sort((a,b)=>b.rows-a.rows).slice(0,8);
}
// Tiny isolated ink marks can be counted as a diagnostic. No glyph is erased.
// Single-pixel dots may be Turkish diacritics or decimal punctuation.
export function isolatedInk(data,w,h){
 if(!Number.isInteger(w)||!Number.isInteger(h)||w*h>12000000||data.length!==w*h*4)return null;
 const dark=new Uint8Array(w*h);
 for(let i=0;i<dark.length;i++){let j=i*4;dark[i]=data[j+3]>128&&(data[j]+data[j+1]+data[j+2])/3<160?1:0;}
 let isolated=0,total=0;
 for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
  const i=y*w+x;if(!dark[i])continue;total++;
  if(!dark[i-1]&&!dark[i+1]&&!dark[i-w-1]&&!dark[i-w]&&!dark[i-w+1]&&!dark[i+w-1]&&!dark[i+w]&&!dark[i+w+1])isolated++;
 }
 return {isolated,total};
}
