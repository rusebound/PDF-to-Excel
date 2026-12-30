// Development-only EasyOCR Latin G2 CTC recognition; never changes primary text.
// Inputs are the pinned public export and its original ordered character list.
export async function createIndependentRecognizer(ort,model,labels){
 const digest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
 if(!(model instanceof Uint8Array)||model.length!==15399262||await digest(model)!=="350e854baa12d33c4f648ec0f73e52a984043d7312551f882991ce98989a7fb0")throw Error("OCR model integrity mismatch");
 if(!Array.isArray(labels)||labels.length!==352||labels[0]!=="[blank]"||await digest(new TextEncoder().encode(JSON.stringify(labels)))!=="2b11661088fe84b0a36b3078a44ee358fdbc5c93e2899ee89d0b78bf48e7d519")throw Error("OCR dictionary integrity mismatch");
 const session=await ort.InferenceSession.create(model,{executionProviders:["wasm"],graphOptimizationLevel:"all"});
 const canvas=document.createElement("canvas");
 return {
 async read(image){
  const w=image.width,h=image.height,H=64;
  if(!w||!h||w*h>12000000||w/h>32)throw Error("Unsupported OCR line size");
  const scaled=Math.max(1,Math.ceil(H*w/h)),W=Math.max(64,Math.ceil(scaled/32)*32);
  canvas.width=scaled;canvas.height=H;
  const ctx=canvas.getContext("2d",{willReadFrequently:true});ctx.fillStyle="white";ctx.fillRect(0,0,scaled,H);ctx.drawImage(image,0,0,scaled,H);
  const pix=ctx.getImageData(0,0,scaled,H).data,input=new Float32Array(H*W);
  for(let y=0;y<H;y++){
   for(let x=0;x<scaled;x++){const i=(y*scaled+x)*4;input[y*W+x]=(pix[i]*.299+pix[i+1]*.587+pix[i+2]*.114)/127.5-1;}
   input.fill(input[y*W+scaled-1],y*W+scaled,(y+1)*W);
  }
  const tensor=new ort.Tensor("float32",input,[1,1,H,W]);let result;
  try{
   result=await session.run({[session.inputNames[0]]:tensor});
   const output=result[session.outputNames[0]], [batch,steps,classes]=output.dims;
   if(batch!==1||classes!==labels.length||steps>2048)throw Error("Unexpected OCR tensor shape");
   const data=output.data,out=[];let last=-1,min=1;
   for(let t=0;t<steps;t++){
    const base=t*classes;let index=0,score=-Infinity;
    for(let j=0;j<classes;j++){const v=data[base+j];if(!Number.isFinite(v))throw Error("Invalid CTC score");if(v>score){score=v;index=j;}}
    if(index&&index!==last){
     let sum=0;for(let j=0;j<classes;j++)sum+=Math.exp(data[base+j]-score);
     min=Math.min(min,1/sum);out.push(labels[index]);
    }
    last=index;
   }
   return {text:out.join(""),minScore:out.length?min:0};
  }finally{tensor.dispose?.();if(result)for(const t of Object.values(result))t.dispose?.();canvas.width=canvas.height=0;}
 },
 async close(){await session.release();canvas.width=canvas.height=0;}
 };
}
export function independentAgreement(primary,secondary){
 return typeof primary==="string"&&primary.length>0&&secondary?.text===primary&&Number.isFinite(secondary.minScore)&&secondary.minScore>=.85&&secondary.minScore<=1;
}
