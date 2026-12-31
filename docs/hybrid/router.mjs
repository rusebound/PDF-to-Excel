import {extractOpenPdf} from "./openpdf-grid.mjs?v=stage116-single-sheet.1";
// Cheap producer hint only controls whether to TRY; it is not proof of validity.
export function candidateInputBudget(deviceMemory){
 // The candidate is optional; a low-memory device keeps a smaller budget.
 return (typeof deviceMemory==="number"&&deviceMemory>=8?64:32)*1024*1024;
}
export async function candidateFor(bytes,{progress=()=>{},maxInputBytes=candidateInputBudget()}={}){
 const t=performance.now();
 const metrics={route:"python",reason:"unsupported",js_ms:0,js_pages:0,candidate_bytes:0};
 let candidate=null;
 try {
   if(bytes.byteLength>Math.min(64*1024*1024,maxInputBytes)){metrics.reason="size_budget";return {candidate,metrics};}
   // Search metadata near trailer; do not scan/decode the entire PDF.
   const tail=new TextDecoder("latin1").decode(bytes.subarray(Math.max(0,bytes.length-256*1024)));
   if(!/\bOpenPDF\b/.test(tail)){metrics.reason="producer_hint";return {candidate,metrics};}
   const result=await extractOpenPdf(bytes,{compact:true,progress,maxInputBytes});
   if(!result){metrics.reason="parser_rejected";return {candidate,metrics};}
   candidate=JSON.stringify(result.pages);
   metrics.candidate_bytes=new TextEncoder().encode(candidate).byteLength;
   if(metrics.candidate_bytes>12*1024*1024){candidate=null;metrics.reason="serialization_budget";return {candidate,metrics};}
   metrics.js_pages=result.pages.length;metrics.route="verify";metrics.reason="candidate";
   return {candidate,metrics};
 }catch{metrics.reason="candidate_error";return {candidate:null,metrics};}
 finally{metrics.js_ms=performance.now()-t;}
}
