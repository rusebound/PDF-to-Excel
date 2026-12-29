import {openPDF,openPDFFile,setWorker,toWorkbook} from "./engine.mjs";
import {StreamingExcel} from "./streaming-xlsx.mjs";
const $=id=>document.getElementById(id),file=$("file"),convert=$("convert"),canvas=$("canvas");
setWorker(new URL("./vendor/pdf.worker.mjs",import.meta.url).href);
const resource=n=>new URL("./vendor/"+n+"/",import.meta.url).href;
let doc=null,name="belge.pdf",busy=false;
const status=s=>{$("status").textContent=s;};
function controls(){convert.disabled=busy;file.disabled=busy;}
async function load(blob,filename){
 if(doc)await doc.destroy();doc=null;canvas.hidden=true;name=filename;
 status("PDF açılıyor…");doc=await (blob instanceof Blob?openPDFFile:openPDF)(blob,{cMapUrl:resource("cmaps"),cMapPacked:true,standardFontDataUrl:resource("standard_fonts"),wasmUrl:resource("wasm"),useSystemFonts:false,stopAtErrors:true});
 $("page").textContent=doc.numPages+" sayfa";
 try{const p=await doc.getPage(1),v=p.getViewport({scale:1.3});if(v.width*v.height<=24000000){canvas.width=Math.ceil(v.width);canvas.height=Math.ceil(v.height);await p.render({canvasContext:canvas.getContext("2d"),viewport:v}).promise;canvas.hidden=false;}p.cleanup();}catch{}
}
function validateZip(b){
 if(!(b instanceof Uint8Array)||b.length<22||b[0]!==80||b[1]!==75)throw Error("Geçerli XLSX arşivi üretilemedi");
 const d=new DataView(b.buffer,b.byteOffset,b.byteLength);let end=-1;
 for(let p=b.length-22;p>=Math.max(0,b.length-65557);p--)if(d.getUint32(p,true)===0x06054b50&&p+22+d.getUint16(p+20,true)===b.length){end=p;break;}
 if(end<0)throw Error("XLSX arşivi tamamlanmadı");
 const count=d.getUint16(end+10,true),cd=d.getUint32(end+16,true),size=d.getUint32(end+12,true);if(count<5||cd+size!==end)throw Error("XLSX dizini geçersiz");
 let p=cd;const names=new Set(),dec=new TextDecoder();
 for(let i=0;i<count;i++){if(p+46>end||d.getUint32(p,true)!==0x02014b50)throw Error("XLSX girdisi eksik");const n=d.getUint16(p+28,true),x=d.getUint16(p+30,true),c=d.getUint16(p+32,true);names.add(dec.decode(b.subarray(p+46,p+46+n)));p+=46+n+x+c;}
 if(p!==end||!["[Content_Types].xml","xl/workbook.xml","xl/worksheets/sheet1.xml"].every(n=>names.has(n)))throw Error("XLSX çalışma kitabı eksik");
}
async function exportFile(){
 if(!doc)throw Error("PDF seçilmedi");
 $("progress").max=doc.numPages;$("progress").value=0;
 const {book,counts}=await toWorkbook(doc,StreamingExcel,{allowBorderless:true,recover:true,separateWatermark:true,includeWatermarkAudit:false,progress:(n,total)=>{$("progress").value=n;status(n+" / "+total+" sayfa işlendi");}});
 if(counts.pages!==doc.numPages||(!counts.cells&&!counts.rawFragments))throw Error("Sayfa veya hücre doğrulaması başarısız");
 const b=await book.xlsx.writeBuffer();validateZip(b);
 const url=URL.createObjectURL(new Blob([b],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}));
 const a=document.createElement("a");a.href=url;a.download=name.replace(/\.pdf$/i,"")+(counts.reviewPages?"-inceleme-gerekli":"")+".xlsx";a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
 status((counts.reviewPages?"Dönüşüm tamamlandı; "+counts.reviewPages+" sayfa inceleme gerektiriyor ("+counts.unreadablePages+" okunamayan sayfa). Inceleme sayfasına bakın. ":"")+counts.pages+" sayfa · "+counts.cells+" hücre konumu · "+counts.merges+" birleşim. "+(counts.inferred?counts.inferred+" çizgisiz tablo koordinatla çıkarıldı; kontrol önerilir. ":"")+(counts.limitedHeights?"Excel satır yüksekliği sınırına ulaşan "+counts.limitedHeights+" hücre var; metin korunmuştur. ":"")+"XLSX hazırlandı.");
}
async function run(fn){if(busy)return;busy=true;controls();try{await fn();}catch(e){status("Dönüşüm durdu; kısmi XLSX verilmedi. "+e.message);}finally{try{await doc?.cleanup();}catch{}busy=false;controls();}}
file.addEventListener("change",()=>{const f=file.files[0];if(f)void run(async()=>{await load(f,f.name);await exportFile();});});
convert.onclick=()=>{if(doc)void run(exportFile);else file.click();};
const q=new URLSearchParams(location.search),src=q.get("file");if(src)void run(async()=>{const u=new URL(src);if(u.protocol!=="file:"||!u.pathname.toLowerCase().endsWith(".pdf"))throw Error("Yalnızca yerel PDF açılabilir");const r=await fetch(u.href);if(!r.ok)throw Error("Dosya erişilemedi");await load(await r.blob(),decodeURIComponent(u.pathname.split("/").pop()));if(q.get("convert")==="1")await exportFile();});
controls();
