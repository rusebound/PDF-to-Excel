"""Conservative digital borderless tables, from repeated two-axis alignment."""
from collections import Counter
from statistics import median
from bisect import bisect_right
import re
from .table_geometry import ExtractedGrid

def _norm(s):return re.sub(r'\s+','',s)

def _segments(words):
    lines=[]
    for w in sorted(words,key=lambda w:((w['top']+w['bottom'])/2,w['x0'])):
        cy=(w['top']+w['bottom'])/2
        if lines and abs(cy-lines[-1][0])<=2:
            lines[-1][1].append(w)
        else:lines.append((cy,[w]))
    result=[]
    for y,line in lines:
        groups=[];height=median(w['bottom']-w['top'] for w in line)
        for w in sorted(line,key=lambda w:w['x0']):
            if groups and w['x0']-groups[-1][-1]['x1']<=max(9,1.2*height):
                groups[-1].append(w)
            else:groups.append([w])
        seg=[(min(w['x0'] for w in g),max(w['x1'] for w in g),
              min(w['top'] for w in g),max(w['bottom'] for w in g),
              ' '.join(w['text'] for w in g)) for g in groups]
        result.append((y,height,seg))
    return result

def _build(lines):
    if len(lines)<3:return None
    counts=Counter(len(s) for _,_,s in lines if len(s)>=2)
    if not counts:return None
    n,repeats=counts.most_common(1)[0]
    if repeats<3 or repeats/len(lines)<.6 or n>16384:return None
    full=[s for _,_,s in lines if len(s)==n]
    # Anchors may be left-aligned, right-aligned or centered; use support
    # across complete rows, rather than fixed column count or column names.
    anchors=[]
    for c in range(n):
        col=[r[c] for r in full]
        options=[([v[0] for v in col],0),([v[1] for v in col],1),([(v[0]+v[1])/2 for v in col],2)]
        vals,kind=min(options,key=lambda p:max(p[0])-min(p[0]))
        if max(vals)-min(vals)>3:return None
        anchors.append((median(vals),kind))
    # A gutter must be physically empty across all complete rows.
    bounds=[(max(r[c][1] for r in full),min(r[c+1][0] for r in full)) for c in range(n-1)]
    if any(b-a<5 for a,b in bounds):return None
    inner=[(a+b)/2 for a,b in bounds]
    left=min(v[0] for _,_,s in lines for v in s);right=max(v[1] for _,_,s in lines for v in s)
    xs=[left-.01,*inner,right+.01];rows=[]
    for _,_,segments in lines:
        row=['']*n
        for v in segments:
            c=bisect_right(xs,(v[0]+v[1])/2)-1
            if c<0 or c>=n or row[c] or v[0]<xs[c]-.01 or v[1]>xs[c+1]+.01:return None
            point=(v[0],v[1],(v[0]+v[1])/2)[anchors[c][1]]
            if abs(point-anchors[c][0])>3:return None
            row[c]=v[4]
        # Single aligned data cell is ambiguous without a physical row.
        if not any(row):return None
        rows.append(row)
    # Numeric / code-like evidence on more than one line prevents prose
    # columns from being confidently classified as ordinary tables.
    def structured(v):return bool(re.search(r'[0-9]',v) and re.fullmatch(r'[A-Za-z0-9.,/%+() -]+',v))
    if sum(any(structured(v) for v in row) for row in rows)<2:return None
    ys=[min(v[2] for v in lines[0][2])-.01]+[(a[0]+b[0])/2 for a,b in zip(lines,lines[1:])]+[max(v[3] for v in lines[-1][2])+.01]
    if any(a>=b for a,b in zip(ys,ys[1:])):return None
    if Counter(ch for _,_,s in lines for v in s for ch in _norm(v[4]))!=Counter(ch for row in rows for v in row for ch in _norm(v)):return None
    return ExtractedGrid(rows,(xs[0],ys[0],xs[-1],ys[-1]),tuple(xs),(),tuple(ys))

def find_borderless_tables(page,excluded=()):
    words=page.extract_words(x_tolerance=1.5,y_tolerance=2,keep_blank_chars=False)
    def inside(w,b):
        x=(w['x0']+w['x1'])/2;y=(w['top']+w['bottom'])/2
        return b[0]<=x<=b[2] and b[1]<=y<=b[3]
    words=[w for w in words if w.get('upright',True) and not any(inside(w,b) for b in excluded)]
    if len(words)<6:return []
    lines=_segments(words);blocks=[];current=[]
    for i,line in enumerate(lines):
        if current and line[0]-current[-1][0]>max(30,2.8*max(line[1],current[-1][1])):
            blocks.append(current);current=[]
        if len(line[2])<2:
            following=i+1<len(lines) and len(lines[i+1][2])>=2 and lines[i+1][0]-line[0]<=max(30,2.8*line[1])
            structured=bool(line[2] and re.search(r'\d',line[2][0][4]))
            if current and (following or structured):current.append(line)
            else:
                if current:blocks.append(current);current=[]
        else:current.append(line)
    if current:blocks.append(current)
    return [grid for block in blocks if (grid:=_build(block)) is not None]

def covers_page(page,grids):
    # Native table-only route must not drop text outside the detected grids.
    if not grids:return False
    for c in page.chars:
        if not c.get('text','').strip():continue
        x=(c['x0']+c['x1'])/2;y=(c['top']+c['bottom'])/2
        if not any(g.bbox[0]<=x<=g.bbox[2] and g.bbox[1]<=y<=g.bbox[3] for g in grids):return False
    return True
