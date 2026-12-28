// Strict fast path for OpenPDF's rectangular vector tables. No network, OCR or hard-coded column count.
// Unsupported PDF structures return null so the existing PDF.js engine remains the fallback.
const fail=m=>{throw new Error(m);};
const dec=new TextDecoder('latin1'), text=b=>dec.decode(b), need=(v,m)=>v??fail(m);
const nums=s=>s.trim().split(/\s+/).map(Number), ref=(s,k)=>+need(s.match(new RegExp('/'+k+'\\s+(\\d+)\\s+0\\s+R\\b')),'reference '+k)[1];
const refs=(s,k)=>[...need(s.match(new RegExp('/'+k+'\\s*\\[([^\\]]*)\\]')),'array '+k)[1].matchAll(/(\d+)\s+0\s+R\b/g)].map(m=>+m[1]);
const group=(a,t=1)=>{const g=[];for(const x of a.sort((a,b)=>a-b)){if(!g.length||x-g.at(-1)[0]>t)g.push([x]);else g.at(-1).push(x);}return g.map(a=>a.reduce((s,x)=>s+x,0)/a.length);};
const locate=(a,x)=>{let l=0,r=a.length;while(l<r){const m=(l+r)>>1;if(a[m]<=x)l=m+1;else r=m;}return l-1;};
const rect=ls=>{const p=ls.map(l=>nums(l.replace(/\s+[ml]$/,'')));if(p.some(a=>a.length!==2||a.some(x=>!Number.isFinite(x))))fail('rectangle');const x=p.map(a=>a[0]),y=p.map(a=>a[1]);if(new Set(x).size!==2||new Set(y).size!==2||new Set(p.map(a=>a.join(','))).size!==4)fail('nonrectangle');return {x0:Math.min(...x),x1:Math.max(...x),y0:Math.min(...y),y1:Math.max(...y)};};
function reader(bytes){
 const tail=text(bytes.subarray(Math.max(0,bytes.length-4096))), start=+need(tail.match(/startxref\s+(\d+)\s+%%EOF\s*$/),'xref')[1];
 const x=text(bytes.subarray(start)), m=need(x.match(/^xref\s+0\s+(\d+)\s*\r?\n/),'classic xref'), n=+m[1];if(n>100000||/\/Prev\b|\/Encrypt\b|\/XRefStm\b/.test(x))fail('unsupported trailer');
 const a=x.slice(m[0].length).split(/\r?\n/), offsets=a.slice(0,n).map(l=>{const q=need(l.match(/^(\d{10})\s+(\d{5})\s+([nf])\s*$/),'xref entry');if(q[3]==='n'&&q[2]!=='00000')fail('generation');return q[3]==='n'?+q[1]:null;});
 const sorted=offsets.filter(v=>v!==null).sort((a,b)=>a-b), ends=new Map(sorted.map((v,i)=>[v,sorted[i+1]??start]));
 const obj=id=>{const p=need(offsets[id],'object');const b=bytes.subarray(p,ends.get(p));if(!text(b.subarray(0,32)).match(new RegExp('^'+id+'\\s+0\\s+obj\\b')))fail('object offset');return b;};
 const ot=id=>text(obj(id));
 const stream=async id=>{const b=obj(id), head=text(b.subarray(0,Math.min(4096,b.length))), m=need(head.match(/\bstream\r?\n/),'stream'), h=head.slice(0,m.index), len=+need(h.match(/\/Length\s+(\d+)\s*(?=\/|>>)/),'direct length')[1], p=m.index+m[0].length;
  if(len<0||p+len>b.length||!/^\s*endstream\b/.test(text(b.subarray(p+len,p+len+24))))fail('stream length');const data=b.subarray(p,p+len);if(!/\/Filter\b/.test(h))return text(data);if(!/\/Filter\s*\/FlateDecode\b/.test(h)||/\/DecodeParms\b/.test(h))fail('filter');const r=new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();let size=0,parts=[];for(;;){const q=await r.read();if(q.done)break;size+=q.value.length;if(size>8*1024*1024){await r.cancel();fail('stream limit');}parts.push(q.value);}return text(new Uint8Array(await new Blob(parts).arrayBuffer()));};
 const pages=[],visited=new Set();function walk(id){if(visited.has(id)||visited.size>100000)fail('page tree');visited.add(id);const t=ot(id);if(/\/Type\s*\/Pages\b/.test(t))for(const k of refs(t,'Kids'))walk(k);else if(/\/Type\s*\/Page\b/.test(t))pages.push(id);else fail('page type');}walk(ref(ot(ref(x,'Root')),'Pages'));return {ot,stream,pages};
}
const resources=(s,k)=>new Map([...need(s.match(new RegExp('/'+k+'\\s*<<([^>]+)>>')),'resource '+k)[1].matchAll(/\/([^\s/]+)\s+(\d+)\s+0\s+R\b/g)].map(m=>[m[1],+m[2]]));
async function font(r,id){const t=r.ot(id);if(!/\/Encoding\s*\/Identity-H\b/.test(t))fail('font encoding');const u=await r.stream(ref(t,'ToUnicode')), chars=new Map(),widths=new Map();if(/beginbfrange\b/.test(u))fail('font ranges');for(const b of u.matchAll(/beginbfchar\s+([\s\S]*?)endbfchar/g))for(const m of b[1].matchAll(/<([\da-f]{4})>\s*<([\da-f]{4})>/gi))chars.set(parseInt(m[1],16),String.fromCharCode(parseInt(m[2],16)));const w=nums(need(r.ot(ref(t,'W')).match(/\[([^\]]+)\]/),'widths')[1]);if(!chars.size||w.length%3||w.some(x=>!Number.isFinite(x)))fail('font map');for(let i=0;i<w.length;i+=3){if(w[i+1]-w[i]>65535)fail('width range');for(let k=w[i];k<=w[i+1];k++)widths.set(k,w[i+2]);}return {chars,widths};}
function watermark(s,fonts,gs,r){const m=s.match(/^\s*Q\s+q\s+q\s+\/(\w+)\s+gs\s+q\s+([\d. -]+)\s+cm\s+BT\s+1 0 0 1 [\d.-]+ 0 Tm\s+\/(\w+) ([\d.]+) Tf\s+0 0 0 rg\s+\(([\d -]+)\)\s*Tj\s+0 g\s+ET\s+Q\s+Q\s+Q\s*$/);if(!m)return false;const [a,b,c,d]=nums(m[2]),ids=m[5].split(/\s*-\s*/);const alpha=+(r.ot(need(gs.get(m[1]),'gs')).match(/\/ca\s+([\d.]+)/)?.[1]??1);return ids.length>=3&&ids.every(x=>/^\d{8,32}$/.test(x)&&x===ids[0])&&+m[4]>=30&&alpha>=0&&alpha<=.5&&/\/BaseFont\s*\/Helvetica-Bold\b/.test(r.ot(need(fonts.get(m[3]),'overlay font')))&&Math.abs(a-d)<.001&&Math.abs(b+c)<.001&&Math.abs(Math.hypot(a,b)-1)<.001&&Math.abs(Math.atan2(b,a)*180/Math.PI)>=15&&Math.abs(Math.atan2(b,a)*180/Math.PI)<=75;}
function pageGrid(s,fonts){
 const ls=s.trim().split(/\r?\n/).map(x=>x.trim()), cm=nums(ls.shift().replace(/ cm$/,''));if(cm.length!==6||cm[0]<=0||cm[1]!==0||cm[2]!==0||cm[3]!==-cm[0]||cm[4]!==0)fail('page transform');
 const rects=[],runs=[];let pending=[],clip=null,paint=null,tf=null,tm=null,active=false;
 for(let i=0;i<ls.length;i++){const l=ls[i];if(!l)continue;
  if(l==='q'){if(active||pending.length)fail('nested graphics');clip=null;paint=null;continue;}
  if(l==='Q'){if(active||pending.length)fail('unfinished graphics');clip=null;continue;}
  if(l.endsWith(' m')){if(!ls.slice(i+1,i+4).every(v=>v.endsWith(' l'))||ls[i+4]!=='h')fail('path');pending.push(rect(ls.slice(i,i+4)));i+=4;continue;}
  if(l==='W* n'){if(pending.length!==1)fail('clip');clip=pending[0];pending=[];continue;}
  if(l==='f'||l==='f*'){if(!pending.length)fail('fill');rects.push(...pending.map(r=>({...r,paint})));pending=[];continue;}
  if(l.endsWith(' rg')){paint=nums(l.slice(0,-3));continue;}
  if(l==='BT'){if(active)fail('text');active=true;tf=tm=null;continue;}
  if(l==='ET'){if(!active)fail('text');active=false;continue;}
  if(l==='0 Tr')continue;
  if(l.endsWith(' Tf')){const m=need(l.match(/^\/(\w+) ([\d.]+) Tf$/),'Tf');tf=[need(fonts.get(m[1]),'font'),+m[2]];continue;}
  if(l.endsWith(' Tm')){tm=nums(l.slice(0,-3));if(tm.length!==6||tm[0]!==1||tm[1]!==0||tm[2]!==0||tm[3]!==-1)fail('text matrix');continue;}
  if(l.endsWith(' TJ')){if(!active||!tf||!tm)fail('text run');const payload=need(l.match(/^\[(.*)\] TJ$/),'TJ')[1], tokens=[...payload.matchAll(/<([\da-f]{4})>|([+-]?(?:\d+(?:\.\d*)?|\.\d+))/gi)];if(tokens.map(t=>t[0]).join('')!==payload.replace(/\s/g,''))fail('TJ encoding');if(!clip||clip.y1-clip.y0>=1)runs.push({font:tf[0],size:tf[1],x:tm[4],y:tm[5],tokens});continue;}
  fail('unknown PDF operator');
 }
 if(active||pending.length)fail('unfinished page');
 const vs=rects.filter(r=>r.x1-r.x0<2&&r.y1-r.y0>26);if(!vs.length)fail('verticals');const top=Math.min(...vs.map(r=>r.y0)),xs=group(vs.filter(r=>r.y0<top+2.67).map(r=>(r.x0+r.x1)/2));
 const hs=rects.filter(r=>r.y1-r.y0<2&&r.x1-r.x0>26&&r.x0>=xs[0]-2.67&&r.x1<=xs.at(-1)+2.67),ys=group(hs.map(r=>(r.y0+r.y1)/2));if(xs.length<3||ys.length<2||(xs.length-1)*(ys.length-1)>20000)fail('grid');
 for(const y of ys){let end=xs[0];for(const h of hs.filter(r=>Math.abs((r.y0+r.y1)/2-y)<=1).sort((a,b)=>a.x0-b.x0)){if(h.x0>end+2.67)fail('open row');end=Math.max(end,h.x1);}if(end<xs.at(-1)-2.67)fail('open row');}
 const rows=Array.from({length:ys.length-1},()=>Array(xs.length-1).fill(null)), bins=new Map();let accepted=0;
 for(const run of runs){let x=run.x,start=x,c=locate(xs,x),r=locate(ys,run.y),s='',gap=0;const emit=()=>{const t=s.trim();if(!t)return;if(r<0||r>=rows.length||c<0||c>=rows[0].length)fail('text outside table');const key=r+':'+c,arr=bins.get(key)||[];arr.push({x:start,y:run.y,s:t,h:run.size*cm[0]});bins.set(key,arr);accepted+=t.replace(/\s/g,'').length;};
  for(const m of run.tokens){if(m[2]!==undefined){gap=-Number(m[2])*run.size/1000;x+=gap;continue;}const code=parseInt(m[1],16),ch=need(run.font.chars.get(code),'unmapped glyph'),w=need(run.font.widths.get(code),'unmapped width');if(ch==='\uFFFD'||/[\u0000-\u001f]/.test(ch))fail('glyph');const next=locate(xs,x);if(next!==c&&gap>run.size*.15){emit();s='';c=next;start=x;}s+=ch;x+=w*run.size/1000;gap=0;}emit();
 }
 const cells=[];for(const [key,parts] of bins){parts.sort((a,b)=>a.y-b.y||a.x-b.x);const lines=[];let prev=null;for(const p of parts){if(prev!==null&&Math.abs(p.y-prev)<.4)lines[lines.length-1]+=' '+p.s;else lines.push(p.s);prev=p.y;}const [r,c]=key.split(':').map(Number);rows[r][c]=lines.join('\n');cells.push({r,c,r2:r+1,c2:c+1,items:parts});}
 if(rows.flat().reduce((n,v)=>n+(v?.replace(/\s/g,'').length||0),0)!==accepted||!accepted)fail('character coverage');
 return {xs:xs.map(x=>x*cm[0]),ys:ys.map(y=>cm[5]-y*cm[0]),rows,cells,merges:[],mode:'ruled',accepted};
}
export async function extractOpenPdf(bytes,{numPages,cancel=()=>false,progress=()=>{}}={}){
 if(!(bytes instanceof Uint8Array)||bytes.length>32*1024*1024||typeof DecompressionStream!=='function')return null;
 try{const r=reader(bytes);if(numPages!==undefined&&r.pages.length!==numPages)fail('page count');const cache=new Map(),pages=[];let overlays=0;
 for(const id of r.pages){if(cancel())fail('cancelled');const t=r.ot(id),fonts=resources(t,'Font'),gs=resources(t,'ExtGState'),contents=await Promise.all(refs(t,'Contents').map(k=>r.stream(k)));const main=contents.filter(s=>s.includes(' TJ')&&s.includes(' Tm')&&/\nf\*?\n/.test(s));if(main.length!==1)fail('ambiguous stream');for(const s of contents){if(s===main[0]||s.trim()==='q')continue;if(!watermark(s,fonts,gs,r))fail('unverified overlay');overlays++;}const fm=new Map();for(const m of main[0].matchAll(/\/(\w+) [\d.]+ Tf/g)){const name=m[1],fid=need(fonts.get(name),'font ref');if(!cache.has(fid))cache.set(fid,await font(r,fid));fm.set(name,cache.get(fid));}pages.push(pageGrid(main[0],fm));progress(pages.length,r.pages.length);if(pages.length%8===0)await new Promise(resolve=>setTimeout(resolve,0));}
 return overlays?{pages,overlays}:null;
 }catch(e){if(cancel())throw e;return null;}
}
