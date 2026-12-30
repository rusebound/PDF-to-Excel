// Experimental independent recognizer. No automatic corrections and no
// network downloads here: the caller supplies pinned same-origin assets.
const MODEL_HASH="b20bd37c168a570f583afbc8cd7925603890efbcdc000a59e22c269d160b5f5a";
export async function createIndependentRecognizer(ort,model,labels){
 if(!(model instanceof Uint8Array)||model.byteLength!==7904513)throw Error("Unexpected OCR model size");
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",model)),x=>x.toString(16).padStart(2,"0")).join("");
 if(hash!==MODEL_HASH)throw Error("OCR model integrity mismatch");
 if(!Array.isArray(labels)||labels.length!==504||labels[0]!==""||labels.at(-1)!==" "||!Array.from("\u0130\u0131\u011e\u011f\u015e\u015f\u00c7\u00e7\u00d6\u00f6\u00dc\u00fc").every(x=>labels.includes(x)))throw Error("Invalid Latin OCR dictionary");
 const dictionaryHash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(labels)))),x=>x.toString(16).padStart(2,"0")).join("");
 if(dictionaryHash!=="9b1737fd645515034977780ec7151628604cc4ec5643f8be841830d63d65f0b9")throw Error("OCR dictionary integrity mismatch");
 const session=await ort.InferenceSession.create(model,{executionProviders:["wasm"],graphOptimizationLevel:"all"});
 const canvas=document.createElement("canvas");
 return {
  async read(image){
   const w=image.width,h=image.height;
   if(!w||!h||w*h>12000000||w/h>1024/48)throw Error("Unsupported line image");
   const H=48,scaled=Math.ceil(H*w/h),W=Math.max(320,scaled);
   canvas.width=scaled;canvas.height=H;
   const ctx=canvas.getContext("2d",{willReadFrequently:true});ctx.fillStyle="white";ctx.fillRect(0,0,scaled,H);ctx.drawImage(image,0,0,scaled,H);
   const pix=ctx.getImageData(0,0,scaled,H).data,input=new Float32Array(3*H*W);
   for(let y=0;y<H;y++)for(let x=0;x<scaled;x++)for(let c=0;c<3;c++)input[c*H*W+y*W+x]=pix[(y*scaled+x)*4+2-c]/127.5-1;
   const outputs=await session.run({[session.inputNames[0]]:new ort.Tensor("float32",input,[1,3,H,W])});
   const result=outputs[session.outputNames[0]];
   try{
    const [batch,steps,classes]=result.dims;
    if(batch!==1||classes!==labels.length||steps>2048)throw Error("Unexpected OCR tensor shape");
    const data=result.data,out=[];let previous=-1,min=1;
    for(let t=0;t<steps;t++){
     let index=-1,score=-Infinity;
     for(let j=0;j<classes;j++){const p=data[t*classes+j];if(!Number.isFinite(p))throw Error("Nonfinite OCR score");if(p>score){score=p;index=j;}}
     if(score<0||score>1.00001)throw Error("Unexpected OCR score");
     if(index&&index!==previous){out.push(labels[index]);min=Math.min(min,score);}
     previous=index;
    }
    return {text:out.join(""),minScore:out.length?min:0};
   }finally{for(const t of Object.values(outputs))t.dispose?.();canvas.width=canvas.height=0;}
  },
  async close(){await session.release();canvas.width=canvas.height=0;}
 };
}
export function independentAgreement(primary,secondary){
 return typeof primary==="string"&&primary.length>0&&secondary?.text===primary&&Number.isFinite(secondary.minScore)&&secondary.minScore>=.85&&secondary.minScore<=1.00001;
}
