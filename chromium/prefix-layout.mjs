// Right-edge truncation: preserve a physically witnessed full-width schema.
import {unique,grid,components} from "./geometry.mjs";
const near=(a,b,t=.8)=>Math.abs(a-b)<=t;
const subset=(a,b)=>a.every(x=>b.some(y=>near(x,y)));
export function prefixProfile(edges){
 const c=components(edges);if(c.length!==1)return null;
 const h=edges.filter(e=>e.dir==="h"),v=edges.filter(e=>e.dir==="v");
 const xs=unique(v.map(e=>e.k)),ys=unique(h.map(e=>e.k)).reverse();
 if(xs.length<3||ys.length<2)return null;
 const end=Math.max(...h.map(e=>e.b));
 if(end<=xs.at(-1)+2||h.some(e=>e.a<xs[0]-1.25))return null;
 return {xs:[...xs,end],ys,ends:ys.map(y=>Math.max(...h.filter(e=>near(e.k,y)).map(e=>e.b))),left:xs[0]};
}
export function prefixSchema(profiles){
 if(!profiles.length||profiles.some(p=>!p))return null;
 const full=profiles.reduce((a,b)=>a.xs.length>=b.xs.length?a:b).xs;
 // All observed page geometries must be exact prefixes of an actually observed full schema.
 if(profiles.some(p=>p.xs.length>full.length||p.xs.some((x,j)=>!near(x,full[j]))||p.ends.some(x=>!full.some(y=>near(x,y)))))return null;
 return full;
}
export function prefixGrid(edges,items,full){
 const p=prefixProfile(edges);if(!p||!full||p.xs.some((x,j)=>!near(x,full[j])))throw Error("Sağ kenar şeması uyuşmuyor");
 const h=edges.filter(e=>e.dir==="h"),v=edges.filter(e=>e.dir==="v"),ys=p.ys,patched=[...edges];
 // Horizontal borders may end at different witnessed column boundaries.
 for(let i=0;i<ys.length;i++){
  const e=p.ends[i];if(e<full.at(-1)-.45)patched.push({dir:"h",k:ys[i],a:e,b:full.at(-1)});
 }
 for(let r=0;r<ys.length-1;r++){
  const top=ys[r],bottom=ys[r+1],limit=Math.min(p.ends[r],p.ends[r+1]);
  for(let j=1;j<full.length;j++){
   const x=full[j];
   if(v.some(e=>near(e.k,x)&&e.a<=bottom+1.25&&e.b>=top-1.25))continue;
   if(x<limit-.8&&j!==full.length-1)continue;
   // No repaired boundary may cut a visible text run.
   if(items.some(t=>t.y>=bottom-.45&&t.y<=top+.45&&t.x<x-.45&&t.x+t.w>x+.45)){if(j===full.length-1)throw Error("Metin dış sınırı aşıyor");continue;}
   patched.push({dir:"v",k:x,a:bottom,b:top});
  }
 }
 const result=grid(patched,full);return result;
}
