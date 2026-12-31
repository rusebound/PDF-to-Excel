"""Tablova: independent, offline PDF to editable Excel conversion engine."""
from __future__ import annotations

import csv
import io
import os
import re
import statistics
import subprocess
import tempfile
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from threading import Event
from typing import Callable

import pdfplumber
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from .hybrid_verify import verify_page
from .value_validation import typed as _typed, number_format, verify_table_workbook
from .table_geometry import find_ruled_tables, is_header, clean_page, is_watermark_char
from .borderless import find_borderless_tables, covers_page
from .document_layout import is_document_layout, collect_document_page, write_document_workbook

MAX_PAGES = 3000
MAX_BYTES = 512 * 1024 * 1024
MAX_ROWS = 1_048_576
MAX_COLS = 16_384
Progress = Callable[[int, int, str], None]


class ConversionError(Exception):
    """A conversion problem suitable for displaying to the end user."""


class BrowserOCRRequired(ConversionError):
    def __init__(self,pages):
        super().__init__("Scanned table pages require local OCR")
        self.pages=pages

class ConversionCancelled(ConversionError):
    pass


@dataclass
class TableData:
    page: int
    rows: list[list[str]]
    method: str
    bbox: tuple[float, float, float, float] | None = None
    boundaries: tuple[float, ...] = ()
    merges: tuple[tuple[int,int,int,int], ...] = ()
    page_size: tuple[float,float] | None = None
    row_boundaries: tuple[float,...] = ()
    header_rows: frozenset = frozenset()
    locale_ranges: tuple = ()
    def locale_at(self,index):
        from bisect import bisect_right
        if not self.locale_ranges:return "tr"
        i=bisect_right(self.locale_ranges,(index,chr(0x10ffff)))-1
        return self.locale_ranges[i][1] if i>=0 else "text"


@dataclass
class ConversionResult:
    path: Path
    pages: int
    tables: int
    rows: int
    ocr_pages: int
    warnings: list[str] = field(default_factory=list)
    watermark_pages: int = 0


def _check_cancel(stop: Event | None) -> None:
    if stop is not None and stop.is_set():
        raise ConversionCancelled("Dönüştürme kullanıcı tarafından iptal edildi.")


def _clean(value: object) -> str:
    if value is None:
        return ""
    return re.sub(r"[ \t]+", " ", str(value).replace("\x00", "").replace("\r", "")).strip()


def _sanitize(rows: list[list[object]]) -> list[list[str]]:
    cleaned = [[_clean(v) for v in row] for row in rows if row]
    cleaned = [r for r in cleaned if any(r)]
    if not cleaned:
        return []
    width = max(len(r) for r in cleaned)
    if width > MAX_COLS:
        return []
    return [r + [""] * (width - len(r)) for r in cleaned]


def _score(rows: list[list[str]]) -> float:
    if len(rows) < 2 or len(rows[0]) < 2:
        return -1.0
    count = sum(bool(c) for r in rows for c in r)
    density = count / max(1, len(rows) * len(rows[0]))
    multi = sum(sum(bool(c) for c in r) >= 2 for r in rows)
    if multi < 2 or density < 0.30:
        return -1.0
    return density * 10 + min(6, multi) * 0.7 + min(len(rows[0]), 12) * 0.1


def _iou(a: tuple, b: tuple) -> float:
    x0, y0 = max(a[0], b[0]), max(a[1], b[1])
    x1, y1 = min(a[2], b[2]), min(a[3], b[3])
    inter = max(0.0, x1 - x0) * max(0.0, y1 - y0)
    if not inter:
        return 0.0
    area_a = max(0, (a[2] - a[0]) * (a[3] - a[1]))
    area_b = max(0, (b[2] - b[0]) * (b[3] - b[1]))
    return inter / max(1.0, area_a + area_b - inter)


def _native_tables(page, page_number: int, *, precleaned=False) -> list[TableData]:
    # Strong evidence from actual ruled cells wins over text heuristics.
    ruled, overlay = find_ruled_tables(page, precleaned=precleaned)
    if ruled:
        return [TableData(page_number, item.rows, "digital/ruled",
                          item.bbox, item.boundaries, item.merges, (page.width,page.height),item.row_boundaries) for item in ruled]
    # Text-only PDFs still need a fallback. Filter diagonal overlays first.
    clean, _ = (page,0) if precleaned else clean_page(page)
    try:
        aligned = find_borderless_tables(clean)
        if aligned:
            return [TableData(page_number,g.rows,"digital/aligned",g.bbox,g.boundaries,g.merges,(page.width,page.height),g.row_boundaries) for g in aligned]
        candidates = clean.find_tables(table_settings={
            "vertical_strategy": "text", "horizontal_strategy": "text",
            "min_words_vertical": 2, "min_words_horizontal": 1})
        selected = []
        for item in candidates:
            rows = _sanitize(item.extract())
            if _score(rows) >= 8.0 and len(rows) >= 3:
                selected.append(TableData(page_number, rows, "digital/text", item.bbox))
        return selected
    finally:
        if clean is not page:
            clean.flush_cache()

