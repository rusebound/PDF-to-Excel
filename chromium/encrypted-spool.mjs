// KM02.8: Geçici XML dosyaları, yalnızca iş boyunca RAM'de duran anahtarla şifrelenir.
// AES-GCM her parçayı doğrular; dosya adı ve parça sırası ek doğrulama verisidir.
export async function encryptedStorage(storage,{cancel=()=>false}={}){
 const key=await crypto.subtle.generateKey({name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
 const prefix=crypto.getRandomValues(new Uint8Array(8)),encoder=new TextEncoder(),records=new Map();
 let nonceCount=0,active=true;
 const check=()=>{if(!active||cancel())throw Error("Geçici dosya işlemi iptal edildi");};
 const aad=(id,index)=>encoder.encode(id+":"+index);
 return {
  async create(id){
   check();if(records.has(id))throw Error("Geçici dosya adı çakışıyor");
   const w=await storage.create(id),meta={frames:0,bytes:0,closed:false};records.set(id,meta);
   return {
    async write(data){
     check();if(meta.closed||data.length<1)throw Error("Geçersiz geçici veri parçası");
     for(let off=0;off<data.length;off+=1048576){const part=data.subarray(off,off+1048576);if(nonceCount>=0xFFFFFFFF)throw Error("Şifreleme parça sınırı");
     const iv=new Uint8Array(12);iv.set(prefix);new DataView(iv.buffer).setUint32(8,++nonceCount);
     const cipher=new Uint8Array(await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:aad(id,meta.frames)},key,part));
     const frame=new Uint8Array(16+cipher.length);new DataView(frame.buffer).setUint32(0,part.length);frame.set(iv,4);frame.set(cipher,16);
     await w.write(frame);meta.frames++;meta.bytes+=part.length;}
    },
    async close(){await w.close();meta.closed=true;},
    async abort(){await w.abort();}
   };
  },
  async read(id){
   check();const m=records.get(id);if(!m?.closed)throw Error("Geçici dosya tamamlanmadı");
   const blob=await storage.read(id);let offset=0,index=0,total=0;
   return new ReadableStream({async pull(controller){
    try{
     check();
     if(index===m.frames){if(offset!==blob.size||total!==m.bytes)throw Error("Geçici dosya boyutu uyuşmuyor");controller.close();return;}
     const h=new Uint8Array(await blob.slice(offset,offset+16).arrayBuffer());
     if(h.length!==16)throw Error("Geçici dosya başlığı eksik");
     const n=new DataView(h.buffer).getUint32(0);
     if(!n||n>0xFFFFFF||offset+32+n>blob.size)throw Error("Geçici dosya parçası eksik");
     const c=await blob.slice(offset+16,offset+32+n).arrayBuffer();
     const plain=new Uint8Array(await crypto.subtle.decrypt({name:"AES-GCM",iv:h.slice(4),additionalData:aad(id,index)},key,c));
     if(plain.length!==n)throw Error("Geçici dosya uzunluğu uyuşmuyor");
     offset+=32+n;index++;total+=n;controller.enqueue(plain);
    }catch(e){controller.error(e);}
   }});
  },
  async cleanup(){active=false;records.clear();await storage.cleanup();}
 };
}
