// KM02.6: browser-compatible incremental OOXML/ZIP output.
// Only the active page and one boundary row remain as cell objects.
// Compressed output remains in RAM until download; no claim of disk streaming.
import {Zip,ZipDeflate,strToU8} from "./vendor/fflate.mjs";
const NS="http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL="http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG="http://schemas.openxmlformats.org/package/2006/relationships";
const head='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
function esc(s){
 s=String(s);
 if(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF\uFFFE\uFFFF]/u.test(s))throw Error("Excel XML karakteri geçersiz");
 return s.replace(/_x[0-9a-fA-F]{4}_/g,m=>"_x005F_"+m.slice(1)).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/\r/g,"&#13;");
}
const letters=Array.from({length:16384},(_,i)=>{let n=i+1,s="";while(n){n--;s=String.fromCharCode(65+n%26)+s;n=Math.floor(n/26);}return s;});
const coord=(r,c)=>letters[c-1]+r;
const baseStyles=head+'<styleSheet xmlns="'+NS+'"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"/><right style="thin"/><top style="thin"/><bottom style="thin"/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="49" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
const sizes=[10,9,8,7];
const fontStyles=sizes.map((size,i)=>({size,fontId:i+1,plain:3+i*2,ruled:4+i*2}));
const styles=baseStyles.replace('<fonts count="1">','<fonts count="5">').replace('</fonts>',sizes.map(size=>'<font><sz val="'+size+'"/><name val="Calibri"/></font>').join("")+'</fonts>').replace('<cellXfs count="3">','<cellXfs count="11">').replace('</cellXfs>',fontStyles.flatMap(f=>[0,1].map(b=>'<xf numFmtId="49" fontId="'+f.fontId+'" fillId="0" borderId="'+b+'" xfId="0" applyFont="1" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>')).join("")+'</cellXfs>');
function styleId(c){const f=fontStyles.find(x=>x.size===c.font?.size);return f?(c.border?f.ruled:f.plain):c.border?2:c.numFmt==="@"?1:0;}
class Row{
 constructor(sheet,n){this.sheet=sheet;this.n=n;this.cells=[];}
 getCell(c){if(!Number.isInteger(c)||c<1||c>16384)throw Error("Excel sütun sınırı");return this.cells[c-1]??=( {value:null,isMerged:false} );}
 xml(){let xml='<row r="'+this.n+'"'+(Number.isFinite(this.height)?' ht="'+Math.max(0,Math.min(409,this.height))+'" customHeight="1"':'')+'>';for(let i=0;i<this.cells.length;i++){const c=this.cells[i];if(!c)continue;const a=coord(this.n,i+1),s=styleId(c),v=c.value;
 if(v===null||v===undefined)xml+='<c r="'+a+'" s="'+s+'"/>';
 else if(typeof v==="number"&&Number.isFinite(v))xml+='<c r="'+a+'" s="'+s+'"><v>'+v+'</v></c>';
 else if(typeof v==="string"){if(v.length>32767)throw Error("Excel hücre metin sınırı");xml+='<c r="'+a+'" s="'+s+'" t="inlineStr"><is><t xml:space="preserve">'+esc(v)+'</t></is></c>';}
 else throw Error("Desteklenmeyen Excel değeri");
 }return xml+"</row>";}
}
class Sheet{
 constructor(book,name,id){this.book=book;this.name=name;this.id=id;this.rows=new Map();this.last=0;this.flushed=0;this.widths=[];this.merges=[];this.chunk="";this.bytes=0;}
 getColumn(c){if(this.entry)throw Error("Sütun biçimi yazımdan sonra değiştirilemez");return this.widths[c-1]??={};}
 getRow(r){if(!Number.isInteger(r)||r<=this.flushed||r>1048576)throw Error("Yazılmış satır değiştirilemez veya Excel satır sınırı");this.last=Math.max(this.last,r);if(!this.rows.has(r))this.rows.set(r,new Row(this,r));return this.rows.get(r);}
 getCell(r,c){return this.getRow(r).getCell(c);}
 addRow(values){const row=this.getRow(this.last+1);values.forEach((v,i)=>row.getCell(i+1).value=v);return row;}
 mergeCells(t,l,b,r){for(let i=t;i<=b;i++)for(let j=l;j<=r;j++){const c=this.getCell(i,j);if(c.isMerged||(i!==t||j!==l)&&c.value!==null)throw Error("Birleşim çakışması");c.isMerged=true;}
 this.merges.push(coord(t,l)+":"+coord(b,r));}
 start(){if(this.entry)return;this.entry=this.book.entry("xl/worksheets/sheet"+this.id+".xml");
 this.push(head+'<worksheet xmlns="'+NS+'">');if(this.widths.length){this.push("<cols>"+this.widths.map((c,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+(c.width||10)+'" customWidth="1"/>').join("")+"</cols>");}this.push("<sheetData>");}
 push(s){this.chunk+=s;if(this.chunk.length>=65536)this.drain();}
 drain(){if(!this.chunk)return;const bytes=strToU8(this.chunk);this.bytes+=bytes.length;if(!this.book.spool?.zip64&&this.bytes>=0xFFFFFF00)throw Error("ZIP32 XML boyut sınırı");this.entry.push(bytes,false);this.chunk="";}
 flush(keep=0){this.start();for(const [n,row] of this.rows){if(n>this.last-keep)break;this.push(row.xml());this.rows.delete(n);this.flushed=n;}}
 end(){this.flush();this.push("</sheetData>");if(this.merges.length){this.push('<mergeCells count="'+this.merges.length+'">');for(const r of this.merges)this.push('<mergeCell ref="'+r+'"/>');this.push("</mergeCells>");}this.push("</worksheet>");this.drain();this.entry.push(new Uint8Array(0),true);}
}
export class StreamingWorkbook{
 constructor(spool=null){this.spool=spool;this.sheets=[];this.chunks=[];this.length=0;this.final=false;this.error=null;this.maxPending=0;this.zip=new Zip((err,data,final)=>{if(err){this.error=err;this.fail?.(err);return;}this.length+=data.length;if(this.length>=0xFFFFFF00){this.error=Error("ZIP32 çıktı boyut sınırı");return;}this.chunks.push(data);if(final){this.final=true;this.done?.();}});this.xlsx={writeBuffer:async()=>this.finish()};}
 entry(name){if(this.spool)return this.spool.entry(name);if(this.error)throw this.error;const e=new ZipDeflate(name,{level:3});this.zip.add(e);return e;}
 file(name,text){const e=this.entry(name);e.push(strToU8(text),true);}
 addWorksheet(name){if(this.sheets.some(s=>s.name===name)||name.length>31||/[\[\]:*?/\\]/.test(name))throw Error("Excel çalışma sayfası adı");const s=new Sheet(this,name,this.sheets.length+1);this.sheets.push(s);return s;}
 async flushPage(active,keep){let pending=0;for(const s of this.sheets){pending+=s.rows.size;s.flush(s===active?keep:0);}this.maxPending=Math.max(this.maxPending,pending);if(this.spool)await this.spool.drain();if(this.error)throw this.error;}
 async finish(){if(this.final)throw Error("XLSX zaten tamamlandı");if(!this.sheets.length)throw Error("Boş çalışma kitabı");for(const s of this.sheets)s.end();
 this.file("xl/styles.xml",styles);
 this.file("xl/workbook.xml",head+'<workbook xmlns="'+NS+'" xmlns:r="'+REL+'"><sheets>'+this.sheets.map(s=>'<sheet name="'+esc(s.name)+'" sheetId="'+s.id+'" r:id="rId'+s.id+'"/>').join("")+'</sheets></workbook>');
 this.file("xl/_rels/workbook.xml.rels",head+'<Relationships xmlns="'+PKG+'">'+this.sheets.map(s=>'<Relationship Id="rId'+s.id+'" Type="'+REL+'/worksheet" Target="worksheets/sheet'+s.id+'.xml"/>').join("")+'<Relationship Id="rId'+(this.sheets.length+1)+'" Type="'+REL+'/styles" Target="styles.xml"/></Relationships>');
 this.file("_rels/.rels",head+'<Relationships xmlns="'+PKG+'"><Relationship Id="rId1" Type="'+REL+'/officeDocument" Target="xl/workbook.xml"/></Relationships>');
 this.file("[Content_Types].xml",head+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'+this.sheets.map(s=>'<Override PartName="/xl/worksheets/sheet'+s.id+'.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join("")+'</Types>');
 if(this.spool)return this.spool.finish();this.zip.end();if(this.error)throw this.error;if(!this.final)await new Promise((resolve,reject)=>{this.done=resolve;this.fail=reject;if(this.error)reject(this.error);else if(this.final)resolve();});const out=new Uint8Array(this.length);let p=0;for(const c of this.chunks){out.set(c,p);p+=c.length;}this.chunks=[];return out;}
}
export const StreamingExcel={Workbook:StreamingWorkbook};
