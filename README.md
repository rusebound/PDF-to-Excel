# PDF to Excel — Açık PDF Dönüştürücü

**Yayıncı: Demirhan ÖZDEMİR**

**PDF'den Excel'e, doğrudan tarayıcınızda.**

PDF tablolarını düzenlenebilir Excel çalışma kitaplarına dönüştürmek için geliştirilmiş, Türkçe ve çevrimdışı çalışan tarayıcı eklentisi. Uzun raporları, çizelgeleri ve çok sayfalı dijital tabloları elle kopyalamak yerine Excel'e aktarın.

[**⬇ PDF to Excel — Eklentiyi indir (ZIP)**](https://github.com/rusebound/PDF-to-Excel/releases/latest/download/PDF-to-Excel.zip)

## Öne çıkan özellikler

- **Tek dönüştürme motoru:** Sade Türkçe arayüz ve doğrudan XLSX çıktısı.
- **Gelişmiş tablo analizi:** Metin, çizgi ve sayfa geometrisi üzerinden satır ve sütun algılama.
- **Çok sayfalı tablolar:** Devam eden tabloları tanıma ve birleştirme.
- **Birleşik hücreler:** Hücre geometrisini ve metni mümkün olduğunca koruma.
- **Otomatik Excel düzeni:** Sütun genişliği, satır yüksekliği ve gerektiğinde yazı boyutu ayarlama.
- **Yerel işlem:** Dosyaları bir dönüştürme sunucusuna yüklemek gerekmez.
- **Bağımsız eklenti:** Dönüştürmek için Python veya Microsoft Excel kurulumu gerekmez.

## Kurulum — adım adım

1. [PDF-to-Excel.zip](https://github.com/rusebound/PDF-to-Excel/releases/latest/download/PDF-to-Excel.zip) dosyasını indirin.
2. ZIP dosyasına sağ tıklayıp **Tümünü ayıkla** seçeneğiyle arşivi çıkarın.
3. Tarayıcınızın adres çubuğuna aşağıdaki uygun adresi yazıp Enter tuşuna basın.

   | Tarayıcı | Eklenti yönetim adresi |
   | --- | --- |
   | Google Chrome | `chrome://extensions` |
   | Microsoft Edge | `edge://extensions` |
   | Brave | `brave://extensions` |
   | Opera | `opera://extensions` |
   | Vivaldi | `vivaldi://extensions` |

4. **Geliştirici modu** seçeneğini etkinleştirin.
5. **Paketlenmemiş öğe yükle** düğmesine basın.
6. Ayıkladığınız arşivdeki, içinde `manifest.json` bulunan **chromium** klasörünü seçin. ZIP dosyasının kendisini seçmeyin.
7. **Açık PDF Dönüştürücü** eklentisinin etkin olduğunu kontrol edin ve isterseniz araç çubuğuna sabitleyin.

Bu dağıtım Chromium tabanlı tarayıcılar için paketlenmemiş eklentidir; Chrome Web Mağazası kurulumu değildir. Tarayıcı uyumluluğu ve kurumsal cihaz politikaları farklılık gösterebilir.

## Nasıl kullanılır?

1. Tarayıcı araç çubuğundaki eklenti simgesine tıklayın.
2. **Dönüştür** düğmesine basarak dönüştürme ekranını açın.
3. Ekrandaki **Dönüştür** düğmesine basın ve PDF dosyanızı seçin.
4. Oluşturulan XLSX dosyasını kaydedin ve Excel veya uyumlu bir uygulamada açın.

Kurulum klasörünü silmeyin. Güncelleme için yeni paketi ayrı bir klasöre çıkarıp eklentiyi yükleyebilirsiniz. Önceki kurulumu yeni sürümün çalıştığını doğrulamadan silmeyin.

## Gizlilik ve doğruluk

Belgeler yerel olarak işlenir. Yayımlanan eklenti paketinde geliştirici test belgeleri, kişisel veri örnekleri ve test çıktıları bulunmaz.

Dijital, seçilebilir metin içeren PDF tabloları hedeflenir. Taranmış belgeler için OCR henüz tamamlanmamıştır. Karmaşık tablolar, bozuk metin katmanları ve Excel biçim sınırları sonucu etkileyebilir. Her PDF'de kayıpsız dönüşüm veya birebir görsel eşleşme garanti edilmez. Önemli hücreleri kaynak belgeyle karşılaştırın.

## Teknoloji ve lisanslar

Manifest V3, JavaScript, PDF.js ve yerel XLSX üretim bileşenleri. Üçüncü taraf lisansları [THIRD_PARTY_NOTICES.txt](chromium/THIRD_PARTY_NOTICES.txt) ve [vendor](chromium/vendor/) altında korunmuştur. [Eklenti dosyaları](chromium/) · [Sürümler](https://github.com/rusebound/PDF-to-Excel/releases).

## Önceki projeler

Önceki Tablova masaüstü ve web çalışmaları korunmuştur. [Web uygulaması](https://rusebound.github.io/PDF-to-Excel/) · [Masaüstü sürümü](https://github.com/rusebound/PDF-to-Excel/releases/tag/v1.1.0) · [Önceki proje açıklaması](https://github.com/rusebound/PDF-to-Excel/blob/6102f04802887fd24f881ee7882ab570045c9748/README.md).

**Açık PDF Dönüştürücü — Güçlü tablo analizi, kolay kullanım, yerel işlem.**
