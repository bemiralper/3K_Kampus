# 03 — Başlangıç Denetim Bulguları ve Sabitlenmiş Puan Tablosu

Bu dosya herhangi bir kod değişikliği yapılmadan **önce** doğrulanmış tüm bulguları ve sabitlenmiş başlangıç kontrol/puan tablosunu içerir.

## 1. Doğrulanmış Başlangıç Bulguları (`OZL2-01` .. `OZL2-17`)

| ID | Öncelik | Tür | Kategori | Ekran / Dosya & Sembol | Kısa Sorun ve Kök Neden | Durum |
|---|---|---|---|---|---|---|
| `OZL2-01` | **P1** | Hata | Tablolar ve listeler / İşlevsellik / Raporlama | `HakedisTakibiClient.tsx:161-175, 252-292` | `Öğretmen Özeti` yalnızca aktif sayfadaki (`25` satır) veriyi topluyor; sayfa 2+ öğretmenleri ve tutarları eksik kalıyor (`40` kayıtlı testte 3 öğretmen varken `Öğretmen Özeti (2)` gösterildi). | Açık |
| `OZL2-02` | **P1** | Hata | Modül iş kuralları / Backend | `backend/apps/ozel_ders/services/student_lesson_summary.py:303-313` | `calculate_student_private_lesson_summary` `ogrenci.sinif` özniteliğini arıyor ancak `Ogrenci` modelinde `sinif` alanı yok (`OgrenciKayit` üzerinde); `ozet-donem` yanıtında `sinif_ad` her zaman `null` dönüyor. | Açık |
| `OZL2-03` | **P2** | Performans | Performans / Ölçeklenebilirlik | `backend/apps/ozel_ders/services/materialize_service.py:343-350` | `materialize_program` döngü içinde her gün için ayrı `is_holiday()` çağrısı yapıyor (`300` günlük dönem ve `41` ders için `381` SQL sorgusu). | Açık |
| `OZL2-04` | **P2** | Yetki | Yetkilendirme / Butonlar | `BirebirOturumlarClient.tsx`, `BirebirTelafiClient.tsx`, `PremiumPaketlerClient.tsx`, `OgrenciOzelDers*.tsx` | `useAkademikWrite()` kontrolü olmadığı için `ozel_ders.read` kullanıcısı `Birebir Ders Oturumları` açılışında `POST /oturumlar/ensure/ 403` tetikliyor ve tüm yazma butonları aktif görünüyor. | Açık |
| `OZL2-05` | **P2** | Metin / UX | Metinler | `BirebirOturumlarClient.tsx:1254-1263` | Detay çekmecesi `sebep_display` (zaten `sebep_aciklama` içeriyor) + ` — ${sebep_aciklama}` birleştirerek `"Hastalık — Ateşi var — Ateşi var"` şeklinde çift yazıyor. | Açık |
| `OZL2-06` | **P2** | Performans | Performans | `backend/apps/ozel_ders/services/student_lesson_summary.py:219` | Çoklu programlı öğrencide `ozet_donem` döngü içinde tek tek `resolve_paket_dersleri(p)` çağırıyor (`6` program için `31` sorgu). `resolve_paket_dersleri_batch` ile tek sorguda çözülebilir. | Açık |
| `OZL2-07` | **P2** | Frontend | Frontend | `ManuelProgramModal.tsx:300` | Aynı program için birden fazla slot `Promise.allSettled` ile paralel yaratılıyor; aynı programa eş zamanlı slot ekleme ve materyalizasyon yarışı riski doğuruyor. | Açık |
| `OZL2-08` | **P2** | Frontend / Veri | Frontend | `OgrenciProgramWorkspace.tsx:108`, `useOzelDersMeta.ts:11` | `new Date().toISOString().slice(0, 10)` UTC tarih kullanıyor (`todayIso()` yerine); `useOzelDersMeta` yeniden yüklerken eski `error` state'ini sıfırlamıyor. | Açık |
| `OZL2-09` | **P2** | Navigasyon | Navigasyon | `OgrenciProgramlariClient.tsx:456`, `OgrenciOzelDersClient.tsx:314-315`, `EtkilenenDerslerDrawer.tsx:59-60` | `akademikTabHref` çağrılarında `basePath` geçilmediği için `/muhasebe/akademik-planlama/...` portalındaki bağlantılar `/akademik-planlama/...` köküne düşüyor (`muhasebe_student_link` sadece `ogrenci-programlari` tablosunda doğruydu ama alt bileşenlerde kırık kalabiliyor). | Açık |
| `OZL2-10` | **P2** | UX / Metin | Metinler / UX | `BirebirTelafiClient.tsx:504-518` | `ConfirmDialog` başlığı `"Telafiden vazgeç"` iken onay butonu `"Vazgeç"` ve iptal butonu `"İptal"` olduğu için kullanıcı iki iptal kelimesi arasında kalıyor (`confirmLabel="Telafiden Vazgeç"` olmalı). | Açık |
| `OZL2-11` | **P2** | UX / Form | UX / Pencereler / Hata yönetimi | `OgrenciOzelDersDetayDrawer.tsx:316` | `submitSlotEdit` içinde `durationBetween == null` olduğunda hata mesajı göstermeden sessizce `return` ediyor. | Açık |
| `OZL2-12` | **P2** | Doğrulama | Formlar | `PremiumPaketlerClient.tsx:104, 232, 246` | İstemci input sınırları (`haftalik_adet max=40`, `varsayilan_sure_dk 15..240`) sunucu kuralıyla (`1..14`, `10..300`) çelişiyor; ayrıca boş satırlar kaydetme öncesi filtrelenip uyarılmıyor. | Açık |
| `OZL2-13` | **P2** | Erişilebilirlik | Görsel tasarım / Tasarım sistemi / Erişilebilirlik | `ozel-ders.css`, `ozel-ders-ops.css`, `ogrenci-programlari.css` | Açık temada `.od-board-time` (`3.1:1`, `3.6:1`) ve `#64748b` etiketler (`4.41:1`); koyu temada `.ogd-aselect-trigger/.value` (`1.04:1`), `Pasif` rozeti (`2.36:1`), aktif/pasif takvim mod butonları (`2.74–3.65:1`) ve `.od-btn-primary` (`4.1:1`) WCAG AA `4.5:1` kontrastının altında. | Açık |
| `OZL2-14` | **P2** | Erişilebilirlik | Erişilebilirlik / Butonlar / Mobil | `ozel-ders.css`, `ozel-ders-ops.css`, `ogrenci-programlari.css` | WCAG 2.2 AA 2.5.8 hedef boyutu (`24×24 px`) altında kalan tıklanabilir öğeler: `.od-board-card-check` (`18×18`), `.od-ws-pulse-link` (`50×19`), `.op-row-link` (`h:23`), `.od-hk-detail-link` (`h:21`), tablo checkbox'ları (`16×16`). | Açık |
| `OZL2-15` | **P2** | Erişilebilirlik | Erişilebilirlik / Formlar | `SlotSureFields.tsx:44-85` | `Ders Ekle` / slot düzenleme çekmecesinde 3 form alanı (`Başlangıç`, `Bitiş` `AppDatePicker` ve `Hedef saat`) programatik `label[for]`/`aria-label` taşımıyor. | Açık |
| `OZL2-16` | **P2** | Erişilebilirlik | Erişilebilirlik | `OgrenciHaftalikTakvim.tsx:516-662`, `OgrenciDerslerWorkspace.tsx:664-785`, `ozelDersUi.tsx:157` | `div[role="button"]` içine yerleştirilmiş `<button>` / `<input>` (nested interactive) öğeleri ve `StatCard`'da eksik `Enter`/`Space` klavye desteği. | Açık |
| `OZL2-17` | **P3** | Kod Temizliği | Kod temizliği | `DersOzetShareButtons.tsx`, `HaftalikProgramGrid.tsx`, `HaftalikProgramShareButtons.tsx` | Repo genelinde hiçbir yerden import edilmeyen 3 ölü bileşen dosyası. | Açık |

