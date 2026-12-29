# 08 — Test, Log ve Performans Ölçümleri (`Tanımlar`)

## 1. Başlangıç Otomatik Kontroller
| Kontrol | Komut | Sonuç | Süre |
|---|---|---|---|
| TypeScript | `cd frontend && npx tsc --noEmit` | **PASS (0 hata)** | ~3 s |
| ESLint (6 sayfa) | `npx eslint --no-error-on-unmatched-pattern ...` | **PASS (0 hata)** | ~4 s |
| Migration tutarlılığı | `manage.py makemigrations --check --dry-run olcme_degerlendirme` | **PASS (`No changes detected`)** | — |
| Backend test paketi | `DJANGO_ENV=test ... manage.py test apps.coaching.olcme_degerlendirme --keepdb` | **PASS (4 / 4)** — *yalnız `test_answer_key_and_perf.py`; Tanımlar CRUD/RBAC/izolasyon testi 0* | `0.089 s` |

## 2. Başlangıç API Sorgu & Süre Ölçümleri (`KURUM_ID=2`, `SUBE_ID=1`, PII'siz, Django Client)
| Durum | Süre (ms) | SQL Sorgu | Boyut (bayt) | İçerik Tipi / Cache | Endpoint |
|---:|---:|---:|---:|---|---|
| 200 | `2939.9` *(soğuk)* | 10 | `9.123` | `application/json` / `-` | `GET .../curriculum/subjects/?program=program_2018` |
| 200 | `161.1` *(sıcak)* | 10 | `9.122` | `application/json` / `-` | `GET .../curriculum/subjects/?program=maarif` |
| 200 | `402.6` | 13 | **`420.321`** | `application/json` / `-` | `GET .../curriculum/subjects/11/` |
| 200 | `9.5` | 11 | `5.222` | `application/json` / `-` | `GET .../puan-ayarlari/` *(Sentry `BACKEND-2` 21 sorgudan `11`'e inmiş)* |
| 200 | `13.9` | 15 | `680` | `application/json` / `-` | `GET .../oturum-ayarlari/seviyeler/` |
| 200 | `70.3` | **`28`** | `36.116` | `application/json` / `-` | `GET .../oturum-ayarlari/ogrenciler/` |
| 200 | `8.4` | 10 | `173` | `application/json` / `-` | `GET .../deneme-salonlari/` |
| 200 | `5.1` | 10 | `143` | `application/json` / `-` | `GET .../deneme-salonlari/ozet/` |
| 200 | `7.8` | 11 | `553` | `application/json` / `-` | `GET .../optik-daire-sablonlar/` |
| 200 | `3.3` | 8 | `1.809` | `application/json` / `-` | `GET .../optik-daire-sablonlar/veri-kaynaklari/` |
| 200 | `5.2` | 9 | `703` | `application/json` / `-` | `GET .../optik-yazici-profilleri/` |
| 200 | `6.5` | 9 | `2` | `application/json` / `-` | `GET .../optik-formlar/` *(legacy)* |
| 200 | `4.2` | 9 | `2` | `application/json` / `-` | `GET .../optik-okuma/` |
| 200 | `6.4` | 10 | `15.712` | `application/json` / `-` | `GET .../optik-daire-sablonlar/2/` |
| 200 | **`512.1`** | 9 | **`3.513.489`** | `image/png` / `private, max-age=300` | `GET .../optik-daire-sablonlar/2/sayfa/?no=1` *(Sentry `FRONTEND-7`)* |
| 200 | **`391.7`** | 9 | **`3.513.489`** | `image/png` / `private, max-age=300` | `GET .../optik-daire-sablonlar/3/sayfa/?no=1` |
| 405 | `12.7` | 5 | `46` | `application/json` / `-` | `GET .../optik-daire-sablonlar/2/onizleme/` *(POST-only sözleşme)* |

## 3. Sentry Kayıtları (Doğrulanmış Çapraz Kanıt)
- **`3K-KAMPUS-BACKEND-2`** (`puan-ayarlari/`, N+1, 17 olay, 2026-12-25T07:58Z): Güncel `scoring_settings.py` `ensure_kurum_defaults` içinde zaten `filter` + `bulk_create` ile giderilmiş (`q=11`). Eski olay kapatılmayı bekliyor.
- **`3K-KAMPUS-FRONTEND-7`** (`/admin/olcme-degerlendirme/daire-dizisi`, Large HTTP payload, 16 olay): `sayfa/?no=1` `3.51 MB` PNG gönderiyor — **aktif performans bulgusu**.
- **`3K-KAMPUS-BACKEND-G` / `H`**: Tek seferlik `manage.py shell` yazım hataları (uygulama kodu hatası değil).

## 4. Test Edilemeyen Alanlar (Ölçek ve Cihaz)
- `0..100.000` sentetik kayıt ölçek testi: yalnız canlı dev DB'de mevcut hacim (`16.684` alt kazanım) ölçüldü; `100.000` kayıtlık izole stres/eş zamanlı yük testi bu ortamda koşturulmadı.
- LCP / CLS / INP saha verisi, gerçek fiziksel mobil cihazlar, Safari/Firefox/Edge ve gerçek tarayıcı `%67–%400` yakınlaştırma ölçülmedi.

## 5. Düzeltme Sonrası (Round-2) Ölçüm & Doğrulama
| Kontrol | Sonuç | Not |
|---|---|---|
| Backend regresyon paketi | **19 / 19 OK** (`1.124 s`) | `apps.coaching.olcme_degerlendirme` (`4` eski + `11` yeni `test_tanimlar_audit.py`) + `test_olcme_sube_isolation` (`4`). İlk koşumda `catalog_import` `_clean_topic` `program` kaybı yakalanıp düzeltildi. |
| Frontend `tsc --noEmit` + `eslint` | **PASS (0 hata)** | 9 ana dosya temiz (`FE_CHECKS_OK`) |
| `daireDizisi.module.css` parantez dengesi | **0** | Round-2 QA'da yakalanan fazladan `}` düzeltildi |
| `curriculum/subjects/?program=program_2018` | `200`, `1463.2 ms` *(önce `2939.9`)*, `q=12` | `_scoped_exam_sections_prefetch` ile çapraz-kurum sınav adı sızıntısı kapatıldı (`+2` izin sorgusu) |
| `curriculum/subjects/11/` | `200`, `204.1 ms` *(önce `402.6`)*, `q=15` | `420 KB` değişmedi (tree boyutu aynı) |
| `puan-ayarlari/` | `200`, `5.5 ms` *(önce `9.5`)*, `q=11` | `PATCH default_puan_yili` gereksiz `refresh_kurum_scores` kaldırıldı |
| Round-2 Canlı Tarayıcı QA (6 sayfa) | **PASS** | `ayarlar` etiketsiz input `54→0`, `daire-dizisi` `Yardım` `19→34 px` + etiketsiz input `2→0` + Koyu tema `.profileBoundBox`/`.toolOn` doğrulandı + `1440×720` sidebar kaydırması + `Yardım` güncel metin, `optik-okuma` etiketsiz input `1→0`, `oturum-gruplari` `<th>İşlem</th>`, `docScrollOverflow: 0` (`1440`, `390×844`, `320×740`), `0` konsol/HTTP hatası. |

## 6. Round-4 Yetkilendirme Sertleştirmesi Doğrulaması
| Kontrol | Sonuç | Not |
|---|---|---|
| Geniş backend koşumu (`871` test) | **İlk koşum: 243 hata → `sube_access.py` düzeltmesiyle 48 hata** | `meta_wa_reviewer` (canlı hesap) ile `personel`/`communication`/`ogrenci` testleri `UserRole.kurum` sözleşmesine döndü; kalan 43 hata rolsüz sentetik kullanıcı fixture'ları, 3 hata `test_sube_isolation`, 1 hata `400→409` çakışma beklentisi, 1 hata ilgisiz önceden var olan `test_attendance_followup` (`FieldError: kurum_id`). |
| Hedefli auth & izolasyon paketi (`179` test) | **177 / 179 OK**, ardından son 2 düzeltme (`grant_olcme_read` + `assertNumQueries(12)`) → **34 / 34 OK** (`1.759 s`) | `test_tanimlar_audit`, `test_olcme_exam_list` (`N+1` yok; yalnız `+1` `olcme.read` RBAC sorgusu), `test_ogrenci_api_permissions` geçti. `sube_access.py` sıralaması sayesinde `sistem.admin` DB sorgusu gereksiz yere çalışmıyor. |
| Frontend `tsc --noEmit` + `eslint` | **PASS (0 hata)** | `useOlcmePath.ts` + 5 Tanımlar sayfası temiz |
| Round-4 canlı tarayıcı smoke QA (`1440×900` Açık) | **PASS (6 / 6 sayfa)** | Süper admin oturumunda `0` `"Salt okunur"` rozeti, `0` konsol/Next.js hatası, `0` HTTP `>= 400`, `docScrollOverflow: 0`. Host doğrulamalı köken: `http://localhost:3000` (`fonts.googleapis.com` engelli; ekran görüntüsü: `final_step_1312.png`). |

## 7. Round-5 Katı Yetki & `readOnly` Editör Doğrulaması
| Kontrol | Sonuç | Not |
|---|---|---|
| Geniş backend koşumu (`872` test) | **860 / 872 OK** (kalan `11` uyumsuzluk düzeltildi; `1` ilgisiz önceden var olan `test_attendance_followup` `FieldError: kurum_id`) | URL düzeltmesi (`/puan-ayarlari/katsayilar/2025/`), `Personel` fixture'ları ve `assertNumQueries(12→14)` (`+2` gerçek `Personel`/`PersonelGorevlendirme` sorgusu; N+1 yok) |
| Hedefli doğrulama paketi (`127` test) | **127 / 127 OK** (`6.787 s`) | `test_tanimlar_audit`, `test_olcme_exam_list`, `test_student_matching`, `test_olcme_puan_ayarlari`, `test_olcme_daire_dizisi`, `communication`/`personel` `test_sube_isolation`, `test_ogrenci_api_permissions`, `test_meta_reviewer_write_guards` |
| Frontend `tsc --noEmit` + `eslint` | **PASS (0 hata)** | `DaireDizisiEditor.tsx`, `ayarlar`, `daire-dizisi`, `optik-okuma` |
| Round-5 canlı tarayıcı smoke QA (`1440×900` Açık) | **PASS (3 / 3 sayfa)** | `ayarlar`, `daire-dizisi` (`DaireDizisiEditor` yüklü, `#dd-new-name`/`#dd-new-file`/`#dd-replace-file` ve `FMT Oku`/`+ Daire Alanı`/`Kaydet`/`PDF önizleme`/`Test baskısı` aktif), `optik-okuma` (`#optik-okuma-file` aktif); `0` konsol/HTTP `>= 400`, `docScrollOverflow: 0` (`final_step_1318.png`). *(Not: `readOnly`/`403` akışları backend testleriyle doğrulandı; tarayıcıda ayrı `okuyucu`/`ogretmen` oturumu açılmadı.)* |

## 8. Round-6 Ölü Kod Temizliği, E2E & Gerçek Satır Kapsama Ölçümü
| Kontrol | Sonuç | Not |
|---|---|---|
| Backend Tanımlar paketi (`sys.settrace`) | **213 / 213 OK** (`skipped=1`, `31.064 s`) | Yeni `test_optik_okuma_error_status_and_corrupt_pdf_message` + taşınan `ensure_balon_alanlari` (`test_olcme_optik_form`) dahil |
| Gerçek satır kapsama (`sys.settrace` — 6 view dosyası) | **%53.4 (`1490 / 2792`)** | `scoring_settings`: **`%81.5`**, `oturum_ayar`: **`%75.0`**, `roster`: **`%73.4`**, `optik_daire`: **`%58.0`**, `optik_okuma`: **`%48.5`**, `curriculum`: **`%35.1`** |
| Playwright E2E (`frontend/e2e/tanimlar.spec.ts`) | **6 / 6 PASS** *(5'i tam koşumda: `7.6–9.2 s` / `1.2 s`; `okuyucu` seçici + timeout düzeltmesi sonrası `56.2 s`)* | `admin` (`1440` Açık/Koyu, `390×844`), `okuyucu` (`Salt okunur` + `kazanimlar` silme gizli + `DaireDizisiEditor` & 3 dosya seçici kilitli + `PDF önizleme`/`Test baskısı` aktif), `ogretmen` (`kazanimlar`/`ayarlar`/`daire-dizisi` salt okunur, diğer 3 düzenlenebilir), `optik-okuma` `ERROR` uyarısı (`TNM-FE-007`) |
| Frontend `tsc --noEmit` | **PASS (0 hata)** | `kazanimlar/page.tsx` + `DaireDizisiEditor.tsx` + `e2e/tanimlar.spec.ts` |

## 9. Round-7 Modüler Bölme, Dal Kapsama, Playwright E2E ve İzole `0..100.000` Ölçek Testi
| Kontrol | Sonuç | Not |
|---|---|---|
| Backend paketi (`sys.settrace`, `test_lms_db`) | **335 / 335 OK** (`skipped=1`, `16.242 s`, toplam `27.07 s`) | `test_tanimlar_branch_coverage` (2 yeni test, `captureOnCommitCallbacks` dahil) + `test_exam_roster` + `test_olcme_modul_denetimi` + kapsam dışı **`test_attendance_followup`** (`conversation__kurum_id` düzeltmesiyle **PASS**) dahil |
| Gerçek satır kapsama (`sys.settrace` — 8 view dosyası, AST stmt paydası) | **%76.4 (`2412 / 3156`)** | `optik_okuma_views`: **`%86.0` (`203/236`)** · `scoring_settings_views`: **`%83.8` (`83/99`)** · `curriculum_matching`: **`%81.5` (`517/634`)** · `curriculum_views`: **`%80.6` (`395/490`)** · `oturum_ayar_views`: **`%78.9` (`101/128`)** · `roster_views`: **`%75.5` (`657/870`)** · `curriculum_catalog_views`: **`%73.3` (`143/195`)** · `optik_daire_views`: **`%62.1` (`313/504`)** *(Not: Round-6 `%53.4` (`1490/2792`) `dis` bytecode paydasıyla ölçülmüştü; Round-7'de AST stmt paydası ve dosya bölme sonrası genişletilmiş 335 test paketi kullanıldı.)* |
| Playwright E2E (`frontend/e2e/tanimlar.spec.ts`) | **6 / 6 PASS** *(5'i ilk koşumda; CPU çakışması kaynaklı `okuyucu` zaman aşımı tek başına yeniden koşumda `12.2 s` PASS)* | Bölünmüş `DaireDizisiSubcomponents`, `KazanimlarModals`, kaldırılan `detect` ve `--aura-*` token birleştirmesi doğrulandı (`desktop-light`, `desktop-dark`, `iphone13`, `okuyucu`, `ogretmen`, `optik-okuma ERROR`) |
| `tsc --noEmit` (Round-7 bölme sonrası) | **PASS (0 hata)** | `DaireDizisiEditor`/`DaireDizisiSubcomponents`, `kazanimlar/page.tsx`/`KazanimlarModals` |

### İzole Sentetik Ölçek Testi (`test_test_lms_db`, transaction rollback — `ROLLBACK_COMPLETE=True`)
*Yöntem:* `bulk_create(batch_size=5000)`, her ölçekte 1 ısınma + 3 ölçüm (`median` / `max` ms, SQL sayısı, yanıt boyutu), `MAX_SINGLE_REQ_MS = 5000 ms` eşiği. Canlı dev DB'ye (`localhost:5433`) hiçbir veri yazılmadı.

| Kayıt Sayısı | `optik-okuma/?limit=20&offset=0` | `deneme-salonlari/` | `curriculum/subjects/<id>/?program=program_2018` |
|---:|---|---|---|
| **0** | `sql=10`, `6.18 ms`, `2 B` *(ilk ısınma `1320.8 ms`)* | `sql=10`, `3.17 ms`, `2 B` | `sql=12`, `5.46 ms`, `1.47 KB` |
| **1** | `sql=10`, `4.73 ms`, `189 B` | `sql=10`, `2.54 ms`, `87 B` | `sql=13`, `5.22 ms`, `1.60 KB` |
| **10** | `sql=10`, `2.91 ms`, `1.88 KB` | `sql=10`, `2.56 ms`, `861 B` | `sql=13`, `5.22 ms`, `2.72 KB` |
| **100** | `sql=10`, `3.47 ms`, `3.78 KB` | `sql=10`, `2.81 ms`, `8.60 KB` | `sql=13`, `8.01 ms`, `14.34 KB` |
| **1.000** | `sql=10`, `4.88 ms`, `3.80 KB` | `sql=10`, `5.90 ms`, `86.00 KB` | `sql=13`, `30.09 ms`, `133.16 KB` |
| **10.000** | `sql=10`, `12.84 ms`, `3.82 KB` | `sql=10`, `155.07 ms`, `860.00 KB` | `sql=13`, `517.63 ms`, `1.35 MB` |
| **100.000** | `sql=10`, **`100.75 ms`**, **`3.84 KB`** | `sql=10`, **`577.91 ms`**, `8.60 MB` | `sql=13`, **`6068.51 ms`** (`max 8302.54 ms`), `13.77 MB` |

- **Sonuç:** Her 3 uç noktada **N+1 yok** (SQL sayısı `0..100.000` boyunca sabit: `10`, `10`, `13`). `optik-okuma` sayfalaması `100.000` satırda bile `3.84 KB` / `100.75 ms` ile ölçekleniyor. `curriculum/subjects/<id>/` ağaç uç noktası `10.000` kazanımda `517.63 ms` / `1.35 MB`, `100.000` sentetik kazanımda `6.07 s` / `13.77 MB` (sayfalama dışı tam ağaç; gerçek en büyük ders `~420 KB`).

## 10. Round-8 Ters Import, Akışlı Yükleme & `0056` Doğrulaması
| Kontrol | Sonuç | Not |
|---|---|---|
| Canlı dev DB `showmigrations olcme_degerlendirme` | **`0056_archive_legacy_optik_form [X]`** | `olcme_degerlendirme_optikform_archive` & `olcme_degerlendirme_optikformalani_archive` doğrulandı |
| Ters import taraması (`curriculum_heal.py`, `topic_blocks.py`) | **`ZERO_REVERSE_IMPORTS`** | `outcome_prose` / `topic_is_bulk_dump` → `services/curriculum_text.py` |
| Backend paketi (`sys.settrace`, `test_lms_db`) | **336 / 336 OK** (`skipped=1`, `19.807 s`, toplam `35.19 s`) | Yeni `test_optik_okuma_rejects_oversized_stream_without_buffering_full_file` dahil |
| Gerçek satır kapsama (`sys.settrace` — 8 view dosyası, AST stmt) | **%76.5 (`2423 / 3168`)** | `optik_okuma_views`: **`%86.8` (`223/257`)** · `scoring_settings`: **`%83.8`** · `curriculum_matching`: **`%81.3`** · `curriculum_views`: **`%80.6`** · `oturum_ayar`: **`%78.9`** · `roster`: **`%75.5`** · `curriculum_catalog`: **`%73.3`** · `optik_daire`: **`%62.1`** |
| Üretim worker yapılandırması | Doğrulandı | `docker-compose.prod.yml` `--profile workers` altında `redis` + `celery-worker` tanımlı |
