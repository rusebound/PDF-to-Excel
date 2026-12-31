"""Conservative local PDF watermark separation; no source PDF is modified."""
from __future__ import annotations
import copy, math, re
from collections import Counter, defaultdict
from pdfminer.pdftypes import resolve1
from pdfminer.psparser import literal_name
from pdfplumber.page import Page
from .clip_evidence import prepare_layout

_NUM=rb'[+-]?(?:\d+(?:\.\d*)?|\.\d+)'
_MATRIX=rb'('+rb'\s+'.join([_NUM]*6)+rb')'
_OVERLAY=re.compile(
    rb'\s*Q\s+q\s+q\s+/(\w+)\s+gs\s+q\s+'+_MATRIX+rb'\s+cm\s+BT\s+'
    rb'1\s+0\s+0\s+1\s+'+_NUM+rb'\s+0\s+Tm\s+/(\w+)\s+('+_NUM+rb')\s+Tf\s+'
    rb'0\s+0\s+0\s+rg\s+\(([0-9\s-]+)\)\s*Tj\s+0\s+g\s+ET\s+Q\s+Q\s+Q\s*\Z')

def _angle(ch):
    m=ch.get('matrix') or (1,0,0,1,0,0)
    return math.degrees(math.atan2(m[1],m[0]))

def explicit_watermark(ch):
    # Generic Artifact tags, size, color and rotation are not proof.
    return ch.get('object_type')=='char' and ch.get('tag') in ('Watermark', b'Watermark')

def _stream_bytes(ref):
    return resolve1(ref).get_data()

def _overlay_evidence(data,resources):
    if len(data)>65536:return None
    m=_OVERLAY.fullmatch(data)
    if not m:return None
    gs,matrix,font,size,payload=m.groups()
    a,b,c,d,e,f=map(float,matrix.split());size=float(size)
    angle=math.degrees(math.atan2(b,a))
    if not (15<=abs(angle)<=75 and 30<=size<=1000 and abs(a-d)<.001 and abs(b+c)<.001 and abs(math.hypot(a,b)-1)<.001):
        return None
    ids=re.split(rb'\s*-\s*',payload.strip())
    if len(ids)<3 or not all(re.fullmatch(rb'\d{8,32}',x) and x==ids[0] for x in ids):return None
    states=resolve1(resources.get('ExtGState',{}));fonts=resolve1(resources.get('Font',{}))
    state=resolve1(states.get(gs.decode(),{}));face=resolve1(fonts.get(font.decode(),{}))
    alpha=resolve1(state.get('ca',1));base=face.get('BaseFont')
    if not isinstance(alpha,(int,float)) or not 0<=alpha<=.5 or not base:return None
    if literal_name(base)!='Helvetica-Bold' or set(state)-{'ca','CA','Type'}:return None
    return angle

def _fingerprint(ch):
    return (ch.get('text'),ch.get('fontname'),tuple(round(float(x),5) for x in ch.get('matrix',())),round(float(ch.get('x0',0)),5),round(float(ch.get('top',0)),5))

def _edge_fingerprint(edge):
    return tuple(round(float(edge.get(k,0)),5) for k in ('x0','x1','top','bottom'))+(edge.get('orientation'),)

def _separate_streams(page):
    if page is not getattr(page,'root_page',None) or page.rotation!=0:return None
    refs=list(page.page_obj.contents or [])
    if len(refs)<3 or _stream_bytes(refs[0]).strip()!=b'q':return None
    angles=[];cut=len(refs)
    while cut>0:
        angle=_overlay_evidence(_stream_bytes(refs[cut-1]),page.page_obj.resources)
        if angle is None:break
        angles.append(angle);cut-=1
    n=len(angles)
    if not n or cut<=n or any(_stream_bytes(ref).strip()!=b'q' for ref in refs[:n]):return None
    obj=copy.copy(page.page_obj);obj.contents=refs[n:cut]
    clean=Page(page.pdf,obj,page.page_number,page.initial_doctop)
    try:
        prepare_layout(page);prepare_layout(clean)
        raw=Counter(map(_fingerprint,page.chars));kept=Counter(map(_fingerprint,clean.chars))
        removed=raw-kept
        if kept-raw or not removed or Counter(map(_edge_fingerprint,page.edges))!=Counter(map(_edge_fingerprint,clean.edges)):
            clean.close();return None
        for ch in page.chars:
            if _fingerprint(ch) in removed and not any(abs(_angle(ch)-a)<=.1 for a in angles):
                clean.close();return None
        return clean,sum(removed.values())
    except Exception:
        clean.close();raise

