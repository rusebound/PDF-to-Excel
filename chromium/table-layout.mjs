// KM02.10: one geometry pipeline, optional evidence-driven page grouping.
import {EPS,snapJoin,components,unique} from "./geometry.mjs";
const near=(a,b,t=.45)=>Math.abs(a-b)<=t;
const same=(a,b)=>a.length===b.length&&a.every((x,i)=>near(x,b[i]));
export function fragment(edges,view,rotate=0){
 if(rotate!==0||components(edges).length!==1)return null;
 const hs=edges.filter(e=>e.dir==="h"),vs=edges.filter(e=>e.dir==="v");
 if(hs.length<3||!vs.length)return null;
 const ys=unique(hs.map(e=>e.k)).reverse(),left=Math.min(...hs.map(e=>e.a)),right=Math.max(...hs.map(e=>e.b));
 if(ys.length<3||right-left<8||vs.some(e=>e.k<left-EPS||e.k>right+EPS))return null;
 if(![ys[0],ys.at(-1)].every(y=>hs.some(e=>near(e.k,y)&&near(e.a,left)&&near(e.b,right))))return null;
 const closed=x=>vs.some(e=>near(e.k,x)&&e.a<=ys.at(-1)+EPS&&e.b>=ys[0]-EPS);
 const l=!closed(left),r=!closed(right);
 if(!l&&!r)return null;
 // A missing outer vertical rule is only considered a print cut near the page edge.
 if(l&&(left<view[0]-EPS||left-view[0]>72)||r&&(right>view[2]+EPS||view[2]-right>72))return null;
 if(vs.some(e=>(l&&near(e.k,left)||r&&near(e.k,right))))return null;
 // Every observed horizontal row boundary must physically reach each open side.
 if(ys.some(y=>!hs.some(e=>near(e.k,y)&&(!l||near(e.a,left)))||!hs.some(e=>near(e.k,y)&&(!r||near(e.b,right)))))return null;
 return {left,right,ys,role:l?(r?"M":"R"):"L"};
}
function orderedPlan(records,match=same){
 const n=records.length;if(!records[0])return null;
 if(records.some(x=>!x))throw Error("Parçalı ve bağımsız sayfa düzeni birlikte; güvenilir eşleşme yok");
 const candidates=new Map();
 for(let k=2;k<=Math.min(32,n);k++){
  if(n%k)continue;const bands=n/k;
  for(const order of ["column-major","row-major"]){
   const groups=Array.from({length:bands},(_,i)=>Array.from({length:k},(_,j)=>order==="column-major"?j*bands+i:i*k+j));
   if(!groups.every(g=>g.every((p,j)=>records[p].role===(j===0?"L":j===k-1?"R":"M")&&match(records[p].ys,records[g[0]].ys))))continue;
   // Same geometry repeated across different row bands is not a unique identity.
   // Quantized signature + pairwise tolerance check for identical bands.
   const seen=new Map();let ambiguous=false;if(match!==same){const ys=groups.map(g=>records[g[0]].ys);for(let i=0;i<ys.length;i++)for(let j=0;j<i;j++)if(match(ys[i],ys[j]))ambiguous=true;}
   for(const g of groups){const y=records[g[0]].ys,key=y.length+":"+Math.floor(y.at(-1));for(let d=-1;d<=1;d++){const arr=seen.get(y.length+":"+(Math.floor(y.at(-1))+d))||[];if(arr.some(x=>same(x,y)))ambiguous=true;}const a=seen.get(key)||[];a.push(y);seen.set(key,a);}
   if(ambiguous)continue;
   candidates.set(JSON.stringify(groups),{groups,order,parts:k});
  }
 }
 if(candidates.size!==1)throw Error("Yatay sayfa eşleştirmesi belirsiz; veri birleştirilmedi");
 return [...candidates.values()][0];
}
function rowShape(a,b){
 if(a.length!==b.length)return false;
 const scale=(a[0]-a.at(-1))/(b[0]-b.at(-1));
 if(!Number.isFinite(scale)||scale<.5||scale>2)return false;
 return a.every((v,i)=>near(v,a[0]+(b[i]-b[0])*scale,.15));
}
export function tilePlan(records){
 const groups=[];let i=0;
 while(i<records.length){
  if(!records[i]){groups.push([i++]);continue;}
  const start=i;while(i<records.length&&records[i])i++;
  const block=records.slice(start,i);let local;
  try{local=orderedPlan(block).groups;}catch(e){
   // Only a physically consistent print order is accepted; arbitrary row-block order cannot be inferred.
   local=orderedPlan(block,rowShape).groups;
  }
  for(const g of local)groups.push(g.map(j=>j+start));
 }
 return {groups,order:groups.some(g=>g.length>1)?"reconstructed":"sequential"};
}
function translated(t,dx,id){
 const q={...t,x:t.x+dx,id};
 if(t.getGlyphs)q.getGlyphs=()=>t.getGlyphs().map(g=>({...g,x:g.x+dx}));
 return q;
}
function glyphs(t){const a=t.getGlyphs?.();if(!a||a.map(g=>g.s).join("")!==t.s||!t.horizontal)throw Error("Kesim hattında glif kanıtı yok");return a;}
const equalGlyph=(a,b)=>a.s===b.s&&near(a.x,b.x,.15)&&near(a.y,b.y,.15)&&near(a.w,b.w,.15);
function compatible(a,b){return a.horizontal&&b.horizontal&&near(a.y,b.y,.15)&&near(a.h,b.h,.15)&&a.font===b.font&&a.evidence&&b.evidence&&a.evidence.rgb.every((v,i)=>v===b.evidence.rgb[i])&&near(a.evidence.alpha,b.evidence.alpha,.0001)&&JSON.stringify(a.evidence.tags)===JSON.stringify(b.evidence.tags);}
export function stitch(raws){
 const first=raws[0].fragment,edges=[],items=[],watermarks=[];let shift=0,previous=null,duplicateGlyphs=0,joinedSeams=0;
 for(let i=0;i<raws.length;i++){
    let raw=raws[i],f=raw.fragment;
  if(!f)throw Error("Sayfa geometrisi değişti");
  if(!same(f.ys,first.ys)){
   if(!rowShape(first.ys,f.ys))throw Error("Satır ölçeği uyuşmuyor");
   const s=(first.ys[0]-first.ys.at(-1))/(f.ys[0]-f.ys.at(-1)),dy=first.ys[0]-f.ys[0]*s;
   const mapY=y=>y*s+dy;
   raw={...raw,edges:raw.edges.map(e=>e.dir==="h"?{...e,k:mapY(e.k),a:e.a*s,b:e.b*s}:{...e,k:e.k*s,a:mapY(e.a),b:mapY(e.b)}),
    items:raw.items.map(t=>({...t,x:t.x*s,y:mapY(t.y),w:t.w*s,h:t.h*s,getGlyphs:t.getGlyphs?()=>t.getGlyphs().map(g=>({...g,x:g.x*s,y:mapY(g.y),w:g.w*s})):undefined}))};
   f={...f,left:f.left*s,right:f.right*s,ys:f.ys.map(mapY)};
  }
  const dx=i===0?0:shift-f.left,seam=shift;
  const current=raw.items.map(t=>translated(t,dx,0));
  if(i){
   let proof=false;
   const left=previous.filter(t=>t.x+t.w>=seam-.45&&t.x<=seam+.45);
   const right=current.filter(t=>t.x<=seam+.45&&t.x+t.w>=seam-.45);
   const remove=new Set(),replace=new Map();
   for(const a of left)for(const b of right){
    if(!compatible(a,b))continue;
    const ga=glyphs(a),gb=glyphs(b);
    if(near(a.x+a.w,b.x,.15)&&near(a.x+a.w,seam,.45)){proof=true;continue;}
    if(a.x+a.w<=b.x+.15||b.x+b.w<=a.x+.15)continue;
    const common=gb.filter(g=>ga.some(h=>equalGlyph(g,h)));
    if(!common.length||common.some(g=>g.x>seam+.45||g.x+g.w<seam-.45))throw Error("Kesim hattında çelişen glif");
    if(replace.has(b))throw Error("Birden fazla örtüşme adayı");
    // Only a verified prefix may be removed; retain all other characters.
    if(common.some((g,j)=>g!==gb[j]))throw Error("Örtüşme sırası belirsiz");
    const rest=gb.slice(common.length);
    if(rest.some(g=>g.x<a.x+a.w-.15))throw Error("Kesim hattında çözülemeyen örtüşme");
    if(rest.length){const x=rest[0].x;replace.set(b,{...b,s:rest.map(g=>g.s).join(""),x,y:rest[0].y,w:rest.at(-1).x+rest.at(-1).w-x,getGlyphs:()=>rest});}else remove.add(b);
    duplicateGlyphs+=common.length;proof=true;
   }
   if(!proof)throw Error("Kesim hattında tamamlayıcı metin kanıtı bulunamadı");
   for(let j=current.length-1;j>=0;j--){if(remove.has(current[j]))current.splice(j,1);else if(replace.has(current[j]))current[j]=replace.get(current[j]);}
   joinedSeams++;
  }
  edges.push(...raw.edges.map(e=>e.dir==="h"?{...e,a:e.a+dx,b:e.b+dx}:{...e,k:e.k+dx}));
  for(const t of current){if(t.x<f.left+dx-12||t.x+t.w>f.right+dx+12)throw Error("Parça dışı metin");items.push(t);}
  watermarks.push(...raw.watermarks.map(w=>({...w,sourcePage:raw.page})));
  previous=current;shift=f.right+dx;
 }
 items.forEach((t,i)=>t.id=i);
 return {edges:snapJoin(edges),items,watermarks,duplicateGlyphs,joinedSeams,glyphVerified:raws.reduce((n,r)=>n+r.glyphVerified,0)};
}
