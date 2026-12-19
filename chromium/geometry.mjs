// KM02: fiziksel kenar ağı, ihtiyatlı çizgisiz tablo ve glif kanıtı.
// pdfplumber snap_edges/join_edge_group, Camelot Network/Stream ve Tabula
// hizalama yaklaşımından esinlenilmiştir; bağımsız JavaScript uygulaması.
export const EPS=.45, SNAP=.8, JOIN=1.25;
const near=(a,b,t=EPS)=>Math.abs(a-b)<=t;
export function snapJoin(edges){
 const result=[];
 for(const dir of ["h","v"]){
  const sorted=edges.filter(e=>e.dir===dir).sort((a,b)=>a.k-b.k);
  let groups=[];
  for(const e of sorted){const g=groups.at(-1);if(g&&e.k-g[0].k<=SNAP)g.push(e);else groups.push([e]);}
  for(const g of groups){
   const k=g.reduce((s,e)=>s+e.k,0)/g.length;let last=null;
   for(const e of g.sort((a,b)=>a.a-b.a)){
    if(last&&e.a<=last.b+JOIN)last.b=Math.max(last.b,e.b);
    else{last={dir,k,a:e.a,b:e.b};result.push(last);}
   }
  }
 }
 return result;
}
export function components(edges){
 if(edges.length>20000)throw Error("Kenar sayısı sınırı");
 const parent=edges.map((_,i)=>i),find=i=>{while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i;};
 const union=(i,j)=>{i=find(i);j=find(j);if(i!==j)parent[j]=i;};
 // Aynı eksende kopuk parçalar yalnızca sınırlı toleransla birleştirilir.
 const hs=[],vs=[];edges.forEach((e,i)=>(e.dir==="h"?hs:vs).push(i));
 for(const i of hs)for(const j of vs){const h=edges[i],v=edges[j];if(v.k>=h.a-JOIN&&v.k<=h.b+JOIN&&h.k>=v.a-JOIN&&h.k<=v.b+JOIN)union(i,j);}
 const map=new Map();edges.forEach((e,i)=>{const k=find(i);if(!map.has(k))map.set(k,[]);map.get(k).push(e);});
 return [...map.values()];
}
export function unique(values){const a=[];for(const v of values.sort((x,y)=>x-y))if(!a.length||v-a.at(-1)>EPS)a.push(v);return a;}
function covers(edges,dir,k,a,b){const lo=Math.min(a,b),hi=Math.max(a,b);let p=lo;for(const e of edges.filter(e=>e.dir===dir&&near(e.k,k,SNAP)&&e.b>=lo-JOIN&&e.a<=hi+JOIN).sort((x,y)=>x.a-y.a)){if(e.a>p+JOIN)break;p=Math.max(p,e.b);}return p>=hi-JOIN;}
export function grid(edges,schemaXs=null){
 const xs=schemaXs||unique(edges.filter(e=>e.dir==="v").map(e=>e.k)),ys=unique(edges.filter(e=>e.dir==="h").map(e=>e.k)).reverse();
 const nr=ys.length-1,nc=xs.length-1;
 if(nr<1||nc<1||nr*nc>20000)throw Error("Tam tablo ızgarası bulunamadı veya boyut sınırı aşıldı");
 const h=ys.map(y=>{const e=edges.filter(e=>e.dir==="h"&&near(e.k,y,SNAP));return xs.slice(0,-1).map((x,j)=>covers(e,"h",y,x,xs[j+1]));});
 const vedges=xs.map(x=>edges.filter(e=>e.dir==="v"&&near(e.k,x,SNAP)));const v=ys.slice(0,-1).map((y,i)=>xs.map((x,j)=>covers(vedges[j],"v",x,y,ys[i+1])));
 const cells=[],owners=Array.from({length:nr},()=>Array(nc).fill(null));
 for(let r=0;r<nr;r++)for(let c=0;c<nc;c++){
  if(owners[r][c])continue;
  if(!h[r][c]||!v[r][c])throw Error("Eksik üst/sol hücre sınırı");
  let r2=r+1,c2=c+1;while(r2<=nr&&!h[r2][c])r2++;while(c2<=nc&&!v[r][c2])c2++;
  if(r2>nr||c2>nc)throw Error("Açık hücre sınırı");
  const cell={r,c,r2,c2,items:[]};
  for(let i=r;i<r2;i++)for(let j=c;j<c2;j++){
   if(owners[i][j]||!h[r][j]||!h[r2][j]||!v[i][c]||!v[i][c2]||(i>r&&h[i][j])||(j>c&&v[i][j]))throw Error("Belirsiz veya örtüşen hücre");
   owners[i][j]=cell;
  }cells.push(cell);
 }
 return {xs,ys,cells,owners,mode:"ruled"};
}
export function borderless(items){
 // Yalnızca en az üç satırda aynı sayıda, aynı x başlangıcına sahip bağımsız metinler.
 // Boş hücre, çok satırlı kayıt ve serbest metin bu profilde tahmin edilmez.
 const lines=[];
 for(const t of [...items].sort((a,b)=>b.y-a.y||a.x-b.x)){
  let l=lines.at(-1);if(!l||!near(l.y,t.y)){l={y:t.y,items:[]};lines.push(l);}l.items.push(t);
 }
 if(lines.length<3)throw Error("Çizgisiz tablo için en az üç hizalı satır gerekli");
 lines.forEach(l=>l.items.sort((a,b)=>a.x-b.x));
 const n=lines[0].items.length;if(n<2||lines.some(l=>l.items.length!==n))throw Error("Çizgisiz tablo: belirsiz sütun sayısı");
 const cols=lines[0].items.map(t=>t.x);
 if(lines.some(l=>l.items.some((t,j)=>!near(t.x,cols[j],1.1))))throw Error("Çizgisiz tablo: sütun ankrajları uyuşmuyor");
 for(let j=0;j<n-1;j++)if(Math.max(...lines.map(l=>l.items[j].x+l.items[j].w))>=Math.min(...lines.map(l=>l.items[j+1].x))-3)throw Error("Çizgisiz tablo: sütunlar ayrışmıyor");
 const steps=lines.slice(1).map((l,i)=>lines[i].y-l.y);
 if(steps.some(x=>x<Math.max(...items.map(t=>t.h))*.9||!near(x,steps[0],Math.max(1,steps[0]*.08))))throw Error("Çizgisiz tablo: satır aralıkları belirsiz");
 const xs=[cols[0]-2,...cols.slice(1).map((x,j)=>(x+Math.max(...lines.map(l=>l.items[j].x+l.items[j].w)))/2),Math.max(...lines.map(l=>l.items[n-1].x+l.items[n-1].w))+2];
 const ys=[lines[0].y+Math.max(...items.map(t=>t.h)),...lines.slice(1).map((l,i)=>(l.y+lines[i].y)/2),lines.at(-1).y-3];
 return {xs,ys,mode:"inferred",cells:lines.flatMap((l,r)=>l.items.map((t,c)=>({r,c,r2:r+1,c2:c+1,items:[t]})))};
}
export function textItems(items){
 const stack=[],out=[];let count=0;
 for(const t of items){
  if(t.type==="beginMarkedContent"||t.type==="beginMarkedContentProps"){stack.push(t.tag||"");continue;}
  if(t.type==="endMarkedContent"){stack.pop();continue;}
  if(!("str" in t)||!t.str.trim())continue;
  if(t.str.includes("\uFFFD")||/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF\uFFFE\uFFFF]/u.test(t.str))throw Error("Unicode eşlemesi doğrulanamadı");const [a,b,c,d,x,y]=t.transform,angle=Math.atan2(b,a)*180/Math.PI;
  if(t.dir&&t.dir!=="ltr")throw Error("Çift yönlü/dikey yazı profili belirsiz");
  out.push({s:t.str,x,y,w:t.width,h:t.height,font:t.fontName,id:count++,angle,horizontal:Math.abs(b)<=EPS&&Math.abs(c)<=EPS&&a>0&&d>0,tags:[...stack]});
 }
 if(!out.length)throw Error("Metin katmanı yok; OCR henüz desteklenmiyor");
 return out;
}
export function assign(grids,items,{xTolerance=EPS}={}){
 const find=t=>{
  let found=null;
  for(const g of grids){
   if(t.x<g.xs[0]-xTolerance||t.x+t.w>g.xs.at(-1)+xTolerance||t.y<g.ys.at(-1)-EPS||t.y+t.h*.75>g.ys[0]+EPS)continue;
   let lo=0,hi=g.xs.length-1;while(lo<hi){const mid=(lo+hi)>>1;if(g.xs[mid]<t.x-xTolerance)lo=mid+1;else hi=mid;}
   const start=Math.max(0,lo-1);
   for(let r=0;r<g.ys.length-1;r++){
    if(t.y<g.ys[r+1]-EPS||t.y>g.ys[r]+EPS)continue;
    for(let j=start;j<g.xs.length-1&&g.xs[j]<=t.x+xTolerance;j++){
     const c=g.owners[r][j];if(c===found)continue;
     if(t.x>=g.xs[c.c]-xTolerance&&t.x+t.w<=g.xs[c.c2]+xTolerance&&t.y>g.ys[c.r2]-EPS&&t.y+t.h*.75<=g.ys[c.r]+EPS){if(found)return null;found=c;}
    }
   }
  }return found;
 };
 let split=0;
 for(const t of items){
  const whole=find(t);if(whole){whole.items.push(t);continue;}
  const glyphs=t.getGlyphs?.();if(!glyphs||glyphs.map(g=>g.s).join("")!==t.s||Math.abs(t.angle)>.5)throw Error("Metin tablo dışında veya hücre sınırında: sayfa dönüştürülmedi");
  const parts=[];let last=null;
  for(const g of glyphs){
   const q={...t,s:g.s,x:g.x,y:g.y,w:g.w,glyphs:null},cell=find(q);
   if(!cell)throw Error("Glif hücre sınırını kesiyor; veri tahmin edilmedi");
   if(last&&last.cell===cell){last.item.s+=q.s;last.item.w=q.x+q.w-last.item.x;}
   else{last={cell,item:q};parts.push(last);}
  }
  if(parts.map(p=>p.item.s).join("")!==t.s||parts.length<2)throw Error("Glif kapsamı uyuşmuyor");
  for(const p of parts)p.cell.items.push(p.item);split++;
 }
 return split;
}
export function sparseBorderless(items){
 const lines=[];for(const t of [...items].sort((a,b)=>b.y-a.y||a.x-b.x)){let l=lines.at(-1);if(!l||!near(l.y,t.y)){l={y:t.y,items:[]};lines.push(l);}l.items.push(t);}
 if(lines.length<4)throw Error("Seyrek çizgisiz tablo: en az dört satır gerekli");
 lines.forEach(l=>l.items.sort((a,b)=>a.x-b.x));
 const n=Math.max(...lines.map(l=>l.items.length)),full=lines.filter(l=>l.items.length===n);
 if(n<2||full.length<3)throw Error("Seyrek çizgisiz tablo: üç tam ankraj satırı gerekli");
 const anchors=full[0].items.map(t=>t.x);
 if(full.some(l=>l.items.some((t,i)=>!near(t.x,anchors[i],1.1))))throw Error("Seyrek çizgisiz tablo: ankrajlar farklı");
 const steps=lines.slice(1).map((l,i)=>lines[i].y-l.y),height=Math.max(...items.map(t=>t.h));
 if(steps.some(x=>x<height*.9||!near(x,steps[0],Math.max(1,steps[0]*.08))))throw Error("Seyrek çizgisiz tablo: satır aralıkları belirsiz");
 const rows=lines.map(l=>{const cells=Array(n).fill(null);for(const t of l.items){const k=anchors.map((x,i)=>near(t.x,x,1.1)?i:-1).filter(i=>i>=0);if(k.length!==1||cells[k[0]])throw Error("Seyrek çizgisiz tablo: eşleşme belirsiz");cells[k[0]]=t;}return cells;});
 const right=anchors.map((x,i)=>Math.max(...rows.map(r=>r[i]?r[i].x+r[i].w:x)));
 if(right.some((x,i)=>i<n-1&&x>=anchors[i+1]-3))throw Error("Seyrek çizgisiz tablo: sütunlar örtüşüyor");
 const xs=[anchors[0]-2,...anchors.slice(1).map((x,i)=>(x+right[i])/2),right.at(-1)+2],ys=[lines[0].y+height,...lines.slice(1).map((l,i)=>(l.y+lines[i].y)/2),lines.at(-1).y-3];
 return {xs,ys,mode:"inferred",cells:rows.flatMap((row,r)=>row.map((t,c)=>({r,c,r2:r+1,c2:c+1,items:t?[t]:[]})))};
}
export function finish(g){
 const rows=Array.from({length:g.ys.length-1},()=>Array(g.xs.length-1).fill(null)),merges=[];let assigned=0;
 for(const cell of g.cells){
  const lines=[];for(const t of cell.items.sort((a,b)=>b.y-a.y||a.x-b.x)){let l=lines.at(-1);if(!l||!near(l.y,t.y)){l={y:t.y,items:[]};lines.push(l);}l.items.push(t);assigned++;}
  if(lines.length)rows[cell.r][cell.c]=lines.map(l=>{let s="",end=-Infinity;for(const t of l.items.sort((a,b)=>a.x-b.x)){if(t.x<end-EPS)throw Error("Üst üste binen metin parçaları");if(s&&t.x-end>1&&!s.endsWith(" ")&&!t.s.startsWith(" "))s+=" ";s+=t.s;end=t.x+t.w;}return s;}).join("\n");
  if(cell.r2-cell.r>1||cell.c2-cell.c>1)merges.push({r1:cell.r,c1:cell.c,r2:cell.r2-1,c2:cell.c2-1});
 }
 if(!assigned)throw Error("Boş tablo bölgesi; sessizce atlanmadı");
 return {...g,rows,merges,assigned};
}
