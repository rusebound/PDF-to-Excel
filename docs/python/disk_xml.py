"""Disk-backed worksheet XML for pinned openpyxl 3.1.5.
One private seekable scratch stream, extent lists per worksheet.
Context-scoped writer hooks; no native filesystem or global temp path changes.
"""
import io
from contextlib import contextmanager
from openpyxl import __version__
from openpyxl.worksheet import _write_only, _writer
from openpyxl.writer import excel
from openpyxl.drawing.spreadsheet_drawing import SpreadsheetDrawing

class ExtentRaw(io.RawIOBase):
    def __init__(self,arena):
        super().__init__();self.arena=arena;self.extents=[]
    def writable(self):return True
    def write(self,data):
        self._checkClosed()
        data=memoryview(data).cast("B")
        if not data:return 0
        at=self.arena.seek(0,2)
        n=self.arena.write(data)
        if n!=len(data):raise OSError("Incomplete worksheet XML scratch write")
        if self.extents and self.extents[-1][0]+self.extents[-1][1]==at:
            start,size=self.extents[-1];self.extents[-1]=(start,size+n)
        else:self.extents.append((at,n))
        return n
    def copy_into(self,target):
        for start,n in self.extents:
            self.arena.seek(start)
            while n:
                data=self.arena.read(min(n,1024*1024))
                if not data:raise OSError("Incomplete worksheet XML scratch read")
                if target.write(data)!=len(data):raise OSError("Incomplete archive member write")
                n-=len(data)

@contextmanager
def disk_worksheet_xml(arena):
    if arena is None:
        yield
        return
    if __version__!="3.1.5":raise RuntimeError("Unverified openpyxl XML writer version")
    arena.seek(0);arena.truncate(0)
    previous_factory=_write_only.WorksheetWriter
    previous_writer=excel.ExcelWriter.write_worksheet
    active=[]
    class ScratchWriter(_writer.WorksheetWriter):
        def __init__(self,ws):
            self.raw=ExtentRaw(arena)
            self.buffer=io.BufferedWriter(self.raw,65536)
            active.append(self)
            super().__init__(ws,out=self.buffer)
        def copy_into(self,target):
            self.buffer.flush()
            self.raw.copy_into(target)
        def cleanup(self):
            if not self.buffer.closed:self.buffer.close()
    def write_worksheet(self,ws):
        ws._drawing=SpreadsheetDrawing()
        ws._drawing.charts=ws._charts
        ws._drawing.images=ws._images
        if self.workbook.write_only:
            if not ws.closed:ws.close()
            writer=ws._writer
            if not isinstance(writer,ScratchWriter):raise RuntimeError("Unexpected worksheet writer")
        else:
            writer=ScratchWriter(ws);writer.write()
        ws._rels=writer._rels
        with self._archive.open(ws.path[1:],"w",force_zip64=True) as member:
            writer.copy_into(member)
        self.manifest.append(ws)
        writer.cleanup()
    _write_only.WorksheetWriter=ScratchWriter
    excel.ExcelWriter.write_worksheet=write_worksheet
    try:
        yield
        arena.flush()
    finally:
        _write_only.WorksheetWriter=previous_factory
        excel.ExcelWriter.write_worksheet=previous_writer
        for writer in active:
            if not writer.buffer.closed:
                try:writer.close()
                finally:writer.cleanup()
