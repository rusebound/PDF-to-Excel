// KM02.7: disk-backed XML staging and ZIP64 final output. No remote services.
import {ZipWriter,BlobReader} from "./vendor/zip64.mjs";
import {writeDescriptorFree64} from "./descriptor-free-zip64.mjs";
import {encryptedStorage} from "./encrypted-spool.mjs";
export class DiskSpool{
 constructor(storage,destination,{zip64=false,cancel=()=>false}={}){this.storage=storage;this.destination=destination;this.zip64=zip64;this.cancel=cancel;this.entries=[];this.pending=[];this.bytes=0;this.closed=false;}
 check(){if(this.cancel())throw Error("İptal edildi");}
 entry(name){
  this.check();const id="part-"+this.entries.length,record={id,name,writer:this.storage.create(id),chunks:[],ended:false};this.entries.push(record);
  return {push:(data,final)=>{if(record.ended)throw Error("XML parçası kapalı");if(data.length){record.chunks.push(data);this.bytes+=data.length;}if(final)record.ended=true;}};
 }
 async drain(){
  for(const r of this.entries){if(r.closed)continue;this.check();const w=await r.writer;for(const data of r.chunks){this.check();await w.write(data);}r.chunks=[];if(r.ended){await w.close();r.closed=true;}}
 }
 async finish(){
  await this.drain();this.check();if(this.zip64){if(this.entries.some(r=>!r.closed))throw Error("XML parçası tamamlanmadı");this.zip64Stats=await writeDescriptorFree64(this.entries,this.storage,this.destination,()=>this.check());this.closed=true;return null;}
  const zip=new ZipWriter(this.destination,{useWebWorkers:false,useCompressionStream:true,zip64:this.zip64,preventClose:true});
  for(const r of this.entries){this.check();if(!r.closed)throw Error("XML parçası tamamlanmadı");const source=await this.storage.read(r.id);await zip.add(r.name,source instanceof Blob?new BlobReader(source):source,{zip64:this.zip64,level:3});}
  this.check();await zip.close();this.check();if(zip.hasCorruptedEntries)throw Error("ZIP arşivinde bozuk girdi");
  await this.destination.close();this.closed=true;return null;
 }
 async dispose(){for(const r of this.entries){if(!r.closed){try{await (await r.writer).abort();}catch{}}}if(!this.closed){try{await this.destination.abort();}catch{}}await this.storage.cleanup();}
}
export async function browserSpool(destination,opts){
 if(!navigator.storage?.getDirectory)throw Error("Tarayıcı yerel geçici dosya alanını desteklemiyor");
 const root=await navigator.storage.getDirectory(),name="acikpdf-"+crypto.randomUUID(),dir=await root.getDirectoryHandle(name,{create:true});
 const storage={async create(id){return (await dir.getFileHandle(id,{create:true})).createWritable();},async read(id){return (await dir.getFileHandle(id)).getFile();},async cleanup(){await root.removeEntry(name,{recursive:true});}};
 try{return new DiskSpool(await encryptedStorage(storage,opts),destination,opts);}catch(e){await storage.cleanup();throw e;}
}
