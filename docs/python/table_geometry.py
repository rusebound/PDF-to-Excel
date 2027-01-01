"""Reliable ruled-table recovery: suppress diagonal overlays; reconstruct text by glyph position."""
from __future__ import annotations
from bisect import bisect_right
from collections import defaultdict
from dataclasses import dataclass
from statistics import median
import re

SETTINGS = {"vertical_strategy": "lines", "horizontal_strategy": "lines",
            "snap_tolerance": 3, "join_tolerance": 3}


@dataclass
class ExtractedGrid:
    rows: list[list[str]]
    bbox: tuple[float, float, float, float]
    boundaries: tuple[float, ...]
    merges: tuple[tuple[int, int, int, int], ...] = ()
    row_boundaries: tuple[float,...] = ()


from .watermark_evidence import clean_page, explicit_watermark as is_watermark_char, cell_text_with_rotation
from .clip_evidence import clip_runs, clipped_owner


def _lines(chars):
    groups = []
    # For independently traced clipped runs, use their actual baselines.
    # The earlier top-of-glyph tolerance mixed nearby clipped text lines.
    def baseline(ch):
        m=ch.get("matrix")
        return -m[5] if m and len(m)==6 else ch["top"]
    traced=any(ch.get("_clip_line_evidence",False) for ch in chars)
    metric=baseline if traced else lambda ch:ch["top"]
    tolerance=.10 if traced else 2.1
    for ch in sorted(chars,key=lambda c:(metric(c),c["x0"])):
        if not ch.get("text",""):
            continue
        if groups and abs(metric(ch)-median(metric(x) for x in groups[-1][:3]))<=tolerance:
            groups[-1].append(ch)
        else:
            groups.append([ch])
    return groups


def _line_text(chars):
    # PDF producers may use trailing blanks in separate clipped runs as
    # visual alignment padding. Only collapse run-boundary padding when
    # every glyph has unique source-run evidence and nonblank extents
    # do not overlap. Internal spaces remain literal.
    if chars and all(ch.get("_clip_run_evidence") for ch in chars):
        runs = defaultdict(list)
        for ch in chars:
            runs[ch["_clip_run_evidence"]].append(ch)
        blocks=[]
        for items in runs.values():
            items=sorted(items,key=lambda c:c["x0"])
            value="".join(c["text"] for c in items)
            visible=[c for c in items if c["text"].strip()]
            if visible:
                blocks.append((min(c["x0"] for c in visible),max(c["x1"] for c in visible),value))
        blocks.sort()
        if (len(blocks)>1 and any(v!=v.strip() for _,_,v in blocks)
                and all(a[1]<=b[0]+.15 for a,b in zip(blocks,blocks[1:]))):
            return " ".join(v.strip() for _,_,v in blocks)
    result, previous = "", None
    for ch in sorted(chars, key=lambda c: c["x0"]):
        value = ch.get("text", "")
        if not value:
            continue
        if previous:
            gap = ch["x0"] - previous["x1"]
            tolerance = max(1.25, min(previous.get("size", 7), ch.get("size", 7)) * .21)
            if gap >= tolerance and not result.endswith(" "):
                result += " "
        result += value
        previous = ch
    return result.strip()


def _cell_text_horizontal(chars):
    chunks = [_line_text(x) for x in _lines(chars)]
    chunks = [x for x in chunks if x]
    if not chunks:
        return ""
    return "\n".join(chunks)


def _cell_text(chars,column):
    return cell_text_with_rotation(chars,_cell_text_horizontal)


def _physical_grid(table):
    # Use every actual rectangle, not the first complete row.
    boxes = sorted(set(tuple(c) for c in table.cells))
    xs = sorted({x for c in boxes for x in (c[0], c[2])})
    ys = sorted({y for c in boxes for y in (c[1], c[3])})
    nc, nr = len(xs)-1, len(ys)-1
    if nc < 1 or nr < 1 or nc > 16384 or nr > 1048576:
        raise ValueError("Unsupported physical table dimensions")
    # Sparse ownership keeps covered slots anchored to the true cell.
    xi, yi = {x:i for i,x in enumerate(xs)}, {y:i for i,y in enumerate(ys)}
    owners, merges = {}, []
    for x0,y0,x1,y1 in boxes:
        r,c,r2,c2 = yi[y0],xi[x0],yi[y1],xi[x1]
        if r2 <= r or c2 <= c:
            raise ValueError("Invalid physical cell")
        for i in range(r,r2):
            for j in range(c,c2):
                if (i,j) in owners:
                    raise ValueError("Overlapping physical cells")
                owners[i,j] = (r,c)
        if r2-r > 1 or c2-c > 1:
            merges.append((r,c,r2-1,c2-1))
    return xs,ys,owners,tuple(merges)


