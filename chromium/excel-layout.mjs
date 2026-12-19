// Preserve PDF proportions at a legible 11pt Excel text size.
// Excel widths are character units, row heights are points.
const FONT=11,CHAR_PT=5.25,MAX_HEIGHT=409;
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
export function layoutColumns(table){
 const hist=new Map();
 for(const c of table.cells||[])for(const t of c.items||[])if(Number.isFinite(t.h)&&t.h>0){const h=Math.round(t.h*10)/10;hist.set(h,(hist.get(h)||0)+1);}
 const total=[...hist.values()].reduce((a,b)=>a+b,0);let n=0,median=11;
 for(const [h,count] of [...hist].sort((a,b)=>a[0]-b[0])){n+=count;if(n>=total/2){median=h;break;}}
 const scale=clamp(FONT/median,1,4);
 const widths=table.xs.slice(0,-1).map((x,i)=>Math.round(clamp((table.xs[i+1]-x)*scale/CHAR_PT+1,4,255)*100)/100);
 return {scale,widths};
}
function charWidth(c){
 if(c==="\t")return 22;
 if(c===" ")return 3.5;
 if(/[ilIıİj.,:;!|'’]/u.test(c))return 3.8;
 if(/[MW@%&QĞÖÜ]/u.test(c))return 10.5;
 if(c.codePointAt(0)>0x2ff)return 11;
 if(/[A-ZÇŞ]/u.test(c))return 8.2;
 return 6.5;
}
function wrappedLines(value,width){
 let count=0;
 for(const line of String(value).split(/\r\n|\r|\n/)){
  let used=0,lines=1;
  for(const token of line.match(/\s+|\S+/gu)||[]){
   let w=0;for(const c of token)w+=charWidth(c);
   if(w<=width){if(used&&used+w>width){lines++;used=0;}used+=w;}
   else{if(used){lines++;used=0;}for(const c of token){const x=charWidth(c);if(used&&used+x>width){lines++;used=0;}used+=x;}}
  }
  count+=lines;
 }
 return count;
}
export function layoutRows(table,layout){
 const {widths,scale}=layout,rows=table.rows,shift=Math.max(0,table.ys.length-1-rows.length);
 const heights=rows.map((_,i)=>clamp(Math.abs(table.ys[i+shift]-table.ys[i+shift+1])*scale||16.5,16.5,MAX_HEIGHT));
 const merges=new Map((table.merges||[]).map(m=>[m.r1+":"+m.c1,m]));
 let limited=0,adapted=0;const fontSizes=new Map();
 for(let r=0;r<rows.length;r++)for(let c=0;c<rows[r].length;c++){
  const value=rows[r][c];if(value===null||value===undefined||value==="")continue;
  const m=merges.get(r+":"+c),lastC=m?.c2??c,lastR=m?.r2??r;
  let w=0;for(let j=c;j<=lastC;j++)w+=widths[j]*CHAR_PT;
    let font=FONT,needed=wrappedLines(value,Math.max(8,w-7))*15.5+5;
  const maximum=MAX_HEIGHT*(lastR-r+1);
  if(needed>maximum){
   for(let size=10;size>=7;size--){
    font=size;needed=wrappedLines(value,Math.max(8,w-7)*FONT/size)*15.5*size/FONT+5;
    if(needed<=maximum)break;
   }
   fontSizes.set(r+":"+c,font);adapted++;
  }
  let have=0;for(let i=r;i<=lastR;i++)have+=heights[i];
  let deficit=needed-have;
  if(deficit>0)for(let i=r;i<=lastR;i++){const add=Math.min(MAX_HEIGHT-heights[i],deficit/(lastR-i+1));heights[i]+=add;deficit-=add;}
  if(deficit>.1)limited++;
 }
 return {heights:heights.map(h=>Math.round(h*100)/100),limited,fontSizes,adapted};
}