def _runtime_paths() -> tuple[Path, Path]:
    import sys
    root = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent.parent))
    base = root / "runtime" / "tesseract"
    exe = base / "bin" / "tesseract.exe"
    tess = base / "tessdata"
    return exe, tess


def _ocr_words(pdf_path: Path, page_index: int, *, stop: Event | None) -> list[dict]:
    _check_cancel(stop)
    exe, tess = _runtime_paths()
    if not exe.is_file() or not (tess / "tur.traineddata").is_file():
        raise ConversionError("Taranmış belge için yerel metin tanıma bileşeni bulunamadı.")
    import pypdfium2 as pdfium
    source = pdfium.PdfDocument(str(pdf_path))
    try:
        pdf_page = source[page_index]
        scale = 300 / 72
        try:
            image = pdf_page.render(scale=scale).to_pil().convert("RGB")
        finally:
            pdf_page.close()
    finally:
        source.close()
    with tempfile.TemporaryDirectory(prefix="tablova_ocr_") as tempdir:
        bitmap = Path(tempdir) / "page.png"
        image.save(bitmap)
        image.close()
        cmd = [str(exe), str(bitmap), "stdout", "--tessdata-dir",
               str(tess), "-l", "tur+eng", "--psm", "6", "tsv"]
        startup = getattr(subprocess, "CREATE_NO_WINDOW", 0)
        try:
            run = subprocess.run(cmd, capture_output=True, timeout=120,
                                 startupinfo=None, creationflags=startup)
        except subprocess.TimeoutExpired as exc:
            raise ConversionError(f"OCR işlem süresi aşıldı (sayfa {page_index + 1}).") from exc
        except OSError as exc:
            raise ConversionError(f"OCR çalıştırılamadı: {exc}") from exc
        _check_cancel(stop)
        if run.returncode:
            raise ConversionError(
                f"OCR sayfa {page_index + 1} işlenemedi (kod {run.returncode})."
            )
        parsed = csv.DictReader(io.StringIO(run.stdout.decode("utf-8", errors="replace")),
                                delimiter="\t")
        words = []
        for word in parsed:
            try:
                conf = float(word.get("conf", "-1"))
                text = _clean(word.get("text"))
                if not text or conf < 12:
                    continue
                x, y = int(word["left"]), int(word["top"])
                width, height = int(word["width"]), int(word["height"])
                words.append({"text": text, "x": x, "y": y,
                              "w": width, "h": height,
                              "block": word.get("block_num", ""),
                              "line": word.get("line_num", ""),
                              "par": word.get("par_num", "")})
            except (ValueError, KeyError):
                continue
        return words


def _ocr_table(words: list[dict], page_number: int) -> TableData | None:
    """Conservative OCR line segmentation; never guesses absent text."""
    if len(words) < 4:
        return None
    grouped: dict[tuple, list[dict]] = {}
    for word in words:
        key = (word["block"], word["par"], word["line"])
        grouped.setdefault(key, []).append(word)
    lines = sorted(grouped.values(), key=lambda ws: (min(w["y"] for w in ws),
                                                     min(w["x"] for w in ws)))
    if len(lines) < 2:
        return None
    segments: list[list[tuple[float, str]]] = []
    for line in lines:
        ordered = sorted(line, key=lambda w: w["x"])
        h = statistics.median([w["h"] for w in ordered])
        threshold = max(25.0, h * 2.3)
        row: list[tuple[float, str]] = []
        group: list[dict] = []
        right = 0
        for word in ordered:
            if group and word["x"] - right > threshold:
                row.append((float(group[0]["x"]), " ".join(w["text"] for w in group)))
                group = []
            group.append(word)
            right = max(right, word["x"] + word["w"])
        if group:
            row.append((float(group[0]["x"]), " ".join(w["text"] for w in group)))
        segments.append(row)
    # Require repeated multi-column structure instead of inventing a table.
    counts = Counter(len(row) for row in segments if len(row) >= 2)
    if not counts:
        return None
    columns, repeats = counts.most_common(1)[0]
    if columns > 30 or repeats < 2:
        return None
    reference = [r for r in segments if len(r) == columns]
    anchors = [statistics.median(r[i][0] for r in reference) for i in range(columns)]
    if any(anchors[i + 1] - anchors[i] < 16 for i in range(columns - 1)):
        return None
    built: list[list[str]] = []
    for segment_row in segments:
        if len(segment_row) < 2:
            continue
        row = [""] * columns
        for x, value in segment_row:
            k = min(range(columns), key=lambda i: abs(x - anchors[i]))
            row[k] = (row[k] + " " + value).strip() if row[k] else value
        built.append(row)
    final = _sanitize(built)
    if _score(final) < 0:
        return None
    return TableData(page_number, final, "ocr/lines")


