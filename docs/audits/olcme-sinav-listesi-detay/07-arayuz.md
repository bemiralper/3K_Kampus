# 07 — Arayüz, Responsive ve Erişilebilirlik Denetimi

## 1. Akışkan Boyutlar, Cihazlar ve Yakınlaştırma
- **Test Edilen Genişlikler (`ui_audit.mjs` + `ui_audit_deep.mjs`):**
  - 27 referans nokta (`320, 360, 375, 390×844, 412, 430, 480, 540, 600, 640, 720, 768, 820, 912, 960, 1024, 1100, 1200, 1280, 1366, 1440, 1536, 1600, 1728, 1920, 2048, 2560`).
  - `320px → 1440px` arası `16px` adımlı tarama.
  - Açık & Koyu tema (`html[data-admin-theme="dark"]`) `390×844` ve `1440×900`.
  - %200 yakınlaştırma simülasyonu (`720×450`).
- **Taşma Ölçümü (`document.documentElement.scrollWidth - window.innerWidth`):**
  - `list`, `detail_kurulum`, `detail_katilim`, `detail_anahtar`, `detail_sonuc`, `detail_analiz` (`Özet`, `Öğrenciler`, `Sınıflar`, `Sorular`): tüm ölçümlerde **`0 px` taşma**.

## 2. WCAG 2.2 AA & Etkileşim Bulguları
1. **Klavye ile Erişilemeyen Sıralama & Satır Tıklamaları (`OLC-10`):**
   - `frontend/app/admin/olcme-degerlendirme/page.tsx:120` (6 adet sıralanabilir `<th>`) ve `frontend/app/admin/olcme-degerlendirme/[examId]/analysis-ui.tsx:48` (`SortTh`: `Öğrenciler` 4, `Sınıflar` 7, `Sorular` 4 sütun) doğrudan `<th onClick>` kullanıyor, içinde `<button>` yok (`Tab` ile odaklanılamaz).
   - `AnalysisOverviewStudio.tsx:644` (`Ders Karnesi`) satırları `<tr onClick>` ile açılıyor; klavye ile açılamıyor ve `aria-expanded` yok.
2. **Minimum Dokunma Hedefi `< 24×24 px` (`OLC-11`):**
   - `ExamTopBar` `.backLink` (`Sınav Listesi` geri butonu: `94×18px`).
   - `WsControls` `.switchTrack` (`40×22px`).
   - `AnswerStudioStage` bölüm başlık/chip tetikleyicileri (`20px` yükseklik) ve liste satır linki (`18px` yükseklik).
3. **Etiketsiz Form Kontrolleri (`OLC-12`):**
   - `SetupStage.tsx` (`504, 522, 561, 641–687`): `Sınav adı`, `Süre (dk)`, `Açıklama`, `Oturum adı`, `Başlangıç`, `Bitiş` alanlarında `<label>` ve `<input>`/`<textarea>` `htmlFor`/`id` ile bağlanmamış.
4. **React Çalışma Zamanı & Null Guard Hataları (`OLC-13`):**
   - `page.tsx:663`: `setSearch(prev => { if (prev !== trimmed) setPage(1); ... })` React StrictMode'da `setState-in-render` konsol uyarısı üretiyor.
   - `WsControls.tsx:419` (`WsAvatar`): `name` tanımsızsa `.split()` `TypeError` fırlatıyor.
   - `SectionsPanel.tsx:211`: `subjects.map` dizi kontrolü olmadan çağrılıyor.
   - `AnalysisStudents.tsx:855`: `strong_areas` / `weak_areas` null ise `.slice` hatası fırlatıyor.
5. **Türkçe Metin & Terminoloji (`OLC-17`):**
   - `OmrUploadPanel.tsx:336` eski `"Optik okuyucu dosyası"` sekme adına atıf yapıyor (yeni ad: `"Optik Dosya (DAT)"`).
   - `types.ts:69` `"Farketmez"` yerine TDK'ya uygun `"Fark etmez"` kullanılmalı.