def _overlap(a, b):
    x0, y0, x1, y1 = max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])
    inter = max(0, x1 - x0) * max(0, y1 - y0)
    area = (a[2]-a[0])*(a[3]-a[1]) + (b[2]-b[0])*(b[3]-b[1])-inter
    return inter / area if area else 0


def _label_key(s):
    return re.sub(r"\s+", "", s.casefold()).replace("\u0307", "")


def _repair_header_spill(rows, cell_chars):
    """Move only proven bold label glyphs back to their preceding header.
    No numeric character is removed; ambiguous mixed content is untouched.
    """
    labels={"i\u015flemtutar\u0131", "kesintitutar\u0131", "toplamtutar", "birimfiyat"}
    for r in range(len(rows)-1):
        if len(rows[r])<4:continue
        for c,raw in enumerate(rows[r]):
            key=_label_key(raw)
            if not key or not any(x.startswith(key) and x!=key for x in labels):continue
            above=cell_chars.get((r,c),[])
            below=cell_chars.get((r+1,c),[])
            fonts={ch.get("fontname") for ch in above if ch.get("text","").strip()}
            if len(fonts)!=1 or not any("bold" in str(f).lower() for f in fonts):continue
            spill=[ch for ch in below if ch.get("fontname") in fonts]
            data=[ch for ch in below if ch.get("fontname") not in fonts]
            if not spill or not data:continue
            fragment=_cell_text(spill,c)
            amount=_cell_text(data,c)
            if _label_key(raw+fragment) not in labels:continue
            if not re.fullmatch(r"[+-]?\d[\d., ]*",amount.strip()):continue
            # All source glyphs still have exactly one owner.
            rows[r][c]=raw+"\n"+fragment
            rows[r+1][c]=amount


def find_ruled_tables(page, *, precleaned=False):
    clean, filtered_count = (page,0) if precleaned else clean_page(page)
    try:
        tables = []
        choices = clean.find_tables(table_settings=SETTINGS)
        choices.sort(key=lambda t: (t.bbox[2]-t.bbox[0])*(t.bbox[3]-t.bbox[1]), reverse=True)
        evidence = clip_runs(clean) if choices else {}
        for candidate in choices:
            if any(_overlap(candidate.bbox, prev.bbox) >= .35 for prev in tables):
                raise ValueError("Overlapping table candidates")
            xs, ys, owners, merges = _physical_grid(candidate)
            boxes = {(bisect_right(ys,b[1])-1,bisect_right(xs,b[0])-1):b for b in candidate.cells}
            cell_chars = defaultdict(list)
            left, top, right, bottom = candidate.bbox
            for ch in clean.chars:
                cx = (ch["x0"]+ch["x1"])/2
                cy = (ch["top"]+ch["bottom"])/2
                if not (left <= cx < right and top <= cy < bottom):
                    continue
                col = bisect_right(xs, cx)-1
                row = bisect_right(ys, cy)-1
                anchor = clipped_owner(ch,evidence,xs,ys,owners,boxes) or owners.get((row,col))
                if anchor is None:
                    if ch.get("text","").strip():
                        raise ValueError("Text outside physical cells")
                    continue
                if evidence:
                    from .clip_evidence import glyph_key
                    hit=evidence.get(glyph_key(ch["matrix"],ch["text"]))
                    if hit:
                        ch={**ch,"_clip_line_evidence":True,"_clip_run_evidence":hit}
                cell_chars[anchor].append(ch)
            rows = [[_cell_text(cell_chars.get((r,c), []), c)
                     for c in range(len(xs)-1)] for r in range(len(ys)-1)]
            _repair_header_spill(rows,cell_chars)
            if any(any(value for value in row) for row in rows):
                tables.append(ExtractedGrid(rows, tuple(candidate.bbox), tuple(xs), merges, tuple(ys)))
        tables.sort(key=lambda t: (t.bbox[1], t.bbox[0]))
        return tables, filtered_count
    finally:
        if clean is not page:
            clean.flush_cache()


def is_header(row):
    if len(row) < 2:
        return False
    canon = [re.sub(r"\s+", "", str(value)).casefold() for value in row[:2]]
    return canon == ["takipno", "adsoyad"]
