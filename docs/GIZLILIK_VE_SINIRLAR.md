# Gizlilik, kurumsal kullanım ve teknik sınırlar

**Uygulama:** Tablova — PDF’den Excel’e (GitHub Pages web sürümü)
**Yayıncı:** Demirhan Özdemir
**Dil:** Türkçe

## Belge güvenliği

- Kullanıcının seçtiği PDF, tarayıcının dosya seçme arayüzü üzerinden yerel olarak okunur. Dönüşüm tarayıcı içindeki bir **Web Worker + Pyodide (Python/WebAssembly)** çalışma ortamında gerçekleştirilir.
- `pdfplumber 0.11.10`, `pdfminer.six 20260107+tablova.1 (yerel güvenlik yaması)` ve `openpyxl 3.1.5` portable sürümün kendi Python motoruyla birlikte tarayıcıda çalışır.
- Uygulama kodunda belge yükleyen sunucu API'si, hesap gereksinimi, telemetri veya belge saklama hizmeti bulunmaz. XLSX çıktı yerel indirme ya da kullanıcının açıkça izin verdiği klasöre yazma ile oluşturulur.
- Python, WebAssembly, motor ve üçüncü taraf paket dosyaları GitHub Pages'in **aynı kaynağından (same-origin)** indirilen statik dosyalardır. Bu, kullanıcının belgeyi GitHub'a yüklediği anlamına gelmez.

## Bilinmesi gerekenler

- GitHub Pages ve kurumsal ağ/proxy, siteye yapılan statik GET istekleri ile bağlantı meta verilerini kaydedebilir.
- Tarayıcı, işletim sistemi ve kurumsal DLP/EDR yazılımları yerel dosya etkinliğini kaydedebilir. Bellekten diske geçici yazma yapılmayacağı garanti edilemez.
- JavaScript, WebAssembly ve dosya indirmeye kurum politikası izin vermiyorsa web sürümü çalışmayabilir. Kısıtlamaları aşmaya yönelik bir mekanizma yoktur.
- Çalışma ortamı ilk yüklemede yaklaşık onlarca MB statik dosya indirir; belge dışarı çıkmaz.
- Dönüştürme RAM/CPU tüketir; sayfa sayısı için yapay sınır yoktur fakat sınırsız bellek yoktur. Excel çalışma sayfası başına en fazla 1.048.576 satır ve 16.384 sütun destekler.

## Tek Excel çalışma sayfası

Her PDF, tek bir Excel çalışma sayfasına aktarılır. Bağımsız tablolar ve tablo dışındaki seçilebilir metinler sayfa sırasıyla korunur; tablolar boş satırlarla ayrılır. Kanıtlanmış devam tablolarının yinelenen başlıkları birleştirilir. Excel satır veya sütun sınırı aşılırsa dosya üretilmez. Belirsiz sayısal biçimler metin olarak korunabilir. QR, fotoğraf ve logo gibi görsel nesneler aktarılmaz. Taranmış belgelerde OCR önizleme sınırları geçerlidir.

## Dönüşüm doğruluğu

Her PDF için kayıpsız dönüşüm garanti edilmez. Çıktıyı kaynak belgeyle karşılaştırın.

### Taranmış PDF / OCR sınırı

Web sürümü yerel Tesseract.js kullanarak desteklenen Türkçe ve İngilizce taranmış tabloları işler. Karmaşık, eski, lekeli ve çizgisiz belgeler güvenilir biçimde çözülemeyebilir. Çıktıları kaynak belgeyle kontrol edin. Bağımsız OCR modelleri deneysel olup üretim akışında etkin değildir.

OPFS desteklenen klasör ve toplu dönüşüm yollarında geçici satır, XML, XLSX ve ZIP dosyaları oluşturulabilir. İşlem sonrası temizleme mekanizması vardır; tarayıcı veya işletim sistemi çökmesi ve kota sorunları için mutlak temizleme garantisi verilmez.

Bu geliştirilmiş önizleme sürümü bağımsız güvenlik denetiminden geçmemiştir. Pdfminer.six için yerel güvenlik yamaları uygulanmıştır; bunlar resmi upstream güvenlik onayı değildir. Kurumsal ve hassas belgeler için kurumunuzun bilgi güvenliği onayı gereklidir.

## Üçüncü taraf ve kaynak kodu

Dağıtılan kütüphaneler ve lisans bilgileri için [üçüncü taraf bildirimi](UCUNCU_TARAF_BAGIMLILIKLAR.md) belgesine bakın. Web uygulamasının kaynakları [web-src](../web-src/) içindedir; Python motorunun kaynakları webde statik olarak erişilebilir olduğundan kapalı kaynak/sır niteliğinde kabul edilmemelidir.

**Kurumsal veya kişisel hassas belgeler:** Kurum bilgi güvenliği politikasının açık onayı olmadan işlem yapılmamalıdır.

## Sade Excel çıktısı (11.7)

Excel hücrelerine dekoratif biçimlendirme, renk, filtre veya sabitlenmiş başlık eklenmez. Kaynak başlıkları ve hücre geometrisi korunur; yalnızca kanıtlanmış tekrarlar ayıklanır. Tarihler için gerekli tarih biçimi uygulanır. Okunamayan tutarlar kaynak metin olarak korunur ve uyarıyla bildirilir.
