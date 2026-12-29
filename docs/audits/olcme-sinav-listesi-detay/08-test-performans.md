# 08 — Önce / Sonra Testleri ve Performans Ölçümleri

## 1. Test Sonuçları (Başlangıç vs Sonra — Son Düzenleme Sonrası)

| Test / Doğrulama | Ortam / Komut | Başlangıç (Önce) | Sonra (Final) | Süre | Çıkış Kodu | Kanıt / Not |
|---|---|---|---|---|---|---|
| **Backend Ölçme Testleri** | `docker exec -e DJANGO_ENV=test lms-dev-backend-1 sh -c 'TEST_DB_HOST=db TEST_DB_PORT=5432 TEST_DB_USER="$DB_USER" TEST_DB_PASSWORD="$DB_PASSWORD" TEST_DB_NAME=test_lms_olcme_audit python manage.py test apps.coaching.olcme_degerlendirme.tests --noinput'` | **27 / 27 Geçti** (`0.849s`) | **36 / 36 Geçti** (`OK`, sıfırdan migration dahil) | `1.592s` | `0` | +9 regresyon testi (`test_sinav_liste_detay_audit.py` — `ONR-02` Türkçe arama ve `ONR-03` kilit testleri dahil) |
| **Migration & Drift Check** | `python manage.py migrate olcme_degerlendirme && ... --check --dry-run` | Exit `1` (`0057` drift) | **Exit `0`** (`No changes detected`) | `16s` | `0` | `0057` ve `0058_exam_tr_search_index` (`GIN gin_trgm_ops`) uygulandı |
| **TypeScript Check** | `cd frontend && npx tsc --noEmit` | **0 Hata** | **0 Hata** | ~3s | `0` | — |
| **Frontend Lint (`eslint`)** | `cd frontend && npm run lint` | Çıkış `0` | Çıkış `0` (`olcme` dosyalarında 0 uyarı/hata) | ~8s | `0` | Diğer modüllerde ön-mevcut hook uyarıları |
| **Frontend Production Build** | `cd frontend && npm run build` | — | **Başarılı** (`✓ Compiled successfully`) | `44s` | `0` | Tüm modül rotaları hatasız derlendi |
| **Playwright Dual DAT + Audit E2E** | `cd frontend && npx playwright test e2e/dual-dat.spec.ts e2e/olcme-liste-detay-audit.spec.ts` | `dual-dat.spec.ts`: **0 / 2 Geçti** (`OLC-15`) | **4 / 4 Geçti** (`dual-dat`: 2/2, `olcme-liste-detay-audit`: 2/2) | `24.5s` | `0` | `OLC-04..19` + `ONR-03` + `ONR-04` (`/yeni` modal) + `>=24px` checkbox doğrulandı |
| **İzole Backend Probu** | `backend_audit.py` + `backend_audit2.py` (`test_test_lms_olcme_audit`) | 7 açık hata doğrulandı | Tüm sabit hedefler **Geçti** | ~2s | `0` | `cross_tenant_delete_global_tpl: 404`, `locked_ak_update_item: 400`, `copy leaked: false`, `rematch_all newly_matched: 1`, `Deneme Iğdır: 1`, `session_invalid_times: 400` |
| **Playwright UI / Responsive / A11y** | `ui_audit.mjs` + `ui_audit_deep.mjs` (`ui_audit_final.json`) | `smallTargets>0`, `clickableTh:1`, `trClickable:1`, `readOnlyUi` açık | **Tümü sıfır kusur:** `docOverflow: 0`, `darkOverflow: 0`, `zoom200Ov: 0`, `smallTargetsCount: 0` (6/6 ekran), `trClickable: 0`, `clickableTh: 0`, `pageErrors: []`, `consoleErrors: []`, `readOnlyUi` kapalı | ~35s | `0` | Katılım seçim checkbox'ları `24×24px` hedefine getirildi |

## 2. Backend SQL Sorgu ve Yanıt Süresi Karşılaştırması (`test_test_lms_olcme_audit`)

| Endpoint | Başlangıç (`SQL` / `ms`) | Sonra (`SQL` / `ms`) | Ölçek (25 Sınav / 101 Cevap — Sonra) | Değerlendirme |
|---|---|---|---|---|
| `GET /exams/` | `11` / `8.27 ms` | `11` / `9.78 ms` | `11` SQL / `16.13 ms` | O(1) sorgu korundu |
| `GET /exams/summary/` | `11` / `3.97 ms` | `11` / `3.74 ms` | — | O(1) sorgu korundu |
| `GET /exams/{id}/` | `20` / `11.77 ms` | `20` / `11.93 ms` | — | Sabit |
| `GET /exams/{id}/participants/` | `15` / `5.53 ms` | `15` / `5.85 ms` | `15` SQL / `13.92 ms` | O(1) sorgu korundu |
| `GET /exams/{id}/analysis/summary/` | `18` / `7.13 ms` | `18` / `8.01 ms` | Soğuk `43` (`43.71 ms`) / Sıcak `18` (`15.21 ms`) | Eksik stored score soğukta üretilip cache'leniyor |
| `GET /exams/{id}/analysis/sections/` | `13` / `5.51 ms` | `13` / `6.53 ms` | — | Sabit |
| `GET /exams/{id}/analysis/students/` | `24` / `10.01 ms` | `24` / `12.22 ms` | `24` SQL / `24.18 ms` | O(1) sorgu |
| `GET /exams/{id}/analysis/rankings/` | `22` / `9.21 ms` | `22` / `10.23 ms` | — | Sabit |
| `GET /exams/{id}/analysis/questions/` | `19` / `8.79 ms` | `19` / `9.69 ms` | `19` SQL / `19.40 ms` | O(1) sorgu |
| `GET /exams/{id}/analysis/comparison/` | `14` / `5.34 ms` | `14` / `5.97 ms` | — | Kullanıcı N+1 düzeltmesi korundu |
| `POST /exams/{id}/hatirlatma/send/` | `O(N)` döngü içi DB okuma (`OLC-16`) | `in_bulk()` ile sabit toplu yükleme | `test_hatirlatma_send_preloads_participants_and_velis_olc16` ile doğrulandı | N+1 giderildi |

## 3. Test Edilemeyen / Kapsam Dışı Alanlar
- **Çoklu cihaz / gerçek iOS Safari & Android Chrome fiziksel donanım:** Chromium motorunda emülasyon (`390×844` iPhone 13 profili ve `320–2560px` aralıkları) ile ölçüldü; fiziksel Apple/Android donanımı oturumda mevcut değildir.
- **Gerçek harici WhatsApp / Meta Cloud API gönderimi:** İzole test politikası gereği canlı harici mesaj gönderimi yapılmadı; test adaptörü ve ön-yükleme doğrulandı.
- **Kapsam dışı E2E (`frontend/e2e/exam-analytics.spec.ts`):** Koçluk modülü öğrenci 360 ekranına (`coach/ogrenciler/[id]?tab=sinavlar`) ait olduğu için MOD 2 kapsamı dışında bırakıldı.
