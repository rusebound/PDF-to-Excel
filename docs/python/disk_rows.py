"""Append-only private row storage. One decoded block cached per arena.
Only source-derived string lists are stored; no pickle or executable objects.
"""
from bisect import bisect_right
from collections import OrderedDict
from collections.abc import Sequence
from itertools import islice
import json,hashlib

class RowArena:
    CACHE_BYTES=1024*1024
    CACHE_BLOCKS=8
    def __init__(self,stream):
        self.stream=stream;self.cached=OrderedDict();self.cache_bytes=0;self.end=0;self.bytes_written=0;self.bytes_read=0
        stream.seek(0);stream.truncate(0)
    def rows(self,source=()):
        out=DiskRows(self);out.extend(source);return out
    def put(self,rows):
        data=json.dumps(rows,ensure_ascii=True,separators=(",",":")).encode("ascii")
        at=self.end
        if self.stream.tell()!=at:self.stream.seek(at)
        if self.stream.write(data)!=len(data):raise OSError("Short row storage write")
        self.end+=len(data);self.bytes_written+=len(data)
        return (at,len(data),hashlib.sha256(data).digest())
    def get(self,ref):
        if ref in self.cached:
            self.cached.move_to_end(ref)
            return self.cached[ref]
        at,n,digest=ref
        self.stream.seek(at);data=self.stream.read(n);self.bytes_read+=len(data)
        if len(data)!=n or hashlib.sha256(data).digest()!=digest:raise OSError("Row storage integrity mismatch")
        rows=json.loads(data)
        if n<=self.CACHE_BYTES:
            while self.cached and (len(self.cached)>=self.CACHE_BLOCKS or self.cache_bytes+n>self.CACHE_BYTES):
                old,_=self.cached.popitem(last=False);self.cache_bytes-=old[1]
            self.cached[ref]=rows;self.cache_bytes+=n
        return rows

class DiskRows(Sequence):
    BLOCK=32
    def __init__(self,arena):
        self.arena=arena;self.refs=[];self.starts=[];self.count=0
    def __len__(self):return self.count
    def _append_span(self,ref,first,count):
        if count:
            self.starts.append(self.count);self.refs.append((ref,first,count));self.count+=count
    def extend_from(self,source,start=0,stop=None):
        if not isinstance(source,DiskRows) or source.arena is not self.arena:
            self.extend(islice(source,start,stop));return
        end=len(source) if stop is None else min(stop,len(source))
        if not 0<=start<=end:raise ValueError("Invalid row range")
        if start==end:return
        i=bisect_right(source.starts,start)-1
        spans=[]
        while i<len(source.refs) and source.starts[i]<end:
            ref,first,count=source.refs[i]
            lo=max(0,start-source.starts[i]);hi=min(count,end-source.starts[i])
            spans.append((ref,first+lo,hi-lo));i+=1
        for span in spans:self._append_span(*span)
    def extend(self,source):
        if isinstance(source,DiskRows) and source.arena is self.arena:
            self.extend_from(source);return
        it=iter(source)
        while batch:=list(islice(it,self.BLOCK)):
            if any(not isinstance(row,(list,tuple)) or any(type(v) is not str for v in row) for row in batch):
                raise TypeError("Invalid source row")
            ref=self.arena.put(batch)
            self._append_span(ref,0,len(batch))
    def __getitem__(self,index):
        if isinstance(index,slice):return [self[i] for i in range(*index.indices(self.count))]
        if index<0:index+=self.count
        if not 0<=index<self.count:raise IndexError(index)
        block=bisect_right(self.starts,index)-1
        ref,first,_=self.refs[block]
        return list(self.arena.get(ref)[first+index-self.starts[block]])
    def __iter__(self):
        for ref,first,count in self.refs:
            rows=self.arena.get(ref)
            for i in range(first,first+count):yield list(rows[i])
