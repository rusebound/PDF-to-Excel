// Evidence-preserving recovery, inside the existing conversion pipeline.
import {components,grid,assign,finish} from "./geometry.mjs";
export function recoverGeometry(raw){
 const grids=components(raw.edges).map(e=>grid(e)).sort((a,b)=>b.ys[0]-a.ys[0]||a.xs[0]-b.xs[0]);
 const unresolved=[];let split=0;
 for(const t of raw.items){
  try{split+=assign(grids,[t],{xTolerance:.8});}
  catch{unresolved.push(t);}
 }
 if(!unresolved.length||unresolved.length===raw.items.length)throw Error("Güvenli kısmi geometri bulunamadı");
 const tables=grids.filter(g=>g.cells.some(c=>c.items.length)).map(finish);
 if(!tables.length||tables.some(t=>t.rows.some(r=>r.some(v=>v!==null&&v.length>32767))))throw Error("Kısmi tablo sınırı");
 const accepted=new Set(tables.flatMap(g=>g.cells.flatMap(c=>c.items.map(t=>t.id))));
 if(accepted.size+unresolved.length!==raw.items.length||unresolved.some(t=>accepted.has(t.id)))throw Error("Kısmi metin kapsamı uyuşmuyor");
 return {...tables[0],tables,glyphVerified:raw.glyphVerified,split,watermarks:raw.watermarks,accepted:accepted.size,unresolved};
}
export async function rawFragments(page){
 const {items}=await page.getTextContent({disableNormalization:true});
 return items.filter(t=>typeof t.str==="string"&&t.str.trim()).map(t=>({s:t.str,x:t.transform?.[4],y:t.transform?.[5],w:t.width,h:t.height}));
}
// Excel cannot encode some control codes and malformed surrogate code units.
export function safeText(s){
 return String(s??"").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF\uFFFE\uFFFF]/gu,c=>"⟦U+"+c.codePointAt(0).toString(16).toUpperCase().padStart(4,"0")+"⟧");
}
export function chunks(s){
 const out=[];let cur="";for(const c of safeText(s)){if(cur.length+c.length>32000){out.push(cur);cur="";}cur+=c;}if(cur||!out.length)out.push(cur);return out;
}
