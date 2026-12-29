# 02 — Modül Envanteri

**Kapsam:** `Özel Dersler` (`ozel-ders-yonetimi` slug'ı ile `/akademik-planlama/ozel-ders-yonetimi/...` ve `/muhasebe/akademik-planlama/ozel-ders-yonetimi/...`).

## 1. Rotalar ve Ekranlar (Frontend)

| Ekran | Segment | Bileşen | Ana Dosya / Satır | Durum |
|---|---|---|---|---|
| Öğrenci Planları | `ogrenci-programlari` | `OgrenciProgramlariClient` | [OgrenciProgramlariClient.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/akademik/ozel-ders-yonetimi/OgrenciProgramlariClient.tsx) (~883) | Yeniden tasarlanacak |
| Oturum & Yoklama | `birebir-ders-oturumlari` | `BirebirOturumlarClient` | [BirebirOturumlarClient.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/akademik/ozel-ders-yonetimi/BirebirOturumlarClient.tsx) (~1555) | Yeniden tasarlanacak |
| Telafiler | `birebir-telafi-dersleri` | `BirebirTelafiClient` | [BirebirTelafiClient.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/akademik/ozel-ders-yonetimi/BirebirTelafiClient.tsx) (~539) | Yeniden tasarlanacak |
| Hakediş & Bordro | `hakedis-takibi` | `HakedisTakibiClient` | [HakedisTakibiClient.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/akademik/ozel-ders-yonetimi/HakedisTakibiClient.tsx) (~552) | Yeniden tasarlanacak |
| Paket Kotaları (Alt rota) | `premium-paketler` (`hidden: true`) | `PremiumPaketlerClient` | [PremiumPaketlerClient.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/akademik/ozel-ders-yonetimi/PremiumPaketlerClient.tsx) (~337) | Yeniden tasarlanacak |
| Öğrenci Özel Ders 360 (Alt rota) | `ogrenci-ozel-ders` (`hidden: true`) | `OgrenciOzelDersClient` + `OgrenciHaftalikTakvim` + `HaftalikProgramGrid` | [OgrenciOzelDersClient.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/akademik/ozel-ders-yonetimi/OgrenciOzelDersClient.tsx) (~2690) | Parçalanacak & yenilenecek |
| Ortak UI, Drawer & Bildirim | — | `ozelDersUi`, `YoklamaDurumDrawer`, `HaftalikProgramNotifyDrawer`, `EtkilenenDerslerDrawer`, `SlotClockFields`, `SlotSureFields` | [ozelDersUi.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/components/akademik/ozel-ders-yonetimi/ozelDersUi.tsx) (~641) | Aura Soft Glass 2.0 + `AppModal` eklenecek |

**Ortak dış tüketiciler:**
- [ResmiTatillerClient.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/app/admin/takvim/resmi-tatiller/ResmiTatillerClient.tsx): `ozelDersUi`, `OzelDersToast`, `EtkilenenDerslerDrawer`, `icons`, `ozel-ders.css` kullanıyor.
- [PuantajClient.tsx](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/app/admin/personel/sozlesmeler/puantaj/PuantajClient.tsx#L986): `/akademik-planlama/ozel-ders-yonetimi/hakedis-takibi` bağlantısı veriyor.
- `/muhasebe/akademik-planlama/ozel-ders-yonetimi/hakedis-takibi`: `entitlementOnly` moduyla salt hakediş görüntüleme/onay veriyor.

## 2. Backend Modeller, Servisler ve Endpoint'ler

- **Modeller (`backend/apps/ozel_ders/domain/models.py`):** `BirebirOgrenciProgrami`, `BirebirHaftalikSlot`, `BirebirDersOturumu`, `BirebirHakedis`, `UcretKurali`, `OzelDersTatilKarari`, `PremiumPaketDersKota`, `BirebirOturumBildirimLog`.
- **Servisler (`backend/apps/ozel_ders/services/`):** `program_service`, `slot_service`, `oturum_service`, `materialize_service`, `sync_service`, `conflict_service`, `quota_service`, `hakedis_service`, `ucret_engine`, `bordro_bridge`, `notify_service`, `resmi_tatil_karar_service`, `tatil_etkilenen_service`, `ders_tatil_service`, `ogrenci_ozel_ders_dashboard`, `student_lesson_summary`, `hakedis_report`, `ders_rapor_pdf`, `haftalik_program_pdf`, `meta_service`, `scope_guard`, `closure_marks`, `pdf_brand`.
- **API (`backend/apps/ozel_ders/urls.py` & `interfaces/views.py`):** `/api/ozel-ders/` altında meta, program CRUD/sync/materialize, slot CRUD/swap/erken-bitir, oturum list/create/durum/toplu-durum/telafi/ogretmen-gunluk, hakediş list/onayla/toplu-onayla/toplu-hesapla/iptal/bordro, premium kota, öğrenci özet/dönem-özet/PDF/WhatsApp uçları.
- **Testler:** 14 test modülü (`backend/apps/ozel_ders/tests/`, toplam **126 test**) + [ozel-ders-hakedis.spec.ts](file:///Users/taner/Documents/3k-kampus-lms-main-2/frontend/e2e/ozel-ders-hakedis.spec.ts).
