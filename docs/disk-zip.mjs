// Store already compressed XLSX members with bounded chunks and ZIP64 metadata.
// The destination is a private OPFS file; publish only after finish() succeeds.
const CHUNK=1024*1024,MAX32=0xffffffff;
const utf8=new TextEncoder();
const crcTable=Uint32Array.from({length:256},(_,v)=>{for(let i=0;i<8;i++)v=v&1?0xedb88320^(v>>>1):v>>>1;return v>>>0;});
function crcUpdate(crc,bytes){for(let i=0,n=bytes.length;i<n;i++)crc=crcTable[(crc^bytes[i])&255]^(crc>>>8);return crc>>>0;}
function structure(n,fn){const a=new Uint8Array(n),d=new DataView(a.buffer);fn(d,a);return a;}
const u16=(d,o,v)=>d.setUint16(o,v,true),u32=(d,o,v)=>d.setUint32(o,v,true),u64=(d,o,v)=>d.setBigUint64(o,BigInt(v),true);
function validName(name){
 if(typeof name!=="string"||!name||/[\x00-\x1f\x7f\\/]/.test(name)||name==="."||name===".."||/^[a-z]:/i.test(name))throw Error("Unsafe ZIP member name");
 const bytes=utf8.encode(name);if(bytes.length>65535)throw Error("ZIP name exceeds format limit");return bytes;
}
export class StoredZip{
 constructor(sink){this.sink=sink;this.offset=0;this.entries=[];this.names=new Set();this.state="open";}
 async write(bytes){if(!Number.isSafeInteger(this.offset+bytes.length))throw Error("ZIP exceeds safe address range");await this.sink.write(bytes);this.offset+=bytes.length;}
 async add(name,blob,check=()=>{}){
  if(this.state!=="open")throw Error("ZIP not open");
  const n=validName(name),key=name.toLowerCase();if(this.names.has(key))throw Error("Duplicate ZIP member");
  if(!(blob instanceof Blob)||!Number.isSafeInteger(blob.size))throw Error("Invalid ZIP member");
  this.names.add(key);
  const size=blob.size,offset=this.offset,large=size>=MAX32,wide=offset>=MAX32;
  try{
   // Two bounded passes allow known CRC and sizes in local header, without
   // depending on data descriptors or storing a whole XLSX in memory.
   let crc=0xffffffff;
   for(let i=0;i<size;i+=CHUNK){check();crc=crcUpdate(crc,new Uint8Array(await blob.slice(i,i+CHUNK).arrayBuffer()));}
   crc=(crc^0xffffffff)>>>0;
   const extra=large?structure(20,d=>{u16(d,0,1);u16(d,2,16);u64(d,4,size);u64(d,12,size);}):new Uint8Array(0);
   await this.write(structure(30,d=>{u32(d,0,0x04034b50);u16(d,4,large?45:20);u16(d,6,0x800);u16(d,12,33);u32(d,14,crc);u32(d,18,large?MAX32:size);u32(d,22,large?MAX32:size);u16(d,26,n.length);u16(d,28,extra.length);}));
   await this.write(n);await this.write(extra);
   let second=0xffffffff;
   for(let i=0;i<size;i+=CHUNK){check();const bytes=new Uint8Array(await blob.slice(i,i+CHUNK).arrayBuffer());second=crcUpdate(second,bytes);await this.write(bytes);}
   if(((second^0xffffffff)>>>0)!==crc)throw Error("ZIP source changed during copy");
   this.entries.push({n,size,offset,crc,large,wide});
  }catch(e){this.state="failed";throw e;}
 }
 async finish(){
  if(this.state!=="open")throw Error("ZIP not open");
  this.state="finishing";
  try{
   const start=this.offset;
   for(const {n,size,offset,crc,large,wide} of this.entries){
    const k=(large?16:0)+(wide?8:0);
    const extra=k?structure(4+k,d=>{u16(d,0,1);u16(d,2,k);let p=4;if(large){u64(d,p,size);u64(d,p+8,size);p+=16;}if(wide)u64(d,p,offset);}):new Uint8Array(0);
    await this.write(structure(46,d=>{u32(d,0,0x02014b50);u16(d,4,45);u16(d,6,k?45:20);u16(d,8,0x800);u16(d,14,33);u32(d,16,crc);u32(d,20,large?MAX32:size);u32(d,24,large?MAX32:size);u16(d,28,n.length);u16(d,30,extra.length);u32(d,42,wide?MAX32:offset);}));
    await this.write(n);await this.write(extra);
   }
   const length=this.offset-start,count=this.entries.length;
   const zip64=count>=65535||start>=MAX32||length>=MAX32||this.entries.some(e=>e.large||e.wide);
   if(zip64){
    const at=this.offset;
    await this.write(structure(56,d=>{u32(d,0,0x06064b50);u64(d,4,44);u16(d,12,45);u16(d,14,45);u64(d,24,count);u64(d,32,count);u64(d,40,length);u64(d,48,start);}));
    await this.write(structure(20,d=>{u32(d,0,0x07064b50);u64(d,8,at);u32(d,16,1);}));
   }
   await this.write(structure(22,d=>{u32(d,0,0x06054b50);u16(d,8,Math.min(count,65535));u16(d,10,Math.min(count,65535));u32(d,12,Math.min(length,MAX32));u32(d,16,Math.min(start,MAX32));}));
   await this.sink.close();this.state="closed";
  }catch(e){this.state="failed";throw e;}
 }
 async abort(){if(this.state==="closed")return;this.state="failed";await this.sink.abort();}
}
export async function openBatchZip(){
 const {createSpool,releaseSpool}=await import("./output-spool.mjs?v=stage116-single-sheet.1");
 const spool=await createSpool("zip");if(!spool)return null;
 try{
  const writer=new StoredZip(await spool.handle.createWritable({keepExistingData:false}));
  return {writer,spool,release:()=>releaseSpool(spool),file:()=>spool.handle.getFile()};
 }catch(error){await releaseSpool(spool);throw error;}
}