def _header_equal(a: list[str], b: list[str]) -> bool:
    if len(a) != len(b) or len(a) < 2:
        return False
    normalize = lambda s: re.sub(r"\s+", "", s.casefold())
    return [normalize(v) for v in a] == [normalize(v) for v in b] and sum(bool(x) for x in a) >= 2


def _partial_repeated_header(a,b):
    # All surviving labels must match; no changed or extra label is discarded.
    if len(a)!=len(b) or len(a)<4:
        return False
    norm=lambda s:re.sub(r"\s+","",s.casefold())
    x,y=list(map(norm,a)),list(map(norm,b))
    count=sum(bool(v) for v in x)
    matched=sum(bool(v) and v==w for v,w in zip(x,y))
    return (count>=4 and matched>=4 and matched/count>=.90
            and matched<count and all(not w or w==v for v,w in zip(x,y))
            and all(_cell_kind(v) in {"","text"} for v in a+b))


def _same_geometry(a: TableData, b: TableData) -> bool:
    # Only matching physical column coordinates support joining.
    return bool(a.boundaries and b.boundaries and
                len(a.boundaries)==len(b.boundaries) and
                abs(a.boundaries[0]-b.boundaries[0])<=6 and
                all(abs((x-a.boundaries[0])-(y-b.boundaries[0]))<=1.5 for x,y in zip(a.boundaries,b.boundaries)))


def _cell_kind(v: str) -> str:
    s=re.sub(r"\s+","",str(v))
    if not s: return ""
    if re.fullmatch(r"#{2,}",s): return "masked"
    if re.fullmatch(r"\d{2}\.\d{2}\.\d{4}",s): return "date"
    if re.fullmatch(r"[+-]?\d[\d.,]*",s): return "number"
    if re.fullmatch(r"[A-Za-z0-9]+",s) and any(c.isdigit() for c in s) and any(c.isalpha() for c in s):
        return "code"
    return "text"


def _data_anchors(rows):
    # Infer structured columns from actual values, not column names/numbers.
    sample=rows[:65]
    while sample and all(_cell_kind(v) in {"","text"} for v in sample[0]):sample=sample[1:]
    if len(sample)<2: return {}
    out={}
    for c in range(len(sample[0])):
        vals=[_cell_kind(row[c]) for row in sample if row[c]]
        kinds=Counter("number" if k=="masked" else k for k in vals)
        if not kinds: continue
        kind,n=kinds.most_common(1)[0]
        if kind in {"date","number","code"} and n>=2 and n/len(vals)>=.80:
            out[c]=kind
    return out


def _same_page_layout(prev,item):
    return bool(prev.page_size and item.page_size and prev.bbox and item.bbox
                and _same_geometry(prev,item)
                and all(abs(a-b)<=1.5 for a,b in zip(prev.page_size,item.page_size))
                and abs(prev.bbox[1]-item.bbox[1])<=2.0
                and prev.bbox[1]<=.25*prev.page_size[1]
                and not prev.merges and not item.merges)


def _headerless_continuation(prev,item,anchors=None):
    if not _same_page_layout(prev,item):
        return False
    anchors=_data_anchors(prev.rows) if anchors is None else anchors
    if len(anchors)<2:
        return False
    strong=0
    matches=observed=0
    for c,kind in anchors.items():
        values=[_cell_kind(row[c]) for row in item.rows if row[c]]
        hits=sum(got==kind or (got=="masked" and kind=="number") for got in values)
        matches+=hits
        observed+=len(values)
        if values and hits/len(values)>=.90:
            strong+=1
    # Two independent stable columns plus majority agreement across the
    # observed anchors. A variant/masked field must not fragment a report.
    return strong>=2 and observed>0 and matches/observed>=.5



