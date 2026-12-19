// KM02.3: anchor-based multiline inference. No inference unless explicitly enabled.
const near=(a,b,t=1.1)=>Math.abs(a-b)<=t;
export function multiline(items){
 const lines=[];for(const t of [...items].sort((a,b)=>b.y-a.y||a.x-b.x)){let l=lines.at(-1);if(!l||!near(l.y,t.y,.45)){l={y:t.y,items:[]};lines.push(l);}l.items.push(t);}
 lines.forEach(l=>l.items.sort((a,b)=>a.x-b.x));
 const n=Math.max(...lines.map(l=>l.items.length)),full=lines.filter(l=>l.items.length===n);
 if(n<3||full.length<3||full.length===lines.length||lines[0]!==full[0])throw Error("Çok satırlı çizgisiz tablo: yeterli ankraj yok");
 const anchors=full[0].items.map(t=>t.x),height=Math.max(...items.map(t=>t.h));
 if(full.some(l=>l.items.some((t,i)=>!near(t.x,anchors[i]))))throw Error("Çok satırlı çizgisiz tablo: sütun hizası farklı");
 const steps=full.slice(1).map((l,i)=>full[i].y-l.y),step=steps[0];
 if(step<height*2.2||steps.some(v=>!near(v,step,Math.max(1,step*.08))))throw Error("Çok satırlı çizgisiz tablo: ana satır aralıkları belirsiz");
 const groups=[];for(const l of lines){if(l.items.length===n){groups.push({y:l.y,cols:l.items.map(t=>[t])});continue;}
  const g=groups.at(-1),dy=g.y-l.y;
  if(l.items.length!==1||dy<height*.7||dy>step*.55)throw Error("Çok satırlı çizgisiz tablo: devam satırı belirsiz");
  const t=l.items[0],matches=anchors.map((a,i)=>near(a,t.x)?i:-1).filter(i=>i>0&&i<n-1);
  if(matches.length!==1)throw Error("Çok satırlı çizgisiz tablo: devam sütunu belirsiz");
  const col=g.cols[matches[0]];if(col.length>1&&!near(col.at(-1).y-t.y,col[0].y-col[1].y,1))throw Error("Devam satırı aralığı farklı");col.push(t);
 }
 const right=anchors.map((a,i)=>Math.max(...groups.flatMap(g=>g.cols[i].map(t=>t.x+t.w))));
 if(right.some((x,i)=>i<n-1&&x>=anchors[i+1]-3))throw Error("Çizgisiz tablo sütunları örtüşüyor");
 const xs=[anchors[0]-2,...anchors.slice(1).map((a,i)=>(a+right[i])/2),right.at(-1)+2];
 const ys=[groups[0].y+height,...groups.slice(1).map((g,i)=>(g.y+groups[i].y)/2),Math.min(...items.map(t=>t.y))-3];
 return {xs,ys,mode:"inferred",cells:groups.flatMap((g,r)=>g.cols.map((items,c)=>({r,c,r2:r+1,c2:c+1,items})))};
}
// Closed page fragments only. User must opt in. Preserve original values in audit.
export function continuation(prev,next){
 if(!prev||prev.mode!=="ruled"||next.mode!=="ruled"||prev.sig!==next.sig)return null;
 const a=prev.row,b=next.rows[0],idx=b.map((v,i)=>v!==null&&v!==""?i:-1).filter(i=>i>=0);
 if(!idx.length||idx.includes(0)||idx.includes(b.length-1))return null;
 if(idx.length>1&&(a[0]===null||a.at(-1)===null))return null;const result=[];for(const c of idx){
 if(typeof a[c]!=="string"||typeof b[c]!=="string"||!/\p{L}/u.test(a[c])||!/\p{L}/u.test(b[c])||a.filter((v,i)=>i!==c&&v!==null&&v!=="").length<2)return null;
 if(prev.merged.includes(c)||next.merges.some(m=>m.r1===0&&m.c1<=c&&m.c2>=c))return null;
 result.push({c,old:a[c],next:b[c],value:a[c]+"\n"+b[c]});}return result;
}
