// Center-aligned, row-major PDF text: infer recurrent column axes, not left edges.
// Keep every original item, including separate words in a centered visual line.
const avg=a=>a.reduce((s,x)=>s+x,0)/a.length,mid=t=>t.x+t.w/2,near=(a,b,t)=>Math.abs(a-b)<=t;
function infer(items){
 const clusters=[];
 for(const x of items.map(mid).sort((a,b)=>a-b)){let c=clusters.at(-1);if(c&&x-c[0]<=1.5)c.push(x);else clusters.push([x]);}
 if(clusters.length<3||clusters.length>200||clusters.some(c=>c.length<3))throw Error("Ortalanmış tablo: sütun ekseni kanıtı yetersiz");
 const axes=clusters.map(avg);if(axes.some((x,i)=>i&&x-axes[i-1]<8))throw Error("Ortalanmış tablo: eksenler ayrışmıyor");return axes;
}
export function centeredTable(items,prior=null){
 if(!items.length||items.some(t=>!t.horizontal||t.w<=0||t.h<=0))throw Error("Ortalanmış tablo: yazı yönü belirsiz");
 const axes=prior||infer(items);
 const xs=[axes[0]-(axes[1]-axes[0])/2,...axes.slice(1).map((x,i)=>(x+axes[i])/2),axes.at(-1)+(axes.at(-1)-axes.at(-2))/2];
 const exact=t=>axes.map((a,i)=>near(a,mid(t),1.15)?i:-1).filter(i=>i>=0);
 const possible=t=>axes.map((a,i)=>t.x>=xs[i]-.8&&t.x+t.w<=xs[i+1]+.8&&Math.abs(mid(t)-a)<=Math.min(6,(xs[i+1]-xs[i])*.2)?i:-1).filter(i=>i>=0);
 const rows=[];let row=null,last=-1;
 for(let i=0;i<items.length;i++){
  const t=items[i];let matches=exact(t),group=[t];
  if(!matches.length&&prior){
   const candidate=[];let end=t.x+t.w;
   for(let j=i+1;j<items.length&&j<i+16;j++){
    const q=items[j];if(!near(t.y,q.y,.45)||q.x<end-.45||q.x-end>t.h*2||exact(q).length)break;
    group.push(q);end=q.x+q.w;const box={x:t.x,w:end-t.x},m=exact(box).filter(k=>box.x>=xs[k]-.8&&end<=xs[k+1]+.8);
    if(m.length===1)candidate.push({j,k:m[0],group:[...group]});
   }
   if(candidate.length===1){const q=candidate[0];matches=[q.k];group=q.group;i=q.j;}
   else{group=[t];matches=possible(t);}
  }
  if(matches.length!==1)throw Error("Ortalanmış tablo: metin ekseni uyuşmuyor");
  const c=matches[0];if(!row||c<last){row=Array.from({length:axes.length},()=>[]);rows.push(row);}
  row[c].push(...group);last=c;
 }
 if(!prior&&rows.length<3)throw Error("Ortalanmış tablo: en az üç kanıt satırı");
 const bands=rows.map(r=>{
  const groups=r.filter(c=>c.length);if(groups.length<2)throw Error("Ortalanmış tablo: satır kimliği belirsiz");
  const centers=groups.map(g=>{
   for(let i=1;i<g.length;i++)if(g[i].y>g[i-1].y+.45||near(g[i].y,g[i-1].y,.45)&&g[i].x<g[i-1].x+g[i-1].w-.45)throw Error("Ortalanmış tablo: hücre içi satır sırası belirsiz");
   return (g[0].y+g.at(-1).y)/2;
  });
  if(Math.max(...centers)-Math.min(...centers)>1.1)throw Error("Ortalanmış tablo: dikey hücre merkezleri uyuşmuyor");
  return {y:avg(centers),top:Math.max(...groups.map(g=>g[0].y+g[0].h*.75)),bottom:Math.min(...groups.map(g=>g.at(-1).y))};
 });
 if(bands.some((b,i)=>i&&(bands[i-1].y<=b.y||bands[i-1].bottom<b.top-.45)))throw Error("Ortalanmış tablo: satır bantları örtüşüyor");
 const ys=[bands[0].top+1,...bands.slice(1).map((b,i)=>(b.top+bands[i].bottom)/2),bands.at(-1).bottom-1];
 return {xs,ys,mode:"inferred",centerSchema:axes,cells:rows.flatMap((r,i)=>r.map((items,c)=>({r:i,c,r2:i+1,c2:c+1,items})))};
}
