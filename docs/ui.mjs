// Presentation only. The existing app module runs once and owns all events,
// conversion state, file handling, progress and downloads.
import "./app.js?v=stage116-single-sheet.1";
const id=name=>document.getElementById(name);
const copy=(name,value)=>{const el=id(name);if(el)el.textContent=value;};
copy("hero-subtitle","PDF tablolarınızı düzenlenebilir Excel dosyalarına dönüştürün. Kurulum gerektirmez, dosyalarınız cihazınızda işlenir.");
copy("tool-description","PDF dosyalarınızı seçin veya aşağıdaki alana sürükleyip bırakın.");
copy("choose","PDF Dosyalarını Seç");
copy("directory","Hedef Klasör Seç (isteğe bağlı)");
copy("cancel","İşlemi Durdur");
copy("primary","Excel’e Dönüştür");
// Retain the original engine limitation text in the expandable technical section.
const note=id("extra")?.querySelector("p.note:not(#folder-note)");
if(note&&id("technical-notes"))id("technical-notes").prepend(note);
