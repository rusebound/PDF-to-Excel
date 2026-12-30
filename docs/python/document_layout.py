"""Loss-aware editable export for short PDF documents with mixed layouts.

No OCR, cloud calls, images, hidden heuristic replacements or business-specific
name/identity parsing. Full extracted text lines are authoritative.
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Sequence

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from .semantic_fields import Field, extract_fields
from .semantic_tables import append_structured_sheet
from .table_geometry import find_ruled_tables, clean_page
from .borderless import find_borderless_tables,covers_page


@dataclass
class DocumentPage:
    number: int
    lines: list[tuple[float, float, str]]
    tables: list[list[list[str]]]
    fields: list[Field]
    merges: list[tuple] | None = None


def _ruled_tables(page):
    return [
        t for t in page.find_tables(table_settings={
            "vertical_strategy": "lines", "horizontal_strategy": "lines"
        })
        if len(t.rows) >= 1 and len(t.columns) >= 1
    ]


def is_document_layout(pdf) -> bool:
    """Route short official forms and mixed tabular documents, not bulk tables."""
    if not (1 <= len(pdf.pages) <= 3):
        return False
    for source in pdf.pages:
        page, _ = clean_page(source)
        try:
            words = page.extract_words()
            if len(words) < 5:
                continue
            tables = _ruled_tables(page)
            if not tables:
                if covers_page(page,find_borderless_tables(page)):
                    continue
                return True
            if len(tables)>1:
                return True
            inside = 0
            for w in words:
                x = (w["x0"] + w["x1"]) / 2
                y = (w["top"] + w["bottom"]) / 2
                if any(t.bbox[0] <= x <= t.bbox[2]
                       and t.bbox[1] <= y <= t.bbox[3] for t in tables):
                    inside += 1
            if inside / len(words) < 0.84:
                return True
        finally:
            if page is not source:
                page.flush_cache()
    return False


def collect_document_page(page, number: int, *, precleaned=False) -> DocumentPage:
    lines = []
    for line in page.extract_text_lines():
        text = str(line.get("text") or "").replace("\x00", "").strip()
        if not text:
            continue
        # Preserve original text and line order; do not infer IDs, dates or
        # numeric values because leading zeros and separators are significant.
        while text:
            part, text = text[:32000], text[32000:]
            lines.append((round(float(line["top"]), 2),
                          round(float(line["x0"]), 2), part))
    grids, _ = find_ruled_tables(page,precleaned=precleaned)
    grids += find_borderless_tables(page,[g.bbox for g in grids])
    grids.sort(key=lambda g:(g.bbox[1],g.bbox[0]))
    return DocumentPage(number, lines, [g.rows for g in grids],
                        extract_fields(page, lines, excluded_regions=[g.bbox for g in grids]),
                        [g.merges for g in grids])



def _title(sheet, columns: Sequence[str]):
    sheet.append(list(columns))
    for cell in sheet[1]:
        cell.fill = PatternFill("solid", fgColor="153550")
        cell.font = Font(name="Aptos", bold=True, color="FFFFFF", size=10)
        cell.alignment = Alignment(vertical="center", wrap_text=True)
    sheet.row_dimensions[1].height = 29
    sheet.freeze_panes = "A2"
    sheet.sheet_view.showGridLines = False


def _text(cell, value):
    # Explicitly store as string, including content starting with "=".
    cell.value = str(value)
    cell.data_type = "s"
    cell.alignment = Alignment(vertical="top", wrap_text=True)


def write_document_workbook(pages: list[DocumentPage], target, stop=None) -> int:
    wb = Workbook()
    wb.remove(wb.active)
    total = 0
    for p in pages:
        if stop is not None and stop.is_set():
            raise RuntimeError("Dönüştürme kullanıcı tarafından iptal edildi.")
        sh = wb.create_sheet(f"Belge_{p.number}")
        _title(sh, ("Satır", "Dikey konum", "Yatay konum", "Belgedeki metin"))
        for col, width in (("A", 9), ("B", 15), ("C", 15), ("D", 105)):
            sh.column_dimensions[col].width = width
        if not p.lines:
            raise ValueError(f"Sayfa {p.number} için seçilebilir metin bulunamadı.")
        for i, (top, x0, text) in enumerate(p.lines, 2):
            sh.cell(i, 1, i-1)
            sh.cell(i, 2, top)
            sh.cell(i, 3, x0)
            _text(sh.cell(i, 4), text)
            sh.row_dimensions[i].height = min(105, max(18, math.ceil(len(text)/115)*16+4))
            total += 1
        sh.auto_filter.ref = sh.dimensions
        # Field extraction supplements, rather than replaces, the lossless
        # page text. Every field also carries its position and confidence.
        if p.fields:
            fields = wb.create_sheet(f"Alanlar_{p.number}")
            _title(fields, ("Alan / başlık", "Değer", "Güven", "PDF dikey konum",
                            "PDF yatay konum", "Çıkarım yöntemi"))
            for col, width in (("A", 42), ("B", 66), ("C", 14),
                               ("D", 19), ("E", 19), ("F", 23)):
                fields.column_dimensions[col].width = width
            for i, item in enumerate(p.fields, 2):
                _text(fields.cell(i, 1), item.label)
                _text(fields.cell(i, 2), item.value)
                _text(fields.cell(i, 3), item.confidence)
                fields.cell(i, 4, item.top)
                fields.cell(i, 5, item.left)
                _text(fields.cell(i, 6), item.method)
                fields.row_dimensions[i].height = 32
            fields.auto_filter.ref = fields.dimensions
        # Actual ruled tables are provided on their own editable worksheets.
        for ti, rows in enumerate(p.tables):
            if len(wb.worksheets) >= 100:
                raise ValueError("Belgede desteklenenden fazla bağımsız tablo var.")
            t = wb.create_sheet(f"Tablo_{len([s for s in wb if s.title.startswith('Tablo_')])+1}")
            width = max(map(len, rows))
            _title(t, [f"Sütun {i}" for i in range(1, width+1)])
            for c in range(1, width+1):
                t.column_dimensions[get_column_letter(c)].width = 27
            for ri, row in enumerate(rows, 2):
                for ci, value in enumerate(row, 1):
                    _text(t.cell(ri,ci),value)
            for r,c,r2,c2 in (p.merges[ti] if p.merges else ()):
                if any(rows[i][j] for i in range(r,r2+1) for j in range(c,c2+1) if (i,j)!=(r,c)):
                    raise ValueError("Merged cell would discard existing data")
                t.merge_cells(start_row=r+2,start_column=c+1,end_row=r2+2,end_column=c2+1)
            t.freeze_panes = "A2"
            if not t.merged_cells.ranges:
                t.auto_filter.ref = t.dimensions
            append_structured_sheet(wb, rows, len([s for s in wb if s.title.startswith("Veriler_")]) + 1)
    if total == 0:
        raise ValueError("Excel'e aktarılacak metin bulunamadı.")
    wb.save(target)
    return total
