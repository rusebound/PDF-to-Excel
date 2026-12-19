// KM02.5: physical schema evidence, never infer a boundary absent from all pages.
const near=(a,b)=>Math.abs(a-b)<=.45;
const subset=(a,b)=>a.every(x=>b.some(y=>near(x,y)));
export function chooseSchema(target,records){
 if(!target)return null;
 const same=records.filter(r=>r&&r.view===target.view&&near(r.xs[0],target.xs[0])&&near(r.xs.at(-1),target.xs.at(-1)));
 // A schema must have actually been observed, not a union of unrelated tables.
 const possible=same.filter(r=>subset(target.xs,r.xs));
 const maximal=possible.filter(r=>!possible.some(q=>q.xs.length>r.xs.length&&subset(r.xs,q.xs)));
 if(!maximal.length||maximal.some(r=>!subset(r.xs,maximal[0].xs)||!subset(maximal[0].xs,r.xs)))throw Error("Belge genelinde birbiriyle çelişen sütun şemaları");
 // A partially overlapping different layout is not evidence for a merge.
 if(same.some(r=>!subset(r.xs,maximal[0].xs)&&!subset(maximal[0].xs,r.xs)))throw Error("Aynı dış sınırda farklı tablo düzenleri");
 const source=maximal.reduce((a,b)=>Math.abs(a.page-target.page)<=Math.abs(b.page-target.page)?a:b);
 return {xs:source.xs,source:source.page};
}
export function headerSignature(grid){
 return JSON.stringify(grid.cells.filter(c=>c.r===0).map(c=>c.items.map(t=>[t.s,Math.round(t.h*10),Math.round((t.x-grid.xs[c.c])*10),Math.round((grid.ys[0]-t.y)*10)])));
}
export function headerStyle(row,grid){
 // Label-only rule; numeric identifiers in the candidate prevent removal.
 // Still heuristic, opt-in; equal data rows cannot always be distinguished.
 if(!row||row.some(x=>typeof x!=="string"||!/\p{L}/u.test(x)||/\p{N}/u.test(x)))return false;
 return grid.cells.filter(c=>c.r===0).every(c=>c.r2===1&&c.c2===c.c+1);
}