def _repeated_prefix(prev,item):
    if not prev.rows or not item.rows:return 0
    limit=min(4,len(prev.rows)-1,len(item.rows)-1)
    if limit<1:return 0
    if any(r==0 for r,c,r2,c2 in (*prev.merges,*item.merges)):
        for n in range(limit,1,-1):
            a=tuple(m for m in prev.merges if m[0]<n)
            b=tuple(m for m in item.merges if m[0]<n)
            if a!=b or not a or any(m[2]>=n for m in a):continue
            if all(prev.rows[k]==item.rows[k] and all(_cell_kind(v) in {"","text"} for v in item.rows[k]) for k in range(n)):return n
        return 0
    if not all(_cell_kind(v) in {"","text"} for v in item.rows[0]):return 0
    if _header_equal(prev.rows[0],item.rows[0]):return 1
    if _same_page_layout(prev,item) and _partial_repeated_header(prev.rows[0],item.rows[0]):return 1
    return 0


def _join_continuations(tables: list[TableData], row_arena=None) -> list[TableData]:
    results=[]
    page_counts=Counter(t.page for t in tables)
    profile={}
    for index,item in enumerate(tables):
        if not item.rows:continue
        prev=results[-1] if results else None
        if (prev and not prev.method.startswith(("ocr/","document/")) and not item.method.startswith(("ocr/","document/"))
                and prev.page+1==item.page and page_counts[prev.page]==1 and page_counts[item.page]==1
                and _same_geometry(prev,item)):
            skip=_repeated_prefix(prev,item)
            continuation=not skip and _headerless_continuation(prev,item,profile)
            if not skip and not continuation and index+1<len(tables):
                nxt=tables[index+1];first=item.rows[0]
                row_has_anchor=any(c<len(first) and _cell_kind(first[c])==kind for c,kind in profile.items())
                continuation=(len(profile)>=2 and row_has_anchor and _same_page_layout(prev,item)
                              and nxt.page==item.page+1 and page_counts[nxt.page]==1
                              and _headerless_continuation(prev,nxt,profile))
            if skip or continuation:
                offset=len(prev.rows)-skip
                if row_arena is not None:prev.rows.extend_from(item.rows,skip)
                else:prev.rows.extend(item.rows[skip:])
                prev.merges+=tuple((r+offset,c,r2+offset,c2) for r,c,r2,c2 in item.merges if r>=skip)
                prev.page=item.page
                if len(profile)<2:profile=_data_anchors(prev.rows)
                continue
        results.append(TableData(item.page,row_arena.rows(item.rows) if row_arena else [list(r) for r in item.rows],
                                 item.method,item.bbox,item.boundaries,item.merges,item.page_size,item.row_boundaries))
        profile=_data_anchors(item.rows)
    return results


def _page_blocks(page,tables,number):
    boxes=[t.bbox for t in tables if t.bbox]
    def outside(obj):
        if obj.get("object_type")!="char":return True
        x=(obj["x0"]+obj["x1"])/2;y=(obj["top"]+obj["bottom"])/2
        return not any(a<=x<=c and b<=y<=d for a,b,c,d in boxes)
    filtered=page.filter(outside)
    try:
        blocks=list(tables)
        for line in filtered.extract_text_lines():
            value=_clean(line.get("text",""))
            if not value:continue
            if len(value)>32767:raise ConversionError("Source text exceeds Excel cell limit")
            blocks.append(TableData(number,[[value]],"document/text",(line["x0"],line["top"],line["x1"],line["bottom"])))
        return sorted(blocks,key=lambda t:((t.bbox or (0,0,0,0))[1],(t.bbox or (0,0,0,0))[0]))
    finally:filtered.close()


def _pack_single_sheet(tables,row_arena=None):
    from .value_validation import infer_locale
    width=max(len(t.rows[0]) for t in tables if t.rows)
    total=sum(len(t.rows) for t in tables)+max(0,len(tables)-1)
    if total>MAX_ROWS:raise ConversionError("Single worksheet exceeds Excel row limit; no workbook generated.")
    if width>MAX_COLS:raise ConversionError("Excel column limit exceeded")
    ranges=[];headers=set();merges=[];pos=0
    def rows():
        nonlocal pos
        for i,t in enumerate(tables):
            if i:
                ranges.append((pos,"text"));pos+=1
                yield [""]*width
            locale="text" if t.method.startswith("document/") else infer_locale(t.rows[:65])
            ranges.append((pos,locale))
            if not t.method.startswith("document/"):headers.add(pos)
            merges.extend((r+pos,c,r2+pos,c2) for r,c,r2,c2 in t.merges)
            for row in t.rows:
                if len(row)>width:raise ConversionError("Invalid table column geometry")
                pos+=1
                yield list(row)+[""]*(width-len(row))
    packed=row_arena.rows(rows()) if row_arena is not None else list(rows())
    bounds=tables[0].boundaries if len(tables)==1 else ()
    return TableData(tables[0].page,packed,"document/packed",boundaries=bounds,merges=tuple(merges),
                     locale_ranges=tuple(ranges),header_rows=frozenset(headers))


