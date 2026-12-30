// Strict raster borderless candidate: repeated text axes and empty gutters.
// It never creates a value; whole-page words must later match two cell crops.
const reject=()=>{throw Error("OCR: ambiguous borderless table; review required");};
const median=a=>{const b=[...a].sort((x,y)=>x-y);return b[Math.floor(b.length/2)];};
export function borderlessGeometry(words,w,h){
 if(!Array.isArray(words)||words.length<9||words.length>3000||!Number.isInteger(w)||!Number.isInteger(h))reject();
 const normalized=words.map(v=>{
  const b=v.bbox;
  if(!b||!["x0","y0","x1","y1"].every(k=>Number.isFinite(b[k]))||b.x0<0||b.y0<0||b.x1>w||b.y1>h||b.x0>=b.x1||b.y0>=b.y1||
     typeof v.text!=="string"||!v.text.trim()||!Number.isFinite(v.confidence)||v.confidence<85||v.confidence>100)reject();
  return {...b,text:v.text.trim(),cy:(b.y0+b.y1)/2};
 });
 const H=median(normalized.map(b=>b.y1-b.y0));
 if(H<8||normalized.some(b=>b.y1-b.y0>H*2.2))reject();
 const rows=[];
 for(const b of normalized.sort((a,b)=>a.cy-b.cy||a.x0-b.x0)){
  const row=rows.at(-1);
  if(row&&Math.abs(b.cy-row.cy)<=H*.45)row.words.push(b);
  else rows.push({cy:b.cy,words:[b]});
 }
 if(rows.length<3||rows.length>100)reject();
 const lines=rows.map(row=>{
  const groups=[];
  for(const b of row.words.sort((a,b)=>a.x0-b.x0)){
   const g=groups.at(-1);
   if(g&&b.x0-g.x1<H*1.8){
    if(b.x0<g.x1-2)reject();
    g.x1=b.x1;g.y0=Math.min(g.y0,b.y0);g.y1=Math.max(g.y1,b.y1);g.text+=" "+b.text;
   }else groups.push({...b});
  }
  return groups;
 });
 const counts=new Map();
 for(const row of lines)counts.set(row.length,(counts.get(row.length)||0)+1);
 const ranked=[...counts].sort((a,b)=>b[1]-a[1]);
 const [cols,support]=ranked[0];
 if(cols<3||cols>64||support<3||support/lines.length<.75||cols*lines.length>500||ranked[1]?.[1]===support)reject();
 const full=lines.filter(row=>row.length===cols);
 const anchors=[];
 for(let c=0;c<cols;c++){
  const b=full.map(row=>row[c]);
  const points=[v=>v.x0,v=>v.x1,v=>(v.x0+v.x1)/2].map(fn=>({fn,values:b.map(fn)}));
  points.sort((a,b)=>(Math.max(...a.values)-Math.min(...a.values))-(Math.max(...b.values)-Math.min(...b.values)));
  const {fn,values}=points[0],center=median(values);
  if(Math.max(...values)-Math.min(...values)>Math.max(3,H*.35))reject();
  anchors.push({fn,center});
 }
 const xs=[0];
 for(let c=0;c<cols-1;c++){
  const a=Math.max(...full.map(row=>row[c].x1)),b=Math.min(...full.map(row=>row[c+1].x0));
  if(b-a<Math.max(8,H*.8))reject();
  xs.push(Math.round((a+b)/2));
 }
 xs.push(w);
 const ys=[0];
 for(let r=0;r<lines.length-1;r++){
  const a=Math.max(...lines[r].map(v=>v.y1)),b=Math.min(...lines[r+1].map(v=>v.y0));
  if(b-a<4)reject();
  ys.push(Math.round((a+b)/2));
 }
 ys.push(h);
 const cells=lines.map(groups=>{
  const row=Array(cols).fill("");
  for(const g of groups){
   const c=xs.findIndex((x,i)=>i<cols&&g.x0>=x+2&&g.x1<=xs[i+1]-2);
   if(c<0||row[c]||Math.abs(anchors[c].fn(g)-anchors[c].center)>Math.max(3,H*.35))reject();
   row[c]=g.text;
  }
  if(row.filter(Boolean).length<2)reject();
  return row;
 });
 // Numeric evidence in a repeated column, not a prose-only alignment.
 const numeric=s=>/^[+-]?\d[\d.,:/% -]*$/.test(s);
 if(!Array.from({length:cols},(_,c)=>cells.slice(1).filter(row=>numeric(row[c])).length).some(n=>n>=2&&n>=Math.ceil((cells.length-1)*.6)))reject();
 return {xs,ys,cells,words:normalized};
}
export function assertInkOwnership(pixels,w,h,words){
 const mask=new Uint8Array(w*h);
 for(const b of words){
  for(let y=Math.max(0,Math.floor(b.y0)-3);y<Math.min(h,Math.ceil(b.y1)+3);y++){
   mask.fill(1,y*w+Math.max(0,Math.floor(b.x0)-3),y*w+Math.min(w,Math.ceil(b.x1)+3));
  }
 }
 let outside=0;
 for(let i=0;i<mask.length;i++)if(!mask[i]&&pixels[i*4+3]>128&&(pixels[i*4]+pixels[i*4+1]+pixels[i*4+2])/3<245&&++outside>8)reject();
}
