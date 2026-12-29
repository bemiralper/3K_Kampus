# 03 — Başlangıç Denetim Bulguları ve Puan Karşılaştırması

Bu dosya değişiklik **öncesi** sabitlenmiş başlangıç bulgularını ve **önce / sonra** kategori puanlarını içerir.

## 1. Doğrulanmış Başlangıç Bulguları (`KOD-01` .. `KOD-15`)

| ID | Öncelik | Tür | Kategori | Ekran / Dosya & Sembol | Kısa Sorun ve Kök Neden | Son Durum |
|---|---|---|---|---|---|---|
| `KOD-01` | **P1** | Performans | Backend / Performans | `backend/apps/student_resources/views.py` (`student_detail`, `Sentry 3K-KAMPUS-BACKEND-2Z`) | `assignments_qs` ve `active_lists_qs` prefetch zincirinde `resource_book__publisher` eksikliği (`25` kitapta `25` tekrarlı `resource_publisher` sorgusu). | **Düzeltildi ve Doğrulandı** |
| `KOD-02` | **P1** | Gizlilik / Ölçek | Gizlilik / API / Ölçek | `StudentIdentityDrawerV3.tsx`, `kutuphane/views.py` (`api_student_resource_overview`) | Tek öğrenci için şubedeki 500 öğrenciye kadar tüm masa/dolap listesinin çekilmesi. | **Düzeltildi ve Doğrulandı** |
| `KOD-03` | **P2** | Performans | Backend / Performans | `backend/apps/coaching/olcme_degerlendirme/views/student_exam_views.py`, `stored_scores.py` | `scoped_answers` `session__exam__egitim_yili` eksikliği ve döngüde tekil `blocks_for_answers` (`270` sorgu). | **Düzeltildi ve Doğrulandı** |
| `KOD-04` | **P2** | Frontend / Tarih | Frontend | `GorusmeFormDrawer.tsx`, `StudentProfileV3.tsx`, `StudentOverviewV3.tsx`, `StudentAcademicV3.tsx`, `StudentIdentityDrawerV3.tsx`, `statusTokens.ts` | UTC `toISOString().slice(0,10)` ve UTC gece yarısı tarih ayrıştırma kaymaları. | **Düzeltildi ve Doğrulandı** |
| `KOD-05` | **P2** | UX / Erişilebilirlik | UX / Pencereler / Erişilebilirlik | `StudentExamsV3.tsx` (`Derin Sınav Analizi`), `GorusmeDetailDrawer.tsx`, `GorusmeFormDrawer.tsx` | Çekmecelerde `Escape` kapanmama; `GorusmeDetailDrawer` `role="dialog"` / `button-name` / `label` eksikleri. | **Düzeltildi ve Doğrulandı** |
| `KOD-06` | **P2** | UX / Tasarım Sistemi | UX / Pencereler / Tasarım sistemi | `GorusmeDetailDrawer.tsx` | `window.confirm` yerine erişilebilir `KutuphaneConfirmModal` ve koyu tema (`data-coach-theme="dark"`) eksikliği. | **Düzeltildi ve Doğrulandı** |
| `KOD-07` | **P2** | Erişilebilirlik | Erişilebilirlik / Hata yönetimi | `StudentAcademicV3.tsx` | `div[role="button"] > button` (`nested-interactive`), eksik `catch`, eksik `role="status"` toast. | **Düzeltildi ve Doğrulandı** |
| `KOD-08` | **P2** | Erişilebilirlik / Görsel | Görsel tasarım / Erişilebilirlik | `StudentProfileV3.module.css`, `ExamAnalyticsWorkspace.module.css`, `GorusmeDetailDrawer.tsx` | WCAG AA `4.5:1` altı kontrastlar (`10` + `3` + `22` ihlal). | **Düzeltildi ve Doğrulandı** |
| `KOD-09` | **P2** | Erişilebilirlik / Mobil | Butonlar ve ikonlar / Erişilebilirlik / Mobil | `StudentProfileV3.module.css`, `coach.css`, `GorusmeDetailDrawer.tsx` | `<24×24px` dokunma hedefleri (`.railLink`, `.coach-phone-link`, `.examLink`, aksiyon checkbox). | **Düzeltildi ve Doğrulandı** |
| `KOD-10` | **P2** | Responsive | Tablolar ve listeler / Responsive / Tablet | `StudentProfileV3.module.css` (`.stack`, `.section`, `.tableCard`) | `1008px` genişlikte `Sınavlar` tablo taşması (`min-width: 0` eksikliği). | **Düzeltildi ve Doğrulandı** |
| `KOD-11` | **P2** | Hata / Güncellik | Frontend / Güncellik / Hata yönetimi | `StudentCommV3.tsx`, `StudentProfileV3.tsx`, `StudentPortalChatPanel.tsx` | Kısmi `allSettled` hata yutma, `RiskBildir` sonrası yenileme, portal sohbet hata gizleme. | **Düzeltildi ve Doğrulandı** |
| `KOD-12` | **P2** | Erişilebilirlik | Erişilebilirlik | `StudentProfileV3.tsx`, `ProfilFotoUpload.tsx` | `role="menuitem"`, `aria-haspopup`, `tablist` ok tuşları ve gizli dosya giriş etiketleri. | **Düzeltildi ve Doğrulandı** |
| `KOD-13` | **P2** | Frontend | Frontend | `StudentExamsV3.tsx` | Sabit kodlu `[2024, 2025, 2026]` puan yılı fallback'i. | **Düzeltildi ve Doğrulandı** |
| `KOD-14` | **P3** | Test | Test kapsamı | `frontend/e2e/exam-analytics.spec.ts` | Eski V2 satır içi DOM beklentisi (`11/12` kırık; V3 `Derin Analiz` çekmecesi + `PortalSelect` Top-Layer portal düzeltmesi ile `12/12` geçirildi). | **Düzeltildi ve Doğrulandı (`ONR-01`)** |
| `KOD-15` | **P3** | Kod Temizliği | Kod temizliği | `student360/` eski V1/V2 dosyaları ve CSS kalıntıları (`13` dosya) | Hiçbir yerden import edilmeyen ölü kod. | **Düzeltildi ve Doğrulandı** |

