# 08 — Test Yürütme, Loglar ve Performans Ölçümleri

## Başlangıç Test Sonuçları (Değişiklik Öncesi)

| Paket | Komut | Süre | Çıkış Kodu | Sonuç | Not |
|---|---|---|---|---|---|
| Django Check | `python manage.py check` | ~1s | `0` | Geçti | 0 uyarı/sorun |
| Django Migration | `showmigrations ogrenci ogrenci_kayit kimlik` | ~1s | `0` | Geçti | Tümü uygulanmış (toplam 450) |
| Backend Test Suite (başlangıç) | `DJANGO_ENV=test ... manage.py test apps/ogrenci apps/ogrenci_kayit --noinput -v 1` | 16.202s | `1` | **169 geçti, 13 fail, 1 error** | Tüm 14 hata `Personel` fixture eksikliği kaynaklı `403` |
| Yeni Regresyon Testleri (düzeltme öncesi) | `manage.py test apps.ogrenci.tests.test_audit_regressions apps.ogrenci_kayit.tests.test_audit_regressions` | 1.476s | `1` | **0/19 (11 fail, 8 error)** | Tüm hedef P0/P1 hatalar canlıda yeniden üretildi |
| TypeScript | `cd frontend && npx tsc --noEmit` | ~4s | `0` | Geçti | 0 hata |
| Mevcut Playwright E2E (Aura öncesi seçiciler) | `ogrenci-detay-profil.spec.ts`, `deneme-ogrencileri.spec.ts` | 3.1m | `1` | **2 geçti, 11 fail** | Aura UI geçişi sonrası eski seçiciler/sekme adları (`Akademik`, `<select>`, `.student-profile-compact`, `Deneme öğrencisi ara`) |
| Kimlik Modal E2E | `frontend/e2e/kimlik-modal.spec.ts` | — | — | **2 atlandı** | `E2E_AUTH_COOKIE` tanımlı değil |

## Yeniden Doğrulama Sonuçları (MOD 2 Düzeltmeleri Sonrası)

| Paket | Komut | Süre | Çıkış Kodu | Sonuç | Not |
|---|---|---|---|---|---|
| Backend Tam Suite (`ogrenci` + `ogrenci_kayit` + `kimlik`, yeni migration'larla) | `DJANGO_ENV=test ... manage.py test apps/ogrenci apps/ogrenci_kayit apps/kimlik --noinput -v 1` | 22.174s | **`0`** | **226 geçti, 0 fail, 0 error** | `ogrenci.0019` ve `ogrenci_kayit.0006` sıfırdan test DB'de ve `lms_db`'de uygulandı |
| TypeScript | `cd frontend && npx tsc --noEmit` | ~4s | **`0`** | **Geçti** | 0 hata |
| Playwright UI / Sözleşme / Responsive (`ogrenciler-audit.spec.ts`) | `PLAYWRIGHT_SKIP_WEBSERVER=1 npx --prefix frontend playwright test ... frontend/e2e/ogrenciler-audit.spec.ts --workers=1` | 26.1s | **`0`** | **10 / 10 geçti** | Modüler `ogrenci-list.css`, `ogrenci.export` buton görünürlüğü, Excel sözleşme, `IletisimTab`, `PortalHesabiTab` ve `320px–2560px` (`390×844` iPhone 13) sıfır yatay taşma |
| Backend `ogrenci.export` Doğrulaması (`ogrenci` + `roller`) | `DJANGO_ENV=test ... manage.py test apps/ogrenci apps/roller --noinput -v 1` | 7.617s | **`0`** | **158 geçti, 0 fail, 0 error** | `test_ogrenci_export_requires_export_or_manage_permission` dahil; `setup_roles` dev `lms_db`'de güncellendi |
| Canlı `lms_db` Bütünlük Kontrolü | `psql` satır sayıları | <1s | **`0`** | **Değişmedi** | `ogrenci=265`, `kayit=265`, `veli=365`, `adres=265` |

## Ölçümler ve Performans İyileştirmeleri
- `EXPLAIN ANALYZE` (`lms_db`, 265 kayıt): Planning `2.930 ms`, Execution `1.374 ms`.
- `ogrenci_list_api`: `build_kayit_queryset` çağrı sayısı istek başına **2'den 1'e** indirildi (`filter_counts` ve sayfalama aynı `base_qs` üzerinden yürütülür).
- `ogrenci_akademik_api`: `test_akademik_api_no_n_plus_one` ile 2 ve 3 kayıtlı öğrencilerde SQL sayısının sabit `O(1)` kaldığı doğrulandı (önceden kayıt başına ayrı `Sozlesme` ve `OgrenciEkHizmet` sorgusu).
- `ogrenci_veliler_api` GET: `UPDATE "ogrenci_veli"` yazımı kaldırıldı (salt okunur GET doğrulandı).

## Test Edilemeyen / Engellenen Alanlar
- `1.000`, `10.000`, `100.000` sentetik kayıt yük testleri (dev Docker kapasite/süre sınırı).
- Kimlikli canlı Lighthouse, LCP/CLS/INP saha verisi (`chrome-devtools` MCP oturumu açılmadı).
- Gerçek Safari, Firefox, Edge, iPhone/iPad/Android cihazlar ve %67–%400 gerçek tarayıcı zoom.
- Gerçek Celery/Redis worker kesintisi (`workers` profili çalışmıyor).
- Gerçek WhatsApp gönderimi (yasak).
