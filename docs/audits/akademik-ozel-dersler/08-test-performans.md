# 08 — Başlangıç ve Sonra Test / Performans Ölçümleri

## 1. Başlangıç (Değişiklik Öncesi) Test Koşuları

| Katman | Komut | Kapsam | Sonuç | Süre |
|---|---|---|---|---|
| Backend Unit & Integration | `manage.py test apps.ozel_ders.tests --keepdb` (`test_lms_ozel_ders_audit`) | 15 test modülü | **133 test geçti (`OK`)** | `5.539s` |
| Frontend Typecheck | `cd frontend && npx tsc --noEmit` | Tüm TS | **0 hata** | — |
| Frontend Lint | `cd frontend && npm run lint` | ESLint | **Çıkış 0** | — |
| Mevcut E2E | `npx playwright test e2e/ozel-ders-hakedis.spec.ts e2e/ogrenci-ozel-ders.spec.ts` | Route-mocked Chromium | **8 passed** | `23.2s` |

## 2. Sonra (Tüm Düzeltmeler + 4 Öneri Uygulandıktan Sonra) Test Koşuları

| Katman | Komut | Kapsam | Sonuç | Süre |
|---|---|---|---|---|
| Backend `ozel_ders` + `odeme_takip` + `takvim` | `docker exec -e DJANGO_ENV=test lms-dev-backend-1 sh -c 'TEST_DB_HOST=db TEST_DB_PORT=5432 TEST_DB_USER="$DB_USER" TEST_DB_PASSWORD="$DB_PASSWORD" TEST_DB_NAME=test_lms_ozel_ders_audit python manage.py test apps.ozel_ders.tests apps.odeme_takip.tests.test_kalem_ozel_ders apps.takvim --keepdb'` | `ozel_ders` (3 yeni regresyon dahil), `odeme_takip` kalem entegrasyonu, `takvim` (`test_sube_isolation` onarımı dahil) | **153 test geçti (`OK`)** | `4.520s` |
| Frontend Typecheck + Lint + Prod Build | `cd frontend && npx tsc --noEmit && npm run lint && NODE_OPTIONS=--max-old-space-size=6144 npm run build` | Tüm Next.js 14.2.5 üretim derlemesi | **Çıkış kodu `0`** | `36s` |
| Playwright E2E + Regresyon Spec | `cd frontend && PLAYWRIGHT_SKIP_WEBSERVER=1 npx playwright test e2e/ozel-ders-hakedis.spec.ts e2e/ogrenci-ozel-ders.spec.ts e2e/ozel-ders-audit-regressions.spec.ts --workers=1 --reporter=list` | 13 senaryo (`OZL2-01..16` ve `Öneri 1..2` dahil) | **13 passed** | `25.1s` |
| UI Tam Denetim (`ui_full_audit.mjs`) | 6 ekran × 33 genişlik + `390×844` + Açık/Koyu kontrast + A11y + Read-only | Tüm ekranlar | **6/6 ekran 0 taşma, 0 etiket eksiği, 0 iç içe interactive, 0 küçük hedef, 0 açık/koyu kontrast hatası, 0 console/page hatası** | `24s` |
| UI Ek Denetim (`ui_extra_audit.mjs`) | 16 px adım (`320..2560`), `67%..400%` zoom, `Matris`/`Oturumlar`/`Ayarlar` sekmeleri, `Escape` odak dönüşü | Tüm ekranlar | **0 taşma, tüm sekmelerde `nested: 0`, `CLS: 0`, `Escape` sonrası odak geri döndü** | `15s` |

## 3. Önce / Sonra Performans ve Sorgu Ölçümleri

| Ölçüm | Başlangıç (Önce) | Sonra (Final) | Değişim |
|---|---:|---:|---|
| `materialize_program` (300 gün, 41 ders, `backend_deep_audit.py`) | `381` sorgu | **`54` sorgu** | **`-327` sorgu (-%85.8; `ConflictPreloader` + `blocked_holiday_dates`)** |
| `student_lesson_summary` (6 programlı öğrenci, `backend_extra_audit.py`) | `31` sorgu | **`16` sorgu** | **`-15` sorgu (-%48.4; `resolve_paket_dersleri_batch`)** |
| `student_lesson_summary` `sinif_ad` (`backend_deep_audit.py`) | `null` | **`"12-A"`** | Düzeltildi |
| `hakedis_500_page1` (`500` kayıt, sayfa 1 / 25 satır) | `12` sorgu / `66.9 ms` | **`12` sorgu / `52.8 ms`** | Sabit sorgu sayısı (`pagination.teacher_summary` dahil) |
| `oturum_500_list` (`505` oturum, aylık pencere) | `11` sorgu / `47.7 ms` | **`11` sorgu / `57.0 ms`** | Stabil |
| UI `CLS` (6 ekran, `ui_extra_audit.mjs`) | `0` | **`0`** | Stabil |
