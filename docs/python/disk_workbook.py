"""Seekable, bounded-buffer wrapper for a private browser sync file handle."""
import io,os
CHUNK=1024*1024
class DiskRaw(io.RawIOBase):
    def __init__(self, bridge, encode=lambda b:b, decode=bytes):
        super().__init__()
        self.bridge=bridge;self.encode=encode;self.decode=decode;self.pos=0
    def readable(self):return True
    def writable(self):return True
    def seekable(self):return True
    def tell(self):self._checkClosed();return self.pos
    def seek(self,offset,whence=os.SEEK_SET):
        self._checkClosed()
        if whence==os.SEEK_CUR:offset+=self.pos
        elif whence==os.SEEK_END:offset+=int(self.bridge.size())
        elif whence!=os.SEEK_SET:raise ValueError("invalid whence")
        if offset<0:raise ValueError("negative offset")
        self.pos=offset;return offset
    def readinto(self,b):
        self._checkClosed()
        data=self.decode(self.bridge.readAt(self.pos,min(len(b),CHUNK)))
        if len(data)>min(len(b),CHUNK):raise OSError("oversize disk read")
        b[:len(data)]=data
        self.pos+=len(data);return len(data)
    def write(self,b):
        self._checkClosed()
        view=memoryview(b).cast("B");count=0
        while count<len(view):
            data=bytes(view[count:count+CHUNK])
            written=int(self.bridge.writeAt(self.pos,self.encode(data)))
            if written!=len(data):raise OSError("short disk write")
            self.pos+=written;count+=written
        return count
    def truncate(self,size=None):
        self._checkClosed()
        if size is None:size=self.pos
        self.bridge.truncate(size);return size
    def flush(self):
        if not self.closed:self.bridge.flush()
def open_disk_workbook(bridge,encode=lambda b:b,decode=bytes):
    return io.BufferedRandom(DiskRaw(bridge,encode,decode),buffer_size=65536)
