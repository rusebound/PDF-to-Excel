"""Hybrid candidate verification. Python remains authoritative on every page."""
import math

def verify_page(tables, candidate, page_height, removed):
    # No guessing, no normalization of nonempty strings or cell rearrangement.
    if not isinstance(candidate,dict) or type(candidate.get('watermark')) is not bool or candidate['watermark'] != bool(removed):
        return False, "watermark"
    proposals=candidate.get('tables')
    if not isinstance(proposals,list) or not tables or len(tables)!=len(proposals):
        return False,"table_count"
    def coords(values,expected):
        return (isinstance(values,list) and len(values)==len(expected)
                and all(type(a) in (int,float) and math.isfinite(a) and abs(a-b)<=1.5 for a,b in zip(values,expected)))
    for a,b in zip(tables,proposals):
        if a.method!="digital/ruled" or not isinstance(b,dict):
            return False,"method"
        if not a.bbox or not coords(b.get("xs"),a.boundaries):
            return False,"columns"
        ys=b.get("ys")
        if not isinstance(ys,list) or len(ys)!=len(a.rows)+1 or any(type(y) not in (int,float) or not math.isfinite(y) for y in ys):
            return False,"rows_geometry"
        if any(x<=y for x,y in zip(ys,ys[1:])) or not coords([page_height-y for y in ys],a.row_boundaries):
            return False,"rows_geometry"
        rows=b.get("rows")
        if not isinstance(rows,list) or len(rows)!=len(a.rows):
            return False,"row_count"
        for x,y in zip(a.rows,rows):
            if not isinstance(y,list) or len(x)!=len(y):
                return False,"column_count"
            if any(v is not None and type(v) is not str for v in y):
                return False,"value_type"
            if x!=["" if v is None else v for v in y]:
                return False,"cell_content"
        merges=b.get("merges")
        if not isinstance(merges,list):
            return False,"merge"
        try:
            m=sorted(tuple(v[k] for k in ("r1","c1","r2","c2")) for v in merges)
            if any(type(x) is not int for v in m for x in v) or m!=sorted(a.merges):
                return False,"merge"
        except (KeyError,TypeError,ValueError):
            return False,"merge"
    # Output uses JS cell values only after exact equality; preserve Python geometry
    # and metadata for continuation, typing, styling and writer checks.
    for a,b in zip(tables,proposals):
        a.rows=[["" if v is None else v for v in row] for row in b["rows"]]
    return True,"matched"