> **Belirsiz / Kural veya Öneri Notları (MOD 2'de değiştirilmeyecek):**
> - `oturumDurum.ts` `ONLINE` durumunu bilerek aksiyonlardan hariç tutuyor; geçmiş `ONLINE` kayıtlarının filtrede görünüp görünmeyeceği kurum kararına bırakılmıştır (`11-oneriler.md`).
> - İstemcide sabit `basePath` / stil token iyileştirmeleri yalnız mevcut davranışa ve `#0061A6` kurumsal beyaz/koyu tema standardına uygun yapılır.

---

## 2. Sabitlenmiş Başlangıç Puan Tablosu

> **Formül (Madde 53):** `Kategori Puanı = 100 × Geçen / (Geçen + Başarısız)`, `Kapsam = 100 × (Geçti + Başarısız) / Toplam`, `Genel Puan = Puanlanabilen kategorilerin eşit ağırlıklı ortalaması`. İkinci denetimde (`12-sonuc.md`) aynı kontrol kimlikleri kullanılacaktır.

| # | Kategori | Kontrol Kimlikleri | Önce Geçen / Toplam | Önce Kapsam | Önce Puan | Sonra Puan | Puan Kaybı Gerekçesi & Bulgu ID |
|---|---|---|---|---|---|---|---|
| 1 | Terminoloji | `TRM-01..05` | 5 / 5 | 100% | 100.0 | — | — |
| 2 | Metinler | `MET-01..05` | 3 / 5 | 100% | 60.0 | — | `OZL2-05` (mükerrer sebep), `OZL2-10` (Vazgeç/İptal belirsizliği) |
| 3 | Görsel tasarım | `GOR-01..05` | 4 / 5 | 100% | 80.0 | — | `OZL2-13` (Açık/Koyu tema düşük kontrast alanları) |
| 4 | Modernlik | `MOD-01..04` | 4 / 4 | 100% | 100.0 | — | — |
| 5 | Tasarım sistemi | `TAS-01..05` | 4 / 5 | 100% | 80.0 | — | `OZL2-13` (Koyu tema `AuraSelect` ve rozet uyumsuzluğu) |
| 6 | UX | `UX-01..06` | 4 / 6 | 100% | 66.7 | — | `OZL2-10`, `OZL2-11` (sessiz hata yutma) |
| 7 | Navigasyon | `NAV-01..05` | 4 / 5 | 100% | 80.0 | — | `OZL2-09` (`basePath` eksik bağlantılar) |
| 8 | Butonlar ve ikonlar | `BTN-01..05` | 3 / 5 | 100% | 60.0 | — | `OZL2-04` (read-only aktif butonlar), `OZL2-14` (<24px hedefler) |
| 9 | Filtreleme ve arama | `FLT-01..06` | 6 / 6 | 100% | 100.0 | — | Türkçe İ/ı/i araması, çoklu filtreler ve tarih filtreleri sağlam |
| 10 | Formlar | `FRM-01..06` | 4 / 6 | 100% | 66.7 | — | `OZL2-12` (sınır & boş satır uyumsuzluğu), `OZL2-15` (etiketsiz input) |
| 11 | Tablolar ve listeler | `TBL-01..05` | 4 / 5 | 100% | 80.0 | — | `OZL2-01` (`Öğretmen Özeti` yalnızca aktif sayfayı sayıyor) |
| 12 | Pencereler | `PNC-01..05` | 4 / 5 | 100% | 80.0 | — | `OZL2-11` (`OgrenciOzelDersDetayDrawer` sessiz validation reddi) |
| 13 | Responsive | `RSP-01..05` | 5 / 5 | 100% | 100.0 | — | 320–2560 px (16px adım + 33 genişlik) & 67–400% zoomda `0` taşma |
| 14 | Mobil | `MOB-01..04` | 3 / 4 | 100% | 75.0 | — | `OZL2-14` (18×18 & 16×16 dokunma hedefleri) |
| 15 | Tablet | `TAB-01..04` | 4 / 4 | 100% | 100.0 | — | 768–1024 px aralığında yerleşim ve çekmeceler temiz |
| 16 | Erişilebilirlik | `A11Y-01..06` | 2 / 6 | 100% | 33.3 | — | `OZL2-13`, `OZL2-14`, `OZL2-15`, `OZL2-16` |
| 17 | İşlevsellik | `ISL-01..06` | 5 / 6 | 100% | 83.3 | — | `OZL2-01` (Hakediş öğretmen özeti yanlışı) |
| 18 | Modül iş kuralları | `KUR-01..07` | 6 / 7 | 100% | 85.7 | — | `OZL2-02` (`ozet_donem` sınıf bilgisini döndürmüyor) |
| 19 | Frontend | `FE-01..06` | 3 / 6 | 100% | 50.0 | — | `OZL2-07` (paralel slot), `OZL2-08` (UTC tarih + hata sıfırlamama), `OZL2-01` |
| 20 | Backend | `BE-01..07` | 6 / 7 | 100% | 85.7 | — | `OZL2-02` (`OgrenciKayit` yerine `Ogrenci.sinif` okunması) |
| 21 | API | `API-01..06` | 6 / 6 | 100% | 100.0 | — | Tüm endpoint sözleşmeleri ve HTTP kodları tutarlı |
| 22 | Veritabanı mimarisi | `DB-01..05` | 5 / 5 | 100% | 100.0 | — | 0 migration farkı, indeks ve FK kısıtları eksiksiz |
| 23 | Veri bütünlüğü | `BUT-01..06` | 6 / 6 | 100% | 100.0 | — | `lms_db` üzerinde 9/9 kontrol 0 ihlal; atomik rollback sağlam |
| 24 | Güncellik | `GNC-01..04` | 4 / 4 | 100% | 100.0 | — | İşlem sonrası refetch/sync akışları tutarlı |
| 25 | Yetkilendirme | `YTK-01..06` | 5 / 6 | 100% | 83.3 | — | Backend 8/8 rol tam; `OZL2-04` read-only frontend `ensure/` `403` atıyor |
| 26 | Gizlilik | `GIZ-01..04` | 4 / 4 | 100% | 100.0 | — | Kurum/şube izolasyonu ve log minimizasyonu korunuyor |
| 27 | Performans | `PRF-01..05` | 3 / 5 | 100% | 60.0 | — | `OZL2-03` (`381` sorgu N+1), `OZL2-06` (`31` sorgu çoklu program özeti) |
| 28 | Ölçeklenebilirlik | `OLC-01..04` | 3 / 4 | 100% | 75.0 | — | `OZL2-03` (dönem uzunluğu ile doğrusal artan holiday sorgusu) |
| 29 | Kod temizliği | `KOD-01..05` | 4 / 5 | 100% | 80.0 | — | `OZL2-17` (3 kullanılmayan TSX bileşen dosyası) |
| 30 | Mimari | `MIM-01..04` | 4 / 4 | 100% | 100.0 | — | Katman ayrımı (`domain` / `services` / `interfaces`) temiz |
| 31 | Sürdürülebilirlik | `SRD-01..04` | 4 / 4 | 100% | 100.0 | — | Ortak servis ve tip tanımları düzenli |
| 32 | Entegrasyon | `ENT-01..05` | 5 / 5 | 100% | 100.0 | — | Ödeme paketi, Personel bordro ve Takvim tatilleri bağlantıları sağlam |
| 33 | Bildirimler | `BLD-01..04` | 4 / 4 | 100% | 100.0 | — | Toast, onay modalı ve inline uyarılar çalışıyor |
| 34 | WhatsApp | `WA-01..04` | 4 / 4 | 100% | 100.0 | — | Test stub + `BirebirBildirimKaydi` geçmişi ve önizleme çalışıyor |
| 35 | Otomasyon | `OTO-01..03` | 3 / 3 | 100% | 100.0 | — | `ensure` pencere üretimi ve toplu hakediş hesabı hatasız |
| 36 | Hata yönetimi | `HAT-01..05` | 4 / 5 | 100% | 80.0 | — | `OZL2-11` sessiz erken return + `OZL2-04` read-only 403 çağrısı |
| 37 | Raporlama | `RAP-01..04` | 3 / 4 | 100% | 75.0 | — | `OZL2-01` `Öğretmen Özeti` sayfasız tam toplam veremiyor |
| 38 | Test kapsamı | `TST-01..05` | 4 / 5 | 100% | 80.0 | — | 133 backend + 8 E2E var; çoklu sayfa hakediş, `sinif_ad`, read-only `ensure` ve A11y testleri eksik |
| 39 | Kullanıma hazırlık | `HAZ-01..04` | 2 / 4 | 100% | 50.0 | — | `OZL2-01` ve `OZL2-02` P1 bulguları açık olduğu için hazır değil |
| **TOPLAM** | **39 Kategori** | **190 Kontrol** | **156 / 190** | **100%** | **83.3** | — | — |
