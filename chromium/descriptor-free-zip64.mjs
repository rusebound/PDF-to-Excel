// KM02.9: descriptor-free ZIP64, compressed bytes staged in authenticated storage.
// Raw DEFLATE compression is streamed; CRC and sizes are known before writing headers.
const crcTable=Uint32Array.from({length:256},(_,n)=>{for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0);return n>>>0;});
const enc=new TextEncoder();
const bytes=(n,fn)=>{const a=new Uint8Array(n);fn(new DataView(a.buffer));return a;};
const u16=(v,o,n)=>v.setUint16(o,n,true),u32=(v,o,n)=>v.setUint32(o,n,true),u64=(v,o,n)=>v.setBigUint64(o,BigInt(n),true);
function extra(values){return bytes(4+8*values.length,v=>{u16(v,0,1);u16(v,2,8*values.length);values.forEach((x,i)=>u64(v,4+8*i,x));});}
const max64=(1n<<64n)-1n;
export async function writeDescriptorFree64(entries,storage,destination,check=()=>{}){
 const central=[],names=new Set();let offset=0n,logical=0n,compressed=0n;
 const sink=destination.getWriter();
 const write=async b=>{check();if(offset+BigInt(b.length)>max64)throw Error("ZIP64 boyut sınırı");await sink.write(b);offset+=BigInt(b.length);};
 try{
  for(const [index,entry] of entries.entries()){
   check();if(names.has(entry.name)||!entry.name||entry.name.startsWith("/")||entry.name.split("/").includes(".."))throw Error("Geçersiz ZIP girdi adı");names.add(entry.name);
   const name=enc.encode(entry.name);if(name.length>65535)throw Error("ZIP adı çok uzun");
   const tmp="compressed-"+index,w=await storage.create(tmp);
   let crc=0xffffffff,us=0n,cs=0n,closed=false;
   try{
    const source=await storage.read(entry.id);
    const stream=source instanceof Blob?source.stream():source;
    await stream.pipeThrough(new TransformStream({transform(chunk,c){check();for(let i=0;i<chunk.length;i++)crc=(crc>>>8)^crcTable[(crc^chunk[i])&255];us+=BigInt(chunk.length);c.enqueue(chunk);}}))
     .pipeThrough(new CompressionStream("deflate-raw"))
     .pipeTo(new WritableStream({async write(chunk){check();if(chunk.length){await w.write(chunk);cs+=BigInt(chunk.length);}},async close(){await w.close();closed=true;}}));
   }finally{if(!closed)try{await w.abort();}catch{}}
   crc=(crc^0xffffffff)>>>0;logical+=us;compressed+=cs;
   const pos=offset,le=extra([us,cs]),ce=extra([us,cs,pos]);
   await write(bytes(30,v=>{u32(v,0,0x04034b50);u16(v,4,45);u16(v,6,0x0800);u16(v,8,8);u16(v,12,33);u32(v,14,crc);u32(v,18,0xffffffff);u32(v,22,0xffffffff);u16(v,26,name.length);u16(v,28,le.length);}));
   await write(name);await write(le);
   const packed=await storage.read(tmp),reader=(packed instanceof Blob?packed.stream():packed).getReader();let copied=0n;
   try{while(true){check();const {value,done}=await reader.read();if(done)break;copied+=BigInt(value.length);await write(value);}}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
   if(copied!==cs)throw Error("Sıkıştırılmış boyut uyuşmuyor");
   central.push([bytes(46,v=>{u32(v,0,0x02014b50);u16(v,4,45);u16(v,6,45);u16(v,8,0x0800);u16(v,10,8);u16(v,14,33);u32(v,16,crc);u32(v,20,0xffffffff);u32(v,24,0xffffffff);u16(v,28,name.length);u16(v,30,ce.length);u32(v,42,0xffffffff);}),name,ce]);
  }
  const cd=offset;for(const fields of central)for(const field of fields)await write(field);
  const cdSize=offset-cd,end=offset,count=BigInt(central.length);
  await write(bytes(56,v=>{u32(v,0,0x06064b50);u64(v,4,44);u16(v,12,45);u16(v,14,45);u64(v,24,count);u64(v,32,count);u64(v,40,cdSize);u64(v,48,cd);}));
  await write(bytes(20,v=>{u32(v,0,0x07064b50);u64(v,8,end);u32(v,16,1);}));
  await write(bytes(22,v=>{u32(v,0,0x06054b50);u16(v,8,65535);u16(v,10,65535);u32(v,12,0xffffffff);u32(v,16,0xffffffff);}));
  check();await sink.close();return {entries:central.length,logicalBytes:String(logical),compressedBytes:String(compressed),archiveBytes:String(offset),descriptor:false};
 }catch(e){try{await sink.abort(e);}catch{}throw e;}finally{sink.releaseLock();}
}
