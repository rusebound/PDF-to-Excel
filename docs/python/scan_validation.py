"""Validate locally recognized scan-cell evidence before workbook writing."""
import math,re
def validated_scan_table(payload,page,width,height):
    from .engine import ConversionError
    def fail():raise ConversionError(f"OCR: page {page} cell evidence is incomplete or uncertain.")
    if not isinstance(payload,dict):fail()
    angle=payload.get("deskew_degrees",0)
    if type(angle) not in (int,float) or not math.isfinite(angle) or abs(angle)>3:fail()
    rotation=payload.get("rotation_degrees",0)
    if type(rotation) is not int or rotation not in (0,90,180,270):fail()
    orientation=payload.get("orientation_proof")
    if rotation:
        if not isinstance(orientation,dict):fail()
        score,runner,alpha,chars=map(orientation.get,("score","runner_score","alpha","chars"))
        if any(type(v) not in (int,float) or not math.isfinite(v) or v<0 for v in (score,runner)):fail()
        if type(alpha) is not int or type(chars) is not int or alpha<3 or chars<8 or score<7 or score<1.4*runner+2:fail()
    elif orientation is not None:fail()
    xs,ys,rows,proof=map(payload.get,("xs","ys","rows","proof"))
    if not all(isinstance(v,list) for v in (xs,ys,rows,proof)):fail()
    if not (3<=len(xs)<=65 and 3<=len(ys)<=501 and len(rows)==len(proof)==len(ys)-1):fail()
    for axis in (xs,ys):
        if any(type(v) not in (int,float) or not math.isfinite(v) or not 0<=v<=1 for v in axis):fail()
        if any(b-a<.001 for a,b in zip(axis,axis[1:])):fail()
    if (len(xs)-1)*(len(ys)-1)>500:fail()
    merges=payload.get("merges",[])
    if not isinstance(merges,list) or len(merges)>500:fail()
    layout=payload.get("layout","ruled")
    if layout not in ("ruled","borderless"):fail()
    if layout=="borderless" and (merges or len(xs)<4 or len(ys)<4):fail()
    occupied={}
    for merge in merges:
        if not isinstance(merge,list) or len(merge)!=4 or any(type(v) is not int for v in merge):fail()
        r0,c0,r1,c1=merge
        if not (0<=r0<=r1<len(rows) and 0<=c0<=c1<len(xs)-1 and (r0,c0)!=(r1,c1)):fail()
        for r in range(r0,r1+1):
            for c in range(c0,c1+1):
                if (r,c) in occupied:fail()
                occupied[r,c]=(r0,c0)
    for r,(row,checks) in enumerate(zip(rows,proof)):
        if not isinstance(row,list) or not isinstance(checks,list) or len(row)!=len(checks) or len(row)!=len(xs)-1:fail()
        for c,(text,e) in enumerate(zip(row,checks)):
            if not isinstance(text,str) or len(text)>32767 or not isinstance(e,dict):fail()
            anchor=occupied.get((r,c),(r,c))
            if anchor!=(r,c):
                if text!="" or e!={"covered":list(anchor)}:fail()
                continue
            if text=="":
                if e!={"blank":True}:fail()
            else:
                if e.get("second")!=text or type(e.get("min_conf")) not in (float,int) or not math.isfinite(e["min_conf"]) or not 85<=e["min_conf"]<=100:fail()
                if any(ord(c)<32 and c!="\n" for c in text):fail()
                if layout=="borderless" and e.get("whole")!=re.sub(r"\s+"," ",text):fail()
    if sum(bool(v) for row in rows for v in row)<4:fail()
    return {"rows":rows,"merges":tuple(tuple(m) for m in merges)}


def raster_coverage(page):
    # Conservative upper bound: clip image rectangles to page bounds.
    # Overlap may overestimate coverage; this intentionally errs on review.
    area=0
    for im in page.images:
        try:
            x0=max(0,float(im["x0"]));x1=min(page.width,float(im["x1"]))
            y0=max(0,float(im["top"]));y1=min(page.height,float(im["bottom"]))
            area+=max(0,x1-x0)*max(0,y1-y0)
        except (KeyError,TypeError,ValueError):return 1.0
    return min(1.0,area/max(1,page.width*page.height))
