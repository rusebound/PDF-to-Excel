"""Independent rectangular PDF clip/run ownership. Unproved clips never move glyphs."""
from collections import defaultdict
import re
from pdfminer.pdfinterp import PDFPageInterpreter
from pdfminer.pdfdevice import PDFTextDevice
from pdfminer.pdffont import PDFUnicodeNotDefined
from pdfminer.pdftypes import resolve1
from pdfminer.utils import apply_matrix_pt

_UNKNOWN=object()

def glyph_key(matrix,text):
    return tuple(round(float(v),6) for v in matrix),text

class _Trace(PDFTextDevice):
    def __init__(self,manager):
        super().__init__(manager); self.runs=[];self.current=None
    def render_char(self,matrix,font,fontsize,scaling,rise,cid,ncs,graphicstate):
        try: text=font.to_unichr(cid)
        except PDFUnicodeNotDefined: text='(cid:%d)'%cid
        if self.current is not None:
            self.current[1].append(glyph_key(matrix,text))
        return font.char_width(cid)*fontsize*scaling

class _Interpreter(PDFPageInterpreter):
    def init_state(self,ctm):
        super().init_state(ctm);self.clip=None;self.clips=[];self.pending=False;self.invalid=False
    def do_q(self):
        super().do_q();self.clips.append(self.clip)
    def do_Q(self):
        super().do_Q();self.clip=self.clips.pop() if self.clips else _UNKNOWN
    def do_cm(self,a,b,c,d,e,f):
        if self.curpath:self.invalid=True
        super().do_cm(a,b,c,d,e,f)
    def do_W(self):self.pending=True
    def do_W_a(self):self.pending=True
    def _finish(self):
        if self.pending:
            p=self.curpath;box=_UNKNOWN
            if not self.invalid and len(p) in (5,6) and p[0][0]=='m' and p[-1][0]=='h' and all(v[0]=='l' for v in p[1:-1]):
                points=[apply_matrix_pt(self.ctm,tuple(v[1:])) for v in p[:-1]]
                if len(points)==5 and points[0]==points[-1]:points.pop()
                x=sorted(set(round(v[0],6) for v in points));y=sorted(set(round(v[1],6) for v in points))
                if len(points)==4 and len(x)==len(y)==2 and len(set(points))==4 and all(abs(u[0]-v[0])<1e-6 or abs(u[1]-v[1])<1e-6 for u,v in zip(points,points[1:]+points[:1])):
                    box=(x[0],y[0],x[1],y[1])
            if self.clip is _UNKNOWN or box is _UNKNOWN:self.clip=_UNKNOWN
            elif self.clip is None:self.clip=box
            else:self.clip=(max(self.clip[0],box[0]),max(self.clip[1],box[1]),min(self.clip[2],box[2]),min(self.clip[3],box[3]))
        self.pending=False;self.invalid=False
    def do_n(self):self._finish();super().do_n()
    def do_S(self):self._finish();super().do_S()
    def do_f(self):self._finish();super().do_f()
    def do_f_a(self):self._finish();super().do_f_a()
    def do_B(self):self._finish();super().do_B()
    def do_B_a(self):self._finish();super().do_B_a()
    def do_F(self):self._finish();super().do_f()
    def do_Do(self,xobjid_arg):
        # A form's implicit BBox clipping is not certified here.
        raise ValueError('XObject clipping not supported')
    def do_TJ(self,seq):
        if self.textstate.render>=4:self.clip=_UNKNOWN
        box=self.clip
        if box is not None and box is not _UNKNOWN and box[0]<box[2] and box[1]<box[3] and not self.pending and self.textstate.render==0:
            run=(box,[]);self.device.current=run
            try:super().do_TJ(seq)
            finally:self.device.current=None
            if run[1]:self.device.runs.append(run)
        else:super().do_TJ(seq)

def _eligible(page):
    return (page is getattr(page,'root_page',None) and not page.rotation
            and tuple(page.mediabox[:2])==(0,0))

def _has_clip(page):
    return any(re.search(rb'(?<!\S)W\*?(?=\s)',resolve1(s).get_data()) for s in page.page_obj.contents)

def prepare_layout(page):
    """Collect the same clip evidence during the normal layout parse.
    Unsupported content falls back to the ordinary layout/trace passes.
    The cached trace is attached to the layout, whose lifetime is one page.
    """
    if not _eligible(page) or hasattr(page,'_layout'):return
    try:
        if not _has_clip(page):return
        from pdfplumber.page import PDFPageAggregatorWithMarkedContent
        class LayoutTrace(PDFPageAggregatorWithMarkedContent):
            def __init__(self,*args,**kw):
                super().__init__(*args,**kw);self.runs=[];self.current=None
            def render_char(self,matrix,font,fontsize,scaling,rise,cid,ncs,graphicstate):
                if self.current is not None:
                    try:text=font.to_unichr(cid)
                    except PDFUnicodeNotDefined:text='(cid:%d)'%cid
                    self.current[1].append(glyph_key(matrix,text))
                return super().render_char(matrix,font,fontsize,scaling,rise,cid,ncs,graphicstate)
        device=LayoutTrace(page.pdf.rsrcmgr,pageno=page.page_number,laparams=page.pdf.laparams)
        _Interpreter(page.pdf.rsrcmgr,device).process_page(page.page_obj)
        layout=device.get_result()
        layout._tablova_clip_runs=device.runs
        page._layout=layout
    except Exception:
        # Never publish a partial layout or a partially traced clip.
        return

def clip_runs(page):
    """Map unique glyph identities to independently interpreted clip/run evidence."""
    if not _eligible(page):return {}
    try:
        runs=getattr(getattr(page,'_layout',None),'_tablova_clip_runs',None)
        if runs is None:
            if not _has_clip(page):return {}
            trace=_Trace(page.pdf.rsrcmgr);_Interpreter(page.pdf.rsrcmgr,trace).process_page(page.page_obj)
            runs=trace.runs
        evidence=defaultdict(list)
        for (x0,y0,x1,y1),keys in runs:
            box=(x0,page.height-y1,x1,page.height-y0)
            origin=(keys[0][0][4],page.height-keys[0][0][5])
            for key in keys:evidence[key].append((box,origin))
        counts=defaultdict(int)
        for c in page.chars:counts[glyph_key(c['matrix'],c['text'])]+=1
        return {k:v[0] for k,v in evidence.items() if len(v)==1 and counts[k]==1}
    except Exception:return {}

def clipped_owner(ch,evidence,xs,ys,owners,boxes,tolerance=1.25):
    from bisect import bisect_right
    if not evidence:return None
    hit=evidence.get(glyph_key(ch['matrix'],ch['text']))
    if hit is None:return None
    box,(x,y)=hit
    m=ch['matrix']
    if abs(m[1])>1e-6 or abs(m[2])>1e-6 or m[0]<=0 or m[3]<=0:return None
    r,c=bisect_right(ys,y)-1,bisect_right(xs,x)-1
    anchor=owners.get((r,c));cell=boxes.get(anchor)
    if cell is None:return None
    x0,y0,x1,y1=cell
    if not (x0<=x<x1 and y0<=y<y1 and box[0]>=x0-tolerance and box[1]>=y0-tolerance and box[2]<=x1+tolerance and box[3]<=y1+tolerance):return None
    if not (box[0]-tolerance<=x<=box[2]+tolerance and box[1]-tolerance<=y<=box[3]+tolerance):return None
    return anchor