def _set_cell(cell, raw: str, locale="tr") -> None:
    if len(str(raw)) > 32767:
        raise ConversionError("Excel cell character limit exceeded")
    value, kind = _typed(raw,locale)
    if kind == "empty":
        return
    if kind == "date":
        cell.value = value
        cell.number_format = "DD.MM.YYYY"
        return
    if kind == "number":
        cell.value = value
        cell.number_format = number_format(raw,locale)
        return
    # openpyxl interprets a leading '=' as an executable formula.
    cell.value = value
    cell.data_type = "s"


def _sheet_name(index: int) -> str:
    return f"Tablo_{index}"


def _write_workbook(tables: list[TableData], output: Path, stop: Event | None, *, streaming=None) -> int:
    import math
    from openpyxl.cell import WriteOnlyCell
    eligible=not any(t.merges for t in tables)
    if streaming is None:
        streaming=eligible and sum(len(t.rows)*len(t.rows[0]) for t in tables if t.rows)>=20000
    if streaming and not eligible:
        streaming=False
    wb=Workbook(write_only=streaming)
    if not streaming:wb.remove(wb.active)
    written = 0
    regular_alignment=Alignment(vertical="top",wrap_text=True)
    header_alignment=Alignment(wrap_text=True,vertical="center")
    header_font=Font(name="Aptos",size=10,bold=True,color="FFFFFF")
    header_fill=PatternFill("solid",fgColor="1A3550")
    masked_fill=PatternFill("solid",fgColor="FFF1C2")
    try:
        for tab in tables:
            _check_cancel(stop)
            if not tab.rows:
                continue
            width = len(tab.rows[0])
            if width > MAX_COLS or any(len(row)!=width for row in tab.rows):
                raise ConversionError("Invalid table column geometry")
            if len(tab.boundaries)==width+1:
                default_widths=[max(10,min(75,(b-a)/5.5)) for a,b in zip(tab.boundaries,tab.boundaries[1:])]
            else:
                sample=tab.rows[:100]
                default_widths=[max(10,min(75,max(len(line) for row in sample
                                for line in (str(row[c]).splitlines() or [""])))) for c in range(width)]
            if any(r//MAX_ROWS != r2//MAX_ROWS for r,c,r2,c2 in tab.merges):
                raise ConversionError("Merged cell crosses Excel worksheet row limit")
            sheet_parts=[]
            current_sheet = None
            for index, data in enumerate(tab.rows):
                if index % 200 == 0:
                    _check_cancel(stop)
                if index % MAX_ROWS == 0:
                    current_sheet = wb.create_sheet(_sheet_name(len(wb.sheetnames) + 1))
                    sheet_parts.append(current_sheet)
                    if streaming:
                        # Known shape from verified source rows; openpyxl's writer
                        # emits this dimension at first append, even in write-only mode.
                        count=min(MAX_ROWS,len(tab.rows)-index)
                        dimension=f"A1:{get_column_letter(len(data))}{count}"
                        current_sheet.calculate_dimension=lambda dim=dimension:dim
                        if count>1 and len(tab.header_rows)<=1:current_sheet.auto_filter.ref=dimension
                    current_sheet.freeze_panes = "A2"
                    current_sheet.sheet_view.showGridLines = False
                    for col, width in enumerate(default_widths, 1):
                        current_sheet.column_dimensions[get_column_letter(col)].width = width
                sheet_row = (index % MAX_ROWS) + 1
                if current_sheet is None:
                    raise ConversionError("Excel çalışma sayfası oluşturulamadı.")
                needed_lines = 1
                stream_row=[]
                for col, raw in enumerate(data, 1):
                    cell = WriteOnlyCell(current_sheet) if streaming else current_sheet.cell(sheet_row, col)
                    _set_cell(cell, raw, tab.locale_at(index))
                    if re.fullmatch(r"#{2,}", str(raw).strip()):
                        cell.fill = masked_fill
                    cell.alignment = regular_alignment
                    col_width = default_widths[col - 1] if col <= len(default_widths) else 24
                    lines = str(raw).split("\n")
                    lines_needed = sum(max(1, math.ceil(len(line) / max(8, col_width - 4)))
                                       for line in lines)
                    needed_lines = max(needed_lines, lines_needed)
                    if (index in tab.header_rows if tab.locale_ranges else sheet_row == 1):
                        cell.font = header_font
                        cell.fill = header_fill
                        cell.alignment = header_alignment
                    if streaming:stream_row.append(cell)
                # Excel maximum row height is 409.5pt; avoid hidden text by
                # accommodating typical wrapped cells and capping pathological ones.
                current_sheet.row_dimensions[sheet_row].height = min(405, max(
                    26 if sheet_row == 1 else 19, needed_lines * 15 + 7))
                if streaming:
                    current_sheet.append(stream_row)
                    # Row formatting has been emitted; release metadata as well.
                    current_sheet.row_dimensions.pop(sheet_row,None)
                written += 1
            for r,c,r2,c2 in tab.merges:
                if any(tab.rows[i][j] for i in range(r,r2+1) for j in range(c,c2+1) if (i,j)!=(r,c)):
                    raise ConversionError("Merged cell would discard existing data")
                sheet_parts[r//MAX_ROWS].merge_cells(start_row=r%MAX_ROWS+1,start_column=c+1,
                                                       end_row=r2%MAX_ROWS+1,end_column=c2+1)
            for part in sheet_parts:
                if not streaming and part.max_row>1 and not part.merged_cells.ranges and len(tab.header_rows)<=1:
                    part.auto_filter.ref=part.dimensions
        if not wb.worksheets:
            raise ConversionError("Excel'e aktarılabilecek tablo bulunamadı.")
        wb.save(output)
        return written
    finally:
        if streaming:
            for ws in wb.worksheets:
                writer=getattr(ws,"_writer",None)
                if writer is not None and isinstance(writer.out,(str,os.PathLike)) and os.path.exists(writer.out):
                    try:
                        if not ws.closed:ws.close()
                    finally:
                        writer.cleanup()
        wb.close()


def _verify_workbook(path: Path, expected_tables: int, tables=None, stop=None) -> int:
    if isinstance(path,Path):
        if not path.is_file() or path.stat().st_size <= 0:
            raise ConversionError("Excel dosyası oluşturulamadı.")
    else:
        path.flush()
        if path.seek(0,2)<=0:raise ConversionError("Excel output is empty.")
        path.seek(0)
    probe = load_workbook(path, read_only=True, data_only=False)
    try:
        if len(probe.sheetnames) < expected_tables:
            raise ConversionError("Excel doğrulaması başarısız: eksik sayfa.")
        if any(not probe[s].max_row for s in probe.sheetnames):
            raise ConversionError("Excel doğrulaması başarısız: boş tablo.")
        if tables is not None:
            try:
                verify_table_workbook(probe,path,tables,MAX_ROWS,lambda:_check_cancel(stop))
            except ValueError as exc:
                raise ConversionError(f"Excel readback validation failed: {exc}") from exc
        return probe.worksheets[0].max_column
    finally:
        probe.close()


def _publish_no_clobber(staging: Path, wanted: Path) -> Path:
    for num in range(1, 10000):
        target = wanted if num == 1 else wanted.with_name(f"{wanted.stem} ({num}){wanted.suffix}")
        try:
            os.link(staging, target)
            return target
        except FileExistsError:
            continue
        except OSError:
            # Windows rename does not replace an existing destination.
            if os.name == "nt" and not target.exists():
                try:
                    staging.rename(target)
                    return target
                except FileExistsError:
                    continue
            raise ConversionError("Excel hedef klasöre güvenli şekilde kaydedilemedi.")
    raise ConversionError("Uygun Excel dosya adı üretilemedi.")


def convert_pdf(
    source: str | Path,
    output: str | Path | None = None,
    *,
    progress: Progress | None = None,
    stop: Event | None = None,
    hybrid_candidate: list | None = None,
    hybrid_metrics: dict | None = None,
    max_bytes: int | None = None,
    max_pages: int | None = None,
    browser_ocr: bool = False,
    ocr_payload: dict | None = None,
    private_output_stream=None,
    private_row_stream=None,
) -> ConversionResult:
    input_path = Path(source).expanduser().resolve()
    if not input_path.is_file():
        raise ConversionError("Seçilen PDF dosyası bulunamadı.")
    if not (0 < input_path.stat().st_size) or (max_bytes is not None and input_path.stat().st_size > max_bytes):
        raise ConversionError("PDF input is empty or exceeds the configured memory budget.")
    with input_path.open("rb") as f:
        if b"%PDF-" not in f.read(1024):
            raise ConversionError("Dosya geçerli PDF başlığı içermiyor.")
    wanted = Path(output).expanduser().resolve() if output else input_path.with_suffix(".xlsx")
    wanted.parent.mkdir(parents=True, exist_ok=True)
    if wanted.suffix.lower() != ".xlsx":
        raise ConversionError("Hedef dosya .xlsx uzantılı olmalı.")
    if progress:
        progress(0, 1, "PDF inceleniyor")
    row_arena=None
    if private_row_stream is not None:
        from .disk_rows import RowArena
        row_arena=RowArena(private_row_stream)
    raw_tables: list[TableData] = []
    def retain(tables):
        for table in tables:
            if row_arena is not None:table.rows=row_arena.rows(table.rows)
            raw_tables.append(table)
    document_pages = []
    warnings: list[str] = []
    ocr_pages = 0
    scan_requests=[]
    ocr_payload=ocr_payload or {}
    used_ocr=set()
    watermark_pages = 0
    _check_cancel(stop)
    try:
        with pdfplumber.open(str(input_path)) as pdf:
            pages = len(pdf.pages)
            if pages == 0 or (max_pages is not None and pages > max_pages):
                raise ConversionError("PDF sayfa sayısı desteklenen aralığın dışında.")
            document_mode = is_document_layout(pdf)
            metrics=hybrid_metrics if hybrid_metrics is not None else {}
            metrics.update(verified_pages=0,fallback_pages=0,reasons={},candidate_state="none")
            if hybrid_candidate is not None:
                if document_mode:
                    metrics["candidate_state"]="document_layout"
                    hybrid_candidate=None
                elif not isinstance(hybrid_candidate,list) or len(hybrid_candidate)!=pages:
                    metrics["candidate_state"]="page_count_mismatch"
                    hybrid_candidate=None
                else:
                    metrics["candidate_state"]="checked"

            from .page_cache import PageCacheBudget
            cache_budget=PageCacheBudget(pdf)
            for pi, source_page in enumerate(pdf.pages):
                _check_cancel(stop)
                page=source_page
                try:
                    page, removed = clean_page(source_page)
                    if removed:
                        watermark_pages += 1
                    from .watermark_evidence import suspected_overlay_chars
                    if suspected_overlay_chars(page):
                        warnings.append(f'Sayfa {pi+1}: supheli egik acik renkli yazilar korundu; filigran olasiligini kontrol edin.')
                    if browser_ocr and page.images:
                        from .scan_validation import raster_coverage
                        visible_chars=sum(bool(c.get("text","").strip()) for c in page.chars)
                        coverage=raster_coverage(page)
                        if visible_chars and coverage>=0.20:
                            raise ConversionError(f"OCR: page {pi+1} has mixed raster and digital content; review required.")
                    if browser_ocr and not any(c.get("text","").strip() for c in page.chars) and page.images:
                        if document_mode:
                            raise ConversionError("OCR: mixed semantic forms are not supported; no workbook generated.")
                        key=str(pi+1)
                        if key not in ocr_payload:
                            scan_requests.append(pi+1)
                            continue
                        from .scan_validation import validated_scan_table
                        table=validated_scan_table(ocr_payload[key],pi+1,page.width,page.height)
                        retain([TableData(pi+1,table["rows"],"ocr/verified-grid",merges=table["merges"])])
                        used_ocr.add(key);ocr_pages+=1
                        continue
                    try:
                        results = _native_tables(page, pi + 1, precleaned=True) if page.chars else []
                    except Exception as exc:
                        results = []
                        warnings.append(f"Sayfa {pi + 1}: dijital tablo analizi başarısız ({type(exc).__name__}).")
                    if not results and len(page.chars) < 12 and not browser_ocr:
                        try:
                            words = _ocr_words(input_path, pi, stop=stop)
                            ocr_pages += 1
                            table = _ocr_table(words, pi + 1)
                            if table is not None:
                                results.append(table)
                        except ConversionCancelled:
                            raise
                        except ConversionError as exc:
                            warnings.append(f"Sayfa {pi + 1}: {exc}")
                    if not results:
                        warnings.append(f"Sayfa {pi + 1}: güvenilir tablo bulunamadı.")
                    if hybrid_candidate is not None:
                        try:
                            ok,reason=verify_page(results,hybrid_candidate[pi],page.height,removed)
                        except Exception:
                            ok,reason=False,"verification_error"
                        key="verified_pages" if ok else "fallback_pages"
                        metrics[key]+=1
                        metrics["reasons"][reason]=metrics["reasons"].get(reason,0)+1
                    blocks=_page_blocks(page,results,pi+1) if page.chars and not any(t.method.startswith("ocr/") for t in results) else results
                    if any(t.method=="document/text" for t in blocks):
                        warnings.append(f"Sayfa {pi+1}: tablo disindaki metinler ayni Excel sayfasinda korundu.")
                    retain(blocks)
                finally:
                    if page is not source_page:
                        page.close()
                    source_page.close()
                    cache_budget.release()
                if progress:
                    progress(pi + 1, pages + 1, f"Sayfa {pi + 1}/{pages} işlendi")
            metrics["parser_cache"]=cache_budget.metrics()
    except ConversionCancelled:
        raise
    except ConversionError:
        raise
    except Exception as exc:
        raise ConversionError(f"PDF okunamadı: {type(exc).__name__}: {exc}") from exc
    if scan_requests:
        if ocr_payload:raise ConversionError("OCR: missing scan pages; no workbook generated.")
        raise BrowserOCRRequired(scan_requests)
    if browser_ocr and used_ocr!=set(ocr_payload):
        raise ConversionError("OCR: unexpected scan page payload.")
    if browser_ocr and ocr_pages and warnings:
        raise ConversionError("OCR: one or more digital pages could not be verified; no workbook generated.")
    if watermark_pages:
        warnings.append(f"{watermark_pages} sayfada kanitli filigran karakterleri ayristirildi.")
    if metrics["fallback_pages"]:
        warnings.append(f"Koordinat motoru {metrics['fallback_pages']} sayfada bağımsız hücre doğrulamasını geçemedi; mevcut Python çıktısı korundu. Bu sayfalardaki farklılıkların kaynağı ayrıca incelenmelidir.")
    masked_amount_cells = sum(
        bool(re.fullmatch(r"#{2,}",str(value).strip()))
        for tab in raw_tables for record in tab.rows
        for value in record
    )
    if masked_amount_cells:
        warnings.append(
            f"Kaynak PDF'de {masked_amount_cells} tutar hücresi okunabilir sayı yerine "
            "###### içeriyor; bu hücreler Excel'de sarı işaretlendi."
        )
    tables = _join_continuations(raw_tables,row_arena)
    logical_table_count=sum(not t.method.startswith("document/") for t in tables)
    if tables:tables=[_pack_single_sheet(tables,row_arena)]
    if not tables and not document_pages:
        raise ConversionError("PDF içinde güvenilir şekilde çıkarılabilen tablo bulunamadı. " +
                              (" ".join(warnings[:2]) if warnings else ""))
    _check_cancel(stop)
    # Browser private output route: XLSX is written and read back on disk.
    # Native output path and atomic publication remain unchanged.
    if private_output_stream is not None:
        target=private_output_stream
        target.seek(0);target.truncate(0)
        try:
            if progress:
                progress(pages, pages + 1, "Excel oluşturuluyor ve doğrulanıyor")
            row_count = (write_document_workbook(document_pages, target, stop)
                         if document_pages else _write_workbook(tables, target, stop))
            _check_cancel(stop)
            metrics["output_columns"]=_verify_workbook(target, 1 if document_pages else len(tables), None if document_pages else tables, stop)
            _check_cancel(stop)
            target.flush()
        except BaseException:
            target.seek(0);target.truncate(0);target.flush()
            raise
        if progress:
            progress(pages + 1, pages + 1, "Tamamlandı")
        if document_pages:
            warnings.append("Belge düzeni: metinler sayfa sırasıyla, çizgili tablolar ayrı Excel sayfalarında aktarıldı. QR ve görseller Excel'e aktarılmaz.")
        return ConversionResult(wanted, pages, logical_table_count, row_count, ocr_pages, warnings, watermark_pages)
    staging: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(prefix=".tablova-", suffix=".xlsx",
                                         dir=str(wanted.parent), delete=False) as temp:
            staging = Path(temp.name)
        if progress:
            progress(pages, pages + 1, "Excel oluşturuluyor ve doğrulanıyor")
        row_count = (write_document_workbook(document_pages, staging, stop)
                     if document_pages else _write_workbook(tables, staging, stop))
        _check_cancel(stop)
        metrics["output_columns"]=_verify_workbook(staging, 1 if document_pages else len(tables), None if document_pages else tables, stop)
        _check_cancel(stop)
        final = _publish_no_clobber(staging, wanted)
        if progress:
            progress(pages + 1, pages + 1, "Tamamlandı")
        if document_pages:
            warnings.append("Belge düzeni: metinler sayfa sırasıyla, çizgili tablolar ayrı Excel sayfalarında aktarıldı. QR ve görseller Excel'e aktarılmaz.")
        return ConversionResult(final, pages, logical_table_count, row_count, ocr_pages, warnings, watermark_pages)
    finally:
        if staging is not None:
            staging.unlink(missing_ok=True)
