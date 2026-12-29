# 10 — Dosya Bazında Değişiklikler ve Geri Dönüş Planı

`MOD 2` bulguları (`OZL2-01`..`OZL2-17`) ve kullanıcı onayıyla uygulanan `11-oneriler.md` maddelerinin (`Öneri 1..4`) dosya bazında özeti aşağıdadır. Önceden var olan kullanıcı değişiklikleri (`OgrenciOzelDersPanels.tsx` ve modül dışı dosyalar) korunmuştur.

## 1. Backend Değişiklikleri (`backend/apps/ozel_ders/` ve `backend/apps/takvim/`)

| Dosya | Değişen Semboller | Amaç | Geri Dönüş |
|---|---|---|---|
| `services/student_lesson_summary.py` | `calculate_student_private_lesson_summary` | `sinif_ad` için `program_service._ogrenci_sinif_map` (`OgrenciKayit`) okunur (`OZL2-02`) ve `resolve_paket_dersleri_batch(programs)` ile N+1 kaldırılır (`OZL2-06`). | `git checkout -- backend/apps/ozel_ders/services/student_lesson_summary.py` |
| `services/conflict_service.py` | `ConflictPreloader` | `materialize_program` için dönemdeki oturum, sınıf dersi, sözleşme ve öğretmen uygunluğu sorgularını O(1) toplu ön-yükleme ile çözer (`Öneri 3`). | `git checkout -- backend/apps/ozel_ders/services/conflict_service.py` |
| `services/materialize_service.py` | `materialize_program` | `blocked_holiday_dates(..., holidays=list_holidays(...))`, `existing_map` ve `ConflictPreloader` (`skip_holiday=False` + `record_session`) ile 300 günlük materyalizasyonu `381 -> 54` sorguya düşürür (`OZL2-03`, `Öneri 3`). | `git checkout -- backend/apps/ozel_ders/services/materialize_service.py` |
| `interfaces/views.py` | `hakedis_list` | Sayfalı `GET /api/ozel-ders/hakedis/?page=...` yanıtına filtrelenmiş tüm dönemi kapsayan `pagination.teacher_summary` özeti eklendi (`Öneri 1`). | `git checkout -- backend/apps/ozel_ders/interfaces/views.py` |
| `tests/test_slot_oturum_sync.py` | `test_gun_degisince_gelecek_eski_gun_kapanir` | Kaldırılan `materialize_service.is_holiday` yaması temizlendi (`list_holidays` yaması korunarak). | `git checkout -- backend/apps/ozel_ders/tests/test_slot_oturum_sync.py` |
| `tests/test_audit_regressions.py` | 3 yeni regresyon testi | `ozet_donem` sınıf + batch paket testi, `materialize_program` (`<= 55` sorgu), sunucu `pagination.teacher_summary` testi. | `git checkout -- backend/apps/ozel_ders/tests/test_audit_regressions.py` |
| `apps/takvim/tests/test_sube_isolation.py` | `TakvimSubeIsolationAPITest.setUp` | `shared.sube_access` zorunluluğu nedeniyle test kullanıcısına `is_superuser=True` verilerek mevcut şube izolasyonu testleri onarıldı (`Öneri 4`). | `git checkout -- backend/apps/takvim/tests/test_sube_isolation.py` |

## 2. Frontend Değişiklikleri (`frontend/components/akademik/ozel-ders-yonetimi/`, `frontend/lib/`, `frontend/e2e/`)

| Dosya | Değişiklik Özeti | Bulgu / Öneri ID |
|---|---|---|
| `frontend/lib/ozel-ders-api.ts` | `HakedisTeacherSummary` tipi ve `HakedisPagination.teacher_summary` alanı eklendi. | `Öneri 1` |
| `HakedisTakibiClient.tsx` | Sunucu `pagination.teacher_summary` doğrudan kullanıldı (ekstra tam-liste ağ yükü yok); sunucu özeti vermeyen eski yanıtlar için unpaginated fallback korundu. | `OZL2-01`, `Öneri 1` |
| `BirebirOturumlarClient.tsx` | `useAkademikWrite()` eklendi; çift `sebep_aciklama` düzeltildi; listede veya aktif filtrede `ONLINE` varsa durum filtresinde `Online` seçeneği gösterildi. | `OZL2-04`, `OZL2-05`, `Öneri 2` |
| `BirebirTelafiClient.tsx` | `useAkademikWrite()` eklendi; `ConfirmDialog` `confirmLabel="Telafiden Vazgeç"` olarak düzeltildi. | `OZL2-04`, `OZL2-10` |
| `PremiumPaketlerClient.tsx` | `useAkademikWrite()` eklendi; input sınırları (`1..14`, `10..300`) ve boş satır doğrulaması eklendi. | `OZL2-04`, `OZL2-12` |
| `OgrenciOzelDersClient.tsx`, `OgrenciOzelDersHeader.tsx`, `OgrenciProgramlariClient.tsx`, `EtkilenenDerslerDrawer.tsx` | `useAkademikWrite()` korumaları ve `resolveAkademikBase(usePathname())` ile `/muhasebe/` portal taban yolu eklendi. | `OZL2-04`, `OZL2-09` |
| `OgrenciOzelDersDetayDrawer.tsx`, `ManuelProgramModal.tsx`, `useOzelDersMeta.ts`, `OgrenciProgramWorkspace.tsx` | `editError` inline uyarısı, sıralı slot ekleme, hata sıfırlama ve `todayIso()` uygulandı. | `OZL2-07`, `OZL2-08`, `OZL2-11` |
| `SlotSureFields.tsx`, `OgrenciHaftalikTakvim.tsx`, `OgrenciDerslerWorkspace.tsx`, `ozelDersUi.tsx` | `useId()` + `htmlFor`/`ariaLabel`, kardeş buton yapısı (`nested: 0`) ve `StatCard` klavye desteği eklendi. | `OZL2-15`, `OZL2-16` |
| `ozel-ders.css`, `ozel-ders-ops.css`, `ogrenci-programlari.css` | Açık & Koyu tema `>= 4.5:1` kontrast ve `>= 24×24 px` hedef boyutları uygulandı. | `OZL2-13`, `OZL2-14` |
| `DersOzetShareButtons.tsx`, `HaftalikProgramGrid.tsx`, `HaftalikProgramShareButtons.tsx` | Import edilmeyen 3 ölü bileşen silindi (`-408` satır). | `OZL2-17` |
| `frontend/e2e/ozel-ders-hakedis.spec.ts`, `frontend/e2e/ozel-ders-audit-regressions.spec.ts` | Sunucu `teacher_summary`, koşullu `ONLINE` filtresi, çoklu sayfa `Öğretmen Özeti`, read-only `ensure`, dublike sebep, `/muhasebe/` rota, `SlotSureFields` ve `nested=0` E2E testleri eklendi. | Regresyon |
