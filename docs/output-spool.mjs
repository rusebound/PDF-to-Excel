// Private output leases prevent one tab from removing another tab's work.
// Only files created by this version are eligible for automatic recovery.
const pattern=/^job-v2-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\.xlsx(?:\.xml|\.rows)?|\.zip)$/;
const lockName=name=>"tablova-spool:"+name.replace(/\.(?:xml|rows)$/,"");
export async function recoverSpools(dir){
 if(!navigator.locks)return 0;
 let removed=0;
 for await(const entry of dir.values()){
  if(entry.kind!=="file"||!pattern.test(entry.name))continue;
  await navigator.locks.request(lockName(entry.name),{ifAvailable:true},async lock=>{
   if(!lock)return;
   try{await dir.removeEntry(entry.name);removed++;}
   catch(error){if(error.name!=="NotFoundError"&&error.name!=="NoModificationAllowedError")throw error;}
  });
 }
 return removed;
}
export async function createSpool(kind="xlsx"){
 if(kind!=="xlsx"&&kind!=="zip")throw Error("Invalid spool kind");
 if(!globalThis.navigator?.storage?.getDirectory||!navigator.locks)return null;
 const root=await navigator.storage.getDirectory();
 const dir=await root.getDirectoryHandle("tablova-output-spool",{create:true});
 await recoverSpools(dir);
 const name="job-v2-"+crypto.randomUUID()+"."+kind;
 let release,readyResolve,readyReject;
 const ready=new Promise((resolve,reject)=>{readyResolve=resolve;readyReject=reject;});
 const held=new Promise(resolve=>release=resolve);
 const lease=navigator.locks.request(lockName(name),async()=>{
  try{
   const handle=await dir.getFileHandle(name,{create:true});
   readyResolve(handle);await held;
  }catch(error){readyReject(error);throw error;}
 });
 lease.catch(error=>readyReject(error));
 try{return {dir,name,handle:await ready,release,lease};}
 catch(error){release();throw error;}
}
export async function releaseSpool(spool){
 if(!spool)return;
 try{
  for(let i=0;i<5;i++){
   try{
    for(const name of (spool.name.endsWith(".xlsx")?[spool.name+".rows",spool.name+".xml",spool.name]:[spool.name])){
     try{await spool.dir.removeEntry(name);}catch(e){if(e.name!=="NotFoundError")throw e;}
    }
    return;
   }catch(e){if(i===4)throw e;await new Promise(r=>setTimeout(r,100*(i+1)));}
  }
 }finally{spool.release();await spool.lease;}
}
// One sync access handle stays open through write and readback. The adapter
// only crosses the JS/Python boundary with bounded byte chunks.
export async function openDiskWorkbook(handle){
 const access=await handle.createSyncAccessHandle();
 try{
  access.truncate(0);
  const limit=1024*1024;
  function checked(offset,n){
   if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(n)||n<0||n>limit)throw Error("Invalid disk buffer range");
  }
  return {
   readAt(offset,n){checked(offset,n);const bytes=new Uint8Array(n);const count=access.read(bytes,{at:offset});return bytes.subarray(0,count);},
   writeAt(offset,bytes){checked(offset,bytes.byteLength);let count=0;while(count<bytes.byteLength){const n=access.write(bytes.subarray(count),{at:offset+count});if(n<=0)throw Error("Short disk write");count+=n;}return count;},
   size:()=>access.getSize(),
   truncate(n){if(!Number.isSafeInteger(n)||n<0)throw Error("Invalid truncate");access.truncate(n);},
   flush:()=>access.flush(),
   close:()=>access.close()
  };
 }catch(error){access.close();throw error;}
}
