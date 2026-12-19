// KM02.4: explicitly authorized schema reuse; no invented internal borders.
import {grid,unique} from "./geometry.mjs";
const near=(a,b)=>Math.abs(a-b)<=.45;
export function priorGrid(edges,prior){
 const xs=unique(edges.filter(e=>e.dir==="v").map(e=>e.k)),ys=unique(edges.filter(e=>e.dir==="h").map(e=>e.k));
 if(!prior||xs.length<2||!ys.length||!near(xs[0],prior[0])||!near(xs.at(-1),prior.at(-1))||xs.some(x=>!prior.some(p=>near(p,x))))throw Error("Önceki fiziksel şema uyuşmuyor");
 const hidden=prior.filter(x=>!xs.some(a=>near(a,x)));
 const verts=edges.filter(e=>e.dir==="v"),lo=Math.min(...verts.map(e=>e.a)),hi=Math.max(...verts.map(e=>e.b));
 const outer=verts.filter(e=>near(e.k,xs[0])||near(e.k,xs.at(-1)));
 if(![xs[0],xs.at(-1)].every(x=>outer.some(e=>near(e.k,x)&&near(e.a,lo)&&near(e.b,hi))))throw Error("Açık kenar için dış sınırlar eksik");
 const open=[];
 for(const y of [lo,hi])if(!ys.some(v=>near(v,y))){
  if(!xs.every(x=>verts.some(e=>near(e.k,x)&&(near(e.a,y)||near(e.b,y)))))throw Error("Açık kenar uçları uyuşmuyor");
  open.push(y);
 }
 if(open.length>1&&(hidden.length||ys.length<1||xs.length<3))throw Error("İki açık dış kenar desteklenmiyor");
 const patched=[...edges,...open.map(k=>({dir:"h",k,a:xs[0],b:xs.at(-1)}))];
 const g=grid(patched,prior);return {...g,repair:{hidden,open}};
}
// Pinned ExcelJS 4.4.0 adapter. Validate every destination cell before bypassing
// the library's O(number of existing merges) scan. Keep its own merge implementation.
export function mergeChecked(ws,t,l,b,r){
 if(![t,l,b,r].every(Number.isSafeInteger)||t<1||l<1||b<t||r<l||b>1048576||r>16384)throw Error("Geçersiz birleşim");
 for(let i=t;i<=b;i++)for(let j=l;j<=r;j++){const c=ws.getCell(i,j);if(c.isMerged||(i!==t||j!==l)&&c.value!==null)throw Error("Birleşim çakışması veya veri kaybı");}
 const saved=ws._merges;if(!saved||typeof saved!=="object"){ws.mergeCells(t,l,b,r);return;}
 ws._merges={};try{ws.mergeCells(t,l,b,r);const fresh=ws._merges;const keys=Object.keys(fresh);if(keys.length!==1||Object.hasOwn(saved,keys[0]))throw Error("ExcelJS birleşim indeksi uyuşmuyor");saved[keys[0]]=fresh[keys[0]];}finally{ws._merges=saved;}
}
export function headerMatch(a,b){
 return !!a&&!!b&&a.length>=2&&a.length===b.length&&a.every((v,i)=>typeof v==="string"&&v.length>0&&/\p{L}/u.test(v)&&v===b[i])&&new Set(a).size===a.length;
}