def suspected_overlay_chars(page):
    from statistics import median
    ordinary=[float(c.get('size',0)) for c in page.chars if abs(_angle(c))<1 and c.get('text','').strip()]
    if not ordinary:return []
    base=median(ordinary)
    def light(c):
        color=c.get('non_stroking_color')
        return (isinstance(color,(list,tuple)) and len(color) in (1,3)
                and all(isinstance(v,(int,float)) and .60<=v<=.97 for v in color)
                and max(color)-min(color)<=.05)
    return [c for c in page.chars if 15<=abs(_angle(c))<=75 and float(c.get('size',0))>=max(24,2.2*base) and light(c)]


def _labeled_overlay(page):
    groups=defaultdict(list)
    for c in suspected_overlay_chars(page):
        angle=round(_angle(c),1);theta=math.radians(angle)
        x,y=c['matrix'][4:6]
        groups[(angle,round((-x*math.sin(theta)+y*math.cos(theta))/2),c.get('fontname'))].append(c)
    keys=set()
    labels={'TASLAK','DRAFT','SAMPLE','\u00d6RNEK','ORNEK','WATERMARK','FILIGRAN','F\u0130L\u0130GRAN'}
    for (angle,_,font),chars in groups.items():
        theta=math.radians(angle)
        def u(c):
            x,y=c['matrix'][4:6];return x*math.cos(theta)+y*math.sin(theta)
        ordered=sorted(chars,key=u)
        value=''.join(c.get('text','') for c in ordered).strip().upper()
        if value not in labels or len(ordered)<5:continue
        if any(u(b)-u(a)>max(80,2*float(a.get('size',0))) for a,b in zip(ordered,ordered[1:])):continue
        keys.update(_fingerprint(c) for c in ordered)
    return keys


def clean_page(page):
    """Keep unproved overlays. Return source view and number of removed glyphs."""
    try:result=_separate_streams(page)
    except (AttributeError,KeyError,ValueError,TypeError,OverflowError):result=None
    if result is not None:return result
    prepare_layout(page)
    keys=_labeled_overlay(page)
    def excluded(obj):
        return explicit_watermark(obj) or (obj.get('object_type')=='char' and _fingerprint(obj) in keys)
    removed=sum(excluded(ch) for ch in page.chars)
    if removed:return page.filter(lambda obj:not excluded(obj)),removed
    return page,0

def cell_text_with_rotation(chars,horizontal_reader):
    rotated=defaultdict(list);horizontal=[]
    for ch in chars:
        angle=_angle(ch)
        if abs(angle)<1:horizontal.append(ch)
        else:rotated[round(angle)].append(ch)
    if not rotated:return horizontal_reader(horizontal)
    blocks=[]
    if horizontal:blocks.append((min(c['top'] for c in horizontal),min(c['x0'] for c in horizontal),horizontal_reader(horizontal)))
    for a,group in rotated.items():
        theta=math.radians(a);co,si=math.cos(theta),math.sin(theta)
        def projection(ch):
            x,y=ch['matrix'][4:6];return x*co+y*si,-x*si+y*co
        lines=[]
        for ch in sorted(group,key=lambda c:(-projection(c)[1],projection(c)[0])):
            u,v=projection(ch)
            if lines and abs(v-lines[-1][0])<=1.5:lines[-1][1].append(ch)
            else:lines.append((v,[ch]))
        for _,line in lines:
            text='';prev=None
            for ch in sorted(line,key=lambda c:projection(c)[0]):
                u,_=projection(ch);value=ch.get('text','')
                if prev and u-prev[0]-prev[1]>max(1.25,float(ch.get('size',7))*.2) and not text.endswith(' '):text+=' '
                text+=value;prev=(u,float(ch.get('adv',0)))
            if text.strip():blocks.append((min(c['top'] for c in line),min(c['x0'] for c in line),text.strip()))
    return '\n'.join(t for _,_,t in sorted(blocks,key=lambda x:x[:2]) if t)
