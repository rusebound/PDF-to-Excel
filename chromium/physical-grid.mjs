// Closed vector grids: no document-specific column counts or header strings.
// Coordinates are top-down, in the same units as input rectangles.
export function physicalGrids(rects,{snap=.8,join=1.25,maxSlots=20000}={}) {
 const fail=m=>{throw Error(m)};
 if(!Array.isArray(rects)||!rects.length||rects.length>20000)fail('edge count');
 const edges=[];
 for(const r of rects){const {x0,x1,y0,y1}=r,w=x1-x0,h=y1-y0;if(![x0,x1,y0,y1].every(Number.isFinite)||w<=0||h<=0)continue;
  if(w<=1.5&&h>=2.5&&h/w>=3)edges.push({d:'v',k:(x0+x1)/2,a:y0,b:y1});
  else if(h<=1.5&&w>=2.5&&w/h>=3)edges.push({d:'h',k:(y0+y1)/2,a:x0,b:x1});
 }
 const merged=[];
 for(const d of ['v','h']){let clusters=[];for(const e of edges.filter(e=>e.d===d).sort((a,b)=>a.k-b.k)){let g=clusters.at(-1);if(!g||e.k-g[0].k>snap)clusters.push(g=[]);g.push(e);}
  for(const g of clusters){const k=g.reduce((s,e)=>s+e.k,0)/g.length;let p;for(const e of g.sort((a,b)=>a.a-b.a)){if(p&&e.a<=p.b+join)p.b=Math.max(p.b,e.b);else merged.push(p={d,k,a:e.a,b:e.b});}}
 }
 if(!merged.length||merged.length>4000)fail('unsupported edge count');
 const parent=merged.map((_,i)=>i),find=i=>{while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i;},union=(i,j)=>{const a=find(i),b=find(j);if(a!==b)parent[b]=a;};
 const hs=[],vs=[];merged.forEach((e,i)=>(e.d==='h'?hs:vs).push(i));for(const i of hs)for(const j of vs){const h=merged[i],v=merged[j];if(v.k>=h.a-join&&v.k<=h.b+join&&h.k>=v.a-join&&h.k<=v.b+join)union(i,j);}
 const groups=new Map();merged.forEach((e,i)=>{const k=find(i);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(e);});
 const out=[];
 for(const g of groups.values()){
  const xs=[...new Set(g.filter(e=>e.d==='v').map(e=>e.k))].sort((a,b)=>a-b),ys=[...new Set(g.filter(e=>e.d==='h').map(e=>e.k))].sort((a,b)=>a-b),nc=xs.length-1,nr=ys.length-1;
  if(nc<1||nr<1||nr*nc>maxSlots)fail('unclosed grid');
  if(xs.slice(1).some((x,i)=>x-xs[i]<=2*join)||ys.slice(1).some((y,i)=>y-ys[i]<=2*join))fail('ambiguous narrow cell');
  if(g.some(e=>e.d==='v'?(e.a<ys[0]-join||e.b>ys.at(-1)+join):(e.a<xs[0]-join||e.b>xs.at(-1)+join)))fail('edge outside grid');
  const covers=(d,k,a,b)=>{let end=a;for(const e of g.filter(e=>e.d===d&&Math.abs(e.k-k)<=.000001&&e.b>=a-join&&e.a<=b+join).sort((a,b)=>a.a-b.a)){if(e.a>end+join)break;end=Math.max(end,e.b);}return end>=b-join;};
  const status=(d,k,a,b)=>{const full=covers(d,k,a,b);if(!full&&g.some(e=>e.d===d&&Math.abs(e.k-k)<=.000001&&Math.min(e.b,b)-Math.max(e.a,a)>join))fail('partial interior border');return full;};
  const h=ys.map(y=>xs.slice(0,-1).map((x,c)=>status('h',y,x,xs[c+1]))),v=ys.slice(0,-1).map((y,r)=>xs.map(x=>status('v',x,y,ys[r+1])));
  if(h[0].some(x=>!x)||h[nr].some(x=>!x)||v.some(a=>!a[0]||!a[nc]))fail('open outer border');
  const owners=Array.from({length:nr},()=>Array(nc).fill(null)),cells=[];
  for(let r=0;r<nr;r++)for(let c=0;c<nc;c++){
   if(owners[r][c])continue;
   let r2=r+1,c2=c+1;while(r2<nr&&!h[r2][c])r2++;while(c2<nc&&!v[r][c2])c2++;
   const cell={r,c,r2,c2,items:[]};
   for(let i=r;i<r2;i++)for(let j=c;j<c2;j++){
    if(owners[i][j]||!h[r][j]||!h[r2][j]||!v[i][c]||!v[i][c2]||(i>r&&h[i][j])||(j>c&&v[i][j]))fail('nonrectangular or ambiguous merged cell');
    owners[i][j]=cell;
   }cells.push(cell);
  }
  out.push({xs,ys,owners,cells});
 }
 return out.sort((a,b)=>a.ys[0]-b.ys[0]||a.xs[0]-b.xs[0]);
}
export function locateCell(grids,x,y){
 let found=null;const idx=(a,v)=>{let lo=0,hi=a.length;while(lo<hi){const m=(lo+hi)>>1;if(a[m]<=v)lo=m+1;else hi=m;}return lo-1;};
 for(const g of grids){const c=idx(g.xs,x),r=idx(g.ys,y);if(r<0||c<0||r>=g.ys.length-1||c>=g.xs.length-1)continue;if(found)throw Error('overlapping tables');found={grid:g,cell:g.owners[r][c]};}
 return found;
}
// Materialize parsed runs using physical cell ownership. Unknown glyphs and
// unproved cross-cell text cause fallback, never guessed placement.
export function fillPhysicalGrids(grids,runs,cm){
 const fail=m=>{throw Error(m)};let accepted=0,source=0;
 const same=(a,b)=>a&&b&&a.grid===b.grid&&a.cell===b.cell;
 const clippedTo=(clip,where)=>{if(!clip||!where)return false;const {grid:g,cell:c}=where;return clip.x0>=g.xs[c.c]-1.25&&clip.x1<=g.xs[c.c2]+1.25&&clip.y0>=g.ys[c.r]-1.25&&clip.y1<=g.ys[c.r2]+1.25;};
 for(const run of runs){let x=run.x,start=x,where=locateCell(grids,x,run.y),s='',gap=0;
  const emit=()=>{const t=s.trim();if(!t)return;if(!where)fail('text outside table');where.cell.items.push({x:start,y:run.y,s:t,h:run.size*cm[0]});accepted+=t.replace(/\s/g,'').length;};
  for(const m of run.tokens){if(m[2]!==undefined){gap=-Number(m[2])*run.size/1000;x+=gap;continue;}
   const code=parseInt(m[1],16),ch=run.font.chars.get(code),w=run.font.widths.get(code);if(typeof ch!=='string'||!Number.isFinite(w)||w<0||ch==='\uFFFD'||/[\u0000-\u001f]/.test(ch))fail('unknown glyph');source+=ch.replace(/\s/g,'').length;
   const next=locateCell(grids,x,run.y);
   if(!same(next,where)){
    if(gap>run.size*.15){emit();s='';where=next;start=x;}
    else if(!s.trim()&&next){where=next;start=x;}
    else if(!clippedTo(run.clip,where)&&ch.trim())fail('unproved cross-cell text');
   }
   s+=ch;x+=w*run.size/1000;gap=0;
  }emit();
 }
 const tables=grids.map(g=>{const rows=Array.from({length:g.ys.length-1},()=>Array(g.xs.length-1).fill(null)),merges=[];for(const c of g.cells){const lines=[];let prev=null;for(const p of c.items.sort((a,b)=>a.y-b.y||a.x-b.x)){if(prev!==null&&Math.abs(p.y-prev)<.4)lines[lines.length-1]+=' '+p.s;else lines.push(p.s);prev=p.y;}if(lines.length)rows[c.r][c.c]=lines.join('\n');if(c.r2-c.r>1||c.c2-c.c>1)merges.push({r1:c.r,c1:c.c,r2:c.r2-1,c2:c.c2-1});}
  return {xs:g.xs.map(x=>x*cm[0]+cm[4]),ys:g.ys.map(y=>cm[5]-y*cm[0]),rows,cells:g.cells,merges,mode:'ruled'};});
 if(source!==accepted||tables.reduce((n,g)=>n+g.rows.flat().reduce((s,v)=>s+(v?.replace(/\s/g,'').length||0),0),0)!==accepted||!accepted)fail('character coverage');
 return {tables,accepted};
}
