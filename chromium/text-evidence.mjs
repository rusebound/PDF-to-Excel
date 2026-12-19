// KM02.2: independently verified text runs and conservative watermark classification.
const ident=()=>[1,0,0,1,0,0];
const mul=(a,b)=>[a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]];
const near=(a,b,t=.45)=>Math.abs(a-b)<=t;
export function evidence(op,OPS){
 let state={ctm:ident(),font:"",size:0,cs:0,ws:0,scale:1,rise:0,leading:0,rgb:[0,0,0],strokeRGB:[0,0,0],alpha:1,strokeAlpha:1,safe:true,render:0},tm=null,lm=null,stack=[],tags=[],runs=[];
 for(let i=0;i<op.fnArray.length;i++){
  const f=op.fnArray[i],a=op.argsArray[i]||[];
  if(f===OPS.save){stack.push({...state,ctm:[...state.ctm],rgb:[...state.rgb]});continue;}
  if(f===OPS.restore){state=stack.pop()||{...state,safe:false};tm=null;continue;}
  if(f===OPS.transform){state.ctm=mul(state.ctm,a);continue;}
  if(f===OPS.paintFormXObjectBegin){stack.push({...state,ctm:[...state.ctm],rgb:[...state.rgb]});if(a[0])state.ctm=mul(state.ctm,a[0]);tm=lm=null;continue;}if(f===OPS.paintFormXObjectEnd){state=stack.pop()||{...state,safe:false};tm=lm=null;continue;}
  if(f===OPS.beginMarkedContent||f===OPS.beginMarkedContentProps){tags.push(typeof a[0]==="string"?a[0]:(a[0]?.name||""));continue;}
  if(f===OPS.endMarkedContent){tags.pop();continue;}
  if(f===OPS.setFillRGBColor){const rgb=Array.from(a);if(rgb.length===3&&rgb.every(Number.isFinite))state.rgb=rgb;else state.safe=false;continue;}
  if(f===OPS.setStrokeRGBColor){const rgb=Array.from(a);if(rgb.length===3&&rgb.every(Number.isFinite))state.strokeRGB=rgb;else state.safe=false;continue;} if(f===OPS.setStrokeGray||f===OPS.setStrokeCMYKColor||f===OPS.setStrokeColorN){state.safe=false;continue;} if(f===OPS.setFillGray||f===OPS.setFillCMYKColor||f===OPS.setFillColorN){state.safe=false;continue;}
  if(f===OPS.setGState){for(const [k,v] of a[0]||[]){if(k==="ca"&&Number.isFinite(v))state.alpha=v;else if(k==="CA"&&Number.isFinite(v))state.strokeAlpha=v;else if(["SMask","BM","Font"].includes(k))state.safe=false;}continue;}
  if(f===OPS.beginText){tm=lm=ident();continue;}
  if(f===OPS.setFont){[state.font,state.size]=a;continue;}
  if(f===OPS.setCharSpacing){state.cs=a[0];continue;}
  if(f===OPS.setWordSpacing){state.ws=a[0];continue;}
  if(f===OPS.setHScale){state.scale=a[0]/100;continue;}
  if(f===OPS.setTextRise){state.rise=a[0];continue;}
  if(f===OPS.setTextRenderingMode){state.render=a[0];continue;}
  if(f===OPS.setTextMatrix){tm=lm=a.slice();continue;}
  if(f===OPS.setLeading){state.leading=a[0];continue;} if(f===OPS.moveText||f===OPS.setLeadingMoveText||f===OPS.nextLine){if(!lm){tm=null;continue;}if(f===OPS.setLeadingMoveText)state.leading=-a[1];const xy=f===OPS.nextLine?[0,-state.leading]:a;tm=lm=mul(lm,[1,0,0,1,xy[0],xy[1]]);continue;} if([OPS.nextLineShowText,OPS.nextLineSetSpacingShowText].includes(f)){tm=lm=null;continue;}
  if(f!==OPS.showText)continue;
  if(!state.safe||!tm||!(state.size>0)||!(state.scale>0)||(state.render!==0&&!((state.render===1||(state.render===2&&state.rgb.every((v,i)=>v===state.strokeRGB[i])&&Math.abs(state.alpha-state.strokeAlpha)<=.0001))&&tags.includes("Watermark")))){tm=null;continue;}
  const m=mul(mul(state.ctm,tm),[1,0,0,1,0,state.rise]),angle=Math.atan2(m[1],m[0])*180/Math.PI;
  let p=0,valid=true,end=0,s="",count=0;const source=a[0]||[];
  for(const g of source){if(typeof g==="number"){p-=g*state.size*state.scale/1000;continue;}if(typeof g.unicode!=="string"||!g.unicode||g.unicode.includes("\uFFFD")||!Number.isFinite(g.width)||g.width<0){valid=false;break;}const w=g.width*state.size*state.scale/1000;s+=g.unicode;count++;end=p+w;p=end+(state.cs+(g.isSpace?state.ws:0))*state.scale;}
  if(valid&&count){const {size,scale,cs,ws}=state;const getGlyphs=()=>{let pos=0;const result=[];for(const g of source){if(typeof g==="number"){pos-=g*size*scale/1000;continue;}const w=g.width*size*scale/1000;result.push({s:g.unicode,x:m[4]+m[0]*pos,y:m[5]+m[1]*pos,w:Math.hypot(m[0],m[1])*w});pos+=w+(cs+(g.isSpace?ws:0))*scale;}return result;};runs.push({s,font:state.font,x:m[4],y:m[5],w:end*Math.hypot(m[0],m[1]),angle,rgb:[...(state.render===1?state.strokeRGB:state.rgb)],alpha:state.render===1?state.strokeAlpha:state.alpha,tags:[...tags],count,getGlyphs});}
  tm=valid?mul(tm,[1,0,0,1,p,0]):null;
 }
 return runs;
}
export function matchEvidence(items,runs){
 const byKey=new Map();for(const r of runs){const k=r.font+"|"+r.s;const a=byKey.get(k)||[];a.push(r);byKey.set(k,a);}
  let byStart=null;
 const style=(a,b)=>a.font===b.font&&near(a.angle,b.angle,.01)&&a.rgb.every((v,i)=>v===b.rgb[i])&&near(a.alpha,b.alpha,.0001)&&JSON.stringify(a.tags)===JSON.stringify(b.tags);
 let verified=0;
 for(const t of items){
  let a=(byKey.get(t.font+"|"+t.s)||[]).filter(r=>near(r.x,t.x)&&near(r.y,t.y)&&near(r.w,t.w,1)&&near(r.angle,t.angle,1));
  if(!a.length&&t.s.length>1){
   if(!byStart){byStart=new Map();runs.forEach((r,i)=>{const k=r.font+"|"+Math.floor(r.x);const list=byStart.get(k)||[];list.push(i);byStart.set(k,list);});}
   const starts=[];for(let x=Math.floor(t.x-.45);x<=Math.floor(t.x+.45);x++)starts.push(...(byStart.get(t.font+"|"+x)||[]));
   for(const i of starts){
    const first=runs[i];if(!near(first.x,t.x)||!near(first.y,t.y)||!near(first.angle,t.angle,1))continue;
    const parts=[first];let s=first.s,w=first.w,last=first;const theta=first.angle*Math.PI/180;
    for(let j=i+1;j<runs.length&&parts.length<64&&s.length<t.s.length&&t.s.startsWith(s);j++){
     const next=runs[j];if(!style(first,next)||!near(next.x,last.x+last.w*Math.cos(theta),.15)||!near(next.y,last.y+last.w*Math.sin(theta),.15))break;
     parts.push(next);s+=next.s;w+=next.w;last=next;
    }
    if(parts.length>1&&s===t.s&&near(w,t.w,1))a.push({...first,s,w,count:parts.reduce((n,p)=>n+p.count,0),getGlyphs:()=>parts.flatMap(p=>p.getGlyphs())});
   }
  }
  if(a.length===1){t.evidence=a[0];t.getGlyphs=a[0].getGlyphs;verified+=a[0].count;}
 }
 return verified;
}
export function partition(items,{separateWatermark=false}={}){
 const kept=[],watermarks=[];
 for(const t of items){
  if(Math.abs(t.angle)<=.5&&t.horizontal&&!(separateWatermark&&t.evidence?.tags.includes("Watermark"))){kept.push(t);continue;}
  const e=t.evidence,gray=e&&Math.max(...e.rgb)-Math.min(...e.rgb)<=12&&Math.min(...e.rgb)>=120&&Math.max(...e.rgb)<=245;
  // User opt-in; only exact operator match, diagonal light/translucent numeric text.
  // No deletion: entire string and evidence go to a separate worksheet.
  const candidate=e&&((Math.abs(t.angle)>=15&&Math.abs(t.angle)<=75)||e.tags.includes("Watermark"))&&(/^\d{8,32}$/.test(t.s)||e.tags.includes("Watermark"))&&(gray||e.alpha<=.5);
  if(!separateWatermark||!candidate)throw Error("Döndürülmüş metin: açı "+t.angle.toFixed(1)+"°, etiket "+(t.tags.join("/")||"yok")+". Filigran veya gerçek veri olabilir; otomatik silinmedi");
  watermarks.push({text:t.s,x:t.x,y:t.y,angle:t.angle,rgb:e.rgb.join(","),alpha:e.alpha,tags:t.tags.join("/")});
 }
 if(!kept.length)throw Error("Tablo metni bulunamadı");
 return {kept,watermarks};
}
