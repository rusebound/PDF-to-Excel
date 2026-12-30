// Bounded per-file synchronous range cache for the pinned WORKERFS adapter.
// The original local Blob is immutable for the duration of one conversion.
export class RangeCache{
 constructor(size,readRange,{blockSize=256*1024,blocks=8}={}){
  if(!Number.isSafeInteger(size)||size<0||!Number.isInteger(blockSize)||blockSize<1||blockSize>1024*1024||!Number.isInteger(blocks)||blocks<1||blocks>16)throw Error("Invalid range budget");
  this.size=size;this.readRange=readRange;this.blockSize=blockSize;this.blocks=blocks;this.cache=new Map();
  this.calls=0;this.physicalCalls=0;this.logicalBytes=0;this.physicalBytes=0;this.hits=0;this.peakBlocks=0;
 }
 read(buffer,offset,length,position){
  if(![offset,length,position].every(Number.isSafeInteger)||offset<0||length<0||position<0||offset+length>buffer.length)throw Error("Invalid PDF range");
  this.calls++;const n=Math.min(length,Math.max(0,this.size-position));this.logicalBytes+=n;
  let done=0;
  while(done<n){
   const at=position+done,base=Math.floor(at/this.blockSize)*this.blockSize;
   let data=this.cache.get(base);
   if(data){this.cache.delete(base);this.cache.set(base,data);this.hits++;}
   else{
    if(this.cache.size>=this.blocks)this.cache.delete(this.cache.keys().next().value);
    const end=Math.min(this.size,base+this.blockSize);data=this.readRange(base,end);
    if(!(data instanceof Uint8Array)||data.length!==end-base)throw Error("Short local PDF range read");
    this.cache.set(base,data);this.physicalCalls++;this.physicalBytes+=data.length;this.peakBlocks=Math.max(this.peakBlocks,this.cache.size);
   }
   const start=at-base,count=Math.min(n-done,data.length-start);
   if(count<=0)throw Error("Incomplete PDF range");
   buffer.set(data.subarray(start,start+count),offset+done);done+=count;
  }
  return done;
 }
 metrics(){return {calls:this.calls,physical_calls:this.physicalCalls,logical_bytes:this.logicalBytes,physical_bytes:this.physicalBytes,hits:this.hits,peak_blocks:this.peakBlocks,cache_limit_bytes:this.blocks*this.blockSize};}
 close(){this.cache.clear();this.readRange=null;}
}
export function attachRangeCache(FS,path,file){
 if(!(file instanceof Blob)||typeof FileReaderSync!=="function"||typeof FS.lookupPath!=="function")return null;
 const node=FS.lookupPath(path).node;
 // Fail closed to the unmodified adapter if the pinned node contract differs.
 if(node?.contents!==file||node.size!==file.size||typeof node.stream_ops?.read!=="function")return null;
 const reader=new FileReaderSync(),cache=new RangeCache(file.size,(start,end)=>new Uint8Array(reader.readAsArrayBuffer(file.slice(start,end))));
 const original=node.stream_ops;
 node.stream_ops={...original,read(stream,buffer,offset,length,position){
  if(stream.node!==node)throw Error("Wrong PDF range node");
  return cache.read(buffer,offset,length,position);
 }};
 return {metrics:()=>cache.metrics(),close(){node.stream_ops=original;cache.close();}};
}