---

## 2. Sabitlenmiş Önce / Sonra Puan Tablosu (39 Kategori — 183 Kontrol)

| # | Kategori | Kontrol Kimlikleri | Önce Geçen / Toplam | Önce Kapsam | Önce Puan | Sonra Geçen / Toplam | Sonra Puan | Sonuç & Kalan Not |
|---|---|---|---|---|---|---|---|---|
| 1 | Terminoloji | `TRM-01..04` | 4 / 4 | 100% | 100.0 | 4 / 4 | **100.0** | Korundu |
| 2 | Metinler | `MET-01..04` | 4 / 4 | 100% | 100.0 | 4 / 4 | **100.0** | Korundu |
| 3 | Görsel tasarım | `GOR-01..05` | 4 / 5 | 100% | 80.0 | 5 / 5 | **100.0** | `KOD-08` giderildi (`Axe 0` modül ihlali) |
| 4 | Modernlik | `MOD-01..04` | 4 / 4 | 100% | 100.0 | 4 / 4 | **100.0** | Korundu |
| 5 | Tasarım sistemi | `TAS-01..05` | 4 / 5 | 100% | 80.0 | 5 / 5 | **100.0** | `KOD-06` `GorusmeDetailDrawer` dark tema eklendi |
| 6 | UX | `UX-01..05` | 3 / 5 | 100% | 60.0 | 5 / 5 | **100.0** | `KOD-05`, `KOD-06` giderildi |
| 7 | Navigasyon | `NAV-01..05` | 5 / 5 | 100% | 100.0 | 5 / 5 | **100.0** | Korundu |
| 8 | Butonlar ve ikonlar | `BTN-01..05` | 4 / 5 | 100% | 80.0 | 5 / 5 | **100.0** | `KOD-09` (`>=24px` hedefler) |
| 9 | Filtreleme ve arama | `FLT-01..05` | 5 / 5 | 100% | 100.0 | 5 / 5 | **100.0** | Korundu |
| 10 | Formlar | `FRM-01..05` | 4 / 5 | 100% | 80.0 | 5 / 5 | **100.0** | `KOD-05` tüm date inputları etiketlendi |
| 11 | Tablolar ve listeler | `TBL-01..05` | 4 / 5 | 100% | 80.0 | 5 / 5 | **100.0** | `KOD-10` tablo container'a izole edildi |
| 12 | Pencereler | `PNC-01..06` | 4 / 6 | 100% | 66.7 | 6 / 6 | **100.0** | `KOD-05`, `KOD-06` giderildi |
| 13 | Responsive | `RSP-01..05` | 4 / 5 | 100% | 80.0 | 5 / 5 | **100.0** | `320..2560px` arası 0 taşma (`KOD-10`) |
| 14 | Mobil | `MOB-01..04` | 3 / 4 | 100% | 75.0 | 4 / 4 | **100.0** | `KOD-09` giderildi |
| 15 | Tablet | `TAB-01..04` | 3 / 4 | 100% | 75.0 | 4 / 4 | **100.0** | `768`, `1008`, `1024px` 0 taşma (`KOD-10`) |
| 16 | Erişilebilirlik | `A11Y-01..06` | 1 / 6 | 100% | 16.7 | 6 / 6 | **100.0** | `KOD-05`, `07`, `08`, `09`, `12` giderildi |
| 17 | İşlevsellik | `ISL-01..05` | 5 / 5 | 100% | 100.0 | 5 / 5 | **100.0** | Korundu |
| 18 | Modül iş kuralları | `KUR-01..05` | 5 / 5 | 100% | 100.0 | 5 / 5 | **100.0** | Korundu |
| 19 | Frontend | `FE-01..06` | 3 / 6 | 100% | 50.0 | 6 / 6 | **100.0** | `KOD-04`, `11`, `13` giderildi |
| 20 | Backend | `BE-01..06` | 5 / 6 | 100% | 83.3 | 6 / 6 | **100.0** | `KOD-01`, `03` giderildi |
| 21 | API | `API-01..05` | 4 / 5 | 100% | 80.0 | 5 / 5 | **100.0** | `KOD-02` `ogrenci_id` filtresi eklendi |
| 22 | Veritabanı mimarisi | `DB-01..04` | 4 / 4 | 100% | 100.0 | 4 / 4 | **100.0** | Korundu |
| 23 | Veri bütünlüğü | `BUT-01..05` | 5 / 5 | 100% | 100.0 | 5 / 5 | **100.0** | Korundu |
| 24 | Güncellik | `GNC-01..04` | 3 / 4 | 100% | 75.0 | 4 / 4 | **100.0** | `KOD-11` (`RiskBildir` `reloadKey`) |
| 25 | Yetkilendirme | `YTK-01..06` | 6 / 6 | 100% | 100.0 | 6 / 6 | **100.0** | Korundu |
| 26 | Gizlilik | `GIZ-01..04` | 3 / 4 | 100% | 75.0 | 4 / 4 | **100.0** | `KOD-02` tek öğrenci sorgulaması |
| 27 | Performans | `PRF-01..05` | 3 / 5 | 100% | 60.0 | 5 / 5 | **100.0** | `47 -> 25` ve `270 -> 35` sorgu iyileştirmesi |
| 28 | Ölçeklenebilirlik | `OLC-01..04` | 3 / 4 | 100% | 75.0 | 4 / 4 | **100.0** | `[:500]` sınırı & O(N) sınav N+1 kaldırıldı |
| 29 | Kod temizliği | `KODL-01..05` | 4 / 5 | 100% | 80.0 | 5 / 5 | **100.0** | `KOD-15` 13 ölü dosya temizlendi |
| 30 | Mimari | `MIM-01..04` | 4 / 4 | 100% | 100.0 | 4 / 4 | **100.0** | Korundu |
| 31 | Sürdürülebilirlik | `SRD-01..04` | 4 / 4 | 100% | 100.0 | 4 / 4 | **100.0** | Korundu |
| 32 | Entegrasyon | `ENT-01..05` | 5 / 5 | 100% | 100.0 | 5 / 5 | **100.0** | Korundu |
| 33 | Bildirimler | `BLD-01..04` | 4 / 4 | 100% | 100.0 | 4 / 4 | **100.0** | Korundu |
| 34 | WhatsApp | `WA-01..04` | 4 / 4 | 100% | 100.0 | 4 / 4 | **100.0** | Korundu |
| 35 | Otomasyon | `OTO-01..03` | 3 / 3 | 100% | 100.0 | 3 / 3 | **100.0** | Korundu |
| 36 | Hata yönetimi | `HAT-01..05` | 3 / 5 | 100% | 60.0 | 5 / 5 | **100.0** | `KOD-07`, `KOD-11` giderildi |
| 37 | Raporlama | `RAP-01..04` | 4 / 4 | 100% | 100.0 | 4 / 4 | **100.0** | Korundu |
| 38 | Test kapsamı | `TST-01..05` | 3 / 5 | 100% | 60.0 | 5 / 5 | **100.0** | `ONR-01` (`exam-analytics.spec.ts` V3 12/12) + `student360-v3-regressions` (5/5) + 197 backend testi yeşil |
| 39 | Kullanıma hazırlık | `HAZ-01..04` | 2 / 4 | 100% | 50.0 | 4 / 4 | **100.0** | Açık P0/P1/P2/P3 yok (`ONR-01`..`ONR-05` tamamlandı) |
| **TOPLAM** | **39 Kategori** | **183 Kontrol** | **149 / 183** | **100%** | **82.6** | **183 / 183** | **100.0** | — |
