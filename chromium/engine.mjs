// KM02: çizgili, metin tabanlı PDF tabloları. Belirsiz veriyi sessizce atlama.
import * as pdfjs from "./vendor/pdf.mjs";
import {extractOpenPdf} from "./openpdf-grid.mjs";
import {snapJoin,components,grid,borderless,sparseBorderless,textItems,assign,finish} from "./geometry.mjs";
import {evidence,matchEvidence,partition} from "./text-evidence.mjs";
import {multiline,continuation} from "./continuation.mjs";
import {priorGrid,mergeChecked,headerMatch} from "./schema-repair.mjs";
import {chooseSchema,headerStyle,headerSignature} from "./document-schema.mjs";
import {layoutColumns,layoutRows} from "./excel-layout.mjs";
import {centeredTable} from "./centered-table.mjs";
import {recoverGeometry,rawFragments,chunks,safeText} from "./recovery.mjs";
import {prefixProfile,prefixSchema,prefixGrid} from "./prefix-layout.mjs";
import {fragment,tilePlan,stitch} from "./table-layout.mjs";
export const {OPS}=pdfjs;
const mul=(a,b)=>[a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]];
const point=(m,x,y)=>[m[0]*x+m[2]*y+m[4],m[1]*x+m[3]*y+m[5]];
const eps=.45;
export function options(extra={}) { return {isEvalSupported:false,enableXfa:false,disableFontFace:typeof window==="undefined",...extra}; }
const directSizes=new WeakMap();
export async function openPDF(data,extra={}) { const size=data?.byteLength??data?.length;const doc=await pdfjs.getDocument(options({data,...extra})).promise;if(Number.isSafeInteger(size))directSizes.set(doc,size);return doc; }
export const rangeStats=new WeakMap();
export async function openPDFFile(file,extra={}){
 if(!file||!Number.isSafeInteger(file.size)||file.size<1||typeof file.slice!=="function")throw Error("Geçersiz yerel PDF dosyası");
 const stats={size:file.size,bytesRead:0,requests:0,maxRequest:0};let task,failed=null;
 const read=async(b,e)=>{const bytes=new Uint8Array(await file.slice(b,e).arrayBuffer());if(bytes.length!==e-b)throw Error("PDF aralık okuma uzunluğu uyuşmuyor");stats.requests++;stats.bytesRead+=bytes.length;stats.maxRequest=Math.max(stats.maxRequest,bytes.length);return bytes;};
 const initial=await read(0,Math.min(65536,file.size));
 class Transport extends pdfjs.PDFDataRangeTransport{
  requestDataRange(b,e){if(failed)return;if(!Number.isSafeInteger(b)||!Number.isSafeInteger(e)||b<0||e<=b||e>file.size){failed=Error("Geçersiz PDF aralık isteği");void task?.destroy();return;}read(b,e).then(bytes=>{if(!failed)this.onDataRange(b,bytes);}).catch(error=>{failed=error;void task?.destroy();});}
  abort(){failed=failed||Error("PDF okuma iptal edildi");}
 }
 const range=new Transport(file.size,initial,initial.length===file.size);
 task=pdfjs.getDocument(options({...extra,range,rangeChunkSize:65536,disableStream:true,disableAutoFetch:true}));
 try{const doc=await task.promise;rangeStats.set(doc,stats);return doc;}catch(e){throw failed||e;}
}
export function setWorker(url){pdfjs.GlobalWorkerOptions.workerSrc=url;}
function thinClosedPath(p){
 if(p.length!==4||p.some((e,i)=>e[1][0]!==p[(i+1)%4][0][0]||e[1][1]!==p[(i+1)%4][0][1]))return null;
 const points=p.map(e=>e[0]),xs=[...new Set(points.map(a=>a[0]))],ys=[...new Set(points.map(a=>a[1]))];
 if(xs.length!==2||ys.length!==2||p.some(([a,b])=>(a[0]===b[0])===(a[1]===b[1])))return null;
 const [l,r]=xs.sort((a,b)=>a-b),[b,t]=ys.sort((a,b)=>a-b);
 if(r-l>=8&&t-b>0&&t-b<=1.5)return [[l,(b+t)/2],[r,(b+t)/2]];
 if(t-b>=8&&r-l>0&&r-l<=1.5)return [[(l+r)/2,b],[(l+r)/2,t]];
 return null;
}
export function edgesOf(op){
 const edges=[],stack=[];let m=[1,0,0,1,0,0], pending=[],thinRects=[],last=null,start=null;
 const line=(a,b)=>{if(a&&b)pending.push([a,b]);};
 const close=()=>{line(last,start);last=start;};
 for(let i=0;i<op.fnArray.length;i++){
  const f=op.fnArray[i],a=op.argsArray[i]||[];
  if(f===OPS.save){stack.push(m.slice());continue;}
  if(f===OPS.restore){m=stack.pop()||m;continue;}
  if(f===OPS.transform){m=mul(m,a);continue;}
  if(f===OPS.paintFormXObjectBegin){stack.push(m.slice());if(a[0])m=mul(m,a[0]);continue;}
  if(f===OPS.paintFormXObjectEnd){m=stack.pop()||m;continue;}
  if(f===OPS.constructPath){
   const [ops,vals]=a;if(!ops||!vals)throw Error("Desteklenmeyen çizim biçimi");
   let j=0;for(const p of ops){
    if(p===OPS.moveTo){last=start=point(m,vals[j++],vals[j++]);}
    else if(p===OPS.lineTo){const q=point(m,vals[j++],vals[j++]);line(last,q);last=q;}
    else if(p===OPS.rectangle){const x=vals[j++],y=vals[j++],w=vals[j++],h=vals[j++];const q=[[x,y],[x+w,y],[x+w,y+h],[x,y+h]].map(v=>point(m,...v));q.forEach((v,k)=>line(v,q[(k+1)%4]));const xx=q.map(v=>v[0]),yy=q.map(v=>v[1]),dx=Math.max(...xx)-Math.min(...xx),dy=Math.max(...yy)-Math.min(...yy);if(((Math.abs(q[0][1]-q[1][1])<=eps&&Math.abs(q[1][0]-q[2][0])<=eps)||(Math.abs(q[0][0]-q[1][0])<=eps&&Math.abs(q[1][1]-q[2][1])<=eps))){if(dx>=8&&dy>0&&dy<=1.5)thinRects.push([[Math.min(...xx),(Math.min(...yy)+Math.max(...yy))/2],[Math.max(...xx),(Math.min(...yy)+Math.max(...yy))/2]]);else if(dy>=8&&dx>0&&dx<=1.5)thinRects.push([[(Math.min(...xx)+Math.max(...xx))/2,Math.min(...yy)],[(Math.min(...xx)+Math.max(...xx))/2,Math.max(...yy)]]);}last=start=q[0];}
    else if(p===OPS.closePath)close();
    else {throw Error("Eğri çizgili tablo profili KM01 kapsamında değil");}
   }continue;
  }
  if([OPS.stroke,OPS.closeStroke,OPS.fillStroke,OPS.eoFillStroke,OPS.closeFillStroke,OPS.closeEOFillStroke].includes(f)){if([OPS.closeStroke,OPS.closeFillStroke,OPS.closeEOFillStroke].includes(f))close();edges.push(...pending);pending=[];thinRects=[];last=start=null;}
  else if([OPS.endPath,OPS.fill,OPS.eoFill].includes(f)){if(f!==OPS.endPath){if(pending.length===thinRects.length*4)edges.push(...thinRects);else{const e=thinClosedPath(pending);if(e)edges.push(e);}}pending=[];thinRects=[];last=start=null;}
 }
 return edges.flatMap(([a,b])=>Math.abs(a[0]-b[0])<=eps&&Math.abs(a[1]-b[1])>eps?[{dir:"v",k:(a[0]+b[0])/2,a:Math.min(a[1],b[1]),b:Math.max(a[1],b[1])}]:Math.abs(a[1]-b[1])<=eps&&Math.abs(a[0]-b[0])>eps?[{dir:"h",k:(a[1]+b[1])/2,a:Math.min(a[0],b[0]),b:Math.max(a[0],b[0])}]:[]);
}
async function scanSchemas(doc,cancel,progress){
 const records=[];
 for(let n=1;n<=doc.numPages;n++){
  if(cancel())throw Error("İptal edildi");
  const p=await doc.getPage(n);
  try{const es=snapJoin(edgesOf(await p.getOperatorList())),gs=components(es);if(gs.length===1){const xs=[...new Set(gs[0].filter(e=>e.dir==="v").map(e=>e.k))].sort((a,b)=>a-b);records.push(xs.length>=2?{page:n,xs,view:JSON.stringify([p.view,p.rotate])}:null);}else records.push(null);}
  finally{p.cleanup();}
  if(n%100===0&&n<doc.numPages)await doc.cleanup();
  progress(n,doc.numPages);
 }
 const key=r=>JSON.stringify([r.view,r.xs]);const unique=[...new Map(records.filter(Boolean).map(r=>[key(r),r])).values()];const choices=new Map(unique.map(r=>[key(r),chooseSchema(r,unique)]));return records.map(r=>r?choices.get(key(r)):null);
}
async function readPage(page,separateWatermark){
 const [text,ops]=await Promise.all([page.getTextContent({includeMarkedContent:true,disableNormalization:true}),page.getOperatorList()]);
 const raw=textItems(text.items),glyphVerified=matchEvidence(raw,evidence(ops,OPS)),{kept:items,watermarks}=partition(raw,{separateWatermark}),edges=snapJoin(edgesOf(ops));
 return {items,watermarks,edges,glyphVerified,fragment:fragment(edges,page.view,page.rotate),page:page.pageNumber,viewKey:JSON.stringify([page.view,page.rotate])};
}
function buildPage(raw,{allowBorderless=false,reuseSchema=false,prior=null,rightSchema=null,autoCentered=false,centeredPrior=null}={}){
 const {items,watermarks,edges,glyphVerified}=raw;
 let grids,split=0;
 if(rightSchema){grids=[prefixGrid(edges,items,rightSchema)];split=assign(grids,items,{xTolerance:.8});}else if(edges.length){
  const groups=components(edges);grids=groups.length===1&&reuseSchema&&prior?[priorGrid(groups[0],prior)]:groups.map(e=>grid(e));grids=grids.sort((a,b)=>b.ys[0]-a.ys[0]||a.xs[0]-b.xs[0]);
  split=assign(grids,items,{xTolerance:.8});
 }else{
  if(!allowBorderless)throw Error("Çizgisiz tablo: kullanıcı onayı gerekli");
  if(autoCentered&&centeredPrior){grids=[centeredTable(items,centeredPrior)];}else{try{grids=[borderless(items)];}catch{try{grids=[sparseBorderless(items)];}catch{try{grids=[multiline(items)];}catch(e){if(!autoCentered)throw e;grids=[centeredTable(items)];}}}}
 }
 const tables=grids.map(finish);
 if(new Set(tables.flatMap(g=>g.cells.flatMap(c=>c.items.map(t=>t.id)))).size!==items.length)throw Error("Metin parçası kapsamı uyuşmuyor");
 return {...tables[0],tables,glyphVerified,split,watermarks,accepted:items.length,warnings:grids.some(g=>g.mode==="inferred")?["Çizgisiz tablo: koordinat çıkarımı, görsel doğrulama önerilir."]:[]};
}
export async function extractPage(page,opts={}){const raw=await readPage(page,opts.separateWatermark);if(raw.fragment)throw Error("Yatay parça bulundu; belge düzeni güvenilir biçimde eşleştirilemedi");return buildPage(raw,opts);}
async function classifyDocument(doc,cancel,progress,start=1,known=null){
 const p=await doc.getPage(start);let f;try{f=known||fragment(snapJoin(edgesOf(await p.getOperatorList())),p.view,p.rotate);}catch{return null;}finally{p.cleanup();}
 if(!f)return null;
 const records=[...Array(start-1).fill(null),f];for(let i=start+1;i<=doc.numPages;i++){if(cancel())throw Error("İptal edildi");const p=await doc.getPage(i);try{records.push(fragment(snapJoin(edgesOf(await p.getOperatorList())),p.view,p.rotate));}catch{records.push(null);}finally{p.cleanup();}if(i%100===0)await doc.cleanup();progress(i,doc.numPages);}
 return tilePlan(records);
}
async function guardClosedExcelTiles(doc,cancel){
 const meta=await doc.getMetadata();
 if(!/Microsoft.*Excel/i.test(meta?.info?.Producer||"")||doc.numPages<2)return;
 const seen=new Map(),profiles=[];let conflict=false;
 for(let i=1;i<=doc.numPages;i++){
  if(cancel())throw Error("İptal edildi");
  const p=await doc.getPage(i);
  try{
   const es=snapJoin(edgesOf(await p.getOperatorList())),cs=components(es);
   profiles.push(prefixProfile(es));if(cs.length!==1||fragment(es,p.view,p.rotate))continue;
   let g;try{g=grid(cs[0]);}catch{continue;}
   const key=JSON.stringify(g.ys.map(y=>Math.round(y*2))),sig=JSON.stringify(g.xs.map(x=>Math.round((x-g.xs[0])*2)));
   const before=seen.get(key);if(before&&before!==sig)conflict=true;
   seen.set(key,sig);
  }finally{p.cleanup();}
  if(i%100===0)await doc.cleanup();
 }
 const schema=prefixSchema(profiles);if(schema)return schema;
 if(conflict)throw Error("Excel PDF: eş satır geometrili kapalı tablo parçaları bulundu; yatay sıra kanıtlanamadı.");
 return null;
}
export async function toWorkbook(doc,ExcelJS,{progress=()=>{},cancel=()=>false,allowBorderless=false,separateWatermark=false,includeWatermarkAudit=true,joinContinuations=false,reuseSchema=false,removeHeaders=false,prior=null,documentSchema=false,recover=false}={}){
  let fast=null;
  const size=rangeStats.get(doc)?.size??directSizes.get(doc);
  if(Number.isSafeInteger(size)&&size>0&&size<=32*1024*1024&&!joinContinuations&&!reuseSchema&&!removeHeaders&&!documentSchema&&!prior){
   try{const meta=await doc.getMetadata();if(/\bOpenPDF\b/i.test(meta?.info?.Producer||"")&&!cancel())fast=await extractOpenPdf(await doc.getData(),{numPages:doc.numPages,cancel});}catch(e){if(cancel())throw e;}
  }
  if(cancel())throw Error("İptal edildi");
  let tiled=null,rightSchema=null,uncertain=false,layoutReason="";
 try{if(!fast){tiled=await classifyDocument(doc,cancel,progress);if(!tiled)rightSchema=await guardClosedExcelTiles(doc,cancel);}}
 catch(e){if(!recover||cancel())throw e;uncertain=true;layoutReason=e.message;}const plan=!uncertain&&!tiled&&documentSchema?await scanSchemas(doc,cancel,progress):null;const book=new ExcelJS.Workbook();let sheet,signature=null,rowOffset=0,counts={pages:0,cells:0,merges:0,tables:0,glyphVerified:0,inferred:0,split:0,watermarks:0,continuations:0,headerRows:0,schemaRepairs:0,reconstructedBands:0,joinedSeams:0,duplicateGlyphs:0,centered:0,limitedHeights:0,adaptedFonts:0,reviewPages:0,rawFragments:0,unreadablePages:0,layout:fast?"openpdf-coordinate":rightSchema?"right-edge-reconstruction":tiled?tiled.order:"sequential"};let audit=null,continuationAudit=null,prev=null,mergeCount=0,header=null,headerProof=null,schema=null,headerAudit=null,schemaAudit=null;if(fast)counts.watermarks=fast.overlays;const alignment={vertical:"top",wrapText:true},border={top:{style:"thin"},left:{style:"thin"},bottom:{style:"thin"},right:{style:"thin"}};
 let activeLayout=null;let centerSchema=null,centerView=null;let review=null,reviewPart=0,reviewRows=0;const reviewed=new Set();
 function report(page,reason,fragments=[]){
  if(!reviewed.has(page)){reviewed.add(page);counts.reviewPages++;}
  const add=values=>{if(!review||reviewRows>=1048576){review=book.addWorksheet("Inceleme "+(++reviewPart));[12,44,12,12,12,12,80].forEach((w,i)=>review.getColumn(i+1).width=w);review.addRow(["Kaynak sayfa","Durum","X","Y","Genislik","Yukseklik","Orijinal metin"]);reviewRows=1;}review.addRow(values);reviewRows++;};
  add([page,safeText(reason).slice(0,32000),null,null,null,null,null]);
  for(const t of fragments){counts.rawFragments++;for(const s of chunks(t.s))add([page,"Konumu dogrulanmamis metin",Number.isFinite(t.x)?t.x:null,Number.isFinite(t.y)?t.y:null,Number.isFinite(t.w)?t.w:null,Number.isFinite(t.h)?t.h:null,s]);}
 }
 async function preserve(pageNo,reason){
  let p,parts=[];try{p=await doc.getPage(pageNo);parts=await rawFragments(p);}catch{}finally{p?.cleanup();}
  if(!parts.length){counts.unreadablePages++;reason+="; okunabilir metin katmanı bulunamadı";}
  report(pageNo,reason,parts);
 }
 for(let n=1;n<=(tiled?tiled.groups.length:doc.numPages);n++){
  if(cancel())throw Error("İptal edildi");
    let data,rawPage=null,sourcePages=tiled?tiled.groups[n-1].map(i=>i+1):[n];let reconstructed=false;try{
  if(fast){const p=fast.pages[n-1];data={...p.tables[0],tables:p.tables,glyphVerified:0,split:0,watermarks:[],warnings:[]};}
  else{
  if(!tiled){const p=await doc.getPage(n);try{rawPage=await readPage(p,separateWatermark);}finally{p.cleanup();}
   if(rawPage.fragment&&!rightSchema&&!uncertain){try{tiled=await classifyDocument(doc,cancel,progress,n,rawPage.fragment);sourcePages=tiled.groups[n-1].map(i=>i+1);counts.layout=tiled.order;}catch(e){if(!recover||cancel())throw e;uncertain=true;layoutReason=e.message;}}
  }
  reconstructed=sourcePages.length>1;
  if(reconstructed){
   const parts=[];for(const i of sourcePages){const p=await doc.getPage(i);try{parts.push(await readPage(p,separateWatermark));}finally{p.cleanup();}}
   const raw=stitch(parts);data=buildPage(raw);counts.reconstructedBands++;counts.joinedSeams+=raw.joinedSeams;counts.duplicateGlyphs+=raw.duplicateGlyphs;
  }else{
  const page=await doc.getPage(sourcePages[0]);
  try{const raw=rawPage||await readPage(page,separateWatermark);if(raw.fragment&&!rightSchema)throw Error("Yatay parça eşleşmedi");
   try{data=buildPage(raw,{rightSchema,allowBorderless,autoCentered:recover&&!uncertain,centeredPrior:centerView===raw.viewKey?centerSchema:null,reuseSchema:reuseSchema||documentSchema,prior:documentSchema?plan?.[sourcePages[0]-1]?.xs||null:schema});}
   catch(e){
    if(!recover||rightSchema||!raw.edges.length)throw e;
    if(schema&&!uncertain&&!reuseSchema&&!documentSchema){
     try{data=buildPage(raw,{reuseSchema:true,prior:schema});if(!data.repair?.open?.length&&!data.repair?.hidden?.length)throw Error("Fiziksel onarım kanıtı yok");report(sourcePages[0],"Önceki fiziksel şemadan otomatik kenar onarımı; kontrol önerilir.");}catch{data=null;}
    }
    if(!data){data=recoverGeometry(raw);report(sourcePages[0],e.message,data.unresolved);}
   }}catch(e){throw Error("Sayfa "+n+": "+e.message);}
  finally{page.cleanup();}if(data.centerSchema){centerSchema=data.centerSchema;centerView=JSON.stringify([page.view,page.rotate]);counts.centered++;}else{centerSchema=null;centerView=null;}}
  }
 if(data.tables.some(t=>t.rows.some(r=>r.length>16384||r.some(v=>v!==null&&v.length>32767))))throw Error("Excel hücre veya sütun sınırı");
 }catch(e){
  if(!recover||cancel())throw e;
  for(const pageNo of sourcePages)await preserve(pageNo,e.message);centerSchema=null;centerView=null;
  sheet=null;signature=null;rowOffset=0;prev=null;schema=null;header=null;headerProof=null;
  counts.pages+=sourcePages.length;await book.flushPage?.(null,0);progress(counts.pages,doc.numPages);
  if(n%100===0)await doc.cleanup();continue;
 }
 if(uncertain){for(const pageNo of sourcePages)report(pageNo,"Tablo sırası belirsiz; parçalar ayrı tutuldu. "+layoutReason);sheet=null;signature=null;rowOffset=0;prev=null;schema=null;header=null;headerProof=null;}
  counts.glyphVerified+=data.glyphVerified;counts.split+=data.split;
  if(data.watermarks.length){counts.watermarks+=data.watermarks.length;if(includeWatermarkAudit){if(!audit){audit=book.addWorksheet("Filigran adaylari");audit.addRow(["Sayfa","Metin","X","Y","Aci","RGB","Opaklik","Etiket"]);}for(const w of data.watermarks)audit.addRow([w.sourcePage??n,w.text,w.x,w.y,w.angle,w.rgb,w.alpha,w.tags]);}}
  const multi=data.tables.length>1; for(const [ti,table] of data.tables.entries()){const data=table;
  const anchor=fast?.pages[0]?.tables?.[0]?.xs;const sigXs=anchor&&anchor.length===data.xs.length&&anchor.every((x,i)=>Math.abs(x-data.xs[i])<.1)?anchor:data.xs;
  const sig=JSON.stringify([reconstructed?"reconstructed":"sequential",data.mode,...sigXs.map(x=>Math.round(x*10))]);
  if(multi||signature!==sig||!sheet||rowOffset+data.rows.length>1048576){sheet=book.addWorksheet("Tablo "+n+(multi?"-"+(ti+1):""));signature=sig;rowOffset=0;mergeCount=0;prev=null;header=null;headerProof=null;activeLayout=layoutColumns(data);activeLayout.widths.forEach((w,i)=>sheet.getColumn(i+1).width=w);}
  if(data.repair&&(data.repair.hidden.length||data.repair.open.length)){if(!schemaAudit){schemaAudit=book.addWorksheet("Geometri adaylari");schemaAudit.addRow(["Sayfa","Gizli sutun sinirlari","Tamamlanan dis kenar","Kanit sayfasi"]);}schemaAudit.addRow([n,JSON.stringify(data.repair.hidden),JSON.stringify(data.repair.open),documentSchema?plan[n-1]?.source:n-1]);counts.schemaRepairs++;}
  if(!header&&data.mode==="ruled"&&!data.merges.some(m=>m.r1===0)&&data.rows.length>1&&headerMatch(data.rows[0],data.rows[0])&&headerStyle(data.rows[0],data)){header=[...data.rows[0]];headerProof=headerSignature(data);}
  else if(removeHeaders&&!multi&&headerMatch(header,data.rows[0])&&headerStyle(data.rows[0],data)&&headerProof===headerSignature(data)&&data.rows.length>1&&!data.merges.some(m=>m.r1===0)){
   if(!headerAudit){headerAudit=book.addWorksheet("Tekrar baslik adaylari");headerAudit.addRow(["Sayfa","Baslik JSON"]);}headerAudit.addRow([n,JSON.stringify(data.rows[0])]);data.rows=data.rows.slice(1);data.merges=data.merges.map(m=>({...m,r1:m.r1-1,r2:m.r2-1}));counts.headerRows++;
  }
  if(data.rows[0].length>16384)throw Error("Excel sütun sınırı");
  const dimensions=layoutRows(data,activeLayout);counts.limitedHeights+=dimensions.limited;counts.adaptedFonts+=dimensions.adapted;for(const [i,r] of data.rows.entries()){const row=sheet.getRow(rowOffset+i+1);row.height=dimensions.heights[i];r.forEach((value,j)=>{if(value!==null&&value.length>32767)throw Error("Excel hücre metin sınırı");const c=row.getCell(j+1);c.value=value;c.numFmt="@";c.alignment=alignment;const fontSize=dimensions.fontSizes.get(i+":"+j);if(fontSize)c.font={name:"Calibri",size:fontSize};if(data.mode==="ruled")c.border=border;});}
  for(const q of data.merges){mergeChecked(sheet,rowOffset+q.r1+1,q.c1+1,rowOffset+q.r2+1,q.c2+1);counts.merges++;mergeCount++;}
  if(joinContinuations&&!multi&&prev&&prev.page===n-1&&prev.sheet===sheet&&prev.rowIndex===rowOffset){
   const q=continuation(prev,{...data,sig});
   if(q)for(const part of q){const q=part;if(q.value.length>32767)throw Error("Sayfa devamı Excel hücre sınırını aşıyor");const c=q.c+1;
    if(!continuationAudit){continuationAudit=book.addWorksheet("Sayfa devam adaylari");continuationAudit.addRow(["Onceki sayfa","Sonraki sayfa","Sutun","Onceki metin","Devam metni"]);}
    continuationAudit.addRow([n-1,n,c,q.old,q.next]);sheet.getCell(rowOffset,c).value=q.value;sheet.getCell(rowOffset+1,c).value=null;mergeChecked(sheet,rowOffset,c,rowOffset+1,c);counts.continuations++;counts.merges++;mergeCount++;
   }
  }
  prev=multi?null:{page:n,sheet,sig,mode:data.mode,row:data.rows.at(-1),rowIndex:rowOffset+data.rows.length,merged:data.merges.filter(m=>m.r2===data.rows.length-1).flatMap(m=>Array.from({length:m.c2-m.c1+1},(_,i)=>m.c1+i))};
  rowOffset+=data.rows.length;counts.tables++;if(data.mode==="inferred")counts.inferred++;counts.cells+=data.rows.length*data.rows[0].length;} schema=multi||data.tables[0].mode!=="ruled"?null:data.tables[0].xs;if(multi){sheet=null;signature=null;rowOffset=0;} counts.pages+=sourcePages.length;await book.flushPage?.(sheet,joinContinuations?1:0);progress(counts.pages,doc.numPages);if(n%100===0&&counts.pages<doc.numPages)await doc.cleanup();
 }
 await doc.cleanup();return {book,counts};
}
