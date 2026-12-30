"""Bound PDFMiner object lifetime at completed page boundaries.

The document xrefs and PDF resource manager remain intact. Objects can be
resolved again from the original read-only source. No PDF bytes are changed.
"""
import gc
from pdfminer import __version__

class PageCacheBudget:
    def __init__(self,pdf,limit=1024):
        self.doc=pdf.doc;self.fonts=pdf.rsrcmgr
        self.limit=limit;self.flushes=0
        self.peak_objects=0;self.peak_parsed=0;self.peak_fonts=0
        self.enabled=__version__=="20260107+tablova.1" and all(isinstance(v,dict) for v in (getattr(self.doc,"_cached_objs",None),getattr(self.doc,"_parsed_objs",None),getattr(self.fonts,"_cached_fonts",None)))
    def release(self):
        if not self.enabled:return
        objs=self.doc._cached_objs;parsed=self.doc._parsed_objs;fonts=self.fonts._cached_fonts
        self.peak_objects=max(self.peak_objects,len(objs));self.peak_parsed=max(self.peak_parsed,len(parsed));self.peak_fonts=max(self.peak_fonts,len(fonts))
        if len(objs)>self.limit or len(parsed)>64 or len(fonts)>256:
            # End of a page only: do not invalidate an active interpreter or
            # mutate the resource dictionary/stream objects themselves.
            objs.clear();parsed.clear()
            if len(fonts)>256:fonts.clear()
            self.flushes+=1
            if self.flushes%4==0:gc.collect()
    def metrics(self):
        return {"enabled":self.enabled,"object_limit":self.limit,"flushes":self.flushes,"peak_objects_at_boundary":self.peak_objects,"peak_parsed_at_boundary":self.peak_parsed,"peak_fonts_at_boundary":self.peak_fonts}
