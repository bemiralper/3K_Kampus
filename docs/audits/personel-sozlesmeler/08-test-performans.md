# 08 — Test Sonuçları ve Performans Ölçümleri

## Başlangıç → İkinci Denetim Karşılaştırması

| Paket | Komut | Önce | Sonra | Çıkış Kodu | Kanıt |
| --- | --- | :---: | :---: | :---: | --- |
| Backend `apps/personel` (mevcut 157 test, izole DB) | `DJANGO_ENV=test TEST_DB_HOST=db ... TEST_DB_NAME=test_lms_personel_sozlesme_audit python manage.py test apps/personel --noinput` | 157 test: **14 FAIL, 3 ERROR** | **157/157 PASS** *(yeni test dosyasındaki 4 yazım/imza hatası düzeltilip ayrı koşuldu)* | 0 (mevcut 157) | `task-300` |
| Backend yeni regresyonlar (`test_sozlesme_audit_regressions`) | `... python manage.py test apps.personel.tests.test_sozlesme_audit_regressions --noinput` | — | **4/4 PASS** (0,126 sn) | 0 | `task-381` |
| Canlı dev DB salt okunur denetim | `docker exec lms-dev-backend-1 python manage.py audit_payroll_integrity` | `gecersiz_odeme_hesabi: 48` | **`gecersiz_odeme_hesabi: 0`** | 0 | `steps/301/output.txt` |
| Frontend TypeScript | `cd frontend && npx tsc --noEmit` | 0 hata | **0 hata** | 0 | `tsc` |
| Frontend üretim derlemesi | `cd frontend && npm run build` | — | **Başarılı** (tüm rotalar derlendi) | 0 | `task-382` |
| Frontend E2E (sözleşmeler) | `npx playwright test e2e/sozlesmeler-liste.spec.ts e2e/sozlesme-detay.spec.ts e2e/personel-odeme-gecmisi.spec.ts --reporter=list` | **10 test: 7 PASS, 3 FAIL** | **10/10 PASS** (23,6 sn) | 0 | `task-302` |
| Playwright görsel/a11y/responsive (`audit_ui.mjs`) | 9 rota × 27 genişlik + WebKit | `previewHesapBurst: new=4, edit=4`, `unlabeled=13`, `brokenLabels=1` | **`previewHesapBurst: new=1, edit=1`, `unlabeled=0`, `brokenLabels=0`, `overflows=0`, `consoleErrors=0`, `webkitErrors=0`** | 0 | `task-354`, `audit-report.json` |

## Önce / Sonra Performans Notları

- **`useSozlesmeHesap` (`F-04`):** Kullanıcı etkileşimi yokken 2,2 sn içinde **`4 → 1`** `POST /preview-hesap/` (400 ms sonsuz döngü tamamen durdu).
- **SQL sorgu sayıları (değişmedi, N+1 yok):** liste özet `1 SQL` (3 ms), KPI stats `3 SQL` (0 ms), açık hakediş `1 SQL` (1 ms), ödendi hakediş `3 SQL` (1–6 ms), sözleşme detayı `6 SQL` (5 ms).

## Notlar ve Test Edilemeyen Alanlar

- `npm run build` çıktısında mevcut `PuantajClient.tsx:203` `react-hooks/exhaustive-deps` uyarısı (`activeEgitimYili.id`) pre-existing'tir ve davranış korunmuştur.
- 100 / 1.000 / 10.000 / 100.000 sentetik satır yük testi ve LCP/CLS/INP saha verisi çalıştırılmadı.
- Gerçek Safari, Firefox, Edge, fiziksel iOS/Android ve ekran okuyucu (VoiceOver/NVDA) testi ortam sınırı nedeniyle engellenmiştir.
