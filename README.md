# Açık PDF Dönüştürücü — PDF to Excel

**PDF tablolarını düzenlenebilir Excel dosyalarına dönüştüren, Türkçe ve çevrimdışı çalışan tarayıcı eklentisi.**

PDF dosyalarını tek tek kopyalamak yerine, tek bir dönüştürme motoruyla tabloları Excel'e aktarın. Özellikle uzun raporlar, çizelgeler ve çok sayfalı dijital belgeler için geliştirilmiştir.

**Sürüm:** 0.2.9.5 · **Çıktı:** XLSX · **Dil:** Türkçe · **Platform:** Chromium tabanlı tarayıcılar

## İndir ve kur

1. Bu depodaki [chromium](chromium/) klasörünü edinmek için **Code → Download ZIP** seçeneğini kullanın ve arşivi çıkarın.
2. Tarayıcınızın adres çubuğuna `chrome://extensions`, `edge://extensions` veya `brave://extensions` yazın.
3. **Geliştirici modu** seçeneğini açın.
4. **Paketlenmemiş öğe yükle** seçeneğiyle, içinde `manifest.json` bulunan `chromium` klasörünü seçin.
5. Eklenti simgesine tıklayın, **Dönüştür** düğmesine basın ve PDF dosyanızı seçin.

Chrome Web Mağazası kurulumu değildir. Kurumsal cihazlarda tarayıcı ve bilgi güvenliği politikalarına uyun.

## Öne çıkan özellikler

- **Tek düğmeyle dönüşüm:** Sade Türkçe arayüz, doğrudan XLSX çıktısı.
- **Gelişmiş tablo analizi:** PDF metni, çizgileri ve geometrisinden satır ve sütunları belirlemeye yönelik motor.
- **Çok sayfalı tablolar:** Devam eden tabloları tanıma ve birleştirme.
- **Birleşik hücre desteği:** Hücre geometrisini ve metni mümkün olduğunca koruma.
- **Otomatik Excel düzeni:** İçeriğe göre sütun genişliği, satır yüksekliği ve gerektiğinde yazı boyutu ayarlama.
- **Türkçe karakterler:** Türkçe metinlerle çalışmaya uygun arayüz ve çıktı.
- **Yerel işlem:** Dönüşüm tarayıcıda gerçekleştirilir; belgeyi bir dönüştürme sunucusuna yüklemek gerekmez.
- **Bağımsız eklenti:** Dönüştürmek için Python veya Excel kurulumu gerekmez.

## Gizlilik

Belgelerinizin işlenmesi yereldir. Dönüşüm için dosyaları harici sunucuya göndermek gerekmez. Bu sürümün yayımlanan eklenti klasöründe geliştirici test belgeleri, örnek kişisel veriler ve test çıktıları yer almaz.

## Bilinmesi gerekenler

Dijital, seçilebilir metin içeren PDF tabloları hedeflenir. Taranmış belgeler için OCR desteği henüz tamamlanmamıştır. Çok karmaşık tablolar, bozuk PDF metin katmanları ve Excel'in biçim sınırları sonucu etkileyebilir. Her belgede kayıpsız dönüşüm veya piksel düzeyinde birebir görünüm garanti edilmez. Önemli tutarları ve hücreleri kaynak belgeyle karşılaştırın.

## Teknoloji ve lisanslar

Manifest V3, JavaScript, PDF.js ve yerel XLSX üretim bileşenleri. Üçüncü taraf lisansları [THIRD_PARTY_NOTICES.txt](chromium/THIRD_PARTY_NOTICES.txt) ve [vendor](chromium/vendor/) altında korunmuştur.

## Önceki sürümler

Önceki Tablova masaüstü ve web çalışmaları depoda korunmaktadır. [Web uygulaması](https://rusebound.github.io/PDF-to-Excel/) · [Önceki masaüstü sürümü](https://github.com/rusebound/PDF-to-Excel/releases/tag/v1.1.0) · [Önceki proje açıklaması](https://github.com/rusebound/PDF-to-Excel/blob/6102f04802887fd24f881ee7882ab570045c9748/README.md).

**Açık PDF Dönüştürücü — PDF'den Excel'e, doğrudan tarayıcınızda.**