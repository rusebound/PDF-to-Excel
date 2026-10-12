# Tablova Web kaynak kodu — Portable Python/WebAssembly

Bu klasör GitHub Pages üzerinde `docs/` altında yayımlanan web sürümünün JavaScript kaynak kodunu içerir.

**Asıl dönüştürme motoru:** `web-src/portable-client.js` → `docs/portable-worker.js` → `docs/python/engine.py`. Python tablo motoru portable Tablova kaynak kodundan alınmıştır. Kullanılan `pdfplumber 0.11.10`, `pdfminer.six 20260107`, `openpyxl 3.1.5` sürümleri masaüstüyle aynıdır.

`docs/pyodide`, `docs/wheels` ve `docs/python` statik dosyaları aynı GitHub Pages alan adından indirilir; kullanıcı PDF dosyası yüklenmez. `web-src/excel.js` içinde bulunan eski JavaScript çıkarım kodu aktif birincil motor değildir.

Geliştirme bilgisayarında Node.js 22+:

```powershell
npm ci
node rebuild.mjs
npm audit
```

**Not:** Yalnızca JavaScript derlemek, Python/WebAssembly veya wheel sürümlerini güncellemez.


[Gizlilik](../docs/GIZLILIK_VE_SINIRLAR.md)
