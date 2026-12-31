# 08 — Test Yürütme, Loglar ve Ölçümler (`devam-merkezi`)

## 1. Başlangıç Test Sonuçları

| Test Grubu | Ortam / Komut | Sonuç | Süre | Çıkış | Not |
| --- | --- | --- | --- | :---: | --- |
| Backend unit/integration (11 modül) | `docker exec ... TEST_DB_NAME=test_lms_devam_merkezi_audit python manage.py test --keepdb ...` | **101/101 OK** | `3,668s` | `0` | `System check identified no issues (0 silenced)` |
| Migration kontrolü | `python manage.py makemigrations --check --dry-run academic coaching kutuphane` | Temiz | `<2s` | `0` | `No changes detected` |
| TypeScript | `cd frontend && npx tsc --noEmit` | **0 hata** | — | `0` | Temiz |
| ESLint (modül kapsamı) | `npx eslint components/attendance app/**/yoklama* app/admin/coaching/attendance` | `0` hata, **1 uyarı** | — | `0` | `DevamIzinModal.tsx:287` (`aria-pressed` on `radio`) |
| Playwright E2E | `PLAYWRIGHT_SKIP_WEBSERVER=1 npx playwright test e2e/attendance-center.spec.ts` | **14 PASS / 2 FAIL** | `54,9s` | `1` | (1) `YoklamaStudentDrawer` `history.days` crash; (2) `320×640` mobil alt sayfa animasyonu |
| UI Sweep (162 genişlik + tema + ARIA) | `node scratch/audit_ui_sweep.mjs` | `0` taşma, `0` console/page error | `84s` | `0` | Admin dark mode kırık, `/admin/ogrenciler/3` 404, hedef boyutu & ARIA doğrulandı |
| Unauth API Probları | `curl http://localhost:8000/...` | 4/4 `401` | `<1s` | `0` | Güvenli başlangıç |
| Sentry (30g) | `sentry_sentry` `search_issues` | Açık runtime hatası yok | `<2s` | `0` | `3K-KAMPUS-BACKEND-1K` (resolved, bağlantı slotu) |

## 2. Başlangıç Sorgu / Süre Ölçümleri (İzole PostgreSQL 17, Rollback)

- `build_coach_period_attendance_context` (5 sınıf): `8` SQL, `26,20 ms`
- `get_or_build_period_roster` (10 öğrenci): **`19` SQL (`10` izin sorgusu)**, `191,21 ms`
- `get_or_build_period_roster` (40 öğrenci): **`49` SQL (`40` izin sorgusu)**, `316,63 ms`
- `build_coach_period_day_roster` (50 öğrenci): `4` SQL, `49,54 ms`
- `followup_payload_for_students` (50 öğrenci / 1.050 kayıt): `11` SQL, `128,35 ms`
- `build_attendance_analytics` (50 öğrenci / 1.050 kayıt): `8` SQL, `288,95 ms`
- `EXPLAIN ANALYZE` (`1.050` satır): `0,389 ms` (Nested Loop + Index Scan).

## 3. Test Edilemeyen / Engelli Alanlar

- `10.000` ve `100.000` sentetik kayıtlık stres testi (Docker geliştirme konteyneri kaynak sınırı).
- Gerçek Celery + Redis worker testi (dev compose `workers` profili kapalı).
- Gerçek WhatsApp sağlayıcı teslim/okundu webhook testi (gerçek dış gönderim yasak).
- Gerçek saha CWV (LCP/CLS/INP) ve gerçek mobil cihaz / Safari / Firefox / Edge testleri.
| `F-01`..`F-13`, `F-15`..`F-18`, `F-20`..`F-31` | MOD 2 kapsamında düzeltildi ve testlerle doğrulandı (bkz. `10-degisiklikler.md`, `12-sonuc.md`). |
| `F-14`, `F-19`, `F-32` | Kurum kararı / MOD 3 onayı bekliyor (`11-oneriler.md`). |

## 4. İkinci Denetim (MOD 2 Sonrası)

| Kontrol | Sonuç | Süre | Not |
| --- | --- | --- | --- |
| Backend (101 mevcut + 15 yeni regresyon) | **116/116 OK** | `~16s` + `0,26s` | `makemigrations --check` temiz |
| `tsc --noEmit` + `eslint` | **0 hata / 0 uyarı** | `<15s` | Temiz |
| Playwright E2E (`attendance-center.spec.ts`) | **16/16 PASS** | `20,5s` | Önceki 2 fail giderildi |
| UI Sweep (`screenshots-after/`) | `0/486` taşma, `0` console/page error, `0` ARIA rol hatası, `0` `<24px` hedef | `61s` | Admin koyu tema `rgb(19, 28, 43)`, `/ogrenciler/3` |
| `get_or_build_period_roster` (`10` öğrenci) | **`10` SQL (`1` izin)** | `59,61 ms` | Önce: `19` SQL (`10` izin), `191,21 ms` |
| `get_or_build_period_roster` (`40` öğrenci) | **`10` SQL (`1` izin)** | `36,17 ms` | Önce: `49` SQL (`40` izin), `316,63 ms` (**8,8× hızlanma**) |
