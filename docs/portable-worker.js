/* Portable Tablova 1.1.0 Python engine running entirely in a self-hosted
   Pyodide 0.28.3 worker. No document/network API calls are implemented. */
"use strict";
let runtimePromise=null;
let python=null;
let occupied=false;
const send=(type,details={})=>self.postMessage({type,...details});
const base=new URL("./",self.location.href);

async function initialize(){
 if(runtimePromise)return runtimePromise;
 runtimePromise=(async()=>{
   send("progress",{phase:"boot",current:0,total:1,message:"Portable dönüştürme motoru yükleniyor..."});
   importScripts(new URL("./pyodide/pyodide.js",base).href);
   python=await loadPyodide({indexURL:new URL("./pyodide/",base).href});
   await python.loadPackage(["micropip","pillow","cryptography","charset-normalizer"]);
   const files=[
      "pdfminer_six-20260107+tablova.1-py3-none-any.whl",
      "pdfplumber-0.11.10-py3-none-any.whl",
      "openpyxl-3.1.5-py2.py3-none-any.whl",
      "et_xmlfile-2.0.0-py3-none-any.whl"
   ];
   for(const [i,name] of files.entries()){
      const url=new URL("./wheels/"+name,base).href;
      python.globals.set("install_url",url);
      await python.runPythonAsync("import micropip\nawait micropip.install(install_url,deps=False)");
      send("progress",{phase:"boot",current:i+1,total:files.length,message:"Portable motor hazırlanıyor ("+(i+1)+"/"+files.length+")"});
   }
   python.FS.mkdirTree("/app/tablova");
   for(const filename of ["__init__.py","watermark_evidence.py","clip_evidence.py","value_validation.py","disk_workbook.py","disk_xml.py","disk_rows.py","page_cache.py","scan_validation.py","hybrid_verify.py","table_geometry.py","borderless.py","semantic_fields.py","semantic_tables.py","document_layout.py","engine.py"]){
     const response=await fetch(new URL("./python/"+filename,base),{cache:"force-cache"});
     if(!response.ok)throw new Error("Yerel Python kaynakları okunamadı: "+filename);
     const bytes=new Uint8Array(await response.arrayBuffer());
     python.FS.writeFile("/app/tablova/"+filename,bytes);
   }
   python.globals.set("report_progress",(current,total,message)=>{
      send("progress",{phase:"convert",current,total,message:String(message||"PDF işleniyor...")});
   });
   python.runPython(`
import sys,os
sys.path.insert(0,"/app")
from tablova.engine import convert_pdf, BrowserOCRRequired
import tablova.engine as engine
if not hasattr(os,"link"):
    # Only moves a staged file inside the browser's private virtual filesystem.
    # The host document and host destination are never opened by Python.
    def publish_virtual(staging,wanted):
        return staging.replace(wanted)
    engine._publish_no_clobber=publish_virtual
`);
   const verified=python.runPython(`
import pdfplumber,pdfminer,openpyxl
(pdfplumber.__version__,pdfminer.__version__,openpyxl.__version__)
`).toJs();
   if(verified.join("|")!=="0.11.10|20260107+tablova.1|3.1.5")
     throw new Error("Portable motor bağımlılık sürümü uyuşmuyor.");
   send("ready",{versions:verified});
 })().catch(error=>{
    runtimePromise=null;
    throw error;
 });
 return runtimePromise;
}
async function convert(bytes,file,ocrPayload=null,outputHandle=null){
 if(occupied)throw new Error("Dönüştürme devam ediyor.");
 occupied=true;
 let disk=null,scratch=null,rowDisk=null,rangeCache=null;
 try{
   await initialize();
   for(const name of ["/tmp/input.pdf","/tmp/portable.xlsx"]){
     try{python.FS.unlink(name)}catch{}
   }
   let prepared={candidate:null,metrics:{route:"python",reason:"module_error"}};
   let inputPath="/tmp/input.pdf",inputMode="memory",input=null;
   const isFile=file instanceof Blob;
   if(isFile&&python.FS.filesystems?.WORKERFS){
     try{
       python.FS.mkdirTree("/tmp/tablova-source");
       // WORKERFS exposes a read-only browser Blob; random reads use slices.
       python.FS.mount(python.FS.filesystems.WORKERFS,{blobs:[{name:"input.pdf",data:file}]},"/tmp/tablova-source");
       inputPath="/tmp/tablova-source/input.pdf";
       inputMode="blob-range";
       try{
        const {attachRangeCache}=await import(new URL("./input-range-cache.mjs",base).href);
        rangeCache=attachRangeCache(python.FS,inputPath,file);
       }catch{}

     }catch{
       try{python.FS.unmount("/tmp/tablova-source")}catch{}
       try{python.FS.rmdir("/tmp/tablova-source")}catch{}
     }
   }
   const size=isFile?file.size:bytes?.byteLength;
   if(!Number.isSafeInteger(size)||size<=0)throw new Error("Invalid PDF size");
   if(inputMode==="memory"&&size>512*1024*1024)throw new Error("Memory input budget exceeded; use a browser with local range file access.");
   let router=null;
   try{router=await import(new URL("./hybrid/router.mjs",base).href)}catch{}
   const budget=router?router.candidateInputBudget(globalThis.navigator?.deviceMemory):0;
   if(isFile){
     // Read the small trailer first. Non-OpenPDF input never needs a full JS copy.
     const tail=new TextDecoder("latin1").decode(await file.slice(Math.max(0,size-256*1024)).arrayBuffer());
     if(size<=budget&&/\bOpenPDF\b/.test(tail))input=new Uint8Array(await file.arrayBuffer());
     else prepared.metrics.reason=size>budget?"size_budget":"producer_hint";
   }else input=new Uint8Array(bytes);
   if(input&&router){
     try{prepared=await router.candidateFor(input,{maxInputBytes:budget,progress:(current,total)=>send("progress",{phase:"convert",current,total,message:"Koordinat analizi"})});}catch{}
   }
   if(inputMode==="memory"){
     if(!input)input=new Uint8Array(await file.arrayBuffer());
     python.FS.writeFile(inputPath,input);
   }
   input=null;bytes=null;file=null;
   prepared.metrics.input_mode=inputMode;
   prepared.metrics.input_bytes=size;
   python.globals.set("input_path",inputPath);
   python.globals.set("input_limit",inputMode==="memory"?512*1024*1024:null);
   python.globals.set("hybrid_json",prepared.candidate||"null");
   python.globals.set("ocr_json",JSON.stringify(ocrPayload));
   prepared.candidate=null;
   if(outputHandle){
     try{
       const {openDiskWorkbook}=await import(new URL("./output-spool.mjs",base).href);
       disk=await openDiskWorkbook(outputHandle);
       const root=await navigator.storage.getDirectory();
       const dir=await root.getDirectoryHandle("tablova-output-spool");
       const scratchHandle=await dir.getFileHandle(outputHandle.name+".xml",{create:true});
       scratch=await openDiskWorkbook(scratchHandle);
       rowDisk=await openDiskWorkbook(await dir.getFileHandle(outputHandle.name+".rows",{create:true}));
     }catch{
       if(rowDisk)try{rowDisk.close()}catch{}
       if(scratch)try{scratch.close()}catch{}
       if(disk)try{disk.close()}catch{}
       disk=null;scratch=null;rowDisk=null;prepared.metrics.output_mode="memory-fallback";
     }
   }
   python.globals.set("disk_bridge",disk);
   python.globals.set("scratch_bridge",scratch);
   python.globals.set("row_bridge",rowDisk);
   const pythonStart=performance.now();
   python.runPython(`
import json
hybrid_stats = {}
scan_requests=[]
disk_stream=None
scratch_stream=None
row_stream=None
try:
    if disk_bridge:
        from tablova.disk_workbook import open_disk_workbook
        from pyodide.ffi import to_js
        disk_stream=open_disk_workbook(disk_bridge,encode=to_js,decode=lambda v:bytes(v.to_py()))
        scratch_stream=open_disk_workbook(scratch_bridge,encode=to_js,decode=lambda v:bytes(v.to_py()))
        row_stream=open_disk_workbook(row_bridge,encode=to_js,decode=lambda v:bytes(v.to_py()))
    from tablova.disk_xml import disk_worksheet_xml
    with disk_worksheet_xml(scratch_stream):
        result = convert_pdf(input_path,output="/tmp/portable.xlsx",progress=report_progress,hybrid_candidate=json.loads(hybrid_json),hybrid_metrics=hybrid_stats,max_bytes=(int(input_limit) if input_limit else None),browser_ocr=True,ocr_payload=json.loads(ocr_json),private_output_stream=disk_stream,private_row_stream=row_stream)
except BrowserOCRRequired as exc:
    scan_requests=exc.pages
finally:
    if row_stream is not None:row_stream.close()
    if scratch_stream is not None:scratch_stream.close()
    if disk_stream is not None:disk_stream.close()
    hybrid_json = "null"
    ocr_json = "null"
if not scan_requests:
    summary = {
      "pages":result.pages,"tables":result.tables,"rows":result.rows,
      "ocr_pages":result.ocr_pages,"warnings":result.warnings,
      "watermark_pages":result.watermark_pages,"hybrid":hybrid_stats
    }

`);
   const requests=python.runPython("scan_requests").toJs();
   if(requests.length){send("ocr_required",{pages:requests});return;}
   const stats=python.runPython("summary").toJs({dict_converter:Object.fromEntries});
   stats.hybrid={...prepared.metrics,...stats.hybrid,python_ms:performance.now()-pythonStart};
   if(rangeCache)stats.hybrid.input_range_cache=rangeCache.metrics();
   if(disk){
     stats.hybrid.output_mode="opfs-direct";stats.hybrid.output_bytes=disk.size();
     stats.hybrid.row_disk_bytes=rowDisk.size();rowDisk.close();rowDisk=null;
     stats.hybrid.xml_disk_bytes=scratch.size();scratch.close();scratch=null;
     disk.close();disk=null;
     self.postMessage({type:"done",summary:stats,disk:true});return;
   }
   const data=python.FS.readFile("/tmp/portable.xlsx");
   const payload=(data.byteOffset===0&&data.byteLength===data.buffer.byteLength)?data.buffer:data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength);
   self.postMessage({type:"done",summary:stats,buffer:payload},[payload]);
 }finally{
   if(rowDisk)try{rowDisk.close()}catch{}
   if(scratch)try{scratch.close()}catch{}
   if(disk)try{disk.close()}catch{}
   if(python)for(const key of ["hybrid_json","ocr_json","input_path","input_limit","disk_bridge","scratch_bridge","row_bridge"]){try{python.globals.delete(key)}catch{}}
   if(rangeCache)try{rangeCache.close()}catch{}
   if(python)try{python.FS.unmount("/tmp/tablova-source")}catch{}
   if(python)try{python.FS.rmdir("/tmp/tablova-source")}catch{}
   if(python)for(const name of ["/tmp/input.pdf","/tmp/portable.xlsx"]){
     try{python.FS.unlink(name)}catch{}
   }
   occupied=false;
 }
}
self.addEventListener("message",event=>{
 const {action,buffer,file,ocrPayload,outputHandle}=event.data||{};
 if(action==="initialize"){
   initialize().catch(error=>send("error",{message:error?.message||String(error)}));
 }else if(action==="convert"){
   convert(buffer,file,ocrPayload,outputHandle).catch(error=>send("error",{message:error?.message||String(error)}));
 }
});
